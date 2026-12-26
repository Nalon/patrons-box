// HTTP wrapper around core reextractMatch: validate the stored folder, force a rebuild, then drop caches.
import { reextractMatch as coreReextractMatch } from '@patrons-box/core';
import { invalidateCaches } from './cache.js';

/**
 * Re-extract a single stored match folder and invalidate analytics caches for it.
 * @param {{ args: { data: string }, getMatch: Function, reextracting?: Set<{ folder: string }>, log?: Function, invalidateMatchList?: Function }} app
 * @param {string} folder sanitized match folder name
 */
export async function reextractMatch(app, folder) {
    const match = app.getMatch(folder);
    if (!match || match.meta?.state === 'downloaded') {
        const error = new Error('unknown match');
        error.status = 404;
        throw error;
    }
    if (match.live) {
        const error = new Error('cannot re-extract the live match');
        error.status = 400;
        throw error;
    }

    // A token per run: the same match can be re-extracted twice at once.
    const running = { folder };
    app.reextracting?.add(running);
    try {
        const result = await coreReextractMatch(app.args.data, folder, {
            force: true,
            all: true,
            useWorker: true,
        });
        invalidateCaches({ dataDir: app.args.data, folder });
        app.invalidateMatchList?.();
        app.log?.(`reextracted ${folder}`);
        return { ok: true, folder, ...result };
    } catch (error) {
        if (/No recording retained|Match folder not found/.test(error.message)) {
            error.status = error.message.includes('not found') ? 404 : 400;
        }
        throw error;
    } finally {
        app.reextracting?.delete(running);
    }
}
