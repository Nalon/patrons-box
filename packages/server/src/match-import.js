// Reads a finished match to its end in a worker thread, so parsing never blocks the app or replaces the active match.
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { Worker } from 'node:worker_threads';

/** A worker that hasn't saved its match this long after `stop()` is stuck in a module: end it anyway. */
const STOP_MS = 10_000;

/**
 * One match being read by `import-worker.js`. Emits `opened` once its folder exists and `hero` (ID) for each hero seen.
 * `done` resolves when the match was read to its end and rejects otherwise. Either way the worker is gone by then.
 */
export class MatchImport extends EventEmitter {
    /**
     * @param {string} folder the match folder the worker writes, inside `session.dataDir`
     * @param {{ session: object, savedTeamNames?: object, previewModule?: string }} options `session` holds the
     *   `Session` constructor options that can be copied to a worker
     */
    constructor(folder, { session, savedTeamNames, previewModule }) {
        super();
        this.folder = folder;
        this.dir = path.join(session.dataDir, folder);
        this.teamNames = null; // names given while the match is read
        this.worker = new Worker(new URL('./import-worker.js', import.meta.url), { workerData: { session, savedTeamNames, previewModule } });
        this.done = this.result().finally(() => {
            clearTimeout(this.stopTimer);
            return this.worker.terminate();
        });
        this.done.catch(() => {}); // stop() may be the only one waiting
    }

    result() {
        return new Promise((resolve, reject) => {
            this.worker.on('message', (message) => {
                if (message.opened) this.emit('opened');
                else if (message.hero) this.emit('hero', message.hero);
                else if (message.complete) resolve();
                else reject(new Error(message.error ?? this.stopReason ?? 'It was closed before it was fully read. Retry to read it again'));
            });
            this.worker.once('error', reject);
            this.worker.once('exit', () => reject(new Error(this.stopReason ?? 'Reading the match stopped unexpectedly. Retry to read it again')));
        });
    }

    setTeamNames(names) {
        this.teamNames = names;
        this.worker.postMessage({ teamNames: names });
    }

    /** The installed or enabled modules changed: use the new set, as the active match does. */
    refreshModules() {
        this.worker.postMessage({ refreshModules: true });
    }

    /** End early and keep what was read. Resolves once nothing writes to the match folder anymore. */
    async stop(reason) {
        this.stopReason ??= reason;
        this.worker.postMessage({ stop: true });
        this.stopTimer ??= setTimeout(() => this.worker.terminate(), STOP_MS);
        await this.done.catch(() => {});
    }
}
