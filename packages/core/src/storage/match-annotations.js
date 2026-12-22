// Operator metadata on a stored match's meta.json: tags, series, opponent, notes.
// Backwards-compatible: older meta.json files without these fields read as defaults.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { writeJson } from './standard-store.js';

const META_FILE = 'meta.json';

function readJson(file) {
    try {
        return JSON.parse(readFileSync(file, 'utf8'));
    } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    }
}

function metaPath(matchDir) {
    return path.join(matchDir, META_FILE);
}

/** Trim; empty / non-string → null. */
export function normalizeOptionalString(value) {
    if (value == null) return null;
    if (typeof value !== 'string') {
        const text = String(value).trim();
        return text === '' ? null : text;
    }
    const text = value.trim();
    return text === '' ? null : text;
}

/**
 * Normalize a tag list: trim, drop empties, dedupe (first occurrence wins, case-sensitive).
 * Accepts an array, a comma-separated string, or null/undefined.
 */
export function normalizeTags(value) {
    const raw = value == null ? []
        : Array.isArray(value) ? value
            : String(value).split(',');
    const seen = new Set();
    const out = [];
    for (const entry of raw) {
        const tag = typeof entry === 'string' ? entry.trim() : String(entry ?? '').trim();
        if (!tag || seen.has(tag)) continue;
        seen.add(tag);
        out.push(tag);
    }
    return out;
}

/** Annotation fields with defaults for legacy meta.json. */
export function annotationsFromMeta(meta) {
    return {
        tags: normalizeTags(meta?.tags),
        series: normalizeOptionalString(meta?.series ?? null),
        opponent: normalizeOptionalString(meta?.opponent ?? null),
        notes: normalizeOptionalString(meta?.notes ?? null),
    };
}

/** Read operator annotations from a match folder's meta.json. */
export function readMatchAnnotations(matchDir) {
    const meta = readJson(metaPath(matchDir));
    if (!meta) {
        throw new Error(`No meta.json in ${matchDir}`);
    }
    return annotationsFromMeta(meta);
}

/**
 * Read the full meta.json object, applying annotation defaults without writing.
 * Returns null when the file is missing.
 */
export function readMatchMeta(matchDir) {
    const meta = readJson(metaPath(matchDir));
    if (!meta) return null;
    const annotations = annotationsFromMeta(meta);
    return { ...meta, ...annotations };
}

/**
 * Patch operator annotations on meta.json.
 *
 * Patch fields:
 * - `tags` — replace the whole tag list
 * - `addTags` — append (normalized / deduped)
 * - `removeTags` — remove (case-insensitive match)
 * - `series` / `opponent` / `notes` — set; pass `null` or `''` to clear
 * - `clearSeries` / `clearOpponent` / `clearNotes` — clear when true
 *
 * Preserves every other meta.json field. Writes atomically via writeJson.
 */
export function updateMatchAnnotations(matchDir, patch = {}) {
    const file = metaPath(matchDir);
    if (!existsSync(file)) throw new Error(`No meta.json in ${matchDir}`);
    const meta = readJson(file);
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
        throw new Error(`Invalid meta.json in ${matchDir}`);
    }

    let tags = normalizeTags(meta.tags);
    if (Object.hasOwn(patch, 'tags') && patch.tags != null) {
        tags = normalizeTags(patch.tags);
    }
    if (patch.addTags != null) {
        tags = normalizeTags([...tags, ...normalizeTags(patch.addTags)]);
    }
    if (patch.removeTags != null) {
        const remove = new Set(normalizeTags(patch.removeTags).map((tag) => tag.toLowerCase()));
        tags = tags.filter((tag) => !remove.has(tag.toLowerCase()));
    }
    meta.tags = tags;

    if (patch.clearSeries === true || (Object.hasOwn(patch, 'series') && normalizeOptionalString(patch.series) == null)) {
        meta.series = null;
    } else if (Object.hasOwn(patch, 'series')) {
        meta.series = normalizeOptionalString(patch.series);
    }

    if (patch.clearOpponent === true || (Object.hasOwn(patch, 'opponent') && normalizeOptionalString(patch.opponent) == null)) {
        meta.opponent = null;
    } else if (Object.hasOwn(patch, 'opponent')) {
        meta.opponent = normalizeOptionalString(patch.opponent);
    }

    if (patch.clearNotes === true || (Object.hasOwn(patch, 'notes') && normalizeOptionalString(patch.notes) == null)) {
        meta.notes = null;
    } else if (Object.hasOwn(patch, 'notes')) {
        meta.notes = normalizeOptionalString(patch.notes);
    }

    writeJson(file, meta);
    return annotationsFromMeta(meta);
}
