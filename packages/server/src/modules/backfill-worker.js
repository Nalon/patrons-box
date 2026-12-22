import { parentPort, workerData } from 'node:worker_threads';
import {
    archiveFragments, archiveId, ArchivingGateway, Engine, LiveBroadcastAgent, openDemo, RequestedExtractor, RequestedStore,
} from '@patrons-box/core';

const { recording, work, requests } = workerData;
const engine = new Engine();
const store = new RequestedStore(work);
const plan = new Map(requests.map((request) => [request.hash, request]));
store.update(plan);
new RequestedExtractor(engine, plan, (hash, row) => store.write(hash, row));
try {
    if (recording.kind === 'demo') await engine.runDemo(openDemo(recording.input));
    else {
        const dir = archiveFragments(recording.input);
        const gateway = new ArchivingGateway({ scheme: 'http', base: 'offline', dir, offline: true });
        const agent = new LiveBroadcastAgent(gateway, archiveId(recording.input, dir));
        await engine.runBroadcast(agent.stream());
    }
    store.finish(true, true);
    parentPort.postMessage({ ok: true });
} catch (error) {
    store.finish(false);
    parentPort.postMessage({ error: error.message });
}
