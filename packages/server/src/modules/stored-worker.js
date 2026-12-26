// Worker thread: loads stored matches and answers their pages' requests, so a slow module can't block the app.
import { parentPort, workerData } from 'node:worker_threads';
import { stringify } from '@patrons-box/core';
import { clearMemoryCaches } from './cache.js';
import { StoredWorlds } from './history.js';
import { historyForMatch, rosterFromDir } from './library.js';
import { refreshModules, registry } from './loader.js';
import { historyView, snapshotView, storedContext } from './views.js';

const worlds = new StoredWorlds(registry);
let revision = 0;

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

/** Same module set as the main thread: its registry revision changes whenever modules change. */
async function sync(next) {
    if (next === revision) return;
    await refreshModules(workerData.previewModule);
    revision = next;
}

function pageFor(moduleId, source) {
    const page = registry.modules.get(moduleId)?.pages.get(source);
    if (!page) fail(404, 'Module not installed or turned off.');
    return page;
}

const operations = {
    snapshot({ module, source, match, query, extras }) {
        const page = pageFor(module, source);
        return snapshotView(registry, page, storedContext(worlds, page, match), new URLSearchParams(query), extras);
    },
    history({ module, source, match, query }) {
        const page = pageFor(module, source);
        const params = new URLSearchParams(query);
        // Only a report may ask for its match to be read again: it is shown to the producer, not on air.
        const forceRefresh = page.inspection && params.get('refresh') === '1';
        const { status, body } = historyView(page, storedContext(worlds, page, match, { forceRefresh }), params);
        if (status !== 200) fail(status, body.error);
        return body;
    },
    historyFor({ module, source, match, item, range }) {
        return historyForMatch(worlds, pageFor(module, source), match, item, range);
    },
    /** The state of a stored match, worked out again from its records. */
    stateFor({ module, match }) {
        const logic = worlds.get(match, { module, forceRefresh: true }).logic.get(module);
        return { state: logic && !logic.disabled ? logic.state : null };
    },
    export({ module, name, match, teamNames }) {
        const world = worlds.get(match, { module });
        return { contents: world.export(module, name, world.state(module), teamNames) };
    },
    roster({ dir, forceRefresh }) {
        return rosterFromDir(dir, { forceRefresh });
    },
};

let queue = Promise.resolve();
parentPort.on('message', (message) => {
    // One request at a time, in order: a cache refresh never overtakes the reads sent before it.
    queue = queue.then(async () => {
        if (message.invalidate) { clearMemoryCaches(message.invalidate); return; }
        const { id, op, payload } = message;
        try {
            await sync(message.revision);
            // Serialized here, so the main thread only passes the text on.
            parentPort.postMessage({ id, body: stringify(await operations[op](payload)) });
        } catch (error) {
            parentPort.postMessage({ id, error: error.message, status: error.status });
        }
    });
});
