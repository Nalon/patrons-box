import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { replayFile } from '@patrons-box/core';
import { freePort, startServer, waitFinished } from '../../packages/cli/lib/inputs.mjs';

test('reloading a Logic module mid-match keeps its tallies, and removing it clears its Program layers', async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-reload-'));
    let server;
    t.after(async () => { await server?.stop(); rmSync(root, { recursive: true, force: true }); });
    const data = path.join(root, 'data');
    const modules = path.join(root, 'modules');
    const folder = path.join(modules, 'soul-tracker');
    const replay = replayFile(data, 123);
    mkdirSync(path.dirname(replay), { recursive: true });
    cpSync(fileURLToPath(new URL('../fixtures/soultest.dem', import.meta.url)), replay);
    cpSync(fileURLToPath(new URL('../../modules/soul-tracker', import.meta.url)), folder, { recursive: true });
    server = await startServer({ port: await freePort(), data, modules, input: { args: [] } });
    const post = async (route, body) => {
        const response = await fetch(`${server.base}/api/${route}`, { method: 'POST', body: JSON.stringify(body) });
        const result = await response.json();
        assert.equal(response.status, 200, result.error);
        return result;
    };
    const until = async (check, message) => {
        for (let attempt = 0; attempt < 60; attempt++) {
            if (await check()) return;
            await delay(100);
        }
        assert.fail(message);
    };
    const tallies = async () => {
        const html = await (await fetch(`${server.base}/m/soul-tracker/table`)).text();
        const config = /<meta name="patrons-box-module" content="([\w-]+)">/.exec(html)[1];
        const { token } = JSON.parse(Buffer.from(config, 'base64url'));
        return (await server.get(`/api/module/${token}/snapshot`)).state;
    };

    await post('replay', { kind: 'demo', input: replay, mode: 'final' });
    await waitFinished(server, 10000);
    const before = await tallies();
    assert.ok(before.players.length, 'the replay produced tallies');

    await post('module-manager/action', { id: 'soul-tracker', action: 'disable' });
    await post('module-manager/action', { id: 'soul-tracker', action: 'enable' });
    assert.deepEqual((await tallies()).teams, before.teams);

    const manifestFile = path.join(folder, 'module.json');
    writeFileSync(manifestFile, JSON.stringify({ ...JSON.parse(readFileSync(manifestFile, 'utf8')), name: 'Edited mid-match' }));
    await until(async () => (await server.get('/api/modules')).modules.some(({ name }) => name === 'Edited mid-match'), 'the edited module did not reload');
    const after = await tallies();
    assert.deepEqual(after.teams, before.teams);
    assert.equal(after.players.length, before.players.length);
    const stateFile = path.join(data, '123-demo', 'modules', 'soul-tracker', 'state.json');
    await until(() => JSON.parse(readFileSync(stateFile, 'utf8')).players.length === before.players.length, 'the saved tallies stayed empty');

    await post('settings', { broadcastSources: ['/m/soul-tracker/table', '/m/soul-tracker/biggest'] });
    assert.equal((await server.get('/api/state')).settings.broadcastSources.length, 2);
    renameSync(folder, path.join(root, 'moved-away'));
    await until(async () => !(await server.get('/api/state')).settings.broadcastSources.length, 'removed module stayed on Program');
});
