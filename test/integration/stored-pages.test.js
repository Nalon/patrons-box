import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { replayFile } from '@patrons-box/core';
import { freePort, startServer, waitFinished } from '../../packages/cli/lib/inputs.mjs';

const BUSY_MS = 3000;

function installSlowModule(modules) {
    const folder = path.join(modules, 'slow-lab');
    mkdirSync(path.join(folder, 'server'), { recursive: true });
    mkdirSync(path.join(folder, 'control'));
    writeFileSync(path.join(folder, 'control', 'page.html'), '<!doctype html><title>Slow lab</title>');
    writeFileSync(path.join(folder, 'server', 'index.js'), `export default function setup(mod) {
        let kills = 0;
        let waited = false;
        mod.on('kills', () => {
            const end = performance.now() + (waited ? 0 : ${BUSY_MS});
            waited = true;
            while (performance.now() < end);
            mod.setState({ kills: ++kills });
            mod.emit('count', { kills });
        });
    }\n`);
    writeFileSync(path.join(folder, 'module.json'), JSON.stringify({
        id: 'slow-lab', name: 'Slow lab', version: '1.0.0', api: '^1.0.0', author: 'test-author', github: 'https://github.com/test-author/modules', description: 'A module made for this test', kind: 'logic', permissions: ['logic'], server: 'server/index.js',
        data: { use: ['kills', 'slow-lab.count'], inputs: ['replay', 'cdn'] }, sources: [], inspection: { title: 'Slow', page: 'control/page.html' },
    }));
}

test('stored match pages load off the main thread and return the same data as the active match', async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-stored-'));
    let server;
    t.after(async () => { await server?.stop(); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
    const data = path.join(root, 'data');
    const modules = path.join(root, 'modules');
    const replay = replayFile(data, 123);
    mkdirSync(path.dirname(replay), { recursive: true });
    cpSync(fileURLToPath(new URL('../fixtures/soultest.dem', import.meta.url)), replay);
    cpSync(fileURLToPath(new URL('../../modules/soul-tracker', import.meta.url)), path.join(modules, 'soul-tracker'), { recursive: true });
    server = await startServer({ port: await freePort(), data, modules, input: { args: [] } });
    const post = async (route, body = {}) => {
        const response = await fetch(`${server.base}/api/${route}`, { method: 'POST', body: JSON.stringify(body) });
        const result = await response.json();
        assert.equal(response.status, 200, result.error);
        return result;
    };
    const feedOf = async (page) => {
        const html = await (await fetch(server.base + page)).text();
        const config = /<meta name="patrons-box-module" content="([\w-]+)">/.exec(html)[1];
        return `/api/module/${JSON.parse(Buffer.from(config, 'base64url')).token}`;
    };
    const exportCsv = async (query = '') => {
        const response = await fetch(`${server.base}/api/modules/soul-tracker/export/tallies${query}`);
        assert.equal(response.status, 200);
        assert.match(response.headers.get('content-disposition'), /soul-tracker-tallies\.csv/);
        return response.text();
    };

    // What the active match shows is the reference for the same match once it is stored.
    await post('finished-match', { match: 123, mode: 'final' });
    await waitFinished(server, 10000);
    const table = await feedOf('/m/soul-tracker/table');
    const active = await server.get(`${table}/snapshot`);
    const activeKills = (await server.get(`${table}/history?item=kills`)).records;
    const activeCsv = await exportCsv();
    assert.ok(active.state.players.length && active.players.length && activeKills.length);
    await post('clear-match');
    assert.equal((await server.get(`${table}/snapshot`)).state, null);

    await post('overlay', { match: '123-demo' });
    const pinned = await server.get(`${table}/snapshot`);
    assert.deepEqual(pinned.state.teams, active.state.teams);
    assert.deepEqual(pinned.players, active.players);
    assert.equal(pinned.match.pinned, true);
    assert.equal(pinned.settings.showClock, active.settings.showClock);
    assert.deepEqual((await server.get(`${table}/history?item=kills`)).records, activeKills);
    const unchanged = await server.get(`${table}/snapshot?cursor=${pinned.cursor}&context=${encodeURIComponent(pinned.context)}`);
    assert.deepEqual([unchanged.reset, unchanged.events], [false, []]);
    await post('overlay', { match: null });

    const inspect = await feedOf('/m/soul-tracker/inspect?match=123-demo');
    const inspected = await server.get(`${inspect}/snapshot?match=123-demo`);
    assert.deepEqual(inspected.state.teams, active.state.teams);
    assert.equal(inspected.match.pinned, false);
    assert.deepEqual((await server.get(`${inspect}/history?item=kills&match=123-demo`)).records, activeKills);
    const last = activeKills.at(-1).clock;
    assert.deepEqual((await server.get(`${inspect}/history?item=kills&match=123-demo&from=${last}`)).records, activeKills.filter(({ clock }) => clock >= last));
    assert.equal((await fetch(`${server.base}${inspect}/history?item=damage&match=123-demo`)).status, 403);

    const page = await server.get(`${inspect}/history-for?id=123-demo&item=kills&limit=1`);
    assert.deepEqual([page.records, page.total], [activeKills.slice(0, 1), activeKills.length]);
    const bags = await server.get(`${inspect}/history-for?id=123-demo&item=soul_bags&limit=2000`);
    assert.deepEqual(bags.records, (await server.get(`${inspect}/history?item=soul_bags&match=123-demo&limit=2000`)).records);
    assert.equal(await exportCsv('?match=123-demo'), activeCsv);
    assert.equal((await fetch(`${server.base}/api/modules/soul-tracker/export/tallies?match=nope`)).status, 404);

    const names = [...new Set(active.players.map(({ name }) => name).filter(Boolean))].sort();
    const search = (await server.get('/api/matches/search-index')).matches.find(({ folder }) => folder === '123-demo');
    assert.deepEqual([...search.players].sort(), names);
    const summary = await server.get(`${inspect}/match-summary?id=123-demo`);
    assert.deepEqual(summary.roster.map(({ player }) => player), active.players.map(({ player }) => player).sort((a, b) => a - b));

    installSlowModule(modules);
    for (let attempt = 0; !(await server.get('/api/modules')).modules.some(({ id }) => id === 'slow-lab'); attempt++) {
        assert.ok(attempt < 60, 'the slow module did not load');
        await delay(100);
    }
    const slow = await feedOf('/m/slow-lab/inspect?match=123-demo');
    const started = performance.now();
    let loaded = false;
    const loading = server.get(`${slow}/snapshot?match=123-demo`).then((result) => { loaded = true; return result; });
    let longest = 0;
    let checks = 0;
    while (!loaded) {
        const before = performance.now();
        await server.get('/api/state');
        longest = Math.max(longest, performance.now() - before);
        checks++;
        await delay(50);
    }
    assert.ok(performance.now() - started >= BUSY_MS, 'the module kept its worker busy');
    assert.ok(checks > 5 && longest < 1000, `the app answered ${checks} times, slowest ${Math.round(longest)} ms`);
    assert.deepEqual((await loading).state, { kills: activeKills.length });
    const counts = (await server.get(`${slow}/history-for?id=123-demo&item=slow-lab.count&limit=2000`)).records;
    assert.deepEqual(counts.map(({ kills }) => kills), activeKills.map((_, index) => index + 1), 'a module’s own events');
    assert.deepEqual(counts, (await server.get(`${slow}/history?item=slow-lab.count&match=123-demo&limit=2000`)).records);
    const again = performance.now();
    assert.deepEqual((await server.get(`${slow}/snapshot?match=123-demo`)).state, { kills: activeKills.length });
    assert.ok(performance.now() - again < BUSY_MS / 2, 'the loaded match is cached');

    await post('module-manager/action', { id: 'soul-tracker', action: 'disable' });
    assert.equal((await fetch(`${server.base}${inspect}/snapshot?match=123-demo`)).status, 404);
    assert.equal((await fetch(`${server.base}/api/modules/soul-tracker/export/tallies?match=123-demo`)).status, 404);
    assert.deepEqual((await server.get(`${slow}/snapshot?match=123-demo`)).state, { kills: activeKills.length });
});
