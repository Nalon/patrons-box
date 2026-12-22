// Mtime-keyed, memory-bounded LRU caches for analytics library reads.
// Invalidates automatically when underlying files change (mtime/size fingerprint).
import { existsSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { zstdDecompress as zstdDecompressCb, zstdDecompressSync } from 'node:zlib';
import { extractDir, requestedRows } from '@patrons-box/core';

const zstdDecompress = promisify(zstdDecompressCb);

/** Schema version for on-disk match summary caches. Bump when the summary shape changes. */
export const SUMMARY_CACHE_VERSION = 1;
export const SUMMARY_CACHE_FILE = '.summary-cache.json';

const DEFAULT_MAX_ENTRIES = 64;
const DEFAULT_MAX_BYTES = 96 * 1024 * 1024; // 96 MiB soft budget for parsed payloads
const STORED_WORLD_MAX_ENTRIES = 48; // one per match and module

function estimateBytes(value) {
    if (value == null) return 64;
    if (typeof value === 'string') return value.length * 2 + 48;
    if (Buffer.isBuffer(value)) return value.length + 48;
    if (Array.isArray(value)) {
        let total = 48;
        for (const entry of value) total += estimateBytes(entry);
        return total;
    }
    if (typeof value === 'object') {
        // ModuleWorld and other heavy objects: use an explicit estimate when provided.
        if (typeof value.__cacheBytes === 'number') return value.__cacheBytes;
        try {
            return JSON.stringify(value).length * 2 + 96;
        } catch {
            return 256 * 1024;
        }
    }
    return 64;
}

/**
 * Memory-bounded LRU. Keys are opaque strings; callers embed mtime/size fingerprints
 * in the key (or pass `fingerprint` and call `get(key, fingerprint)`).
 */
export class LruCache {
    constructor({ maxEntries = DEFAULT_MAX_ENTRIES, maxBytes = DEFAULT_MAX_BYTES } = {}) {
        this.maxEntries = Math.max(1, maxEntries);
        this.maxBytes = Math.max(1024, maxBytes);
        this.map = new Map(); // key -> { value, bytes, fingerprint }
        this.bytes = 0;
    }

    get size() { return this.map.size; }

    get(key, fingerprint) {
        const entry = this.map.get(key);
        if (!entry) return undefined;
        if (fingerprint != null && entry.fingerprint !== fingerprint) {
            this.delete(key);
            return undefined;
        }
        // Refresh LRU order.
        this.map.delete(key);
        this.map.set(key, entry);
        return entry.value;
    }

    set(key, value, { fingerprint = null, bytes } = {}) {
        const size = bytes ?? estimateBytes(value);
        const previous = this.map.get(key);
        if (previous) {
            this.bytes -= previous.bytes;
            this.map.delete(key);
        }
        this.map.set(key, { value, bytes: size, fingerprint });
        this.bytes += size;
        this.#evict();
        return value;
    }

    delete(key) {
        const entry = this.map.get(key);
        if (!entry) return false;
        this.map.delete(key);
        this.bytes -= entry.bytes;
        return true;
    }

    clear() {
        this.map.clear();
        this.bytes = 0;
    }

    /** Delete every entry whose key starts with `prefix`. */
    deletePrefix(prefix) {
        let cleared = 0;
        for (const key of [...this.map.keys()]) {
            if (key.startsWith(prefix)) {
                this.delete(key);
                cleared++;
            }
        }
        return cleared;
    }

    /** Delete entries whose key contains `needle`. */
    deleteContaining(needle) {
        let cleared = 0;
        for (const key of [...this.map.keys()]) {
            if (key.includes(needle)) {
                this.delete(key);
                cleared++;
            }
        }
        return cleared;
    }

    #evict() {
        while (this.map.size > this.maxEntries || this.bytes > this.maxBytes) {
            const oldest = this.map.keys().next().value;
            if (oldest === undefined) break;
            // Keep at least one entry so a single oversized value does not thrash forever.
            if (this.map.size === 1 && this.bytes > this.maxBytes) break;
            this.delete(oldest);
        }
    }
}

/** File fingerprint used in cache keys (mtime + size). Missing files → "0:0". */
export async function fileFingerprint(file) {
    try {
        const info = await stat(file);
        return `${info.mtimeMs}:${info.size}`;
    } catch {
        return '0:0';
    }
}

export function fileFingerprintSync(file) {
    const info = statSync(file, { throwIfNoEntry: false });
    return info ? `${info.mtimeMs}:${info.size}` : '0:0';
}

// Stringifying every parsed row again just to estimate its size costs as much as parsing it: use the text's length.
const textBytes = new WeakMap();
function parseRows(buffer) {
    const text = buffer.toString('utf8').trimEnd();
    const rows = text ? text.split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
    textBytes.set(rows, text.length * 2 + 48);
    return rows;
}

export async function readJsonlZst(file) {
    try {
        const compressed = await readFile(file);
        return parseRows(await zstdDecompress(compressed));
    } catch (error) {
        if (error?.code === 'ENOENT') return [];
        throw error;
    }
}

export function readJsonlZstFileSync(file) {
    try {
        if (!existsSync(file)) return [];
        return parseRows(zstdDecompressSync(readFileSync(file)));
    } catch (error) {
        if (error?.code === 'ENOENT') return [];
        throw error;
    }
}

/** Shared process-wide caches for the analytics library and StoredWorlds. */
export const streamCache = new LruCache({ maxEntries: 48, maxBytes: 80 * 1024 * 1024 });
export const summaryMemoryCache = new LruCache({ maxEntries: 128, maxBytes: 16 * 1024 * 1024 });
export const storedWorldCache = new LruCache({ maxEntries: STORED_WORLD_MAX_ENTRIES, maxBytes: 256 * 1024 * 1024 });

export function standardStreamPath(matchDir, name) {
    return path.join(extractDir(matchDir), 'standard', `${name}.jsonl.zst`);
}

export function summaryCachePath(matchDir) {
    return path.join(matchDir, SUMMARY_CACHE_FILE);
}

/** Build a fingerprint covering meta + players extract (drives roster/summary). */
export async function summarySourceKey(matchDir) {
    const meta = path.join(matchDir, 'meta.json');
    const players = standardStreamPath(matchDir, 'players');
    const index = path.join(extractDir(matchDir), 'index.json');
    return [
        `v${SUMMARY_CACHE_VERSION}`,
        await fileFingerprint(meta),
        await fileFingerprint(players),
        await fileFingerprint(index),
    ].join('|');
}

export function summarySourceKeySync(matchDir) {
    const meta = path.join(matchDir, 'meta.json');
    const players = standardStreamPath(matchDir, 'players');
    const index = path.join(extractDir(matchDir), 'index.json');
    return [
        `v${SUMMARY_CACHE_VERSION}`,
        fileFingerprintSync(meta),
        fileFingerprintSync(players),
        fileFingerprintSync(index),
    ].join('|');
}

/**
 * Read a standard extract stream with mtime-keyed LRU caching.
 * @param {string} matchDir
 * @param {string} name
 * @param {{ forceRefresh?: boolean }} [opts]
 */
export async function readStandardCached(matchDir, name, { forceRefresh = false } = {}) {
    const file = standardStreamPath(matchDir, name);
    const fingerprint = await fileFingerprint(file);
    const key = `std:${matchDir}:${name}`;
    if (!forceRefresh) {
        const hit = streamCache.get(key, fingerprint);
        if (hit !== undefined) return hit;
    } else {
        streamCache.delete(key);
    }
    const rows = await readJsonlZst(file);
    streamCache.set(key, rows, { fingerprint, bytes: textBytes.get(rows) });
    return rows;
}

export function readStandardCachedSync(matchDir, name, { forceRefresh = false } = {}) {
    const file = standardStreamPath(matchDir, name);
    const fingerprint = fileFingerprintSync(file);
    const key = `std:${matchDir}:${name}`;
    if (!forceRefresh) {
        const hit = streamCache.get(key, fingerprint);
        if (hit !== undefined) return hit;
    } else {
        streamCache.delete(key);
    }
    const rows = readJsonlZstFileSync(file);
    streamCache.set(key, rows, { fingerprint, bytes: textBytes.get(rows) });
    return rows;
}

/**
 * Cache fully-parsed requested-stream records (for historyFor fast path).
 * Keyed by the .jsonl.zst + seek.json fingerprints.
 */
export async function readRequestedRecordsCached(matchDir, hash, openReader, { forceRefresh = false } = {}) {
    const dataFile = path.join(extractDir(matchDir), 'requested', `${hash}.jsonl.zst`);
    const seekFile = path.join(extractDir(matchDir), 'requested', `${hash}.seek.json`);
    const fingerprint = `${await fileFingerprint(dataFile)}|${await fileFingerprint(seekFile)}`;
    const key = `req:${matchDir}:${hash}`;
    if (!forceRefresh) {
        const hit = streamCache.get(key, fingerprint);
        if (hit !== undefined) return hit;
    } else {
        streamCache.delete(key);
    }
    const reader = openReader(hash);
    if (!reader) {
        streamCache.set(key, [], { fingerprint });
        return [];
    }
    const rows = [];
    for (const { record } of requestedRows(reader, { reverse: false })) rows.push(record);
    streamCache.set(key, rows, { fingerprint });
    return rows;
}

export function writeDiskSummaryCache(matchDir, sourceKey, payload) {
    const file = summaryCachePath(matchDir);
    writeFileSync(file, `${JSON.stringify({ version: SUMMARY_CACHE_VERSION, key: sourceKey, payload })}\n`);
}

export function readDiskSummaryCache(matchDir, sourceKey) {
    const file = summaryCachePath(matchDir);
    try {
        const raw = JSON.parse(readFileSync(file, 'utf8'));
        if (raw?.version !== SUMMARY_CACHE_VERSION || raw.key !== sourceKey) return null;
        return raw.payload ?? null;
    } catch {
        return null;
    }
}

export function deleteDiskSummaryCache(matchDir) {
    const file = summaryCachePath(matchDir);
    try {
        unlinkSync(file);
        return true;
    } catch (error) {
        if (error?.code === 'ENOENT') return false;
        throw error;
    }
}

/** Drop what this thread holds in memory for one match, or for all. Returns the number of entries dropped. */
export function clearMemoryCaches({ dataDir, folder } = {}) {
    const caches = [streamCache, summaryMemoryCache, storedWorldCache];
    if (!folder) {
        const count = caches.reduce((total, cache) => total + cache.size, 0);
        for (const cache of caches) cache.clear();
        return count;
    }
    const matchDir = dataDir ? path.join(dataDir, folder) : folder;
    return caches.reduce((total, cache) => total + cache.deleteContaining(matchDir) + (matchDir !== folder ? cache.deleteContaining(`:${folder}:`) : 0), 0);
}

/** Called with the same arguments as `invalidateCaches`, so copies of these caches in worker threads follow. */
export const invalidationListeners = new Set();

/**
 * Invalidate memory caches (and optionally on-disk summary caches) for one match or all.
 * @returns {{ memory: number, disk: number }}
 */
export function invalidateCaches({ dataDir, folder } = {}) {
    let memory;
    let disk = 0;
    for (const listener of invalidationListeners) listener({ dataDir, folder });
    if (folder) {
        const matchDir = dataDir ? path.join(dataDir, folder) : folder;
        memory = clearMemoryCaches({ dataDir, folder });
        if (existsSync(matchDir) && deleteDiskSummaryCache(matchDir)) disk++;
        return { memory, disk };
    }

    memory = clearMemoryCaches();

    if (dataDir && existsSync(dataDir)) {
        for (const entry of readdirSync(dataDir, { withFileTypes: true })) {
            if (!entry.isDirectory() || entry.name.startsWith('_')) continue;
            if (deleteDiskSummaryCache(path.join(dataDir, entry.name))) disk++;
        }
    }
    return { memory, disk };
}
