// "From player" import: resolve a producer query, preview recent matches, apply attribution.
// Network calls go through @patrons-box/core DeadlockApi (+ Steam vanity XML). CI never hits the live API.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    annotationsFromMeta,
    classifyReplayStatus,
    createInteractiveDeadline,
    deadlockApi,
    gameModeLabel,
    importAttributionPatch,
    importAttributionTag,
    isOptedOutHistory,
    parsePlayerQuery,
    preselectAvailableNormal,
    readMatchMeta,
    resolveSteamVanity,
    steamId64ToAccountId,
    updateMatchAnnotations,
} from '@patrons-box/core';
import { publicMatchId } from './modules/world.js';

const HERO_NAMES_FILE = fileURLToPath(new URL('../../core/src/extract/hero-names.json', import.meta.url));
const PREVIEW_CONCURRENCY = 3;
const HEAD_TIMEOUT_MS = 20_000;

const PRODUCER_MESSAGES = {
    rate_limited: (seconds) => `Steam is rate limiting profile lookups. Try again in ${seconds ?? 30} s.`,
    not_found: 'No player matched that input.',
    vanity_not_found: 'No Steam profile matches that vanity URL.',
    opted_out: 'That player has opted out of the Deadlock API.',
    no_results: 'No players matched that name.',
    upstream_unavailable: 'Deadlock API is slow to respond. Try again shortly.',
    bad_request: 'Enter a player name, account ID, SteamID64, or Steam profile URL.',
};

/**
 * Throw a structured player-API error. `logDetail` is for the server log only — never the HTTP body.
 * @param {number} status
 * @param {string} code
 * @param {{ message?: string, retryAfterSeconds?: number, logDetail?: string, cause?: unknown }} [extras]
 */
export function playerError(status, code, extras = {}) {
    const retryAfterSeconds = extras.retryAfterSeconds != null
        ? Math.max(1, Math.ceil(Number(extras.retryAfterSeconds)))
        : undefined;
    const message = extras.message
        ?? (code === 'rate_limited'
            ? PRODUCER_MESSAGES.rate_limited(retryAfterSeconds)
            : PRODUCER_MESSAGES[code] ?? 'Something went wrong looking up that player.');
    const error = new Error(message, { cause: extras.cause });
    error.status = status;
    error.code = code;
    error.retryAfterSeconds = retryAfterSeconds;
    error.logDetail = extras.logDetail;
    throw error;
}

/** Map any thrown error from resolve/preview into the stable player API JSON body. */
export function playerErrorResponse(error, log = console.error) {
    const status = Number(error?.status) || 502;
    let code = error?.code;
    if (!code) {
        if (status === 429) code = 'rate_limited';
        else if (status === 403) code = 'opted_out';
        else if (status === 404) code = 'not_found';
        else if (status === 400) code = 'bad_request';
        else code = 'upstream_unavailable';
    }
    const retryAfterSeconds = error?.retryAfterSeconds != null
        ? Math.max(1, Math.ceil(Number(error.retryAfterSeconds)))
        : status === 429 ? 30 : undefined;
    const message = PRODUCER_MESSAGES[code]
        ? (code === 'rate_limited' ? PRODUCER_MESSAGES.rate_limited(retryAfterSeconds) : PRODUCER_MESSAGES[code])
        : (typeof error?.message === 'string' && !/answered HTTP|Deadlock API|Steam Community/i.test(error.message)
            ? error.message
            : PRODUCER_MESSAGES.upstream_unavailable);

    if (error?.logDetail || /answered HTTP|Deadlock API|Steam Community/i.test(String(error?.message ?? ''))) {
        log(`player-api: ${code}${error?.logDetail ? ` — ${error.logDetail}` : ` — ${error?.message}`}`);
    }

    const headers = {};
    if (status === 429 && retryAfterSeconds != null) headers['retry-after'] = String(retryAfterSeconds);
    return {
        status,
        headers,
        body: {
            error: {
                code,
                message: code === 'rate_limited' ? PRODUCER_MESSAGES.rate_limited(retryAfterSeconds) : message,
                ...(retryAfterSeconds != null ? { retryAfterSeconds } : {}),
            },
        },
    };
}

function loadHeroNames() {
    try {
        const data = JSON.parse(readFileSync(HERO_NAMES_FILE, 'utf8'));
        const map = new Map();
        for (const hero of data.heroes ?? []) {
            if (hero?.id != null) map.set(Number(hero.id), hero.name ?? `Hero ${hero.id}`);
        }
        return map;
    } catch {
        return new Map();
    }
}

const HERO_NAMES = loadHeroNames();

export function heroNameFor(heroId) {
    const id = Number(heroId);
    return HERO_NAMES.get(id) ?? (Number.isFinite(id) && id > 0 ? `Hero ${id}` : 'Unknown');
}

function normalizePlayer(player) {
    if (!player || typeof player !== 'object') return null;
    const accountId = String(player.accountId ?? player.account_id ?? '').trim();
    if (!/^\d{1,12}$/.test(accountId)) return null;
    const personaName = String(player.personaName ?? player.personaname ?? player.name ?? '').trim() || accountId;
    return { accountId, personaName };
}

/** Sanitize optional player context on import-batch / finished-match bodies. */
export function playerFromBody(body) {
    return normalizePlayer(body?.player);
}

function candidateFromSteam(entry) {
    const accountId = String(entry.account_id);
    return {
        accountId,
        personaName: entry.personaname ?? accountId,
        avatarUrl: `/avatar/steam/${accountId}`,
        profileUrl: entry.profileurl ?? null,
        matchesPlayedLast30d: Number(entry.matches_played_last_30d) || 0,
    };
}

/**
 * listMatches / meta states that mean a successful complete extract.
 * - finished: completed final demo import (or finished session)
 * - ended: completed live/broadcast session that reached a natural end
 *
 * Not present (retry should extract again): downloaded (stub / mid-import overlay),
 * error (failed extract), closed (often ended-early / partial), streaming / waiting /
 * starting / replaying (in progress). Active queue jobs are skipped separately by
 * enqueueFinishedMatches via the non-terminal import-queue set.
 */
export const EXTRACTED_MATCH_STATES = new Set(['finished', 'ended']);

/** True when a `listMatches()` row is safely attribution-only (already extracted). */
export function isExtractedMatch(row) {
    return Boolean(row) && EXTRACTED_MATCH_STATES.has(row.state);
}

/** Match IDs that already have a successful extract (safe for attribution-only jobs). */
export function extractedMatchIds(rows) {
    return new Set(
        (rows ?? [])
            .filter(isExtractedMatch)
            .map((row) => String(publicMatchId(row.id)))
            .filter(Boolean),
    );
}

/**
 * Resolve a producer query to zero, one, or many player candidates.
 * @param {string} query
 * @param {{ api?: import('@patrons-box/core').DeadlockApi, resolveVanity?: typeof resolveSteamVanity }} [deps]
 */
export async function resolvePlayerQuery(query, deps = {}) {
    const api = deps.api ?? deadlockApi;
    const vanity = deps.resolveVanity ?? resolveSteamVanity;
    const parsed = parsePlayerQuery(query);
    if (parsed.kind === 'empty') playerError(400, 'bad_request');
    if (parsed.kind === 'invalid') playerError(400, 'bad_request', { message: parsed.message });

    // One shared deadline for every interactive Deadlock call in this resolve.
    const deadline = deps.deadline ?? createInteractiveDeadline();
    const interactive = { interactive: true, deadline };

    try {
        if (parsed.kind === 'name') {
            const rows = await api.steamSearch(parsed.name, { limit: 20, minMatchesPlayedLast30d: 0, ...interactive });
            if (!rows.length) playerError(404, 'no_results');
            return { kind: 'candidates', query: parsed.name, candidates: rows.map(candidateFromSteam) };
        }

        let accountId = parsed.accountId;
        if (parsed.kind === 'vanity') {
            const resolved = await vanity(parsed.vanity, { fetch: (...args) => api.fetchImpl(...args) });
            if (resolved.error) {
                playerError(404, resolved.code === 'bad_request' ? 'bad_request' : 'vanity_not_found', {
                    message: resolved.error,
                });
            }
            accountId = steamId64ToAccountId(resolved.steamId64);
        }

        const profiles = await api.steamProfiles([accountId], interactive);
        const profile = profiles[0];
        const player = profile
            ? candidateFromSteam(profile)
            : {
                accountId,
                personaName: accountId,
                avatarUrl: `/avatar/steam/${accountId}`,
                profileUrl: `https://steamcommunity.com/profiles/${(BigInt(accountId) + 76561197960265728n).toString()}`,
                matchesPlayedLast30d: 0,
            };

        // Confirm the account is not opted out before treating it as resolved.
        const history = await api.playerMatchHistory(accountId, interactive);
        if (isOptedOutHistory(history)) playerError(403, 'opted_out');

        return { kind: 'player', player, matchCount: history.length };
    } catch (error) {
        // Name search 404 means zero candidates, not an unknown account ID.
        if (parsed.kind === 'name' && error?.status === 404) {
            playerError(404, 'no_results', {
                message: 'No players matched that name.',
                logDetail: error?.logDetail ?? error?.message,
                cause: error,
            });
        }
        if (error?.code && error?.status) throw error;
        if (error?.status === 429 || error?.code === 'rate_limited') {
            playerError(429, 'rate_limited', {
                retryAfterSeconds: error.retryAfterSeconds,
                logDetail: error.logDetail ?? error.message,
                cause: error,
            });
        }
        playerError(error?.status === 404 ? 404 : 502, error?.status === 404 ? 'not_found' : 'upstream_unavailable', {
            logDetail: error?.logDetail ?? error?.message,
            cause: error,
        });
    }
}

async function mapPool(items, concurrency, worker) {
    const results = new Array(items.length);
    let next = 0;
    async function run() {
        for (;;) {
            const index = next;
            next += 1;
            if (index >= items.length) return;
            results[index] = await worker(items[index], index);
        }
    }
    const runners = Array.from({ length: Math.min(concurrency, Math.max(items.length, 1)) }, () => run());
    await Promise.all(runners);
    return results;
}

async function probeReplay(api, matchId, { fetchImpl, deadline } = {}) {
    let salts;
    try {
        // Preview probes share the request deadline; any 429 fails the whole preview.
        salts = await api.matchSalts(matchId, { disableSteam: true, interactive: true, deadline });
    } catch (error) {
        if (error.status === 429 || error.code === 'rate_limited') throw error;
        if (error.status === 404) return { demoUrl: null, headStatus: 404, contentLength: null };
        return { demoUrl: null, headStatus: error.status ?? 502, contentLength: null };
    }
    const demoUrl = salts?.demo_url
        ?? (salts?.cluster_id && salts?.replay_salt
            ? `http://replay${salts.cluster_id}.valve.net/1422450/${matchId}_${salts.replay_salt}.dem.bz2`
            : null);
    if (!demoUrl) return { demoUrl: null, headStatus: null, contentLength: null };

    const run = fetchImpl ?? ((...args) => api.fetchImpl(...args));
    try {
        const head = await run(demoUrl, { method: 'HEAD', signal: AbortSignal.timeout(HEAD_TIMEOUT_MS) });
        const length = head.headers?.get?.('content-length');
        return {
            demoUrl,
            headStatus: head.status,
            contentLength: length != null ? Number(length) : null,
        };
    } catch {
        return { demoUrl, headStatus: 502, contentLength: null };
    }
}

/**
 * Build the preview table for one account: history + library presence + salt/HEAD status.
 */
export async function previewPlayerMatches(app, accountId, deps = {}) {
    const api = deps.api ?? deadlockApi;
    const id = String(accountId ?? '').trim();
    if (!/^\d{1,12}$/.test(id)) playerError(400, 'bad_request', { message: 'account ID must be a number' });

    // One shared deadline for history, profiles, and every salt probe in this preview.
    const deadline = deps.deadline ?? createInteractiveDeadline();
    const interactive = { interactive: true, deadline };

    let history;
    let profiles;
    try {
        [history, profiles] = await Promise.all([
            api.playerMatchHistory(id, interactive),
            api.steamProfiles([id], interactive),
        ]);
    } catch (error) {
        if (error?.status === 429 || error?.code === 'rate_limited') {
            playerError(429, 'rate_limited', {
                retryAfterSeconds: error.retryAfterSeconds,
                logDetail: error.logDetail ?? error.message,
                cause: error,
            });
        }
        playerError(502, 'upstream_unavailable', {
            logDetail: error?.logDetail ?? error?.message,
            cause: error,
        });
    }
    if (isOptedOutHistory(history)) playerError(403, 'opted_out');

    const profile = profiles[0];
    const player = profile
        ? candidateFromSteam(profile)
        : {
            accountId: id,
            personaName: id,
            avatarUrl: `/avatar/steam/${id}`,
            profileUrl: null,
            matchesPlayedLast30d: 0,
        };

    // Download-only `_replays` stubs are listed, but they are not "already in Matches"
    // for From player: producers can still select and extract them.
    const present = extractedMatchIds(app.listMatches?.() ?? []);

    // Cap how many recent matches we probe so the dialog stays responsive.
    const recent = history.slice(0, 40);
    try {
        const probed = await mapPool(recent, deps.concurrency ?? PREVIEW_CONCURRENCY, async (row) => {
            const matchId = String(row.match_id);
            const alreadyPresent = present.has(matchId);
            const probe = alreadyPresent
                ? { demoUrl: null, headStatus: null, contentLength: null, alreadyPresent: true }
                : { ...(await probeReplay(api, matchId, { ...deps, deadline })), alreadyPresent: false };
            const classified = classifyReplayStatus(probe);
            return {
                matchId,
                startTime: row.start_time ?? null,
                heroId: row.hero_id ?? null,
                heroName: heroNameFor(row.hero_id),
                gameMode: row.game_mode ?? null,
                gameModeLabel: gameModeLabel(row.game_mode),
                result: Number(row.player_match_outcome) === 1 ? 'Win'
                    : Number(row.player_match_outcome) === 2 ? 'Loss' : '—',
                durationSeconds: row.match_duration_s ?? null,
                status: classified.status,
                statusLabel: classified.label,
                size: classified.size,
            };
        });

        const preselected = preselectAvailableNormal(probed);

        return {
            player,
            importTag: importAttributionTag(player.personaName, player.accountId),
            matches: probed,
            preselected,
            estimatedBytes: probed
                .filter((match) => preselected.includes(match.matchId))
                .reduce((sum, match) => sum + (match.size ?? 0), 0),
        };
    } catch (error) {
        if (error?.status === 429 || error?.code === 'rate_limited') {
            playerError(429, 'rate_limited', {
                retryAfterSeconds: error.retryAfterSeconds,
                logDetail: error.logDetail ?? error.message,
                cause: error,
            });
        }
        throw error;
    }
}

/**
 * Apply import tag + note to every extracted folder that shares this match ID.
 * Download-only stubs (no meta.json) are counted in `missingMeta`, not as updates.
 */
export function applyPlayerAttribution(app, matchId, player) {
    const context = normalizePlayer(player);
    if (!context) return { updated: 0, missingMeta: 0 };
    const id = String(publicMatchId(matchId));
    const tag = importAttributionTag(context.personaName, context.accountId);
    let updated = 0;
    let missingMeta = 0;
    for (const row of app.listMatches?.() ?? []) {
        if (String(publicMatchId(row.id)) !== id) continue;
        const dir = row.dir ?? path.join(app.args.data, row.folder);
        const meta = readMatchMeta(dir);
        if (!meta) {
            missingMeta += 1;
            continue;
        }
        const annotations = annotationsFromMeta(meta);
        const patch = importAttributionPatch(annotations, context);
        if (!patch) continue;
        updateMatchAnnotations(dir, patch);
        updated += 1;
    }
    return { updated, missingMeta, tag };
}

/**
 * Cache a Steam avatar under data/_steam-avatars/<accountId>.jpg and return bytes.
 * Avatars are served same-origin so the SPA CSP does not need steamstatic hosts.
 */
export async function steamAvatarBytes(app, accountId, deps = {}) {
    const api = deps.api ?? deadlockApi;
    const id = String(accountId ?? '').trim();
    if (!/^\d{1,12}$/.test(id)) return null;
    const dir = path.join(app.args.data, '_steam-avatars');
    const file = path.join(dir, `${id}.jpg`);
    if (existsSync(file)) return readFileSync(file);

    const profiles = await api.steamProfiles([id]);
    const url = profiles[0]?.avatarmedium || profiles[0]?.avatar || profiles[0]?.avatarfull;
    if (!url) return null;
    const run = deps.fetch ?? ((...args) => api.fetchImpl(...args));
    const response = await run(url, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, bytes);
    return bytes;
}

export { importAttributionTag, normalizePlayer };
