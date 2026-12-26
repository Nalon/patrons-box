// Deletes a stored match: closes whatever still uses it, then removes its folder and its downloaded replay.
// Every deletion goes through `deleteMatch`, so the rules on what may be removed are in one place.
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { matchFolders, recordingDir, replayFile } from '@patrons-box/core';
import { invalidateCaches } from './modules/cache.js';
import { assertSafeMatchId } from './modules/library-api.js';

// Windows refuses to delete a file for as long as a virus scanner or indexer has it open, usually only a moment.
const REMOVE = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 };

const refusal = (status, message, options) => Object.assign(new Error(message, options), { status });

/**
 * Delete a stored match, or a replay that was only downloaded, for good.
 *
 * An active match is closed, an import reading it is stopped, waiting imports of it leave the queue and the graphics
 * are unpinned from it first. Its file in `_replays` goes too, unless another stored match or import uses that.
 * While it runs, `app.deletions` holds the folder and the match counts as gone. Deleting it again joins that run.
 *
 * Rejects with an error that has an HTTP `status`: 400 (invalid folder), 404 (nothing stored), 409 (it is downloading,
 * being re-extracted, being replaced with its replay, or its replay is outside the data folder) or 500 (the disk refused; the message names the path).
 * After a 400, 404 or 409 nothing was changed.
 *
 * @param {object} app the running App
 * @param {string} folder the match's folder name, as in the match list
 * @returns {Promise<{ ok: true, deleted: string, deletedCachedReplay: boolean }>}
 */
export async function deleteMatch(app, folder) {
    const name = assertSafeMatchId(folder);
    const running = app.deletions.get(name);
    if (running) return running;
    try {
        assertDeletable(app, name);
        const { promise, resolve } = Promise.withResolvers();
        app.deletions.set(name, promise);
        resolve(run(app, name));
        return await promise;
    } catch (error) {
        error.status ??= 500;
        throw error;
    }
}

async function run(app, folder) {
    try {
        const waiting = app.importQueue.filter((job) => ['queued', 'waiting'].includes(job.status) && `${job.matchId}-demo` === folder);
        if (waiting.length) app.removeQueuedImports({ items: waiting });
        if (app.overlayMatch === folder) {
            app.overlayMatch = null;
            app.pinnedRoster = null;
            app.helloAll();
        }
        // In turn with matches being opened and closed, so none opens this folder until it is gone.
        const turn = (app.sessionChange ?? Promise.resolve()).then(async () => {
            await closeWriters(app, folder);
            return removeFiles(app, folder);
        });
        app.sessionChange = turn.catch(() => {});
        const deletedCachedReplay = await turn;
        app.log(`deleted match ${folder}${deletedCachedReplay ? ' and its downloaded replay' : ''}`);
        return { ok: true, deleted: folder, deletedCachedReplay };
    } catch (error) {
        app.log(`could not delete match ${folder}: ${error.message}`);
        throw error;
    } finally {
        app.deletions.delete(folder);
        app.invalidateMatchList();
        try {
            invalidateCaches({ dataDir: app.args.data, folder });
        } catch { /* its summary is in a folder that could not be deleted, which is being reported already */ }
        app.broadcast('matches', app.matchesPayload(), 'control');
    }
}

/** Throws unless there is something to delete, all of it is inside the data folder, and nothing else is writing it. */
export function assertDeletable(app, folder) {
    const data = app.args.data;
    const ids = cachedReplayIds(data, folder);
    if (app.importQueue.some((job) => job.status === 'downloading' && ids.has(job.matchId))) {
        throw refusal(409, 'This match is still downloading. Wait for the download to finish, then delete it');
    }
    const stored = [storedFolder(data, folder), ...[...ids].map((id) => storedReplay(data, id))].filter(Boolean);
    if (!stored.length) throw refusal(404, 'unknown match');
    if ([...app.reextracting].some((running) => running.folder === folder)) throw refusal(409, 'This match is being re-extracted. Wait for that to finish, then delete it');
    if (app.replacing?.has(folder)) throw refusal(409, 'This match is being replaced with its replay. Wait for that to finish, then delete it');
    const root = realpathSync(data);
    for (const file of stored) {
        const inside = path.relative(root, realpathSync(file));
        if (!inside || inside.split(path.sep)[0] === '..' || path.isAbsolute(inside)) {
            throw refusal(409, `${file} is stored outside the data folder, so it can't be deleted here`);
        }
    }
}

/** The match's folder, or null. A link is not one, and neither is a name that only a case-insensitive disk would find. */
function storedFolder(data, folder) {
    const entry = readdirSync(data, { withFileTypes: true }).find(({ name }) => name === folder);
    return entry?.isDirectory() ? path.join(data, folder) : null;
}

/** The downloaded replay of a match ID, or null. */
function storedReplay(data, id) {
    const file = replayFile(data, id);
    return lstatSync(file, { throwIfNoEntry: false })?.isFile() ? file : null;
}

/** The IDs of the downloaded replays a match folder may read: its own, and the one its `replay.json` names. */
export function cachedReplayIds(data, folder) {
    const ids = new Set();
    const own = /^(\d{1,12})-demo$/.exec(folder)?.[1];
    if (own) ids.add(own);
    const recording = recordingDir(path.join(data, folder));
    try {
        const file = path.resolve(recording, JSON.parse(readFileSync(path.join(recording, 'replay.json'), 'utf8')).file);
        const named = /^(\d{1,12})\.dem\.compressed$/.exec(path.basename(file))?.[1];
        if (named && file === path.resolve(replayFile(data, named))) ids.add(named);
    } catch { /* no recording, or one that names no replay */ }
    return ids;
}

/** Whether another stored match, or an import that has yet to read it, uses a downloaded replay. */
function usedElsewhere(app, id, folder) {
    return matchFolders(app.args.data).some((dir) => path.basename(dir) !== folder && cachedReplayIds(app.args.data, path.basename(dir)).has(id))
        || `${id}-demo` !== folder && app.importQueue.some((job) => job.matchId === id && !['done', 'error'].includes(job.status));
}

async function closeWriters(app, folder) {
    const { session, observer } = app;
    if (session?.dir === path.join(app.args.data, folder)) {
        // Following would open a broadcast that the observer is still watching again.
        if (app.followLog && !observer.stopped && session.kind === 'broadcast' && session.id === observer.matchId) app.selectInput();
        await app.clearSession(session);
    }
    while (app.importing?.folder === folder) await app.importing.stop('It was deleted while it was being read');
}

/** Returns whether the downloaded replay was deleted too. */
async function removeFiles(app, folder) {
    const data = app.args.data;
    const ids = cachedReplayIds(data, folder);
    const dir = storedFolder(data, folder);
    if (dir) await removeFolder(dir);
    let deletedReplay = false;
    for (const id of ids) {
        const file = storedReplay(data, id);
        if (!file || usedElsewhere(app, id, folder)) continue;
        await remove(file);
        deletedReplay = true;
    }
    return deletedReplay;
}

async function removeFolder(dir) {
    const meta = path.join(dir, 'meta.json');
    const saved = existsSync(meta) ? readFileSync(meta) : null;
    try {
        await remove(dir);
    } catch (error) {
        // Without meta.json, what is left would not be listed, and nobody could try again.
        try { if (saved && !existsSync(meta)) writeFileSync(meta, saved); } catch { /* the first error says what is wrong */ }
        throw error;
    }
}

async function remove(file) {
    let cause;
    try { await rm(file, REMOVE); } catch (error) { cause = error; }
    if (!lstatSync(file, { throwIfNoEntry: false })) return;
    throw refusal(500, `Could not delete ${cause?.path ?? file}${cause?.code ? ` (${cause.code})` : ''}. Close any program that has it open, then delete the match again`, { cause });
}
