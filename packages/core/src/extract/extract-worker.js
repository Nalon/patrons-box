// worker_threads entry: standard-stream extraction off the main event loop.
import { parentPort, workerData } from 'node:worker_threads';
import { extractRecording } from './extract-recording.js';

const { recording, matchDir, opts } = workerData;

try {
    const result = await extractRecording(recording, matchDir, {
        ...opts,
        onProgress: (info) => parentPort.postMessage({ type: 'progress', info }),
    });
    parentPort.postMessage({ type: 'done', result: { ok: result.ok, matchDir: result.matchDir, items: result.items, gameBuild: result.gameBuild, index: result.index } });
} catch (error) {
    parentPort.postMessage({ type: 'error', error: error?.message ?? String(error) });
}
