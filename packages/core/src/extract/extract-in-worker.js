import { Worker } from 'node:worker_threads';

/**
 * Run {@link import('./extract-recording.js').extractRecording} inside a
 * `worker_threads` Worker so replay parsing never blocks the HTTP/WS loop.
 *
 * @param {{ kind: 'demo'|'archive', input: string }} recording
 * @param {string} matchDir
 * @param {object} [opts] forwarded to extractRecording (items, all, toolVersion, …)
 * @returns {Promise<object>}
 */
export function extractReplayInWorker(recording, matchDir, opts = {}) {
    const { onProgress, ...rest } = opts;
    const workerOpts = { ...rest };
    delete workerOpts.onPressure; // main-thread only
    return new Promise((resolve, reject) => {
        const worker = new Worker(new URL('./extract-worker.js', import.meta.url), {
            workerData: { recording, matchDir, opts: workerOpts },
        });
        let settled = false;
        const fail = (error) => {
            if (settled) return;
            settled = true;
            reject(error instanceof Error ? error : new Error(String(error)));
        };
        worker.on('message', (message) => {
            if (message?.type === 'progress') {
                onProgress?.(message.info);
                return;
            }
            if (message?.type === 'done') {
                if (settled) return;
                settled = true;
                resolve(message.result);
                return;
            }
            if (message?.type === 'error') fail(new Error(message.error));
        });
        worker.once('error', fail);
        worker.once('exit', (code) => {
            if (!settled) fail(new Error(`Extract worker exited with status ${code} before reporting completion`));
        });
    });
}
