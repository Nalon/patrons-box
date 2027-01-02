#!/usr/bin/env node
// Deadlock broadcast event engine + soul-bag overlay.
//
//   npm start                              start the app; with Following on (control page, off by default) it reads the
//                                          observer's broadcast URL and clock from console.log
//   npm start -- --url <url|matchId_key> [--no-backfill]
//   npm start -- --match <matchId> [--final]      a finished match: downloads Valve's replay, plays it at real time
//                                                 (sync the clock to the in-game replay), or --final: all at once
//   npm start -- --demo <file.dem> [--speed 4] [--final]
//   npm start -- --archive data/<matchId_key> [--speed 4]
// Options: --port 8787 (0: any free port)  --data ./data  --log <console.log path>  --no-log  --cdn http://dist1-ord1.steamcontent.com/tv
//          --no-retain (don't keep a copy of the replay or fragments: for tests)  --dev <module id> (reload it on changes)
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, statSync, watch } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import {
    checkConsoleLog, consoleLogAt, defaultDataDir, DEFAULT_CDN_BASE, DEFAULT_TEAM_NAMES, demoId, findRecording, fetchReplay, HeroIcons, ItemIcons,
    locateConsoleLog, ObserverLog, parseBroadcastInput, replayFile, writeJson,
} from '@patrons-box/core';
import { AutoPurge, changedAutoPurge, DEFAULT_AUTO_PURGE, savedAutoPurge } from './auto-purge.js';
import { parseConnectRequest } from './connect-input.js';
import { startServer } from './http.js';
import { canBrowse, pickDeadlockFile } from './pick-file.js';
import { FINAL_SPEED, Session } from './session.js';
import { randomUUID } from 'node:crypto';
import {
    moduleSettings, programSource, programSources, pruneBroadcastSources,
    saveSourceOptions, sourcePositionChoice, sourceSizes, syncBroadcastSettings,
} from './modules/browser.js';
import { invalidateCaches } from './modules/cache.js';
import { matchSummary } from './modules/library.js';
import { MatchImport } from './match-import.js';
import { inspectionPages, modulesRoot, refreshModules, registry, settingValue } from './modules/loader.js';
import { publicMatchId } from './modules/world.js';
import { invalidateMatchCoverage, matchCoverage } from './match-coverage.js';
import {
    nextQueueSeq, orderImportQueueStatus, pruneReplaceJobs, recoverReplacements, replaceJobsStatus, stopReplacements,
} from './replace-with-replay.js';
import { applyPlayerAttribution, extractedMatchIds, playerFromBody } from './player-import.js';

const DEFAULT_PORT = 8787;

/** A console.log untouched for this long is probably from an earlier launch. */
const LOG_QUIET_MS = 15 * 60_000;

function parseArgs(argv) {
    const a = { port: DEFAULT_PORT, data: defaultDataDir, cdn: DEFAULT_CDN_BASE, speed: 1, log: null, noLog: false, backfill: true };
    for (let i = 0; i < argv.length; i++) {
        const k = argv[i], v = () => argv[++i];
        if (k === '--url') a.url = v();
        else if (k === '--demo') a.demo = v();
        else if (k === '--match') a.match = v();
        else if (k === '--final') a.speed = FINAL_SPEED;
        else if (k === '--archive') a.archive = v();
        else if (k === '--speed') a.speed = Number(v());
        else if (k === '--port') a.port = Number(v());
        else if (k === '--data') a.data = path.resolve(v());
        else if (k === '--log') a.log = v();
        else if (k === '--no-log') a.noLog = true;
        else if (k === '--no-retain') a.noRetain = true;
        else if (k === '--dev') a.dev = v();
        else if (k === '--backfill') a.backfill = true;   // default; kept for old command lines
        else if (k === '--no-backfill') a.backfill = false;
        else if (k === '--cdn') a.cdn = v().replace(/\/$/, '');
        else if (k === '--help' || k === '-h') { console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 12).join('\n')); process.exit(0); }
        else throw new Error(`unknown option ${k}`);
    }
    return a;
}

const LOG_PROBLEMS = {
    disabled: 'the app was started with --no-log',
    'not-found': 'Deadlock was not found in Steam\'s usual folders. Choose its location in the app',
    'path-missing': 'the Deadlock location can\'t be reached',
    'no-log': 'there is no console.log. Launch Deadlock with -condebug',
    unreadable: 'console.log can\'t be opened',
    lost: 'console.log can no longer be read',
};
const fmt = (s) => (s == null ? '--:--' : `${s < 0 ? '-' : ''}${Math.floor(Math.abs(s) / 60)}:${String(Math.floor(Math.abs(s) % 60)).padStart(2, '0')}`);
const readMeta = (dir) => { try { return JSON.parse(readFileSync(path.join(dir, 'meta.json'), 'utf8')); } catch { return null; } };
const teamNames = (names) => Object.fromEntries(Object.entries(DEFAULT_TEAM_NAMES).map(([side, fallback]) => {
    const name = names?.[side];
    return [side, typeof name === 'string' ? name.trim().slice(0, 80) || fallback : fallback];
}));

class App {
    constructor(args) {
        this.args = args;
        mkdirSync(args.data, { recursive: true });
        this.settingsFile = path.join(args.data, 'settings.json');
        this.settings = { broadcast: '', broadcastSources: [], teamNames: { ...DEFAULT_TEAM_NAMES }, autoPurge: { ...DEFAULT_AUTO_PURGE } };
        if (existsSync(this.settingsFile)) Object.assign(this.settings, JSON.parse(readFileSync(this.settingsFile, 'utf8')));
        pruneBroadcastSources(this.settings);
        this.settings.autoPurge = savedAutoPurge(this.settings.autoPurge);
        this.session = null;
        this.overlayMatch = null; // null = overlay follows the live match; otherwise a past match id
        this.observer = { log: null, lastUrl: null, anchor: null, stopped: false };
        // Off until the producer turns Following on; console.log is only read while it is on.
        this.observerLog = null;
        this.logProblem = null; // why Following turned itself off: a key of LOG_PROBLEMS
        this.followLog = this.settings.followConsole === true && !args.noLog && !(args.url || args.demo || args.archive || args.match);
        this.sessionIntent = 0;
        this.broadcast = () => {};
        this.helloAll = () => {};
        this.importQueue = []; // FIFO of { batchId, matchId, mode, status, error, enqueuedAt, updatedAt, _seq, player?, attributionOnly? }
        this._queueSeq = 0; // monotonic enqueue counter for newest-first importQueueStatus ties
        this.importDownloading = false;
        this.importReading = new Set(); // the kinds of import being read: 'final' and/or 'follow'
        this.importing = null; // MatchImport: the finished match a worker is reading
        this.replacing = new Map(); // match folder -> { reading: MatchImport|null }: broadcasts being replaced with Valve's replay
        this.replaceQueue = null; // resolves when the replay being read for one is done
        this.replaceJobs = []; // projected replace-with-replay jobs (separate from importQueue FIFO)
        this.fetching = null; // current import job (backward-compatible single-fetch snapshot)
        this.deletions = new Map(); // folder -> the deletion under way (match-deletion.js)
        this.reextracting = new Set(); // { folder } for each match whose extract is being rebuilt
        this.autoPurge = new AutoPurge(this);
        this.lastAutoPurge = null; // { at, deletedCount, skippedCount, errors } of the last pass since the app started
        this._matchesListCache = null; // { fingerprint, payload }
        setInterval(() => this.broadcast('matches', this.matchesPayload(), 'control'), 5000);
    }

    /** Fingerprint the data directory + known match folders so periodic polls can skip full re-scans. */
    matchListFingerprint() {
        const root = statSync(this.args.data, { throwIfNoEntry: false });
        const parts = [`${root?.mtimeMs ?? 0}:${root?.size ?? 0}`];
        try {
            for (const entry of readdirSync(this.args.data, { withFileTypes: true })) {
                if (!entry.isDirectory() || entry.name.startsWith('_')) continue;
                const info = statSync(path.join(this.args.data, entry.name), { throwIfNoEntry: false });
                parts.push(`${entry.name}:${info?.mtimeMs ?? 0}`);
            }
            const cache = path.join(this.args.data, '_replays');
            const replays = statSync(cache, { throwIfNoEntry: false });
            parts.push(`_replays:${replays?.mtimeMs ?? 0}:${replays?.size ?? 0}`);
        } catch { /* directory may disappear mid-scan in tests */ }
        return parts.join('|');
    }

    invalidateMatchList() {
        this._matchesListCache = null;
        invalidateMatchCoverage();
    }

    /** Live updates go to the control page always, and to overlays unless they're pinned to a past match. */
    /** Send the live roster to Studio, at most a few times a second (players join in bursts). */
    sendRoster() {
        if (this.rosterTimer) return;
        this.rosterTimer = setTimeout(() => {
            this.rosterTimer = null;
            this.broadcast('roster', this.rosterPayload(), 'control');
        }, 250);
        this.rosterTimer.unref?.();
    }

    live(type, data) {
        this.broadcast(type, data, 'control');
        if (!this.overlayMatch) this.broadcast(type, data, 'overlay');
    }

    // ---- match history -------------------------------------------------------------------------
    /** Every stored match, newest first. One an import is still reading counts as not read yet, one being deleted as gone. */
    listMatches(options) {
        const rows = this.storedMatches(options).filter((row) => !this.deletions.has(row.folder));
        const folder = this.importing?.folder;
        return folder ? rows.map((row) => (row.folder === folder ? { ...row, state: 'downloaded' } : row)) : rows;
    }

    storedMatches({ force = false } = {}) {
        const fingerprint = this.matchListFingerprint();
        if (!force && this._matchesListCache?.fingerprint === fingerprint) {
            // Refresh only the live flag / session pointer without re-reading every meta.json.
            const liveDir = this.session ? path.basename(this.session.dir) : null;
            return this._matchesListCache.rows.map((row) => {
                if (row.folder === liveDir) {
                    const live = { ...row, ...this.session.meta, live: true, recording: this.recording(this.session.dir)?.kind ?? row.recording };
                    delete live.coverage; // never flag an active live recording as partial
                    return live;
                }
                return { ...row, live: false };
            });
        }
        const out = [];
        const folders = new Set();
        for (const entry of readdirSync(this.args.data, { withFileTypes: true })) {
            const name = entry.name;
            if (!entry.isDirectory() || name.startsWith('_')) continue;
            const dir = path.join(this.args.data, name);
            const live = this.session?.dir === dir;
            const meta = live ? this.session.meta : readMeta(dir);
            if (!meta) continue;
            folders.add(name);
            const row = { ...meta, folder: name, live, recording: this.recording(dir)?.kind ?? null };
            const coverage = matchCoverage(dir, meta, { live });
            if (coverage) row.coverage = coverage;
            out.push(row);
        }
        const cache = path.join(this.args.data, '_replays');
        const replaced = new Set(out.filter((match) => match.replacedFrom).map((match) => publicMatchId(match.id)));
        const namedMatches = new Map(out.filter((match) => match.teamNames).map((match) => [publicMatchId(match.id), match.teamNames]));
        for (const entry of existsSync(cache) ? readdirSync(cache, { withFileTypes: true }) : []) {
            const id = /^(\d{1,12})\.dem\.compressed$/.exec(entry.name)?.[1];
            if (!entry.isFile() || !id || folders.has(`${id}-demo`) || replaced.has(id)) continue;
            const folder = `${id}-demo`;
            const stored = lstatSync(path.join(this.args.data, folder), { throwIfNoEntry: false });
            if (stored && !stored.isDirectory()) continue;
            const cached = this.cachedReplay(folder);
            if (cached) out.push({ ...cached, folder, teamNames: namedMatches.get(id), live: false, recording: 'demo' });
        }
        const rows = out.sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0));
        this._matchesListCache = { fingerprint, rows: rows.map((row) => ({ ...row, live: false })) };
        return rows;
    }

    recording(dir) {
        try { return findRecording(dir, this.args.data); } catch { return null; }
    }

    cachedReplay(folder) {
        const id = /^(\d{1,12})-demo$/.exec(folder)?.[1];
        if (!id) return null;
        const file = statSync(replayFile(this.args.data, id), { throwIfNoEntry: false });
        return file?.isFile() ? { id, kind: 'demo', state: 'downloaded', startedAt: file.mtimeMs } : null;
    }

    matchesPayload() {
        return {
            matches: this.listMatches(),
            live: this.session ? path.basename(this.session.dir) : null,
            overlay: this.overlayMatch,
            importQueue: this.importQueueStatus(),
        };
    }

    importQueueStatus() {
        pruneReplaceJobs(this);
        const imports = this.importQueue.map(({ batchId, matchId, mode, status, error, enqueuedAt, updatedAt, _seq, player, attributionOnly }) => ({
            batchId, matchId, mode, status, error: error ?? null, enqueuedAt, updatedAt, _seq,
            player: player ?? null,
            attributionOnly: attributionOnly === true,
        }));
        // Display newest-first across imports and replace jobs; `this.importQueue` stays FIFO for execution.
        return orderImportQueueStatus([...imports, ...replaceJobsStatus(this)]);
    }

    /**
     * Enqueue finished-match imports (FIFO). Replaces the old single-flight `this.fetching` rejection.
     * Optional `player: { accountId, personaName }` stamps attribution after extract (or immediately for
     * matches already in the library). Skips IDs already active in the queue (cross-request dedupe).
     * @returns {{ batchId: string, queue: object[], skipped: string[], attributed: string[] }}
     */
    enqueueFinishedMatches(matchIds, mode = 'final', options = {}) {
        if (!['download', 'final', 'follow'].includes(mode)) throw new Error("mode must be 'final', 'follow', or 'download'");
        const player = playerFromBody({ player: options.player }) ?? playerFromBody(options);
        const ids = [];
        const seen = new Set();
        for (const raw of matchIds) {
            const id = String(raw ?? '').trim();
            if (!/^\d{1,12}$/.test(id)) throw new Error('match ID must be a number, e.g. 151783842');
            if (seen.has(id)) continue;
            seen.add(id);
            ids.push(id);
        }
        if (!ids.length) throw new Error('matches must be a non-empty array of match IDs');
        if (mode === 'follow' && ids.length > 1) throw new Error('Follow along plays in real time, so it takes one match at a time');

        const active = new Set(
            this.importQueue
                .filter((job) => !['done', 'error'].includes(job.status))
                .map((job) => job.matchId),
        );
        // Only successful extracts count as present (finished/ended). downloaded / error /
        // closed / in-progress still need extract + attribution. Active queue jobs are
        // skipped via `active` above — no extra lock needed.
        const present = extractedMatchIds(this.listMatches());

        const batchId = randomUUID();
        const now = Date.now();
        const skipped = [];
        const attributed = [];
        for (const matchId of ids) {
            if (active.has(matchId)) {
                skipped.push(matchId);
                continue;
            }
            const already = present.has(matchId);
            // From-player imports: matches already extracted in the library only get
            // attribution — no second download. Match IDs tab without player context is unchanged.
            if (already && player) {
                this.importQueue.push({
                    batchId, matchId, mode, status: 'queued', error: null, enqueuedAt: now, updatedAt: now,
                    _seq: nextQueueSeq(this), player, attributionOnly: true,
                });
                attributed.push(matchId);
                continue;
            }
            this.importQueue.push({
                batchId, matchId, mode, status: 'queued', error: null, enqueuedAt: now, updatedAt: now,
                _seq: nextQueueSeq(this), player, attributionOnly: false,
            });
        }
        this.broadcast('import-queue', this.importQueueStatus(), 'control');
        this.broadcast('matches', this.matchesPayload(), 'control');
        this.downloadImports();
        return {
            batchId,
            queue: this.importQueueStatus().filter((row) => row.batchId === batchId),
            skipped,
            attributed,
        };
    }

    /**
     * Take waiting imports off the queue: the listed ones, or every one with `all`. One that is downloading or being read keeps going.
     * @param {{ all?: boolean, items?: { batchId: string, matchId: string }[] }} request
     */
    removeQueuedImports({ all = false, items = [] }) {
        const listed = (job) => items.some((item) => item?.batchId === job.batchId && String(item.matchId) === job.matchId);
        const removed = this.importQueue.filter((job) => ['queued', 'waiting'].includes(job.status) && (all || listed(job)));
        if (!removed.length) throw new Error('That import has already started or is no longer in the queue');
        this.importQueue = this.importQueue.filter((job) => !removed.includes(job));
        this.broadcast('import-queue', this.importQueueStatus(), 'control');
        this.broadcast('matches', this.matchesPayload(), 'control');
        return { removed: removed.length };
    }

    updateImportJob(job, patch) {
        Object.assign(job, patch, { updatedAt: Date.now() });
        // `fetching` follows the download; reading an earlier match beside it must not replace its progress.
        if (job.status === 'done' || job.status === 'waiting' || job.status === 'extracting' && this.importDownloading) {
            /* cleared once the queue is idle */
        } else if (job.status === 'error') {
            this.fetching = { matchId: job.matchId, mode: job.mode, stage: 'error', error: job.error };
            this.broadcast('fetch', this.fetching, 'control');
        } else {
            this.fetching = {
                matchId: job.matchId,
                mode: job.mode,
                stage: job.status === 'queued' ? 'queued' : job.status,
                error: null,
            };
            this.broadcast('fetch', this.fetching, 'control');
        }
        this.broadcast('import-queue', this.importQueueStatus(), 'control');
    }

    /**
     * Imports run in two steps, each one match at a time: download, then read. A download never waits for the
     * match before it to be read. Final stats are read in a worker beside the active match; Follow along opens the
     * match, so it waits until the active one has ended.
     */
    async downloadImports() {
        if (this.importDownloading) return;
        this.importDownloading = true;
        try {
            for (let job; (job = this.importQueue.find((entry) => entry.status === 'queued'));) {
                await this.runImportStep(job, async () => {
                    if (job.attributionOnly && job.player) {
                        this.updateImportJob(job, { status: 'extracting' });
                        const result = applyPlayerAttribution(this, job.matchId, job.player);
                        if (result.updated === 0 && result.missingMeta > 0) {
                            this.updateImportJob(job, {
                                status: 'error',
                                error: 'Match is downloaded but not extracted yet — retry to extract, then attribution can apply',
                            });
                            return;
                        }
                        this.updateImportJob(job, { status: 'done' });
                        return;
                    }
                    this.updateImportJob(job, { status: 'downloading' });
                    job.file = await this.downloadFinishedMatch(job);
                    this.updateImportJob(job, { status: job.mode === 'download' ? 'done' : 'waiting' });
                });
                this.readImports();
            }
        } finally {
            this.importDownloading = false;
            this.importsIdle();
        }
    }

    readImports() {
        this.readImportsOf('final');
        this.readImportsOf('follow');
    }

    async readImportsOf(mode) {
        if (this.importReading.has(mode)) return;
        this.importReading.add(mode);
        try {
            for (let job; !this.closing && (job = this.importQueue.find((entry) => entry.status === 'waiting' && entry.mode === mode));) {
                if (mode === 'follow') {
                    while (this.importing?.folder === `${job.matchId}-demo`) await this.importing.done.catch(() => {});
                    await this.activeMatchSettled();
                    if (!this.importQueue.includes(job)) continue; // removed while it waited
                }
                await this.runImportStep(job, async () => {
                    this.updateImportJob(job, { status: 'extracting' });
                    await this.readFinishedMatch(job);
                    if (job.player) applyPlayerAttribution(this, job.matchId, job.player);
                    this.updateImportJob(job, { status: 'done' });
                });
            }
        } finally {
            this.importReading.delete(mode);
            this.importsIdle();
        }
    }

    async runImportStep(job, step) {
        try {
            await step();
        } catch (error) {
            this.log(`finished match ${job.matchId}: ${error.message}`);
            this.updateImportJob(job, { status: 'error', error: error.message });
        }
        this.invalidateMatchList();
        this.broadcast('matches', this.matchesPayload(), 'control');
    }

    /** Resolves once no match is streaming, being read or playing, so opening another one cuts nothing off. */
    async activeMatchSettled() {
        for (;;) {
            const change = this.sessionChange;
            await change;
            if (change !== this.sessionChange) continue; // another match was opened meanwhile
            if (!this.session?.running) return;
            await this.session.settled;
        }
    }

    importsIdle() {
        if (this.importDownloading || this.importReading.size) return;
        this.fetching = null;
        this.broadcast('fetch', null, 'control');
        // Drop finished jobs older than a few minutes so the queue stays bounded.
        const cutoff = Date.now() - 10 * 60_000;
        this.importQueue = this.importQueue.filter((job) =>
            !['done', 'error'].includes(job.status) || job.updatedAt >= cutoff);
        pruneReplaceJobs(this, cutoff);
        this.broadcast('import-queue', this.importQueueStatus(), 'control');
    }

    getMatch(folder) {
        if (!folder || /[/\\:]/.test(folder) || /[. ]$/.test(folder) || folder.startsWith('_') || [...folder].some((character) => character < ' ' || character === '\u007f')) return null;
        if (this.deletions.has(folder)) return null;
        const dir = path.join(this.args.data, folder);
        const entry = lstatSync(dir, { throwIfNoEntry: false });
        if (entry && !entry.isDirectory()) return null;
        const local = !!entry;
        const cached = this.cachedReplay(folder);
        if (!local && !cached) return null;
        if (this.session?.dir === dir) {
            return { id: this.session.id, folder, dir, live: true, meta: this.session.meta, teamNames: this.session.teamNames, recording: this.recording(dir)?.kind ?? null };
        }
        let meta = readMeta(dir) ?? cached;
        if (!meta) return null;
        if (this.importing?.folder === folder) meta = { ...meta, state: 'downloaded' };
        const names = meta.teamNames ?? (cached && this.listMatches().find((row) => row.folder === folder)?.teamNames);
        const match = { id: meta.id ?? folder, folder, dir, live: false, meta, teamNames: teamNames(names), recording: this.recording(dir)?.kind ?? null };
        const coverage = matchCoverage(dir, meta, { live: false });
        if (coverage) match.coverage = coverage;
        return match;
    }

    storeMatchTeams(match, names) {
        const rows = this.listMatches().filter((row) => publicMatchId(row.id) === publicMatchId(match.id));
        for (const row of rows) {
            if (row.live) {
                this.session.setTeamNames(names);
                this.session.teamNamesCarried = false;
                this.settings.teamNames = names;
                continue;
            }
            if (this.importing?.folder === row.folder) {
                this.importing.setTeamNames(names);
                continue;
            }
            this.replacing.get(row.folder)?.reading?.setTeamNames(names);
            const dir = path.join(this.args.data, row.folder);
            mkdirSync(dir, { recursive: true });
            const meta = readMeta(dir) ?? this.cachedReplay(row.folder);
            if (meta) writeJson(path.join(dir, 'meta.json'), { ...meta, teamNames: names });
        }
    }

    observerPayload() {
        return { log: this.observer.log, lastUrl: this.observer.lastUrl?.url ?? null, anchored: !!this.observer.anchor, stopped: this.observer.stopped, following: this.followLog,
            problem: this.logProblem, quietSince: this.observer.quietSince ?? null,
            path: this.settings.deadlockPath ?? null, fixedPath: this.args.log ?? null, canBrowse };
    }

    // ---- snapshots for clients -------------------------------------------------------------------
    snapshot(role = 'control') {
        const s = this.session;
        const sizes = sourceSizes();
        if (role === 'overlay' && this.overlayMatch) {
            const m = this.getMatch(this.overlayMatch);
            return {
                settings: { ...this.settings, teamNames: m?.teamNames ?? this.settings.teamNames },
                program: programSource(this.settings),
                programs: programSources(this.settings),
                sourceSizes: sizes,
                session: { id: m?.id, pinned: true, sync: { displayClock: m?.meta?.matchClock ?? null } },
            };
        }
        return {
            settings: { ...this.settings, teamNames: s?.teamNames ?? this.settings.teamNames },
            program: programSource(this.settings),
            programs: programSources(this.settings),
            sourceSizes: sizes,
            session: s?.info() ?? null,
            observer: this.observerPayload(),
            ...(role === 'control' ? {
                history: this.matchesPayload(),
                roster: this.rosterPayload(),
                teamNamesCarried: !!s?.teamNamesCarried,
                fetching: this.fetching ?? null,
                importQueue: this.importQueueStatus(),
                lastAutoPurge: this.lastAutoPurge,
            } : {}),
        };
    }

    /**
     * The players graphics show, for Studio's player pickers: the pinned past match's roster, else the live match's.
     * `player` is the slot a `player` setting or option stores (1-12).
     */
    rosterPayload() {
        const pick = ({ player, name, team, hero }) => ({ player, name: name ?? null, team: team ?? null, hero: hero ?? null });
        if (this.overlayMatch) return this.pinnedRoster?.folder === this.overlayMatch ? this.pinnedRoster.players : [];
        const roster = this.session?.engine?.roster;
        if (!roster) return [];
        return [...roster.values()].map(({ index, ...rest }) => pick({ player: index, ...rest })).sort((a, b) => a.player - b.player);
    }

    /** Load a pinned past match's roster (read from its saved summary) and send it to Studio. */
    loadPinnedRoster(folder) {
        if (this.pinnedRoster?.folder === folder) return;
        matchSummary(this, folder).then((summary) => {
            if (this.overlayMatch !== folder) return;
            const players = (summary?.roster ?? []).filter((p) => p.player != null)
                .map(({ player, name, team, hero }) => ({ player, name: name ?? null, team: team ?? null, hero: hero ?? null }));
            this.pinnedRoster = { folder, players };
            this.broadcast('roster', players, 'control');
        }).catch((error) => this.log(`roster of ${folder} unavailable: ${error.message}`));
    }

    log(...m) { console.log(new Date().toLocaleTimeString('en-GB'), ...m); }

    /**
     * A finished match by ID: fetch Valve's replay (kept in data/_replays/) and read it.
     * mode 'follow' = play it as the next match in real time (the producer syncs the clock to the in-game replay),
     * 'final' = read it all at once without opening it (the default), 'download' = fetch only.
     * Queued via enqueueFinishedMatches — concurrent requests no longer reject with "already fetching".
     */
    loadFinishedMatch(matchId, mode = 'final', options = {}) {
        return this.enqueueFinishedMatches([matchId], mode, options);
    }

    /** Get the replay of a queued import; returns its path. */
    async downloadFinishedMatch({ matchId, mode }) {
        await Promise.allSettled(this.deletions.values()); // don't take a replay that is about to be deleted for a finished download
        this.log(`finished match ${matchId}: getting the replay`);
        return fetchReplay(this.args.data, matchId, (progress) => {
            this.fetching = { matchId, mode, ...progress, stage: 'downloading' };
            this.broadcast('fetch', this.fetching, 'control');
        });
    }

    /** Read a downloaded import. 'final' resolves once it has been read to the end; 'follow' once it plays. */
    async readFinishedMatch({ matchId, mode, file }) {
        const folder = `${matchId}-demo`;
        if (mode === 'follow') {
            // The producer picked a match to play, so Following no longer opens the next live one.
            this.selectInput();
            await this.startSession({ kind: 'demo', input: file, speed: 1 });
        } else await this.importFinalStats(matchId, folder, file);
        invalidateCaches({ dataDir: this.args.data, folder });
    }

    /** Read a finished match in a worker thread. The active match, its team names and Following stay as they are. */
    async importFinalStats(matchId, folder, file) {
        const open = this.session && path.basename(this.session.dir) === folder ? this.session : null;
        if (open?.complete && !open.running) return; // read to its end already
        if (open) throw new Error('It is open in Studio. Let it play to its end or clear it there, then retry');
        if (this.overlayMatch === folder) throw new Error('It is pinned to the graphics. Unpin it, then retry to read it again');
        const reading = new MatchImport(folder, {
            session: this.sessionOptions({ kind: 'demo', input: file, speed: FINAL_SPEED }),
            savedTeamNames: this.savedTeamNames(matchId),
            previewModule: this.args.dev,
        });
        this.importing = reading;
        reading.on('opened', () => this.broadcast('matches', this.matchesPayload(), 'control'));
        reading.on('hero', (hero) => { this.heroIcons?.get(hero).catch(() => {}); });
        this.log(`reading match ${matchId} -> ${reading.dir}`);
        try {
            await reading.done;
            this.log(`read match ${matchId}`);
        } finally {
            this.importing = null;
            // Names set in the worker's last moments may have come too late for it to save.
            const meta = reading.teamNames && readMeta(reading.dir);
            if (meta) writeJson(path.join(reading.dir, 'meta.json'), { ...meta, teamNames: reading.teamNames });
        }
    }

    savedTeamNames(id) {
        return this.listMatches().find((row) => publicMatchId(row.id) === publicMatchId(id) && row.teamNames)?.teamNames;
    }

    /** The `Session` options every match shares, however it is read. */
    sessionOptions(opts) {
        return { dataDir: this.args.data, cdnBase: this.args.cdn, backfill: this.args.backfill, speed: this.args.speed,
            teamNames: this.settings.teamNames, retainRecording: !this.args.noRetain, allItems: !!this.args.dev, ...opts };
    }

    startSession(opts, observerId) {
        const intent = this.sessionIntent;
        const next = (this.sessionChange ?? Promise.resolve()).then(() => {
            if (observerId && (intent !== this.sessionIntent || this.observer.matchId !== observerId ||
                this.session?.kind === 'broadcast' && this.session.id === observerId)) return;
            return this.switchSession(opts, observerId);
        });
        this.sessionChange = next.catch((error) => this.log(`could not start match: ${error.message}`));
        return next;
    }

    async switchSession(opts, observerId) {
        if (this.closing) return;
        // It may have been deleted while this waited for its turn, and a Session would create its folder again.
        if (opts.kind !== 'broadcast' && !existsSync(opts.input)) throw new Error(`file not found: ${opts.input}`);
        const previous = this.session;
        if (previous) {
            this.log(`closing match ${previous.id} (final data kept in ${previous.dir})`);
            await previous.stop().catch((error) => this.log(`could not finish extraction: ${error.message}`));
        }
        if (this.closing) return;
        // Never two writers in one match folder: opening a match takes over from an import reading it.
        while (opts.kind === 'demo' && this.importing?.folder === (opts.outputDir ? path.basename(opts.outputDir) : `${demoId(opts.input)}-demo`)) {
            await this.importing.stop('It was opened in Studio while it was being read');
        }
        const s = new Session({ ...this.sessionOptions(opts), namesForMatch: (id) => this.savedTeamNames(id) });
        s.startedByObserver = Boolean(observerId);
        // Team names carry over from the previous match (best guess for a series), but sides can swap.
        s.teamNamesCarried = !!previous && !s.savedTeamNames;
        this.settings.teamNames = { ...s.teamNames };
        this.session = s;
        this.invalidateMatchList();
        this.log(`session ${s.id} (${s.kind}) -> ${s.dir}`);
        if (s.kind === 'broadcast' && s.id === this.observer.matchId && this.observer.anchor) s.clock.setAuto(this.observer.anchor);
        s.on('status', (st) => {
            if (st.state === 'streaming') s.streamStarted = true;
            if (this.session !== s) return;
            if (st.state !== 'streaming') this.log(`[${s.id}] ${st.state}${st.reason ? `: ${st.reason}` : ''}`);
            this.live('status', s.info());
            if (st.state !== 'streaming') {
                this.invalidateMatchList();
                this.broadcast('matches', this.matchesPayload(), 'control');
            }
        });
        s.on('detected', (e) => {
            if (this.session !== s) return;
            // Fetch each player's hero icon as soon as the roster is known, so graphics never wait for one on air.
            if (e.type === 'player' && e.hero > 0) this.heroIcons?.get(e.hero).catch(() => {});
            if (e.type === 'player' && !this.overlayMatch) this.sendRoster();
            if (e.type.startsWith('bag_') || e.type === 'kill') this.log(`detected ${fmt(e.clock)} ${describe(s, e)}`);
        });
        s.on('released', (e) => {
            if (this.session !== s) return;
            if (e.type === 'kill') this.live('kill', e);
        });
        s.uiTimer = setInterval(() => {
            if (this.session !== s) return clearInterval(s.uiTimer);
            this.live('clock', s.scheduler.status());
        }, 250);
        s.run();
        this.helloAll();
        return s;
    }

    /**
     * Start reading console.log (match to follow, clock anchors). Looks for it once: when Following can't work, it is
     * turned off and `logProblem` tells the producer what to do. Returns whether the log is being read.
     */
    async startObserverLog() {
        if (this.observerLog) return true;
        const attempt = this.logAttempt = {};
        const problem = this.args.noLog ? 'disabled' : await this.openObserverLog(attempt);
        if (this.logAttempt !== attempt) return !!this.observerLog; // turned off, or tried again, meanwhile
        if (problem) this.failObserverLog(problem);
        else this.logProblem = null;
        return !problem;
    }

    async openObserverLog(attempt) {
        const chosen = this.args.log ?? this.settings.deadlockPath;
        const log = chosen ? await checkConsoleLog(chosen) : await locateConsoleLog();
        if (this.logAttempt !== attempt) return null;
        if (!log) return 'not-found';
        if (!log.folder) return 'path-missing';
        if (!log.exists) return 'no-log';
        // Following may be turned on before the game starts, so an old log is only worth a hint.
        await this.readObserverLog(log.file, Date.now() - log.modified > LOG_QUIET_MS ? log.modified : null);
        return this.observerLog ? null : 'unreadable';
    }

    /** Following can't work: turn it off, so nothing keeps trying, and say why. */
    failObserverLog(problem) {
        this.stopObserverLog();
        this.logProblem = problem;
        this.log(`Following is off: ${LOG_PROBLEMS[problem]}`);
        if (!this.args.noLog) {
            this.settings.followConsole = false;
            this.saveSettings();
        }
        this.followLog = false;
        this.broadcast('observer', this.observerPayload(), 'control');
    }

    /** Open the match the observer is watching, unless it is open already or they stopped watching it. */
    async followObserver() {
        const { lastUrl, matchId, stopped } = this.observer;
        if (!this.followLog || !lastUrl || stopped) return;
        if (this.session?.kind === 'broadcast' && this.session.id === matchId) return;
        await this.startSession({ kind: 'broadcast', input: lastUrl.url }, matchId);
    }

    async readObserverLog(file, quietSince) {
        this.observer.log = file;
        this.observer.quietSince = quietSince;
        this.broadcast('observer', this.observerPayload(), 'control');
        const w = new ObserverLog(file);
        this.observerLog = w;
        const current = (handler) => (value) => { if (this.observerLog === w) handler(value); }; // a read can finish after stop
        w.on('url', current((u) => {
            this.observer.lastUrl = u;
            const id = /\/(\d+_\d+)$/.exec(u.url)?.[1];
            if (id !== this.observer.matchId) {
                if (this.session && this.session.id === this.observer.matchId) this.session.clock.clearAuto();
                this.observer.anchor = null;
            }
            this.observer.matchId = id;
            // From the log so far: the match counts as being watched if it plays, or was opened moments ago. In a log
            // nobody writes to, that was an earlier launch of the game.
            this.observer.stopped = !!u.history && (!!this.observer.quietSince || !u.active && (u.stopped || Date.now() - u.at > LOG_QUIET_MS));
            this.broadcast('observer', this.observerPayload(), 'control');
            this.log(`observer broadcast: ${u.url}${u.history ? ' (from log history)' : ''}`);
            if (this.observer.stopped) this.log('  (observer is no longer watching it: waiting for the next match)');
            this.followObserver().catch(() => {});
        }));
        w.on('anchor', current((a) => {
            this.observer.anchor = a;
            if (!a.history) this.observer.stopped = false;
            this.log(`clock anchor: client at tick ${a.tick} (${a.state})${a.history ? ' from log history' : ''}`);
            if (this.session?.kind === 'broadcast' && this.session.id === this.observer.matchId) this.session.clock.setAuto(a);
            this.broadcast('observer', this.observerPayload(), 'control');
        }));
        w.on('stop', current(() => {
            this.observer.stopped = true;
            this.observer.anchor = null;
            this.log('observer stopped watching the broadcast');
            this.session?.clock.clearAuto();
            this.broadcast('observer', this.observerPayload(), 'control');
        }));
        w.on('active', current(({ restarted }) => {
            const wasQuiet = !!this.observer.quietSince;
            this.observer.quietSince = null;
            this.broadcast('observer', this.observerPayload(), 'control');
            // The log had only paused, and the match in it still plays.
            if (wasQuiet && !restarted && this.observer.lastUrl?.active) {
                this.observer.stopped = false;
                this.followObserver().catch(() => {});
            }
        }));
        w.on('error', current((e) => {
            this.log(`log watcher: ${e.message}`);
            this.failObserverLog('lost');
        }));
        try {
            await w.start();
        } catch (error) {
            this.log(`log watcher: ${error.message}`);
            if (this.observerLog === w) this.detachObserverLog();
            return;
        }
        if (this.observerLog !== w) { w.stop(); return; } // turned off while the history was being read
        this.log(`watching ${file}`);
    }

    /** Stop reading console.log. The open match keeps its clock, running on from the last position read. */
    stopObserverLog() {
        this.logAttempt = null;
        this.logProblem = null;
        if (this.observerLog) this.log('stopped reading console.log');
        this.detachObserverLog();
    }

    detachObserverLog() {
        this.observerLog?.stop();
        this.observerLog = null;
        this.observer = { log: null, lastUrl: null, anchor: null, stopped: false };
    }

    /** module dev: reload one module when its files change and rebuild its state from the match so far. */
    watchModule(id) {
        const dir = path.join(modulesRoot, id);
        if (!existsSync(dir)) throw new Error(`no module folder ${dir}`);
        let timer;
        const reload = async () => {
            await refreshModules(id);
            this.importing?.refreshModules();
            for (const { reading } of this.replacing.values()) reading?.refreshModules();
            const s = this.session;
            if (s) {
                s.refreshModules(registry);
                s.rebuildModules();
            }
            const error = registry.errors.find((entry) => entry.id === id);
            this.log(error ? `module ${id} failed to load: ${error.error}` : `module ${id} reloaded; open pages refresh themselves`);
        };
        watch(dir, { recursive: true }, () => {
            clearTimeout(timer);
            timer = setTimeout(() => reload().catch((e) => this.log(`module ${id} reload failed: ${e.message}`)), 250);
        });
        const module = registry.modules.get(id);
        for (const source of module?.manifest.sources ?? []) this.log(`source:   http://127.0.0.1:${this.args.port}/m/${id}/${source.id}   (demo data: add ?demo=1)`);
        if (!module) this.log(`module ${id} is not loaded: ${registry.errors.find((entry) => entry.id === id)?.error ?? 'see the control page'}`);
        this.log(`watching ${dir} for changes`);
    }

    saveSettings() { writeJson(this.settingsFile, this.settings); }

    selectInput(follow = false) {
        this.sessionIntent++;
        this.followLog = follow;
        this.broadcast('observer', this.observerPayload(), 'control');
    }

    async openUploadedReplay(file, mode) {
        this.selectInput();
        const session = await this.startSession({ kind: 'demo', input: file, uploaded: true, speed: mode === 'final' ? FINAL_SPEED : 1 });
        this.invalidateMatchList();
        if (session) invalidateCaches({ dataDir: this.args.data, folder: path.basename(session.dir) });
        this.broadcast('matches', this.matchesPayload(), 'control');
        return session;
    }

    async clearSession(session) {
        if (!session) return false;
        this.session = null;
        this.invalidateMatchList();
        clearInterval(session.uiTimer);
        await session.stop().catch((error) => this.log(`could not finish extraction: ${error.message}`));
        this.helloAll();
        return true;
    }

    cancelWaitingObserver() {
        const next = (this.sessionChange ?? Promise.resolve()).then(async () => {
            const session = this.session;
            if (this.followLog || !session?.startedByObserver || session.streamStarted ||
                session.engine.firstEntityTick !== null || session.status.state !== 'waiting') return false;
            return this.clearSession(session);
        });
        this.sessionChange = next;
        return next;
    }

    async command(name, body) {
        const s = this.session;
        switch (name) {
            case 'connect': {
                const request = parseConnectRequest(body, this.args.cdn);
                this.selectInput();
                const session = await this.startSession({
                    kind: 'broadcast',
                    input: request.url,
                    cdnBase: request.cdn,
                    ...(typeof request.backfill === 'boolean' ? { backfill: request.backfill } : {}),
                    ...(request.matchId ? { matchId: request.matchId } : {}),
                });
                return { session: { id: session?.id ?? request.id, kind: 'broadcast', url: session?.url ?? request.url, matchId: request.matchId } };
            }
            case 'replay':
                // Load a .dem file or an archived broadcast as the next match (a replay downloaded in the game
                // client, testing a match day). mode 'final' = all at once, otherwise real time.
                if (!['demo', 'archive'].includes(body.kind)) throw new Error('kind must be demo or archive');
                if (!body.input || !existsSync(String(body.input))) throw new Error(`file not found: ${body.input}`);
                this.selectInput();
                await this.startSession({ kind: body.kind, input: body.input, ...(body.mode ? { speed: body.mode === 'final' ? FINAL_SPEED : 1 } : {}) });
                return {};
            case 'open-match': {
                const match = this.getMatch(String(body.match));
                const recording = match && this.recording(match.dir);
                if (body.mode === 'resume' && match?.meta.kind === 'broadcast') {
                    const input = match.meta.url || match.id;
                    parseBroadcastInput(input, this.args.cdn);
                    this.selectInput();
                    await this.startSession({ kind: 'broadcast', input, speed: 1 });
                    return {};
                }
                if (!recording) throw new Error('recording is unavailable');
                this.selectInput();
                // A replay plays in the folder it was opened from: a replaced broadcast is not <matchId>-demo.
                const outputDir = recording.kind === 'demo' ? { outputDir: match.dir } : {};
                await this.startSession({ ...recording, ...outputDir, speed: body.mode === 'final' ? FINAL_SPEED : 1 });
                return {};
            }
            case 'finished-match': {
                // A finished match by ID: download its replay from Valve, then play it (progress: 'fetch' / import-queue).
                // Default mode is 'final' (analytics-speed extract). Pass mode:'follow' for real-time 1x.
                // Optional player: { accountId, personaName } keeps From-player attribution on retry.
                const id = String(body.match ?? '').trim();
                if (!/^\d{1,12}$/.test(id)) throw new Error('match ID must be a number, e.g. 151783842');
                const mode = ['download', 'follow', 'final'].includes(body.mode) ? body.mode : 'final';
                const queued = this.loadFinishedMatch(id, mode, { player: playerFromBody(body) });
                return { batchId: queued.batchId, queue: queued.queue, skipped: queued.skipped, attributed: queued.attributed };
            }
            case 'import-batch': {
                const mode = ['download', 'follow', 'final'].includes(body.mode) ? body.mode : 'final';
                const matches = body.matches;
                if (!Array.isArray(matches)) throw new Error('matches must be an array of match IDs');
                return this.enqueueFinishedMatches(matches, mode, { player: playerFromBody(body) });
            }
            case 'import-remove':
                return this.removeQueuedImports({ all: body.all === true, items: Array.isArray(body.items) ? body.items : [] });
            case 'follow':
                if (!await this.startObserverLog()) return { observer: this.observerPayload() }; // logProblem says why
                this.settings.followConsole = true;
                this.saveSettings();
                this.selectInput(true);
                await this.followObserver();
                return { observer: this.observerPayload() };
            case 'observer-browse':
                return { path: await pickDeadlockFile() };
            case 'observer-path': {
                // Where Deadlock or its console.log is. Empty: Steam's usual folders.
                if (this.args.log) throw new Error('The app was started with --log, which sets the path');
                const given = String(body.path ?? '').trim();
                if (given) this.settings.deadlockPath = (await consoleLogAt(given)).file;
                else delete this.settings.deadlockPath;
                this.saveSettings();
                if (this.observerLog) {
                    this.stopObserverLog();
                    await this.startObserverLog();
                }
                this.broadcast('observer', this.observerPayload(), 'control');
                return { observer: this.observerPayload() };
            }
            case 'stop-follow':
                this.settings.followConsole = false;
                this.saveSettings();
                this.stopObserverLog();
                this.selectInput(false);
                return { observer: this.observerPayload(), canceled: await this.cancelWaitingObserver() };
            case 'clear-match': {
                this.selectInput();
                const intent = this.sessionIntent;
                const next = (this.sessionChange ?? Promise.resolve()).then(() =>
                    intent === this.sessionIntent && this.clearSession(this.session));
                this.sessionChange = next;
                return { cleared: await next };
            }
            case 'sync': {
                if (!s) throw new Error('no session');
                const m = /^\s*(-?)(\d+):(\d{1,2}(?:\.\d+)?)\s*$/.exec(String(body.clock));
                if (!m || Number(m[3]) >= 60) throw new Error('clock must look like 7:01');
                s.syncToClock((m[1] ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])));
                return { sync: s.scheduler.status() };
            }
            case 'nudge':
                if (!s) throw new Error('no session');
                s.clock.nudge(Number(body.seconds) || 0);
                return { sync: s.scheduler.status() };
            case 'clear-offset':
                if (!s) throw new Error('no session');
                s.clock.offsetTicks = 0;
                if (s.clock.mode === 'manual') { s.clock.mode = 'none'; s.clock.anchorTick = null; }
                if (this.observer.anchor && s.kind === 'broadcast' && s.id === this.observer.matchId) s.clock.setAuto(this.observer.anchor);
                return { sync: s.scheduler.status() };
            case 'settings': {
                if ('broadcastBlank' in body && typeof body.broadcastBlank !== 'boolean') throw new Error('broadcastBlank must be true or false');
                const purge = this.settings.autoPurge;
                const nextPurge = 'autoPurge' in body ? changedAutoPurge(purge, body.autoPurge) : purge;
                if ('broadcastSources' in body) {
                    syncBroadcastSettings(this.settings, { broadcastSources: body.broadcastSources });
                } else if ('broadcast' in body) {
                    syncBroadcastSettings(this.settings, { broadcast: body.broadcast });
                }
                const choice = this.settings.broadcast;
                if ('position' in body || 'sourcePosition' in body) {
                    const position = body.position ?? body.sourcePosition;
                    const route = String(body.positionSource ?? choice?.split('?')[0] ?? '').split('?')[0];
                    const active = new Set([
                        ...(this.settings.broadcastSources ?? []),
                        choice,
                    ].map((value) => String(value ?? '').split('?')[0]).filter(Boolean));
                    // Legacy: positionSource must match the primary on-air route. Multi-source: any active route.
                    if (!route || (body.positionSource && !active.has(route))) {
                        throw new Error('The on-air source changed');
                    }
                    const normalized = sourcePositionChoice(position);
                    const positions = { ...this.settings.sourcePositions };
                    if (normalized == null) delete positions[route];
                    else positions[route] = normalized;
                    this.settings.sourcePositions = positions;
                }
                // Hides everything on /broadcast; the layers, their order and positions stay as they are.
                if ('broadcastBlank' in body) this.settings.broadcastBlank = body.broadcastBlank;
                if (body.teamNames) {
                    const names = teamNames({ ...this.settings.teamNames, ...body.teamNames });
                    if (s) this.storeMatchTeams(s, names);
                    this.settings.teamNames = names;
                }
                this.settings.autoPurge = nextPurge;
                this.saveSettings();
                this.helloAll();
                if (nextPurge.enabled && (!purge.enabled || nextPurge.days < purge.days)) this.autoPurge.run();
                return { settings: this.settings, program: programSource(this.settings) };
            }
            case 'source-settings': {
                const values = saveSourceOptions(this.settings, body);
                this.saveSettings();
                this.helloAll();
                return { values, program: programSource(this.settings) };
            }
            case 'inspection-settings': {
                const manifest = registry.modules.get(body.id)?.manifest;
                if (!manifest) throw new Error('unknown module');
                if (!inspectionPages(manifest).some(({ route }) => route === body.route)) throw new Error('unknown inspection page');
                const off = new Set(this.settings.inspectionsOff?.[manifest.id] ?? []);
                if (body.enabled) off.delete(body.route); else off.add(body.route);
                const others = { ...this.settings.inspectionsOff };
                delete others[manifest.id];
                this.settings.inspectionsOff = off.size ? { ...others, [manifest.id]: [...off] } : others;
                this.saveSettings();
                this.helloAll();
                return { enabled: !off.has(body.route) };
            }
            case 'module-settings': {
                const manifest = registry.modules.get(body.id)?.manifest;
                if (!manifest) throw new Error('unknown module');
                const values = moduleSettings(this, manifest);
                for (const definition of manifest.settings ?? []) {
                    if (!Object.hasOwn(body.values ?? {}, definition.key)) continue;
                    const value = body.values[definition.key];
                    if (!settingValue(definition, value)) throw new Error(`invalid setting ${definition.key}`);
                    values[definition.key] = value;
                }
                this.settings.modules = { ...this.settings.modules, [manifest.id]: values };
                this.saveSettings();
                this.helloAll();
                return { settings: values };
            }
            case 'swap-sides': {
                if (!s) throw new Error('no live match');
                const n = s.teamNames;
                this.storeMatchTeams(s, { 2: n[3], 3: n[2] });
                this.saveSettings();
                this.helloAll();
                return { teamNames: s.teamNames };
            }
            case 'names-ok':
                if (s) s.teamNamesCarried = false;
                this.helloAll();
                return {};
            case 'match-teams': {
                // Rename the teams of a past match (e.g. names were never set while it was live).
                const m = this.getMatch(String(body.match));
                if (!m) throw new Error('unknown match');
                this.storeMatchTeams(m, teamNames({ ...m.teamNames, ...body.teamNames }));
                this.saveSettings();
                this.helloAll();
                return {};
            }
            case 'overlay': {
                const id = body.match ?? null;
                if (id !== null) {
                    const m = this.getMatch(String(id));
                    if (!m) throw new Error('unknown match');
                    if (m.meta.state === 'downloaded') throw new Error('open and read the replay before showing it on air');
                    this.overlayMatch = m.live ? null : m.folder; // pinning the live match = following live
                } else this.overlayMatch = null;
                this.log(this.overlayMatch ? `overlay pinned to past match ${this.overlayMatch}` : 'overlay follows the live match');
                if (this.overlayMatch) this.loadPinnedRoster(this.overlayMatch);
                this.helloAll();
                return { overlay: this.overlayMatch };
            }
            default:
                throw new Error(`unknown command ${name}`);
        }
    }
}

function describe(s, e) {
    const n = (id) => (id == null ? '?' : s.engine.roster.get(id)?.name ?? `#${id}`);
    if (e.type === 'bag_drop') return `BAG DROPPED ${e.amount} by ${n(e.dropper)}`;
    if (e.type === 'bag_claim') return `BAG CLAIMED ${e.amount} by ${n(e.picker)} from ${n(e.dropper)} (${e.outcome}${e.confirmed ? ', confirmed' : ''})`;
    if (e.type === 'bag_expire') return `BAG EXPIRED ${e.amount} from ${n(e.dropper)}`;
    if (e.type === 'kill') return `KILL ${n(e.killer)} -> ${n(e.victim)}${e.assisters.length ? ` (+${e.assisters.map(n).join(', ')})` : ''}${e.souls != null ? ` [kill feed ${e.souls} souls]` : ''}`;
    return e.type;
}

const args = parseArgs(process.argv.slice(2));
if (args.dev) await refreshModules(args.dev);
const app = new App(args);
// Ctrl+C / window close: close the current match properly so its final data is saved.
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(sig, async () => {
        if (app.closing) return;
        app.closing = true;
        app.autoPurge.stop();
        await app.sessionChange;
        await app.importing?.stop('The app was closed before it was fully read. Retry to read it again');
        await stopReplacements(app);
        try {
            if (app.session) {
                app.log(`saving match ${app.session.id} before exit`);
                await app.session.stop();
            }
            process.exit(0);
        } catch (error) {
            app.log(`could not finish extraction: ${error.message}`);
            process.exit(1);
        }
    });
}
app.heroIcons = new HeroIcons(args.data);
app.itemIcons = new ItemIcons(args.data);
const server = startServer(app, args.port);
await once(server, 'listening');
args.port = server.address().port;
app.log(`broadcast: http://127.0.0.1:${args.port}/broadcast`);
app.log(`control:  http://127.0.0.1:${args.port}/control`);
recoverReplacements(app);
if (args.dev) app.watchModule(args.dev);
if (app.settings.followConsole === true && !args.noLog) await app.startObserverLog();
if (args.match) {
    // Bare --match defaults to final (analytics speed). Explicit --speed (and not --final) keeps follow/real-time.
    const follow = process.argv.includes('--speed') && args.speed !== FINAL_SPEED;
    app.loadFinishedMatch(args.match, follow ? 'follow' : 'final');
}
else if (args.demo) await app.startSession({ kind: 'demo', input: args.demo });
else if (args.archive) await app.startSession({ kind: 'archive', input: args.archive });
else if (args.url) await app.startSession({ kind: 'broadcast', input: args.url });
else if (!app.session) app.log(app.followLog
    ? 'waiting for the observer to open a match from the Watch tab (or paste a URL on the control page)'
    : 'Following is off: add a match on the control page, or turn Following on to open the observer\'s live match');
// Last, so the match the app was started with is open or queued by now.
app.autoPurge.start();
