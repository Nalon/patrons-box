import { randomUUID } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, mkdtempSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { zstdCompressSync, zstdDecompressSync } from 'node:zlib';
import { extractDir, makeMatchLayout } from './match-layout.js';
import { stringify, writeJson } from './standard-store.js';

const frameSize = 256 * 1024;
const keyPattern = /^[a-f0-9]{64}$/;
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const names = (hash) => [`${hash}.jsonl.zst`, `${hash}.seek.json`];

export class RequestedStore {
    constructor(match) {
        makeMatchLayout(match);
        this.dir = extractDir(match);
        this.items = new Map();
        this.opened = new Map();
        this.checked = new Set();
    }

    update(plan) {
        for (const [hash] of plan) {
            if (this.items.has(hash)) continue;
            this.stage ??= mkdtempSync(path.join(this.dir, '.requested-'));
            const file = path.join(this.stage, names(hash)[0]);
            writeFileSync(file, '');
            this.items.set(hash, { file, frames: [], records: 0, bytes: 0, rawBytes: 0, pending: 0, rows: [], minTick: Infinity, maxTick: -Infinity, ordered: true });
        }
    }

    write(hash, record) {
        if (this.closed) return;
        const item = this.items.get(hash);
        const row = stringify(record) + '\n';
        const bytes = Buffer.byteLength(row);
        item.rows.push(row);
        item.pending += bytes;
        item.rawBytes += bytes;
        item.ordered &&= record.tick >= item.maxTick;
        item.minTick = Math.min(item.minTick, record.tick);
        item.maxTick = Math.max(item.maxTick, record.tick);
        if (item.pending >= frameSize) this.flush(item);
    }

    flush(item) {
        if (!item.pending) return;
        const chunk = zstdCompressSync(item.rows.join(''));
        appendFileSync(item.file, chunk);
        item.frames.push({ offset: item.bytes, size: chunk.length, from: item.records, until: item.records + item.rows.length, minTick: item.minTick, maxTick: item.maxTick, ordered: item.ordered });
        item.bytes += chunk.length;
        item.records += item.rows.length;
        item.rows = [];
        item.pending = 0;
        item.minTick = Infinity;
        item.maxTick = -Infinity;
        item.ordered = true;
    }

    reader(hash) {
        if (this.closed) return this.published(hash);
        const item = this.items.get(hash);
        if (item) return item;
        return openRequested(this.dir, hash);
    }

    /** A published stream. A replay reads it for every event it plays, so keep it open until the file is replaced. */
    published(hash) {
        const saved = this.opened.get(hash);
        if (saved && this.checked.has(hash)) return saved.reader;
        if (!this.checked.size) setImmediate(() => this.checked.clear()); // look at each file once per pass over the events
        this.checked.add(hash);
        const modified = keyPattern.test(hash) ? statSync(path.join(this.dir, 'requested', names(hash)[1]), { throwIfNoEntry: false })?.mtimeMs : undefined;
        if (saved && saved.modified === modified) return saved.reader;
        const reader = openRequested(this.dir, hash);
        this.opened.set(hash, { modified, reader });
        return reader;
    }

    finish(publish, complete = false) {
        if (this.closed) return;
        this.closed = true;
        if (!this.stage) return;
        try {
            if (!publish) return;
            const entries = [];
            for (const [hash, item] of this.items) {
                this.flush(item);
                if (!item.records) {
                    const empty = zstdCompressSync('');
                    writeFileSync(item.file, empty);
                    item.bytes = empty.length;
                }
                const [file, seek] = names(hash);
                writeJson(path.join(this.stage, seek), item.frames);
                entries.push({ hash, file: `requested/${file}`, seek: `requested/${seek}`, records: item.records, bytes: item.bytes, rawBytes: item.rawBytes, complete: typeof complete === 'function' ? complete(hash) : complete });
            }
            publishRequested(this.dir, this.stage, entries);
        } finally {
            rmSync(this.stage, { recursive: true, force: true });
        }
    }
}

// Shared by the parser and requested-only back-fill. Existing streams are kept if not in the plan.
export function publishRequested(dir, incoming, entries, finalize = (index, value) => writeJson(index, value)) {
    const index = path.join(dir, 'index.json');
    const target = path.join(dir, 'requested');
    const current = readJson(index);
    const requests = new Map((current.requests ?? []).map((row) => [row.hash, row]));
    const backups = new Map();
    const moved = [];
    try {
        for (const row of entries) {
            if (requests.get(row.hash)?.complete && !row.complete) continue;
            for (const name of names(row.hash)) {
                const file = path.join(target, name);
                if (existsSync(file)) {
                    const backup = path.join(dir, `.old-${randomUUID()}`);
                    renameSync(file, backup);
                    backups.set(file, backup);
                }
                renameSync(path.join(incoming, name), file);
                moved.push(file);
            }
            requests.set(row.hash, row);
        }
        finalize(index, { ...current, requests: [...requests.values()] });
    } catch (error) {
        for (const file of moved) rmSync(file);
        for (const [file, backup] of backups) renameSync(backup, file);
        throw error;
    }
    for (const backup of backups.values()) rmSync(backup, { force: true });
}

export function openRequested(dir, hash) {
    if (!keyPattern.test(hash)) return null;
    const [data, seek] = names(hash);
    const file = path.join(dir, 'requested', data);
    try {
        const frames = readJson(path.join(dir, 'requested', seek));
        return { file, frames, records: frames.at(-1)?.until ?? 0 };
    } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    }
}

const decoded = new WeakMap();

function rowsFor(reader, frame, descriptor) {
    const cached = decoded.get(reader);
    if (cached?.frame === frame) return cached.lines;
    const compressed = Buffer.allocUnsafe(frame.size);
    if (readSync(descriptor(), compressed, 0, frame.size, frame.offset) !== frame.size) throw new Error('Incomplete requested extract frame');
    const lines = zstdDecompressSync(compressed).toString('utf8').trimEnd().split('\n');
    decoded.set(reader, { frame, lines });
    return lines;
}

function* matching(lines, offset, fromTick, toTick, cursor, reverse, ordered) {
    for (let row = reverse ? lines.length - 1 : Math.max(0, cursor - offset); row >= 0 && row < lines.length; row += reverse ? -1 : 1) {
        const sequence = offset + row + 1;
        if (sequence <= cursor) break;
        const record = JSON.parse(lines[row]);
        if (ordered && (reverse ? record.tick < fromTick : record.tick > toTick)) break;
        if (record.tick >= fromTick && record.tick <= toTick) yield { sequence, record };
    }
}

export function* requestedRows(reader, { fromTick = -Infinity, toTick = Infinity, cursor = 0, reverse = false } = {}) {
    if (!reader) return;
    const { frames, file, rows, records } = reader;
    const hasPending = rows?.length && reader.minTick <= toTick && reader.maxTick >= fromTick;
    if (reverse && hasPending) yield* matching(rows, records, fromTick, toTick, cursor, true, reader.ordered);
    let low = 0;
    let high = frames.length;
    while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (frames[middle].until <= cursor || frames[middle].maxTick < fromTick) low = middle + 1;
        else high = middle;
    }
    let end = frames.length;
    if (reverse) {
        let start = low;
        while (start < end) {
            const middle = Math.floor((start + end) / 2);
            if (frames[middle].minTick <= toTick) start = middle + 1;
            else end = middle;
        }
    }
    let fd;
    const descriptor = () => fd ??= openSync(file, 'r');
    try {
        for (let index = reverse ? end - 1 : low; index >= low && index < end; index += reverse ? -1 : 1) {
            const frame = frames[index];
            if (frame.minTick > toTick) {
                if (!reverse) break;
                continue;
            }
            yield* matching(rowsFor(reader, frame, descriptor), frame.from, fromTick, toTick, cursor, reverse, frame.ordered);
        }
    } finally {
        if (fd !== undefined) closeSync(fd);
    }
    if (!reverse && hasPending) yield* matching(rows, records, fromTick, toTick, cursor, false, reader.ordered);
}

/** Tick of the first record after `cursor`: nothing is due before it. -Infinity when that is not known. */
export function nextRequestedTick(reader, cursor) {
    const { frames, file, rows, records } = reader;
    if (cursor >= records) return rows?.length > cursor - records && reader.ordered ? JSON.parse(rows[cursor - records]).tick : -Infinity;
    let low = 0;
    let high = frames.length - 1;
    while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (frames[middle].until <= cursor) low = middle + 1;
        else high = middle;
    }
    const frame = frames[low];
    if (!frame.ordered) return -Infinity;
    let fd;
    try {
        return JSON.parse(rowsFor(reader, frame, () => fd ??= openSync(file, 'r'))[cursor - frame.from]).tick;
    } finally {
        if (fd !== undefined) closeSync(fd);
    }
}

export function requestedHistory(reader, { limit = 250, from = -Infinity, to = Infinity, ...ticks } = {}) {
    const result = [];
    for (const { record } of requestedRows(reader, { ...ticks, reverse: true })) {
        if ((from !== -Infinity || to !== Infinity) && (record.clock == null || record.clock < from || record.clock > to)) continue;
        result.push(record);
        if (result.length >= limit) break;
    }
    return result.reverse();
}
