// Cached recording-coverage metadata for stored broadcast/archive matches.
// Attached as `coverage` on match list rows and GET /api/matches/:folder.
// Omitted for live sessions, demos, and matches upgraded via replace-with-replay (`replacedFrom`).
import { closeSync, existsSync, openSync, readSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { zstdDecompressSync } from 'node:zlib';
import { archiveFragments, archiveGaps, eventLogFile, readExtractIndex } from '@patrons-box/core';
import { invalidationListeners } from './modules/cache.js';

/** Fragments are ~3 s; this many past signup ≈ the 60 s late-start clock threshold. */
const LATE_START_FRAGMENTS = 20;
/** Match clock (seconds) past which a recording without fragments counts as late-start. */
const LATE_START_CLOCK_S = 60;
/** Bytes to read from the head of events.jsonl / extract streams when hunting for the first clock. */
const HEAD_CHUNK = 64 * 1024;

/** Meta / extract states that mean the recording did not finish cleanly. `ended` alone is not. */
const ENDED_EARLY_STATES = new Set(['closed', 'error', 'streaming', 'waiting', 'starting']);
const ENDED_EARLY_EXTRACT = new Set(['partial', 'recording']);

/** @typedef {'late-start' | 'gaps' | 'ended-early'} CoverageReason */
/**
 * @typedef {{
 *   partial: boolean,
 *   reasons: CoverageReason[],
 *   recordedFromClock: number | null,
 *   recordedToClock: number | null,
 *   gapCount: number,
 * }} MatchCoverage
 */

/** @type {Map<string, { key: string, coverage: MatchCoverage | undefined, scans: number }>} */
const cache = new Map();

const mtime = (file) => statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;

/** Fingerprint the inputs that affect coverage so periodic match-list polls skip rescans. */
function cacheKey(dir) {
    const fragments = archiveFragments(dir);
    return [
        mtime(path.join(dir, 'meta.json')),
        mtime(path.join(dir, 'extract', 'index.json')),
        fragments ? mtime(fragments) : 0,
        mtime(eventLogFile(dir)),
        mtime(path.join(dir, 'recording', 'last_sync.json')),
    ].join('|');
}

/**
 * Whether this stored match should carry a `coverage` object.
 * Live recordings, demos, and replace-with-replay upgrades are never flagged.
 */
export function coverageApplies(meta, { live = false } = {}) {
    if (live || !meta) return false;
    if (meta.replacedFrom) return false;
    return meta.kind === 'broadcast' || meta.kind === 'archive';
}

/**
 * Earliest non-null `clock` from events.jsonl (or a standard extract stream).
 * Reads only the head of the file — never the whole events.jsonl.
 * @param {string} dir match folder
 * @returns {number | null}
 */
export function earliestRecordedClock(dir) {
    const events = eventLogFile(dir);
    if (existsSync(events)) {
        const clock = firstClockInFile(events, false);
        if (clock != null) return clock;
    }
    const standard = path.join(dir, 'extract', 'standard');
    if (!existsSync(standard)) return null;
    const files = readdirSync(standard)
        .filter((name) => name.endsWith('.jsonl') || name.endsWith('.jsonl.zst'))
        .sort();
    for (const name of files) {
        const clock = firstClockInFile(path.join(standard, name), name.endsWith('.zst'));
        if (clock != null) return clock;
    }
    return null;
}

/** Parse JSONL text for the first record with a numeric `clock`. */
function firstClockInText(text) {
    for (const line of text.split(/\r?\n/)) {
        if (!line) continue;
        try {
            const record = JSON.parse(line);
            if (typeof record?.clock === 'number' && Number.isFinite(record.clock)) return record.clock;
        } catch { /* skip malformed lines */ }
    }
    return null;
}

/**
 * Read the head of a JSONL file (optionally zstd) until the first clock, or the head is exhausted.
 * Stops after the first complete line that yields a clock — never loads the whole events.jsonl.
 */
function firstClockInFile(file, zstd) {
    if (zstd) {
        // Only when events.jsonl is missing. Decompress the stream file and stop at the first clock line.
        try {
            return firstClockInText(zstdDecompressSync(readFileSync(file)).toString('utf8'));
        } catch {
            return null;
        }
    }
    const fd = openSync(file, 'r');
    try {
        let leftover = '';
        const buf = Buffer.alloc(HEAD_CHUNK);
        for (;;) {
            const n = readSync(fd, buf, 0, buf.length, null);
            if (n === 0) {
                return firstClockInText(leftover);
            }
            leftover += buf.toString('utf8', 0, n);
            let idx;
            while ((idx = leftover.indexOf('\n')) >= 0) {
                const line = leftover.slice(0, idx);
                leftover = leftover.slice(idx + 1);
                const clock = firstClockInText(line);
                if (clock != null) return clock;
            }
            // Cap how far we scan a huge file with no usable clocks.
            if (leftover.length > HEAD_CHUNK * 4) return null;
        }
    } finally {
        closeSync(fd);
    }
}

function readJson(file) {
    try {
        return JSON.parse(readFileSync(file, 'utf8'));
    } catch {
        return null;
    }
}

/** Earliest gameplay fragment number among archived full/delta files, or null when none.
 *  Ignores `*_start.bin` (Valve signup/header; always fragment 0) so late-start detection
 *  is not masked by a present start file. */
function earliestFragmentNumber(fragmentsDir) {
    let earliest = null;
    for (const name of readdirSync(fragmentsDir)) {
        const match = /^(\d+)_(?:full|delta)\.bin$/.exec(name);
        if (!match) continue;
        const n = Number(match[1]);
        if (earliest == null || n < earliest) earliest = n;
    }
    return earliest;
}

/**
 * Resolve gaps from extract/index.json when present; older broadcasts fall back to archiveGaps().
 * @returns {{ gaps: { from: number, to: number | null }[], fromIndex: boolean }}
 */
export function resolveGaps(dir, index = readExtractIndex(dir)) {
    if (index && Object.prototype.hasOwnProperty.call(index, 'gaps')) {
        const gaps = Array.isArray(index.gaps) ? index.gaps : [];
        return { gaps, fromIndex: true };
    }
    const fragments = archiveFragments(dir);
    return { gaps: fragments ? archiveGaps(fragments) : [], fromIndex: false };
}

/**
 * Compute coverage for a stored broadcast/archive match. Returns `undefined` when it does not apply.
 * @param {string} dir
 * @param {object} meta
 * @param {{ live?: boolean, recordedFromClock?: number | null }} [options]
 * @returns {MatchCoverage | undefined}
 */
export function computeMatchCoverage(dir, meta, { live = false, recordedFromClock } = {}) {
    if (!coverageApplies(meta, { live })) return undefined;

    /** @type {CoverageReason[]} */
    const reasons = [];
    const index = readExtractIndex(dir);
    const { gaps } = resolveGaps(dir, index);
    const gapCount = gaps.length;
    if (gapCount > 0) reasons.push('gaps');

    const fromClock = recordedFromClock !== undefined ? recordedFromClock : earliestRecordedClock(dir);
    const fragments = archiveFragments(dir);
    let lateStart = false;
    if (fragments) {
        const earliest = earliestFragmentNumber(fragments);
        const sync = readJson(path.join(dir, 'recording', 'last_sync.json'));
        const start = Number.isFinite(sync?.signup_fragment) ? sync.signup_fragment : 1;
        if (earliest != null && earliest > start + LATE_START_FRAGMENTS) lateStart = true;
    }
    // Independent of fragment presence: a late first clock also means late-start.
    if (fromClock != null && fromClock > LATE_START_CLOCK_S) lateStart = true;
    if (lateStart) reasons.push('late-start');

    if (ENDED_EARLY_STATES.has(meta.state) || ENDED_EARLY_EXTRACT.has(index?.status)) {
        reasons.push('ended-early');
    }

    return {
        partial: reasons.length > 0,
        reasons,
        recordedFromClock: fromClock ?? null,
        recordedToClock: meta.matchClock ?? null,
        gapCount,
    };
}

/**
 * Cached coverage for a match folder. Hits skip events.jsonl / fragments rescans when mtimes are unchanged.
 * @param {string} dir
 * @param {object} meta
 * @param {{ live?: boolean }} [options]
 * @returns {MatchCoverage | undefined}
 */
export function matchCoverage(dir, meta, { live = false } = {}) {
    if (!coverageApplies(meta, { live })) return undefined;
    const key = cacheKey(dir);
    const hit = cache.get(dir);
    if (hit && hit.key === key) return hit.coverage;
    const coverage = computeMatchCoverage(dir, meta, { live });
    cache.set(dir, { key, coverage, scans: (hit?.scans ?? 0) + 1 });
    return coverage;
}

/** How many times `dir` has been fully scanned (cache misses). Test helper. */
export function coverageScanCount(dir) {
    return cache.get(dir)?.scans ?? 0;
}

/** Drop cached coverage for one folder, or every folder when omitted. */
export function invalidateMatchCoverage(folder) {
    if (folder == null) {
        cache.clear();
        return;
    }
    cache.delete(folder);
    for (const key of [...cache.keys()]) {
        if (key === folder || key.endsWith(`/${folder}`) || key.endsWith(`\\${folder}`)) cache.delete(key);
    }
}

/** Test helper: how many folders are currently cached. */
export function coverageCacheSize() {
    return cache.size;
}

invalidationListeners.add(({ folder, dataDir } = {}) => {
    if (!folder) {
        invalidateMatchCoverage();
        return;
    }
    invalidateMatchCoverage(folder);
    if (dataDir) invalidateMatchCoverage(path.join(dataDir, folder));
});
