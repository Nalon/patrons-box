import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { replayFile } from '@patrons-box/core';
import { freePort, startServer, waitFinished } from '../../packages/cli/lib/inputs.mjs';

const fixtureDem = fileURLToPath(new URL('../fixtures/soultest.dem', import.meta.url));

async function boot(t, ids) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-meta-'));
    let server;
    t.after(async () => { await server?.stop(); rmSync(root, { recursive: true, force: true }); });
    const data = path.join(root, 'data');
    const modules = path.join(root, 'modules');
    cpSync(fileURLToPath(new URL('../../modules/soul-tracker', import.meta.url)), path.join(modules, 'soul-tracker'), { recursive: true });
    for (const id of ids) {
        const replay = replayFile(data, id);
        mkdirSync(path.dirname(replay), { recursive: true });
        cpSync(fixtureDem, replay);
    }
    server = await startServer({ port: await freePort(), data, modules, input: { args: [] } });
    const post = async (route, body) => {
        const response = await fetch(`${server.base}/api/${route}`, { method: 'POST', body: JSON.stringify(body) });
        const result = await response.json();
        assert.equal(response.status, 200, result.error);
        return result;
    };
    const read = async (folder) => {
        await post('open-match', { match: folder, mode: 'final' });
        await waitFinished(server, 60_000);
    };
    const metaFile = (folder) => path.join(data, folder, 'meta.json');
    const readMeta = (folder) => JSON.parse(readFileSync(metaFile(folder), 'utf8'));
    return { server, data, post, read, metaFile, readMeta };
}

test('annotations and other saved details survive switching matches and reopening', async (t) => {
    const { post, read, metaFile, readMeta } = await boot(t, [601, 602]);
    const annotations = { tags: ['scrim', 'finals'], series: 'Week 3', opponent: 'Archons', notes: 'Late mid boss' };
    const pick = ({ tags, series, opponent, notes }) => ({ tags, series, opponent, notes });

    await read('601-demo');
    await post('matches/601-demo/annotations', annotations);
    await read('602-demo');
    assert.deepEqual(pick(readMeta('601-demo')), annotations, 'closing the match kept them');

    const saved = { reextractedAt: '2026-01-02T00:00:00.000Z', visibility: 'team', startedAt: 500, endedAt: 1000, closedAt: 2000 };
    writeFileSync(metaFile('601-demo'), JSON.stringify({ ...readMeta('601-demo'), ...saved }));
    await read('601-demo');
    const reopened = readMeta('601-demo');
    assert.deepEqual(pick(reopened), annotations, 'reopening the match kept them');
    for (const [key, value] of Object.entries(saved)) assert.equal(reopened[key], value, key);
    assert.equal(reopened.state, 'finished');

    await post('open-match', { match: '601-demo', mode: 'follow' });
    const playing = readMeta('601-demo');
    assert.deepEqual(pick(playing), annotations);
    assert.equal(playing.startedAt, saved.startedAt);
    assert.notEqual(playing.endedAt, saved.endedAt, 'a match that plays again has not ended');
    assert.equal(playing.closedAt, undefined);
});

test('a finished match leaves its folder alone, and still saves corrections and team names', async (t) => {
    const { server, data, post, read, metaFile, readMeta } = await boot(t, [603]);
    await read('603-demo');
    const folder = path.join(data, '603-demo');
    const mtimes = () => [folder, metaFile('603-demo')].map((file) => statSync(file).mtimeMs);
    const before = mtimes();

    const html = await (await fetch(`${server.base}/m/soul-tracker/control`)).text();
    const { token } = JSON.parse(Buffer.from(/<meta name="patrons-box-module" content="([\w-]+)">/.exec(html)[1], 'base64url'));
    const stateFile = path.join(folder, 'modules', 'soul-tracker', 'state.json');
    const tallies = () => JSON.parse(readFileSync(stateFile, 'utf8')).players;
    const { player, stolen } = tallies()[0];
    await post(`module/${token}/command`, { name: 'tally_correction', data: { player, field: 'stolen', delta: 1234 } });

    await delay(3000);
    assert.deepEqual(mtimes(), before);
    assert.equal(tallies().find((row) => row.player === player).stolen, stolen + 1234);

    await post('settings', { teamNames: { 2: 'Alpha', 3: 'Beta' } });
    assert.deepEqual(readMeta('603-demo').teamNames, { 2: 'Alpha', 3: 'Beta' });
});
