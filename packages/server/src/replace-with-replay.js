// Replaces a recorded broadcast (often partial: joined late, or with gaps) with Valve's full replay of the same match,
// in the same match folder. The replay is read in a worker into a folder next to it, which then takes its place in one
// step. Until that step the recorded broadcast is not touched, so whatever fails before it changes nothing.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fetchReplay as fetchValveReplay, readExtractIndex, retainReplay, writeJson } from '@patrons-box/core';
import { MatchImport } from './match-import.js';
import { invalidateCaches } from './modules/cache.js';
import { publicMatchId } from './modules/world.js';
import { FINAL_SPEED } from './session.js';

const STAGE = '_replace-'; // the leading _ keeps it out of every match list
const PREVIOUS = '.previous';
const MANUAL = 'manual.jsonl';
const ARCHIVED_MANUAL = 'manual.before-replace.jsonl';
/** What the replay replaces or makes useless. Anything else in the match folder moves to the new one. */
const REPLACED = new Set(['recording', 'fragments', 'extract', 'modules', 'events.jsonl', 'meta.json', MANUAL, ARCHIVED_MANUAL]);
const isReplaced = (name) => REPLACED.has(name) || name.startsWith('.') || /^\d+_(full|delta|start)\.bin$/.test(name);
/** Windows refuses to rename a folder while a file in it is open, e.g. in a report being read. */
const IN_USE = new Set(['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY']);

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const readMeta = (dir) => { try { return JSON.parse(readFileSync(path.join(dir, 'meta.json'), 'utf8')); } catch { return null; } };
const removeFolder = (dir) => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

/** Same ~10-minute terminal retention as regular finished-match imports. */
const REPLACE_RETENTION_MS = 10 * 60_000;
/** Throttle import-queue broadcasts while download bytes tick (replace-progress stays unthrottled). */
const QUEUE_BROADCAST_MS = 250;

const STAGE_STATUS = {
    lookup: 'downloading',
    download: 'downloading',
    ready: 'downloading',
    waiting: 'waiting',
    extracting: 'extracting',
    done: 'done',
    error: 'error',
};

/** Ensure `app.replaceJobs` exists (tests may stub a partial App). */
function jobsOf(app) {
    return app.replaceJobs ??= [];
}

/** Monotonic enqueue sequence for newest-first display ties (same `enqueuedAt`). */
export function nextQueueSeq(app) {
    return app._queueSeq = (app._queueSeq || 0) + 1;
}

/**
 * Sort combined import + replace rows newest-first and strip the internal `_seq`.
 * Execution order of `app.importQueue` stays FIFO; this only affects status payloads.
 * @param {object[]} rows
 */
export function orderImportQueueStatus(rows) {
    return [...rows]
        .sort((a, b) => (b.enqueuedAt ?? 0) - (a.enqueuedAt ?? 0) || (b._seq ?? 0) - (a._seq ?? 0))
        .map((row) => {
            const out = { ...row };
            delete out._seq;
            return out;
        });
}

/**
 * Map a replace-with-replay stage onto the import-queue status vocabulary.
 * @param {string} stage
 * @returns {'downloading' | 'waiting' | 'extracting' | 'done' | 'error'}
 */
export function replaceStageStatus(stage) {
    return STAGE_STATUS[stage] ?? 'downloading';
}

/** Public import-queue rows for active and recently finished replace jobs. */
export function replaceJobsStatus(app) {
    pruneReplaceJobs(app);
    return jobsOf(app).map(({ folder, matchId, mode, status, stage, received, total, error, enqueuedAt, updatedAt, _seq }) => ({
        kind: 'replace',
        folder,
        matchId,
        mode: mode ?? 'replace',
        status,
        stage,
        received: received ?? null,
        total: total ?? null,
        error: error ?? null,
        enqueuedAt,
        updatedAt,
        _seq,
    }));
}

/** Drop finished replace jobs older than `cutoff` (default: now − 10 minutes). */
export function pruneReplaceJobs(app, cutoff = Date.now() - REPLACE_RETENTION_MS) {
    const jobs = jobsOf(app);
    if (!jobs.length) return;
    app.replaceJobs = jobs.filter((job) => !['done', 'error'].includes(job.status) || job.updatedAt >= cutoff);
}

/**
 * Create or update the projected replace job and broadcast `import-queue` (throttled for byte ticks).
 * Does not touch `app.importQueue` — download/read ordering and POST /api/import-remove stay separate.
 * At most one row per `folder`: a retry reuses (and resets) any prior `done` / `error` entry.
 */
function trackReplaceJob(app, folder, matchId, progress, { forceBroadcast = false } = {}) {
    const now = Date.now();
    const jobs = jobsOf(app);
    const forFolder = jobs.filter((entry) => entry.folder === folder);
    let job = forFolder.find((entry) => !['done', 'error'].includes(entry.status)) ?? forFolder.at(-1) ?? null;
    const restarting = !!job && ['done', 'error'].includes(job.status);
    // Keep a single row for this folder (drops stacked terminal rows left by older retries).
    app.replaceJobs = jobs.filter((entry) => entry.folder !== folder || entry === job);

    if (!job) {
        job = {
            kind: 'replace',
            folder,
            matchId,
            mode: 'replace',
            status: replaceStageStatus(progress.stage),
            stage: progress.stage,
            received: progress.received ?? null,
            total: progress.total ?? null,
            error: progress.error ?? null,
            enqueuedAt: now,
            updatedAt: now,
            _seq: nextQueueSeq(app),
            _lastQueueBroadcast: 0,
        };
        app.replaceJobs.push(job);
    } else if (restarting) {
        Object.assign(job, {
            matchId,
            mode: 'replace',
            status: replaceStageStatus(progress.stage),
            stage: progress.stage,
            received: progress.received ?? null,
            total: progress.total ?? null,
            error: progress.error ?? null,
            enqueuedAt: now,
            updatedAt: now,
            _seq: nextQueueSeq(app),
            _lastQueueBroadcast: 0,
        });
    } else {
        job.stage = progress.stage;
        job.status = replaceStageStatus(progress.stage);
        if ('received' in progress) job.received = progress.received ?? null;
        if ('total' in progress) job.total = progress.total ?? null;
        job.error = progress.error ?? null;
        job.updatedAt = now;
    }
    const terminal = job.status === 'done' || job.status === 'error';
    const bytesOnly = progress.stage === 'download' && !terminal;
    const due = forceBroadcast || terminal || !bytesOnly || now - (job._lastQueueBroadcast || 0) >= QUEUE_BROADCAST_MS;
    if (due) {
        job._lastQueueBroadcast = now;
        pruneReplaceJobs(app);
        app.broadcast('import-queue', app.importQueueStatus(), 'control');
    }
    return job;
}

/** Resolves once no match is being opened or closed: closing one clears `app.session` before its last files are saved. */
async function sessionSettled(app) {
    for (let change; (change = app.sessionChange);) {
        await change.catch(() => {});
        if (change === app.sessionChange) return;
    }
}

/** Throws a 409 when something else uses or writes the match folder (503 when the app is closing). */
function assertIdle(app, folder, matchId) {
    if (app.closing) fail(503, 'The app is closing');
    if (app.session && path.basename(app.session.dir) === folder) fail(409, 'This match is open in Studio. Clear it there, then try again');
    if (app.overlayMatch === folder) fail(409, 'This match is pinned to the graphics. Unpin it, then try again');
    if ([folder, `${matchId}-demo`].includes(app.importing?.folder) ||
        app.importQueue.some((job) => job.matchId === matchId && !['done', 'error'].includes(job.status))) {
        fail(409, 'This match is being imported. Try again when the import is done');
    }
    if ([...app.reextracting].some((run) => run.folder === folder)) fail(409, 'This match is being re-extracted. Try again when that is done');
    if (app.deletions?.has(folder)) fail(409, 'This match is being deleted. Try again when that is done');
    const preparing = app.moduleManager?.backfill?.working;
    if (preparing && path.basename(preparing) === folder) fail(409, 'This match is being prepared for a module. Try again when that is done');
}

/**
 * Replace the recorded broadcast in `folder` with Valve's replay. Resolves once the replay has taken its place.
 * Errors carry an HTTP `status`; the match folder is unchanged then. Progress goes to control pages as `replace-progress`.
 * @param {*} app
 * @param {string} folder sanitized match folder name
 * @param {{ fetchReplay?: typeof fetchValveReplay }} [options]
 */
export async function replaceWithReplay(app, folder, { fetchReplay = fetchValveReplay } = {}) {
    const dir = path.join(app.args.data, folder);
    const match = existsSync(dir) && app.getMatch(folder);
    if (!match) fail(404, 'unknown match');
    if (!['broadcast', 'archive'].includes(match.meta.kind)) fail(400, 'Only a recorded broadcast can be replaced with a replay');
    const matchId = publicMatchId(folder.replace(/-replay$/, ''));
    if (!/^\d{1,12}$/.test(matchId)) fail(400, `${folder} has no match ID to find a replay with`);

    await sessionSettled(app);
    if (app.replacing.has(folder)) fail(409, 'This match is already being replaced with its replay');
    assertIdle(app, folder, matchId);

    const report = (progress, options) => {
        // Keep replace-progress unchanged for ReplaceWithReplayDialog, and project into import-queue.
        app.broadcast('replace-progress', { folder, matchId, ...progress }, 'control');
        trackReplaceJob(app, folder, matchId, progress, options);
    };
    const run = { reading: null };
    trackReplaceJob(app, folder, matchId, { stage: 'lookup' }, { forceBroadcast: true });
    run.done = replace(app, { folder, dir, matchId, run, fetchReplay, report }).finally(() => {
        app.replacing.delete(folder);
        app.invalidateMatchList();
        app.broadcast('matches', app.matchesPayload(), 'control');
    });
    app.replacing.set(folder, run);
    try {
        const result = await run.done;
        app.log(`replaced ${folder} with the replay of match ${matchId}`);
        report({ stage: 'done' }, { forceBroadcast: true });
        return result;
    } catch (error) {
        error.status ??= 500;
        app.log(`could not replace ${folder} with its replay: ${error.message}`);
        report({ stage: 'error', status: error.status, error: error.message }, { forceBroadcast: true });
        throw error;
    }
}

async function replace(app, { folder, dir, matchId, run, fetchReplay, report }) {
    let file;
    try {
        file = await fetchReplay(app.args.data, matchId, report);
    } catch (error) {
        error.status ??= 502;
        throw error;
    }

    // One at a time: reading a replay takes a whole CPU core and a lot of memory.
    const before = app.replaceQueue;
    let next;
    const turn = app.replaceQueue = new Promise((resolve) => { next = resolve; });
    let stage;
    try {
        if (before) {
            report({ stage: 'waiting' });
            await before;
        }
        // Don't spend a minute reading a replay that can't take the folder's place.
        await sessionSettled(app);
        assertIdle(app, folder, matchId);
        report({ stage: 'extracting' });
        stage = await mkdtemp(path.join(app.args.data, `${STAGE}${folder}-`));
        await read(app, { folder, matchId, run, file, stage });
        for (const name of readdirSync(dir).filter((entry) => !isReplaced(entry))) {
            await cp(path.join(dir, name), path.join(stage, name), { recursive: true });
        }
        return await swapWhenIdle(app, { folder, dir, matchId, stage });
    } finally {
        if (app.replaceQueue === turn) app.replaceQueue = null;
        next();
        // Best effort: what is left over is deleted at the next start.
        if (stage) await removeFolder(stage).catch((error) => app.log(`could not delete ${stage}: ${error.message}`));
    }
}

/** Read the whole replay into the stage: extract, event journal and module states. */
async function read(app, { folder, matchId, run, file, stage }) {
    const { teamNames } = app.getMatch(folder) ?? fail(404, 'unknown match');
    run.reading = new MatchImport(path.basename(stage), {
        session: { ...app.sessionOptions({ kind: 'demo', input: file, speed: FINAL_SPEED, teamNames }), outputDir: stage, retainRecording: false },
        savedTeamNames: teamNames,
        previewModule: app.args.dev,
    });
    run.reading.on('hero', (hero) => { app.heroIcons?.get(hero).catch(() => {}); });
    try {
        await run.reading.done;
    } finally {
        run.reading = null;
    }
    retainReplay(stage, app.args.data, matchId, file);
    // The recorded broadcast can't be downloaded again, so don't give it up for a replay without a match in it.
    if (readExtractIndex(stage)?.status !== 'complete' || !(readMeta(stage)?.players > 0)) fail(500, `The replay of match ${matchId} has no match data`);
}

async function swapWhenIdle(app, { folder, dir, matchId, stage }) {
    for (let attempt = 1; ; attempt++) {
        await sessionSettled(app);
        // No await from here to the end of the swap, so nothing can open or change the match in between.
        assertIdle(app, folder, matchId);
        try {
            const result = swap(dir, stage, matchId);
            invalidateCaches({ dataDir: app.args.data, folder });
            app.invalidateMatchList?.();
            if (app.pinnedRoster?.folder === folder) app.pinnedRoster = null;
            removeFolder(stage + PREVIOUS).catch((error) => app.log(`could not delete ${stage + PREVIOUS}: ${error.message}`));
            return { ok: true, folder, matchId, ...result };
        } catch (error) {
            if (!IN_USE.has(error.code)) throw error;
            if (attempt === 10) fail(409, `The files of this match are in use (${error.code}). Close what is reading them, then try again`);
        }
        await delay(200);
    }
}

function swap(dir, stage, matchId) {
    // Read now: tags, notes or team names may have been saved while the replay was being read.
    const current = readMeta(dir) ?? fail(404, 'unknown match');
    const { matchClock, gameStart, clockAnchors, players } = readMeta(stage);
    const replaced = {
        id: matchId, matchId, url: null, kind: 'demo', state: 'finished', matchClock, gameStart, clockAnchors, players,
        replacedFrom: 'broadcast', replacedAt: new Date().toISOString(),
    };
    const meta = { ...current, ...replaced, updatedAt: Date.now() };
    delete meta.reextractedAt; // that was the broadcast's extract
    const archivedManualCorrections = archiveManual(dir, stage);
    writeJson(path.join(stage, 'meta.json'), meta);

    renameSync(dir, stage + PREVIOUS);
    try {
        renameSync(stage, dir);
    } catch (error) {
        renameSync(stage + PREVIOUS, dir);
        throw error;
    }
    const { kind, replacedFrom, replacedAt } = replaced;
    return { kind, replacedFrom, replacedAt, archivedManualCorrections, matchClock, players };
}

/**
 * Producer corrections fix what the broadcast's tallies got wrong, at the broadcast's ticks, so they don't apply to the
 * replay. Keep them under another name, which no module reads. Returns whether there were any.
 */
function archiveManual(dir, stage) {
    const modules = path.join(dir, 'modules');
    const folders = ['.', ...(existsSync(modules) ? readdirSync(modules, { withFileTypes: true }) : [])
        .filter((entry) => entry.isDirectory()).map((entry) => path.join('modules', entry.name))];
    let archived = false;
    for (const folder of folders) {
        const [earlier, manual] = [ARCHIVED_MANUAL, MANUAL].map((name) => {
            const file = path.join(dir, folder, name);
            return existsSync(file) ? readFileSync(file) : Buffer.alloc(0);
        });
        if (manual.length) archived = true;
        if (!earlier.length && !manual.length) continue;
        mkdirSync(path.join(stage, folder), { recursive: true });
        writeFileSync(path.join(stage, folder, ARCHIVED_MANUAL), Buffer.concat([earlier, manual]));
    }
    return archived;
}

/** The app is closing: end the replays being read, so nothing is left behind. */
export async function stopReplacements(app) {
    await Promise.all([...app.replacing.values()].filter(({ reading }) => reading).map(async ({ reading, done }) => {
        await reading.stop('The app was closed before the replay was fully read. Try again');
        await done.catch(() => {});
    }));
}

/** Clean up after a run that was killed. A match folder that was killed halfway through its swap gets its broadcast back. */
export function recoverReplacements(app) {
    const data = app.args.data;
    const left = readdirSync(data, { withFileTypes: true }).filter((entry) => entry.isDirectory() && entry.name.startsWith(STAGE)).map(({ name }) => name);
    for (const name of left) {
        const from = path.join(data, name);
        const folder = name.endsWith(PREVIOUS) && name.slice(STAGE.length, -PREVIOUS.length).replace(/-[^-]{6}$/, '');
        try {
            if (folder && !statSync(path.join(data, folder), { throwIfNoEntry: false })) {
                renameSync(from, path.join(data, folder));
                app.invalidateMatchList();
                app.log(`put back ${folder}: replacing it with its replay was interrupted`);
                continue;
            }
        } catch (error) {
            app.log(`could not put back ${folder} from ${from}: ${error.message}`);
            continue;
        }
        removeFolder(from).catch((error) => app.log(`could not delete ${from}: ${error.message}`));
    }
}
