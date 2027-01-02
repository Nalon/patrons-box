// One match being followed: source -> engine (+ detectors) -> scheduler (clock sync) -> consumers.
// Kinds:
//   broadcast  live CDN stream archived in recording/fragments and resumed from there
//   archive    offline replay of an archived broadcast (data/<id>)
//   demo       a .dem file (client recording or server replay; plain, or compressed as Valve serves it)
//
// Everything a match produces lives in its own folder (data/<id>/), so matches never share state:
//   meta.json           id, times, status, last clock, team names (the match history index)
//   events.jsonl        generic detected-event journal (tools and rebuilds)
//   extract/            standard and requested extracts
//   modules/<id>/       Logic module state, emitted events and producer corrections
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { finished } from 'node:stream/promises';
import project from '../../../package.json' with { type: 'json' };
import {
    ArchivingGateway, ClockSync, createDetectors, demoId, Engine, EventLog,
    LiveBroadcastAgent, openDemo, parseBroadcastInput, Scheduler,
    archiveFragments, archiveId, makeMatchLayout, recordingDir, retainArchive, retainReplay,
    RequestedExtractor, RequestedStore, requestPlan, StandardExtractor, StandardStore, writeJson,
} from '@patrons-box/core';
import { registry } from './modules/loader.js';
import { dataItem, manualFile, ModuleWorld, readManual } from './modules/world.js';

// Messages the parser had to drop (counted by the patched @deademx/engine PacketCodec). Every message id in the
// current Deadlock protos is registered (patches/deadem+4.0.2.patch), so anything here means Valve added or
// changed a message: update the patch (docs/data-catalog.md, "deadem protocol coverage").
function reportDroppedMessages(id) {
    const dropped = globalThis.__droppedMessages;
    if (!dropped?.size) return;
    console.warn(`${id}: parser dropped messages (id:reason count): ${[...dropped].map(([key, count]) => `${key} ${count}`).join(', ')}`);
    dropped.clear();
}

/**
 * "Final numbers" for a finished match: replay so fast that the clock is always past what has been read,
 * so the whole match is processed as quickly as it can be parsed (about a minute) and ends on the final tallies.
 */
export const FINAL_SPEED = 1e6;

export class Session extends EventEmitter {
    constructor({ kind, input, dataDir, cdnBase, backfill = false, speed = 1, teamNames = {}, namesForMatch, retainRecording = true, uploaded = false, outputDir, moduleRegistry = registry, allItems = false, matchId = null }) {
        super();
        this.kind = kind;
        this.teamNames = { ...teamNames };
        this.closed = false;
        this.speed = speed;
        this.status = { state: 'starting' };
        /** False once the match was read (and played) to its end, failed, or was closed. `settled` resolves then. */
        this.running = true;
        this.settled = new Promise((resolve) => { this.settle = () => { this.running = false; resolve(); }; });

        if (kind === 'broadcast') {
            const b = parseBroadcastInput(input, cdnBase);
            this.id = b.id;
            this.url = b.url;
            this.dir = outputDir ?? path.join(dataDir, b.id);
            const dir = archiveFragments(this.dir) ?? path.join(recordingDir(this.dir), 'fragments');
            this.gateway = new ArchivingGateway({ scheme: b.scheme, base: b.base, dir });
            this.agent = new LiveBroadcastAgent(this.gateway, b.id, { backfill, onStatus: (s) => this._setStatus(s) });
        } else if (kind === 'archive') {
            const frag = archiveFragments(input);
            if (!frag) throw new Error(`no CDN full fragment in ${input}`);
            this.id = archiveId(input, frag);
            this.dir = outputDir ?? path.join(dataDir, `${this.id}-replay`);
            if (retainRecording) retainArchive(this.dir, frag);
            this.gateway = new ArchivingGateway({ scheme: 'http', base: 'offline', dir: frag, offline: true });
            this.agent = new LiveBroadcastAgent(this.gateway, this.id, { onStatus: (s) => this._setStatus(s) });
        } else if (kind === 'demo') {
            this.file = path.resolve(input);
            this.id = demoId(this.file);
            this.dir = outputDir ?? path.join(dataDir, `${this.id}-demo`);
            if (uploaded) this.file = retainReplay(this.dir, dataDir, this.id, this.file, { move: true });
            else if (retainRecording) retainReplay(this.dir, dataDir, this.id, this.file);
        } else {
            throw new Error(`unknown session kind ${kind}`);
        }
        makeMatchLayout(this.dir);

        this.clock = new ClockSync();
        this.engine = new Engine(createDetectors());
        this.requested = new RequestedStore(this.dir);
        this.modules = new ModuleWorld(moduleRegistry, this.dir, kind, (tick) => this.engine.clockOf(tick), (hash) => this.requested.reader(hash));
        // Live sessions listen for every wanted stream: treat them as present (empty → 0, not unavailable).
        this.modules.notifyExtractedStreams();
        this.initialRequests = requestPlan(moduleRegistry.modules.values(), this.modules.input);
        this.requested.update(this.initialRequests);
        this.requestExtractor = new RequestedExtractor(this.engine, this.initialRequests, (hash, row) => this.requested.write(hash, row));
        this.store = new StandardStore(this.dir, (blocked) => {
            const parser = this.engine.parser;
            if (!parser.getIsStarted() || parser.getIsFinished()) return;
            if (blocked && !parser.getIsPaused()) parser.pause();
            if (!blocked && parser.getIsPaused()) parser.resume();
        });
        const timeline = new EventEmitter();
        this.extractor = new StandardExtractor(this.engine, (item, event) => {
            this.store.write(item, event);
            // allItems (module dev): keep every item, so a module that starts using one can be rebuilt with its history.
            if (!dataItem(event) && (allItems || this.modules.wanted.has(item))) timeline.emit('event', { tick: event.tick, item, record: event });
        });
        this.scheduler = new Scheduler(this.engine, this.clock, { events: timeline, pace: kind === 'broadcast' });
        this.log = new EventLog(this.dir);

        this.extractor.on('event', (e) => { if (!this.closed) { timeline.emit('event', e); this.log.write(e); this.emit('detected', e); } });
        this.scheduler.on('release', (e) => {
            this.modules.apply(e);
            if (!e.item) this.emit('released', e);
        });
        this.scheduler.on('advance', (tick) => this.modules.requestedUntil(tick));
        this.scheduler.on('rewind', ({ released, to }) => { this.modules.rebuild(released, to); this.emit('rewound'); });
        this.saveTimer = setInterval(() => {
            this.modules.save(); // also after the match: producers still correct the tallies
            if (!['finished', 'ended', 'error'].includes(this.status.state)) this.writeMeta();
            if (this.kind === 'broadcast') {
                try { this.store.checkpoint(this.extractDetails()); } catch (error) { this.emit('status', { ...this.status, extractionError: error.message }); }
            }
        }, 1000);

        // Producer corrections/resets from an earlier run of this match (app restarted mid-match).
        for (const id of this.modules.logic.keys()) this.scheduler.queue.push(...readManual(this.dir, id));
        const prev = this._readMeta();
        this.resumed = !!prev; // this match was followed before (app restart): keep its own team names
        this.savedTeamNames = prev?.teamNames ?? namesForMatch?.(this.id);
        this.matchId = matchId ?? prev?.matchId ?? null;
        this.meta = {
            ...prev, // tags, notes, times and anything else saved with the match that the session does not set itself
            id: this.id, kind, url: this.url ?? null,
            ...(this.matchId ? { matchId: this.matchId } : {}),
            startedAt: prev?.startedAt ?? Date.now(),
            teamNames: { ...this.teamNames, ...this.savedTeamNames },
        };
        this.teamNames = this.meta.teamNames;
        this.recordMatchState('starting');

        if (kind !== 'broadcast') {
            // Replays play at real time (x speed) from the first tick, as if watched live.
            const onProgress = (tick) => {
                if (!tick || this.engine.firstEntityTick === null) return; // setup packets before real match data
                this.engine.off('progress', onProgress);
                this.clock.setReplay(tick, speed);
            };
            this.engine.on('progress', onProgress);
        }
    }

    _setStatus(s) {
        this.status = { ...s, at: Date.now() };
        if (['streaming', 'replaying'].includes(s.state)) {
            this.recordMatchState('live');
            // The match is playing again, so it has not ended. Reading a finished match for its final numbers keeps its times.
            if (this.kind === 'broadcast' || this.speed < FINAL_SPEED) {
                delete this.meta.endedAt;
                delete this.meta.closedAt;
            }
        }
        if (['ended', 'finished'].includes(s.state)) {
            // Stream is over: release whatever clock sync still holds, so the tallies are final.
            this.scheduler.releaseAll();
            this.modules.save();
            this.meta.endedAt ??= Date.now();
            this.recordMatchState('finished');
        }
        this.writeMeta();
        this.emit('status', this.status);
    }

    _readMeta() {
        try { return JSON.parse(readFileSync(path.join(this.dir, 'meta.json'), 'utf8')); } catch { return null; }
    }

    writeMeta({ strict = false } = {}) {
        if (!this.meta) return;
        const sync = this.scheduler.status();
        Object.assign(this.meta, {
            updatedAt: Date.now(),
            state: this.closed && !['ended', 'finished', 'error'].includes(this.status.state) ? this.complete ? 'finished' : 'closed' : this.status.state,
            matchClock: sync.displayClock ?? this.meta.matchClock ?? null,
            gameStart: this.engine.gameStart,
            clockAnchors: this.engine.matchClock.anchors,
            teamNames: this.teamNames,
            players: this.engine.roster.size || this.meta.players || 0,
        });
        try { writeJson(path.join(this.dir, 'meta.json'), this.meta); } catch (error) { if (strict) throw error; }
    }

    setTeamNames(names) {
        this.teamNames = { ...this.teamNames, ...names };
        this.recordMatchState(this.extractState, true);
        this.writeMeta({ strict: true });
    }

    extractDetails() {
        return { input: this.kind === 'demo' ? 'replay' : this.kind === 'archive' ? 'archive' : 'cdn', matchId: this.id, gameBuild: this.extractor.gameBuild, toolVersion: project.version };
    }

    recordMatchState(state, force = false) {
        if (!force && this.extractState === state) return;
        this.extractState = state;
        this.extractor.record('match', 'match_state', { id: this.id, input: this.extractDetails().input, state, teamNames: this.teamNames });
    }

    /** Returns true when a Logic script was added or replaced and needs `rebuildModules()` to catch up. */
    refreshModules(moduleRegistry) {
        const added = this.modules.configure(moduleRegistry);
        if (this.requested.closed) return added;
        const plan = requestPlan(moduleRegistry.modules.values(), this.modules.input);
        for (const hash of this.initialRequests.keys()) if (!plan.has(hash)) this.initialRequests.delete(hash);
        this.requested.update(plan);
        this.requestExtractor.update(plan);
        return added;
    }

    /** Replays the match so far through every Logic script. */
    rebuildModules() {
        this.modules.rebuild(this.scheduler.released, this.scheduler.releasedTick ?? undefined);
    }

    moduleCommand(id, name, input) {
        const { type, data } = this.modules.prepareCommand(id, name, input);
        const file = manualFile(this.dir, id);
        mkdirSync(path.dirname(file), { recursive: true });
        return this.scheduler.manual(type, data, (event) => appendFileSync(file, `${JSON.stringify(event)}\n`));
    }

    run() {
        return this.reading = this.read();
    }

    async read() {
        this._setStatus({ state: this.kind === 'broadcast' ? 'waiting' : 'replaying', id: this.id });
        try {
            this.source = this.kind === 'demo' ? openDemo(this.file) : this.agent.stream();
            if (this.kind === 'demo') await this.engine.runDemo(this.source);
            else await this.engine.runBroadcast(this.source);
            if (this.closed) return;
            if (this.status.state === 'error') throw new Error(this.status.reason);
            this.recordMatchState('finished');
            await this.store.finish('complete', this.extractDetails());
            this.requested.finish(true, (hash) => this.initialRequests.has(hash));
            if (this.closed) return;
            this.complete = true;
            // Reading a replay takes seconds; it goes on playing at its own speed until the end.
            if (this.kind !== 'broadcast') await this.scheduler.playedOut();
            if (this.closed) return;
            if (this.status.state !== 'ended') this._setStatus({ state: 'finished', id: this.id });
            else {
                // A broadcast reports 'ended' while its last fragments are still being parsed, and with clock sync they
                // are shown later still. The timer no longer saves meta.json then, so save the final values here.
                this.writeMeta();
                this.scheduler.playedOut().then(() => { if (!this.closed) this.writeMeta(); });
            }
        } catch (e) {
            if (this.closed) return;
            this.requested.finish(false);
            this._setStatus({ state: 'error', id: this.id, reason: e.message });
            try { await this.store.finish('failed', this.extractDetails()); } catch { /* original extraction error is already reported */ }
        } finally {
            reportDroppedMessages(this.id);
            this.settle();
        }
    }

    /**
     * Producer: "the picture shows this match clock right now". The HUD clock stops during pauses, so the
     * typed time maps to a tick through the game's own clock anchors (core MatchClock). The sync moves the
     * release point that every installed module follows.
     */
    syncToClock(clockSeconds) {
        const tick = this.engine.tickAtClock(clockSeconds, this.scheduler.displayTick() ?? this.engine.tick);
        if (tick === null) throw new Error('match clock not known yet');
        this.clock.setManual(tick);
    }

    /**
     * Close this match (a new one is starting, it is being deleted, or the app is shutting down): keep its final data.
     * Resolves once nothing reads its recording or writes to its folder anymore.
     */
    stop() {
        return this.stopping ??= this.close();
    }

    async close() {
        this.closed = true;
        try { this.agent?.stop(); } catch { /* already stopped */ }
        this.scheduler.stop();
        this.scheduler.releaseAll();
        clearInterval(this.saveTimer);
        this.modules.save();
        this.recordMatchState('closed');
        const extraction = this.store.finish('partial', this.extractDetails());
        this.meta.closedAt = Date.now();
        this.writeMeta();
        this.log.close();
        this.engine.parser.abort();
        this.source?.destroy(); // the parser only knows its source once it has started
        const ended = await Promise.allSettled([extraction, finished(this.log.out), this.agent?.done, this.reading, this.source?.released]);
        this.requested.finish(true);
        this.settle();
        const failed = ended.find(({ status }) => status === 'rejected');
        if (failed) throw failed.reason;
    }

    info() {
        return { id: this.id, kind: this.kind, url: this.url ?? null, dir: this.dir, status: this.status, sync: this.scheduler.status(), teamNames: this.teamNames };
    }
}
