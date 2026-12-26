// Worker thread: reads one finished match through the same Session the active match uses, so both save the same data.
import { parentPort, workerData } from 'node:worker_threads';
import { refreshModules, registry } from './modules/loader.js';
import { Session } from './session.js';

const { session: options, savedTeamNames, previewModule } = workerData;

try {
    if (previewModule) await refreshModules(previewModule);
    const session = new Session({ ...options, namesForMatch: () => savedTeamNames });
    const stopped = new Promise((resolve) => {
        parentPort.on('message', (message) => {
            if (message.stop) resolve();
            if (message.teamNames) session.setTeamNames(message.teamNames);
            if (message.refreshModules) {
                refreshModules(previewModule).then(() => {
                    if (!session.closed && session.refreshModules(registry)) session.rebuildModules();
                }).catch((error) => console.error(`Module refresh failed: ${error.message}`));
            }
        });
    });
    const heroes = new Set();
    session.on('detected', ({ type, hero }) => {
        if (type !== 'player' || !(hero > 0) || heroes.has(hero)) return;
        heroes.add(hero);
        parentPort.postMessage({ hero });
    });
    parentPort.postMessage({ opened: true });
    await Promise.race([session.run(), stopped]);
    const error = session.status.state === 'error' ? session.status.reason : undefined;
    await session.stop();
    parentPort.postMessage({ complete: session.complete === true, error });
} catch (error) {
    parentPort.postMessage({ error: error.message });
}
