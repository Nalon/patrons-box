import { randomUUID } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { constants, createZstdCompress } from 'node:zlib';
import { allStandardItemNames, resolveStandardItems } from '../extract/standard-selection.js';
import { standardItems } from '../extract/standard-schema.js';
import { archiveGaps } from '../input/cdn.js';
import { archiveFragments, extractDir, makeMatchLayout } from './match-layout.js';

const compression = { params: { [constants.ZSTD_c_compressionLevel]: 3 } };
export const stringify = (value) => JSON.stringify(value, (_key, field) => typeof field === 'bigint' ? String(field) : field);

export function writeJson(file, value) {
    const temp = `${file}.${randomUUID()}.tmp`;
    writeFileSync(temp, stringify(value) + '\n');
    try { renameSync(temp, file); } finally { rmSync(temp, { force: true }); }
}

function normalizeStoreOptions(onPressureOrOptions, maybeOptions) {
    if (typeof onPressureOrOptions === 'function') {
        return { onPressure: onPressureOrOptions, ...(maybeOptions ?? {}) };
    }
    if (onPressureOrOptions && typeof onPressureOrOptions === 'object') {
        return { onPressure: () => {}, ...onPressureOrOptions };
    }
    return { onPressure: () => {}, ...(maybeOptions ?? {}) };
}

function selectedItemNames(options) {
    if (options.all === true || options.items === '*' || options.standardItems === '*') {
        return allStandardItemNames();
    }
    const raw = options.items ?? options.standardItems;
    if (raw == null) return allStandardItemNames();
    if (typeof raw === 'string') return resolveStandardItems(raw.split(/[,\s]+/).filter(Boolean));
    return resolveStandardItems(raw);
}

export class StandardStore {
    /**
     * @param {string} match match directory
     * @param {((blocked: boolean) => void)|object} [onPressureOrOptions]
     *        Back-compat: a pressure callback, or an options object
     *        `{ onPressure, items|standardItems, all }`.
     * @param {object} [maybeOptions] options when the second arg is the callback
     */
    constructor(match, onPressureOrOptions = () => {}, maybeOptions) {
        const options = normalizeStoreOptions(onPressureOrOptions, maybeOptions);
        makeMatchLayout(match);
        this.match = match;
        this.dir = extractDir(match);
        this.index = path.join(this.dir, 'index.json');
        this.target = path.join(this.dir, 'standard');
        this.previous = JSON.parse(readFileSync(this.index, 'utf8'));
        this.staged = this.previous.status !== 'pending';
        this.output = this.staged ? mkdtempSync(path.join(this.dir, '.standard-')) : this.target;
        this.selected = selectedItemNames(options);
        this.selectedSet = new Set(this.selected);
        this.items = new Map();
        this.blocked = new Set();
        this.onPressure = options.onPressure ?? (() => {});
        this.closed = false;
        for (const name of this.selected) {
            if (!Object.hasOwn(standardItems, name)) continue;
            const file = path.join(this.output, `${name}.jsonl.zst`);
            const compressor = createZstdCompress(compression);
            const output = createWriteStream(file);
            const item = { compressor, output, lines: [], pending: 0, records: 0, rawBytes: 0 };
            item.done = pipeline(compressor, output).catch((error) => {
                this.failure ??= error;
                this.unblock(item);
            });
            this.items.set(name, item);
        }
    }

    write(name, event) {
        if (this.closed) return;
        if (!this.selectedSet.has(name)) return;
        if (this.failure) throw this.failure;
        const item = this.items.get(name);
        if (!item) return;
        const line = stringify(event) + '\n';
        const size = Buffer.byteLength(line);
        item.lines.push(line);
        item.records++;
        item.pending += size;
        item.rawBytes += size;
        if (item.pending >= 256 * 1024) this.flushItem(item);
    }

    unblock(item) {
        if (this.blocked.delete(item) && !this.blocked.size) this.onPressure(false);
    }

    flushItem(item) {
        if (!item.pending) return;
        if (!item.compressor.write(item.lines.join('')) && !this.closed && !this.blocked.has(item)) {
            this.blocked.add(item);
            if (this.blocked.size === 1) this.onPressure(true);
            item.compressor.once('drain', () => this.unblock(item));
        }
        item.lines = [];
        item.pending = 0;
    }

    checkpoint(details) {
        if (this.closed) return;
        if (this.failure) throw this.failure;
        for (const item of this.items.values()) {
            if (this.blocked.has(item) || !item.pending) continue;
            this.flushItem(item);
            item.compressor.flush(constants.ZSTD_e_flush);
        }
        if (!this.staged) writeJson(this.index, this.describe('recording', details));
    }

    describe(status, details) {
        return {
            version: 1,
            status,
            requests: JSON.parse(readFileSync(this.index, 'utf8')).requests ?? [],
            standardItems: [...this.selected],
            ...details,
            items: Object.fromEntries([...this.items].map(([name, { records, output, rawBytes }]) => [name, {
                file: `standard/${name}.jsonl.zst`, records, bytes: output.bytesWritten, rawBytes,
            }])),
        };
    }

    /** Gaps in the match's own broadcast recording, unless the caller read another one and says so itself. */
    recordingGaps(details) {
        if (details?.gaps || !['cdn', 'archive'].includes(details?.input)) return {};
        const fragments = archiveFragments(this.match);
        return fragments ? { gaps: archiveGaps(fragments) } : {};
    }

    finish(status, details) {
        return this.completion ??= this.close(status, details);
    }

    async close(status, details) {
        this.closed = true;
        for (const item of this.items.values()) {
            if (!item.compressor.destroyed) {
                this.flushItem(item);
                item.compressor.end();
            }
        }
        await Promise.all([...this.items.values()].map((item) => item.done));
        if (this.staged && (this.failure || status === 'failed' || (status === 'partial' && this.previous.status === 'complete'))) {
            rmSync(this.output, { recursive: true, force: true });
        } else {
            const index = this.describe(this.failure ? 'failed' : status, { ...details, ...this.recordingGaps(details), extractedAt: new Date().toISOString() });
            if (!this.staged) writeJson(this.index, index);
            else replaceStandard(this.dir, this.output, index);
        }
        if (this.failure) throw this.failure;
    }
}

export function replaceStandard(dir, incoming, index) {
    mkdirSync(dir, { recursive: true });
    const target = path.join(dir, 'standard');
    const backup = path.join(dir, `.previous-${randomUUID()}`);
    const hadTarget = existsSync(target);
    if (hadTarget) renameSync(target, backup);
    try {
        renameSync(incoming, target);
        writeJson(path.join(dir, 'index.json'), index);
    } catch (error) {
        if (existsSync(target)) renameSync(target, incoming);
        if (hadTarget) renameSync(backup, target);
        throw error;
    }
    if (hadTarget) rmSync(backup, { recursive: true, force: true });
}
