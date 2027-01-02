// Read-only multi-match helpers for reports (`inspection` pages).
// Never touches the live broadcast session. Does not write under packages/core/src/storage/.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
    annotationsFromMeta,
    extractDir,
    filterStoredMatches,
    MatchClock,
    moduleFile,
    openRequested,
    standardItems,
} from '@patrons-box/core';
import { isComms } from '@patrons-box/core/catalogue';
import {
    invalidateCaches,
    readRequestedRecordsCached,
    readDiskSummaryCache,
    readStandardCached,
    summaryMemoryCache,
    summarySourceKey,
    writeDiskSummaryCache,
} from './cache.js';
import { storedPool } from './stored.js';
import { publicMatchId } from './world.js';

const HISTORY_DEFAULT = 250;
const HISTORY_MAX = 2000;

export function encodeHistoryCursor(index) {
    return Buffer.from(JSON.stringify({ i: index })).toString('base64url');
}

export function decodeHistoryCursor(cursor) {
    if (cursor == null || cursor === '') return 0;
    try {
        const { i } = JSON.parse(Buffer.from(String(cursor), 'base64url').toString('utf8'));
        return Number.isInteger(i) && i >= 0 ? i : 0;
    } catch {
        return 0;
    }
}

/** Accumulate player snapshots from standard players records (oldest → newest). */
export async function rosterFromDir(dir, { forceRefresh = false } = {}) {
    const byPlayer = new Map();
    for (const record of await readStandardCached(dir, 'players', { forceRefresh })) {
        if (record.player == null) continue;
        const current = byPlayer.get(record.player) ?? { player: record.player };
        Object.assign(current, record);
        delete current.type;
        delete current.tick;
        delete current.clock;
        byPlayer.set(record.player, current);
    }
    return [...byPlayer.values()].sort((a, b) => a.player - b.player);
}

function teamMatches(entry, query) {
    const text = String(query).trim();
    if (!text) return false;
    if (/^[23]$/.test(text)) {
        const side = Number(text);
        const names = entry.teamNames ?? {};
        if (names[side] || names[String(side)]) return true;
        return (entry.roster ?? []).some((player) => player.team === side);
    }
    const needle = text.toLowerCase();
    return Object.values(entry.teamNames ?? {}).some((name) => String(name).toLowerCase().includes(needle));
}

async function readDiskMeta(dir, fallback = {}) {
    try {
        return { ...fallback, ...JSON.parse(await readFile(path.join(dir, 'meta.json'), 'utf8')) };
    } catch {
        return fallback;
    }
}

/**
 * List stored matches for the library API (newest first).
 * Annotation / player filters go through @patrons-box/core `filterStoredMatches`.
 * Team filter stays local (not in core).
 */
export async function listLibraryMatches(app, filter = {}, { forceRefresh = false } = {}) {
    if (forceRefresh) invalidateCaches({ dataDir: app.args.data });

    const team = filter.team != null && filter.team !== '' ? String(filter.team) : null;

    const candidates = [];
    for (const row of app.listMatches()) {
        // Skip unread downloads. The active session folder is allowed: library reads hit disk /
        // StoredWorlds only, never session.modules.
        if (row.state === 'downloaded') continue;
        const match = app.getMatch(row.folder);
        if (!match) continue;
        // Merge disk meta over the session copy so optional library fields (tags/series/opponent)
        // written to meta.json apply even while the folder is the active session.
        const disk = await readDiskMeta(match.dir, {});
        const merged = { ...(match.meta ?? row), ...disk };
        const annotations = annotationsFromMeta(merged);
        const roster = (team || filter.player) ? await cachedRoster(app, row.folder) : null;
        if (team && !teamMatches({ teamNames: match.teamNames ?? merged.teamNames, roster: roster ?? [] }, team)) {
            continue;
        }
        candidates.push({
            folder: match.folder,
            dir: match.dir,
            id: publicMatchId(match.id),
            state: merged.state ?? row.state ?? null,
            kind: merged.kind ?? row.kind ?? null,
            teamNames: match.teamNames ?? merged.teamNames ?? {},
            startedAt: merged.startedAt ?? row.startedAt ?? null,
            matchClock: merged.matchClock ?? row.matchClock ?? null,
            // Same coverage / result metadata `/api/matches` attaches (partial-recording caveat, winner).
            coverage: row.coverage,
            winningTeam: merged.winningTeam ?? row.winningTeam ?? null,
            tags: annotations.tags,
            series: annotations.series,
            opponent: annotations.opponent,
            notes: annotations.notes,
        });
    }

    const filtered = filterStoredMatches(candidates, {
        tags: filter.tags,
        tag: filter.tag,
        series: filter.series,
        opponent: filter.opponent,
        player: filter.player,
    }, { dataDir: app.args.data });

    return filtered
        .map(({ dir, ...publicRow }) => {
            void dir;
            const row = { ...publicRow };
            if (!row.tags?.length) delete row.tags;
            if (row.series == null) delete row.series;
            if (row.opponent == null) delete row.opponent;
            if (row.notes == null) delete row.notes;
            if (row.coverage == null) delete row.coverage;
            if (row.winningTeam == null) delete row.winningTeam;
            return row;
        })
        .sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0));
}

/**
 * Roster names and hero IDs per stored match, for the producer UI's client-side match search.
 * Reads the cached match summary only; matches without one contribute empty lists.
 */
export async function matchSearchIndex(app) {
    const out = [];
    for (const row of app.listMatches()) {
        if (row.state === 'downloaded') continue;
        const match = app.getMatch(row.folder);
        if (!match) continue;
        let roster = [];
        try { roster = await cachedRoster(app, row.folder); } catch { /* no players stream yet */ }
        out.push({
            folder: match.folder,
            players: [...new Set(roster.map((player) => player.name).filter(Boolean).map(String))],
            heroes: [...new Set(roster.map((player) => player.hero).filter((hero) => hero != null && hero !== 0))],
        });
    }
    return out;
}

/** Roster from the match summary, which is saved on disk after the first read. */
async function cachedRoster(app, folder) {
    return (await matchSummary(app, folder))?.roster ?? [];
}

function buildSummaryPayload(match, meta, roster) {
    const annotations = annotationsFromMeta(meta);
    return {
        id: publicMatchId(match.id),
        folder: match.folder,
        meta: {
            id: meta.id ?? match.id,
            kind: meta.kind ?? null,
            state: meta.state ?? null,
            startedAt: meta.startedAt ?? null,
            matchClock: meta.matchClock ?? null,
            gameStart: meta.gameStart ?? null,
            teamNames: match.teamNames ?? meta.teamNames ?? {},
            tags: annotations.tags,
            series: annotations.series,
            opponent: annotations.opponent,
            notes: annotations.notes,
        },
        teamNames: match.teamNames ?? {},
        roster,
    };
}

export async function matchSummary(app, folder, { forceRefresh = false } = {}) {
    const match = app.getMatch(folder);
    if (!match || match.meta?.state === 'downloaded') return null;

    const sourceKey = await summarySourceKey(match.dir);
    const memKey = `sum:${match.dir}`;
    if (!forceRefresh) {
        const memoryHit = summaryMemoryCache.get(memKey, sourceKey);
        if (memoryHit !== undefined) return memoryHit;
        const diskHit = readDiskSummaryCache(match.dir, sourceKey);
        if (diskHit) {
            summaryMemoryCache.set(memKey, diskHit, { fingerprint: sourceKey });
            return diskHit;
        }
    } else {
        summaryMemoryCache.delete(memKey);
        invalidateCaches({ dataDir: app.args.data, folder: match.folder });
    }

    const diskMeta = await readDiskMeta(match.dir, match.meta ?? {});
    // The players stream takes a while to parse: read it in a worker thread.
    const roster = JSON.parse(await storedPool(app).run('library', 'roster', { dir: match.dir, forceRefresh }));
    const payload = buildSummaryPayload(match, diskMeta, roster);
    summaryMemoryCache.set(memKey, payload, { fingerprint: sourceKey });
    try {
        writeDiskSummaryCache(match.dir, sourceKey, payload);
    } catch {
        // Match folders may be read-only in some test setups; memory cache still helps.
    }
    return payload;
}

/** Whether a match has extracted records to replay: a folder is laid out with a pending index before any are written. */
async function hasExtract(dir) {
    try {
        return JSON.parse(await readFile(path.join(extractDir(dir), 'index.json'), 'utf8')).status !== 'pending';
    } catch {
        return false;
    }
}

/**
 * A module's state for one match: the one saved with it, or with `forceRefresh` the one its script works out now from
 * the stored records (same StoredWorlds path as single-match inspect). When nothing is saved yet but extracts exist,
 * fall back to that recompute so multi-match matches single-match. The saved file is never rewritten. The match open
 * in the app, and one without extracted records, always answer with the saved state.
 */
export async function stateForModule(app, moduleId, folder, { forceRefresh = false } = {}) {
    const match = app.getMatch(folder);
    if (!match || match.meta?.state === 'downloaded') return null;
    const file = moduleFile(match.dir, moduleId, 'state.json');
    const canRecompute = !match.live && await hasExtract(match.dir);
    if (canRecompute && (forceRefresh || !existsSync(file))) {
        return JSON.parse(await storedPool(app).run(moduleId, 'stateFor', { module: moduleId, match })).state;
    }
    if (!existsSync(file)) return null;
    try {
        return JSON.parse(await readFile(file, 'utf8'));
    } catch {
        return null;
    }
}

function clockFilter(rows, from, to) {
    if (from === -Infinity && to === Infinity) return [...(rows ?? [])];
    return (rows ?? []).filter((record) => record.clock != null && record.clock >= from && record.clock <= to);
}

function pageRecords(filtered, start, limit) {
    const pageRows = filtered.slice(start, start + limit);
    const next = start + pageRows.length;
    const truncated = next < filtered.length;
    return {
        records: pageRows,
        nextCursor: truncated ? encodeHistoryCursor(next) : null,
        truncated,
        offset: start,
        total: filtered.length,
    };
}

function matchInput(match) {
    return match.meta?.kind === 'demo' ? 'replay' : 'cdn';
}

function emptyPage(start) {
    return { records: [], nextCursor: null, truncated: false, offset: start, total: 0 };
}

/**
 * Cursor-paged history for one stored match. Oldest first within from/to.
 * `limit` defaults to 250 and caps at 2000; use `nextCursor` to continue past that page.
 *
 * Standard items and requested streams read directly from cached extract files (no ModuleWorld
 * Logic replay). Module-produced event items (`<module>.<event>`) still go through StoredWorlds.
 */
export async function historyForMatch(worldCache, page, match, item, range = {}) {
    const from = range.from != null && range.from !== '' ? Number(range.from) : -Infinity;
    const to = range.to != null && range.to !== '' ? Number(range.to) : Infinity;
    const limit = Math.min(HISTORY_MAX, Math.max(1, Math.trunc(Number(range.limit)) || HISTORY_DEFAULT));
    const start = decodeHistoryCursor(range.cursor);
    const forceRefresh = range.forceRefresh === true;
    if (Number.isNaN(from) || Number.isNaN(to)) return emptyPage(start);

    const manifest = page.module.manifest;
    const input = matchInput(match);
    if (!manifest.data.inputs.includes(input)) return emptyPage(start);

    // Module-produced events need Logic replay.
    const isModuleEvent = typeof item === 'string' && item.includes('.');
    const requested = page.module.requests.get(item);
    const isStandard = Object.hasOwn(standardItems, item);

    if (requested) {
        if (requested.comms && !page.module.commsApproved) {
            const error = new Error('item is not permitted');
            error.status = 403;
            throw error;
        }
        if (!requested.inputs.includes(input)) return emptyPage(start);
        const clock = MatchClock.from({ gameStart: match.meta.gameStart, anchors: match.meta.clockAnchors });
        const bounded = from !== -Infinity || to !== Infinity;
        if (bounded && !clock.known) return emptyPage(start);
        const fromTick = clock.known && from !== -Infinity ? clock.firstTick(from) ?? Infinity : -Infinity;
        const end = clock.known && to !== Infinity ? clock.lastTick(to) ?? -Infinity : Infinity;
        const openReader = (hash) => openRequested(extractDir(match.dir), hash);
        const records = await readRequestedRecordsCached(match.dir, requested.hash, openReader, { forceRefresh });
        const filtered = [];
        for (const record of records) {
            if (record.tick < fromTick || record.tick > end) continue;
            if ((from !== -Infinity || to !== Infinity) && (record.clock == null || record.clock < from || record.clock > to)) continue;
            filtered.push(record);
        }
        return pageRecords(filtered, start, limit);
    }

    if (isStandard) {
        if (isComms(item) && !page.module.commsApproved) {
            const error = new Error('item is not permitted');
            error.status = 403;
            throw error;
        }
        const rows = await readStandardCached(match.dir, item, { forceRefresh });
        return pageRecords(clockFilter(rows, from, to), start, limit);
    }

    if (!isModuleEvent) return emptyPage(start);

    // Fall back to StoredWorlds only when a module-produced event requires Logic replay.
    const world = worldCache.get(match, { forceRefresh, module: manifest.id });
    if (!manifest.data.inputs.includes(world.input) || world.logic.get(manifest.id)?.disabled) {
        return emptyPage(start);
    }
    if (world.restricted.has(item) && !page.module.commsApproved) {
        const error = new Error('item is not permitted');
        error.status = 403;
        throw error;
    }
    return pageRecords(clockFilter(world.history.get(item), from, to), start, limit);
}

export { invalidateCaches };
