import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
    DEFAULT_TEAM_NAMES, extractDir, nextRequestedTick, openRequested, requestedRows, standardItems, stringify, writeJson,
} from '@patrons-box/core';
import { isComms } from '@patrons-box/core/catalogue';

const TRACE_LIMIT = 2048;
const FAILURE_LIMIT = 3;
export const publicMatchId = (id) => typeof id === 'string' ? id.replace(/^(\d+)_\d+$/, '$1') : id;

export const dataItem = (event) => {
    if (event.type === 'player') return 'players';
    if (event.type === 'kill') return 'kills';
    if (event.type === 'match') return 'match';
    if (event.type.startsWith('bag_')) return 'soul_bags';
    return null;
};

const dataInput = (kind) => kind === 'demo' ? 'replay' : 'cdn';
const copyJson = (value) => JSON.parse(stringify(value));

/** Copies a record. Records are nearly always plain JSON, which this copies far faster than structuredClone. */
export function copyRecord(value) {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(copyRecord);
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return structuredClone(value);
    const copy = {};
    for (const key of Object.keys(value)) {
        const entry = value[key];
        copy[key] = entry !== null && typeof entry === 'object' ? copyRecord(entry) : entry;
    }
    return copy;
}

class LogicInstance {
    constructor(world, module) {
        this.world = world;
        this.id = module.manifest.id;
        this.module = module;
        this.use = new Set([...module.manifest.data.use, ...(module.requests?.keys() ?? [])]);
        this.handlers = new Map();
        this.commands = new Map();
        this.exports = new Map();
        this.resetters = [];
        /** Called after each rebuild with the standard streams that exist on disk (including empty ones). */
        this.extractedHandlers = [];
        this.errors = 0;
        this.messages = []; // the first few error messages, for the producer and `module test`
        this.slow = 0;
        this.saved = null;
        this.compute = null;
        this.dirty = false;
        this.emitted = [];
        this.call(module.setup, {
            on: (item, fn) => {
                if (!this.use.has(item)) throw new Error(`undeclared item ${item}`);
                if (!this.handlers.has(item)) this.handlers.set(item, []);
                this.handlers.get(item).push(fn);
            },
            emit: (name, data, tick = world.current?.tick ?? 0) => {
                if (!/^[a-z][a-z0-9_-]*$/.test(name) || isComms(name)) throw new Error('invalid module event name');
                const item = `${this.id}.${name}`;
                const record = { ...copyJson(data ?? {}), type: name, tick, clock: world.now(tick) };
                world.emitRecord(this, item, record);
            },
            // A function is only called when the state is next read (a page poll, a save or an export), so a
            // module can announce every change without rebuilding its whole state each time.
            setState: (state) => {
                if (typeof state === 'function') this.compute = state;
                else { this.compute = null; this.saved = copyJson(state); }
                this.dirty = true;
            },
            reset: (fn) => this.resetters.push(fn),
            // Present-on-disk streams (index or .jsonl.zst), including empty ones — not the same as "saw a row".
            extractedStreams: (fn) => this.extractedHandlers.push(fn),
            command: (name, run, validate) => this.commands.set(name, { run, validate }),
            export: (name, run) => this.exports.set(name, run),
        });
        if (this.errors) this.errors = FAILURE_LIMIT;
    }

    get disabled() { return this.errors >= FAILURE_LIMIT; }

    get state() {
        if (this.compute) {
            const compute = this.compute;
            this.compute = null;
            const state = this.call(() => copyJson(compute()));
            if (state !== undefined) this.saved = state;
        }
        return this.saved;
    }

    call(fn, ...args) {
        if (this.disabled) return;
        const started = performance.now();
        try {
            const result = fn(...args);
            if (result && typeof result.then === 'function') {
                result.catch(() => {});
                throw new Error('Logic callbacks must be synchronous');
            }
            return result;
        } catch (error) {
            this.errors++;
            if (this.messages.length < 5) this.messages.push(String(error?.stack ?? error).split('\n').slice(0, 3).join(' | '));
        } finally {
            if (performance.now() - started > 50) this.slow++;
        }
    }

    reset() {
        this.saved = null;
        this.compute = null;
        this.emitted = [];
        this.dirty = true;
        for (const fn of this.resetters) this.call(fn);
    }
}

export class ModuleWorld {
    constructor(registry, dir, kind, clockOf = () => null, requestedReader) {
        this.dir = dir;
        this.context = randomUUID();
        this.input = dataInput(kind);
        this.now = (tick) => clockOf(tick) ?? (this.current?.tick === tick ? this.current.clock : null);
        const readers = new Map();
        this.requestedReader = requestedReader ?? ((hash) => {
            if (!readers.has(hash)) readers.set(hash, openRequested(extractDir(dir), hash));
            return readers.get(hash);
        });
        this.requestCursors = new Map();
        /** Per Logic script: the tick each requested stream has its next record at, so idle streams cost nothing. */
        this.requestDue = new Map();
        this.logic = new Map();
        this.history = new Map();
        this.players = new Map();
        this.trace = [];
        this.restricted = new Set();
        this.sequence = 0;
        this.revision = 0;
        this.emitting = new Set();
        /** Standard stream names known to exist for this match (set for StoredWorlds; live defaults to wanted). */
        this._extractedStreams = null;
        this.configure(registry);
    }

    /** Pin which standard streams exist on disk for this finished match (including empty extracts). */
    setExtractedStreams(names) {
        this._extractedStreams = [...new Set((names ?? []).filter((name) => Object.hasOwn(standardItems, name)))];
    }

    /** Streams that should count as present: extract list when set, otherwise every wanted standard stream (live). */
    extractedStreamNames() {
        if (this._extractedStreams) return this._extractedStreams;
        return [...this.wanted].filter((name) => Object.hasOwn(standardItems, name));
    }

    /** Tell every Logic script which standard streams exist (empty counts as present). */
    notifyExtractedStreams(names = this.extractedStreamNames()) {
        const list = [...new Set(names ?? [])];
        for (const logic of this.logic.values()) {
            for (const fn of logic.extractedHandlers) logic.call(fn, list);
        }
    }

    /** Returns true when a Logic script was added or replaced: it starts empty until the next rebuild. */
    configure(registry) {
        this.active = [...registry.modules.values()].filter((module) => module.manifest.data.inputs.includes(this.input));
        this.wanted = new Set(this.active.flatMap((module) => module.manifest.data.use.filter((name) => !module.requests?.has(name))));
        for (const [id, logic] of this.logic) {
            if (registry.modules.get(id) === logic.module) continue;
            this.logic.delete(id);
            this.requestCursors.delete(id);
            this.requestDue.delete(id);
        }
        let added = false;
        for (const module of this.active) {
            if (!module.setup || this.logic.has(module.manifest.id)) continue;
            this.logic.set(module.manifest.id, new LogicInstance(this, module));
            added = true;
        }
        return added;
    }

    requestedUntil(tick, read = this.requestedReader) {
        for (const logic of this.logic.values()) {
            if (logic.disabled) continue;
            const cursors = this.requestCursors.get(logic.id) ?? new Map();
            this.requestCursors.set(logic.id, cursors);
            const due = this.requestDue.get(logic.id) ?? new Map();
            this.requestDue.set(logic.id, due);
            const streams = [];
            for (const [alias, request] of logic.module.requests ?? []) {
                const handlers = logic.handlers.get(alias);
                if (!handlers || due.get(alias) > tick || !request.inputs.includes(this.input) || request.comms && !logic.module.commsApproved) continue;
                const reader = read(request.hash);
                const cursor = cursors.get(alias) ?? 0;
                if (!reader || cursor >= reader.records + (reader.rows?.length ?? 0)) continue;
                const rows = requestedRows(reader, { cursor, toTick: tick });
                streams.push({ alias, handlers, rows, reader });
            }
            try {
                for (const stream of streams) stream.next = stream.rows.next().value;
                while (!logic.disabled) {
                    let selected;
                    for (const stream of streams) {
                        if (stream.next && (!selected || stream.next.record.tick < selected.next.record.tick)) selected = stream;
                    }
                    if (!selected) break;
                    const { sequence, record } = selected.next;
                    this.current = { tick: record.tick, clock: record.clock };
                    // The record was just parsed for this script alone: only copy it when several handlers share it.
                    const { handlers } = selected;
                    for (let index = 0; index < handlers.length; index++) logic.call(handlers[index], index < handlers.length - 1 ? copyRecord(record) : record);
                    cursors.set(selected.alias, sequence);
                    selected.next = selected.rows.next().value;
                }
            } finally {
                for (const { rows } of streams) rows.return();
            }
            for (const { alias, reader } of streams) due.set(alias, nextRequestedTick(reader, cursors.get(alias) ?? 0));
        }
    }

    apply(event, read = this.requestedReader) {
        this.requestedUntil(event.tick, read);
        if (event.manual) {
            const { module, command, data } = event;
            const runtime = this.logic.get(module);
            const handler = runtime?.commands.get(command);
            if (handler) {
                this.current = event;
                runtime.call(handler.run, structuredClone(data), event);
            }
        } else {
            const item = event.item ?? dataItem(event);
            if (item) this.record(item, event.record ?? event);
        }
    }

    record(item, record) {
        if (!this.wanted.has(item)) return;
        if (item === 'match' && Object.hasOwn(record, 'id')) record = { ...record, id: publicMatchId(record.id) };
        if (!this.history.has(item)) this.history.set(item, []);
        this.history.get(item).push(record);
        if (item === 'players' && Number.isInteger(record.player)) {
            const fields = { ...record };
            delete fields.type; delete fields.tick; delete fields.clock;
            this.players.set(record.player, { ...this.players.get(record.player), ...fields });
        }
        this.trace.push({ sequence: ++this.sequence, item, record });
        this.current = record;
        for (const logic of this.logic.values()) {
            if (this.restricted.has(item) && !logic.module.commsApproved) continue;
            for (const fn of logic.handlers.get(item) ?? []) logic.call(fn, copyRecord(record));
        }
        if (this.trace.length >= TRACE_LIMIT * 2) this.trace = this.trace.slice(-TRACE_LIMIT);
    }

    emitRecord(runtime, item, record) {
        if (this.emitting.has(item)) throw new Error('circular module event');
        if (runtime.module.commsApproved) this.restricted.add(item);
        runtime.emitted.push({ item, record }); // nested: a record may have its own `item` field
        runtime.dirty = true;
        this.emitting.add(item);
        const current = this.current;
        try { this.record(item, record); } finally {
            this.emitting.delete(item);
            this.current = current;
        }
    }

    rebuild(events, tick) {
        this.revision++;
        this.history.clear();
        this.players.clear();
        this.trace = [];
        this.requestCursors.clear();
        this.requestDue.clear();
        for (const logic of this.logic.values()) logic.reset();
        // Rebuild is synchronous. Reuse the same readers until it finishes so frame caches survive each event.
        const readers = new Map();
        const read = (hash) => {
            if (!readers.has(hash)) readers.set(hash, this.requestedReader(hash));
            return readers.get(hash);
        };
        for (const event of events) this.apply(event, read);
        this.requestedUntil(tick ?? events.at(-1)?.tick ?? 0, read);
        // After reset + replay: mark extract-present streams so empty ≠ unavailable.
        this.notifyExtractedStreams();
    }

    state(id) { return this.logic.get(id)?.state ?? null; }

    health() {
        return [...this.logic.values()].filter((logic) => logic.errors || logic.slow).map(({ id, disabled, errors, messages, slow }) => ({ id, disabled, errors, messages, ...(slow ? { slow } : {}) }));
    }

    prepareCommand(id, name, data) {
        const module = this.logic.get(id);
        const handler = module?.commands.get(name);
        if (!handler || module.disabled) throw new Error('module command is unavailable');
        const payload = handler.validate ? handler.validate(data) : structuredClone(data);
        return { type: 'module_command', data: { module: id, command: name, data: payload } };
    }

    export(id, name, state, teamNames = DEFAULT_TEAM_NAMES) {
        const instance = this.logic.get(id);
        const handler = instance?.exports.get(name);
        if (!handler || instance.disabled) throw new Error('module export is unavailable');
        const result = instance.call(handler, structuredClone(state), structuredClone(teamNames));
        if (typeof result !== 'string') throw new Error('module export failed');
        return result;
    }

    save() {
        for (const module of this.logic.values()) {
            if (!module.dirty) continue;
            const dir = path.join(this.dir, 'modules', module.id);
            try {
                mkdirSync(dir, { recursive: true });
                writeJson(path.join(dir, 'state.json'), module.state);
                writeJson(path.join(dir, 'module-events.json'), module.emitted);
                module.dirty = false;
            } catch { /* retry persistence at the next checkpoint */ }
        }
    }
}

export const manualFile = (dir, id) => path.join(dir, 'modules', id, 'manual.jsonl');

export function readLines(file) {
    if (!existsSync(file)) return [];
    const records = [];
    for (const line of readFileSync(file, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try { records.push(JSON.parse(line)); } catch { /* interrupted write */ }
    }
    return records;
}

export function readManual(dir, id) {
    return readLines(manualFile(dir, id));
}
