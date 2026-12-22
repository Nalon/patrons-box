import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { freePort, startServer } from '../../packages/cli/lib/inputs.mjs';

const readSettings = (data) => JSON.parse(readFileSync(path.join(data, 'settings.json'), 'utf8'));

test('the Following preference defaults off, reads console.log only while on, and survives full server restarts', async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-follow-'));
    const data = path.join(root, 'data');
    const modules = path.join(root, 'modules');
    const log = path.join(root, 'console.log');
    mkdirSync(modules, { recursive: true });
    writeFileSync(log, 'Playing Broadcast (http://127.0.0.1:9/tv/123_456)\n');
    let server;
    t.after(async () => { await server?.stop(); rmSync(root, { recursive: true, force: true }); });

    const boot = async () => {
        server = await startServer({ port: await freePort(), data, modules, input: { args: [] }, extra: ['--log', log], observe: true });
        return server;
    };
    const post = async (route) => {
        const response = await fetch(`${server.base}/api/${route}`, { method: 'POST', body: '{}' });
        assert.equal(response.status, 200);
        return response.json();
    };
    const following = async () => (await server.get('/api/state')).observer.following;

    await boot();
    assert.equal(await following(), false, 'fresh install does not follow the observer');
    const idle = (await server.get('/api/state')).observer;
    assert.deepEqual([idle.log, idle.lastUrl], [null, null], 'console.log is not read');
    assert.equal(existsSync(path.join(data, 'settings.json')) ? readSettings(data).followConsole : undefined, undefined);

    const on = (await post('follow')).observer;
    assert.deepEqual([on.following, on.log, on.lastUrl], [true, log, 'http://127.0.0.1:9/tv/123_456']);
    const off = (await post('stop-follow')).observer;
    assert.deepEqual([off.following, off.log, off.lastUrl], [false, null, null]);
    assert.equal(readSettings(data).followConsole, false);
    await server.stop();

    await boot();
    assert.equal(await following(), false, 'Following stays off after a restart');

    // Other commands that change the input never rewrite the saved preference.
    await post('clear-match');
    assert.equal(readSettings(data).followConsole, false);

    assert.equal((await post('follow')).observer.following, true);
    assert.equal(readSettings(data).followConsole, true);
    await server.stop();

    await boot();
    assert.equal(await following(), true, 'Following stays on after a restart');
});
