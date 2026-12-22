// Filter stored matches by operator annotations and roster
// (tag / tags / series / opponent / player).
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { zstdDecompressSync } from 'node:zlib';
import { extractDir } from './match-layout.js';

const normalize = (value) => String(value ?? '').trim().toLowerCase();

/** Merge sparse player / player_stats rows into one snapshot per slot. */
function accumulateRoster(records) {
    const byPlayer = new Map();
    for (const record of records) {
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

function decompressJsonl(file) {
    if (!existsSync(file)) return [];
    const text = zstdDecompressSync(readFileSync(file)).toString('utf8').trimEnd();
    if (!text) return [];
    return text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

/** Load the final roster snapshot from a match's standard players extract (empty when missing). */
function loadMatchRoster(matchDir) {
    const file = path.join(extractDir(matchDir), 'standard', 'players.jsonl.zst');
    return accumulateRoster(decompressJsonl(file));
}

function normalizeFilterTags(filter) {
    const raw = [];
    if (filter?.tag != null) raw.push(filter.tag);
    if (filter?.tags != null) {
        if (Array.isArray(filter.tags)) raw.push(...filter.tags);
        else raw.push(...String(filter.tags).split(','));
    }
    return [...new Set(raw.map((tag) => String(tag).trim().toLowerCase()).filter(Boolean))];
}

function annotationMatches(annotations, filter) {
    const wantTags = normalizeFilterTags(filter);
    if (wantTags.length) {
        const have = new Set(annotations.tags.map((tag) => tag.toLowerCase()));
        if (!wantTags.every((tag) => have.has(tag))) return false;
    }
    if (filter?.series != null && String(filter.series).trim() !== '') {
        const want = String(filter.series).trim().toLowerCase();
        if (normalize(annotations.series) !== want) return false;
    }
    if (filter?.opponent != null && String(filter.opponent).trim() !== '') {
        const want = String(filter.opponent).trim().toLowerCase();
        if (normalize(annotations.opponent) !== want) return false;
    }
    return true;
}

/** Account id or full name first, then controller slot for a number, else a name fragment only one player has. */
function rosterHasPlayer(roster, query) {
    const wanted = normalize(query);
    if (!wanted) return false;
    if (roster.some((player) => normalize(player.accountId) === wanted || normalize(player.name) === wanted)) return true;
    if (/^\d+$/.test(wanted)) return roster.some((player) => player.player === Number(wanted));
    return roster.filter((player) => normalize(player.name).includes(wanted)).length === 1;
}

/**
 * Filter an already-loaded list of stored matches.
 *
 * Filter (all optional, AND-combined):
 * - `tag` / `tags` — match must include every listed tag (case-insensitive)
 * - `series` — exact series label (case-insensitive)
 * - `opponent` — exact opponent label (case-insensitive)
 * - `player` — roster contains this player (account id, name, or controller slot)
 */
export function filterStoredMatches(matches, filter = {}, { dataDir = null } = {}) {
    return matches.filter((match) => {
        if (!annotationMatches(match, filter)) return false;
        if (filter?.player == null) return true;
        const dir = match.dir ?? (dataDir ? path.join(dataDir, match.folder) : null);
        if (!dir) return false;
        return rosterHasPlayer(loadMatchRoster(dir), filter.player);
    });
}
