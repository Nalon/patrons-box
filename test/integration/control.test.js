import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { ObserverLog, replayFile } from '@patrons-box/core';
import { createModule } from '@patrons-box/server/authoring';
import { freePort, startServer, waitFinished } from '../../packages/cli/lib/inputs.mjs';

const metadata = ({ version, author, github, description }) => ({ version, author, github, description });

test('a fresh install starts with a blank on-air source', async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-blank-air-'));
    let server;
    t.after(async () => { await server?.stop(); rmSync(root, { recursive: true, force: true }); });
    const data = path.join(root, 'data');
    const modules = path.join(root, 'modules');
    mkdirSync(data, { recursive: true });
    mkdirSync(modules, { recursive: true });
    createModule({ author: 'test-author', github: 'https://github.com/test-author/modules', id: 'score-board', root: modules });
    server = await startServer({ port: await freePort(), data, modules, input: { args: [] } });
    const state = await server.get('/api/state');
    assert.equal(state.program, '');
    assert.equal(state.settings.broadcast, '');
    assert.equal((await fetch(`${server.base}/broadcast`)).status, 200);
    const control = await fetch(`${server.base}/control`);
    assert.equal(control.status, 200);
    assert.match(control.headers.get('content-security-policy') ?? '', /script-src 'self'/);
    assert.match(await control.text(), /id="root"/);
    assert.equal((await server.get('/api/module-manager/list')).modules.find(({ id }) => id === 'score-board').enabled, true);
});

test('the control API reopens cached recordings and retains team names and page options', async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-control-'));
    let server;
    t.after(async () => { await server?.stop(); rmSync(root, { recursive: true, force: true }); });
    const data = path.join(root, 'data');
    const modules = path.join(root, 'modules');
    const replay = replayFile(data, 123);
    const archive = path.join(data, '123_456');
    const names = { 2: 'Copper', 3: 'Indigo' };
    mkdirSync(archive, { recursive: true });
    mkdirSync(path.dirname(replay), { recursive: true });
    cpSync(fileURLToPath(new URL('../fixtures/soultest.dem', import.meta.url)), replay);
    cpSync(fileURLToPath(new URL('../../modules/soul-tracker', import.meta.url)), path.join(modules, 'soul-tracker'), { recursive: true });
    createModule({ author: 'test-author', github: 'https://github.com/test-author/modules', id: 'score-board', root: modules });
    const inspectionManifest = path.join(modules, 'soul-tracker', 'module.json');
    const trackerManifest = JSON.parse(readFileSync(inspectionManifest, 'utf8'));
    trackerManifest.inspection = [
        { id: 'summary', title: 'Test match summary', page: 'control/inspection-fixture.html' },
        { id: 'drops', title: 'Test drops', page: 'control/inspection-drops.html' },
    ];
    trackerManifest.sources.find(({ id }) => id === 'teams').options.push({ key: 'seconds', label: 'Seconds', type: 'number', values: [['', 'Default']] });
    trackerManifest.sources.find(({ id }) => id === 'biggest').options.push({ key: 'pick', label: 'Player', type: 'player' });
    writeFileSync(inspectionManifest, JSON.stringify(trackerManifest));
    for (const { title, page } of trackerManifest.inspection) writeFileSync(path.join(modules, 'soul-tracker', page), `<!doctype html><title>${title}</title>`);
    writeFileSync(path.join(root, 'modules.lock.json'), JSON.stringify({
        version: 1, modules: { 'soul-tracker': { enabled: true }, 'score-board': { enabled: true } },
    }));
    writeFileSync(path.join(data, 'settings.json'), JSON.stringify({
        broadcast: '/m/soul-tracker/table', sourceOptions: { 'soul-tracker': { table: { bags: '2' } } },
    }));
    writeFileSync(path.join(archive, 'meta.json'), JSON.stringify({ id: '123_456', kind: 'broadcast', teamNames: names }));
    server = await startServer({ port: await freePort(), data, modules, input: { args: [] } });
    const post = async (route, body, status = 200) => {
        const response = await fetch(`${server.base}/api/${route}`, { method: 'POST', body: JSON.stringify(body) });
        const result = await response.json();
        assert.equal(response.status, status, result.error);
        return result;
    };

    assert.equal((await fetch(`${server.base}/overlay?view=table`)).status, 404);
    assert.equal((await server.get('/api/state')).program, '/m/soul-tracker/table?bags=2');
    assert.deepEqual((await server.get('/api/state')).roster, [], 'no match: no players for the player pickers');
    assert.equal((await post('settings', { broadcast: '' })).program, '');
    assert.equal((await post('settings', { broadcast: '/m/soul-tracker/table' })).program, '/m/soul-tracker/table?bags=2');
    await post('settings', { broadcast: '/m/soul-tracker/control' }, 400);
    await post('source-settings', { id: 'score-board', source: 'main', values: { team: '4' } }, 400);
    await post('source-settings', { id: 'score-board', source: 'main', values: { team: '2', theme: 'light' } });
    await post('source-settings', { id: 'soul-tracker', source: 'teams', values: { seconds: 'soon' } }, 400);
    await post('source-settings', { id: 'soul-tracker', source: 'teams', values: { seconds: '12' } });
    // A player option takes any player slot, 1-12 (Studio lists them by name from the match).
    for (const [player, status] of [['13', 400], ['0', 400], ['x', 400], ['12', 200]]) {
        await post('source-settings', { id: 'soul-tracker', source: 'biggest', values: { pick: player } }, status);
    }
    assert.equal((await post('settings', { broadcast: '/m/score-board/main' })).program, '/m/score-board/main?team=2&theme=light');

    // ?options=saved carries the options saved in Studio in its address, and asks the page to reload when they change.
    const follow = `${server.base}/m/score-board/main?options=saved`;
    const opened = await fetch(`${follow}&demo=1&team=3`);
    assert.equal(new URL(opened.url).search, '?options=saved&demo=1&team=2&theme=light');
    const pageConfig = async (response) => JSON.parse(Buffer.from(/name="patrons-box-module" content="([^"]+)"/.exec(await response.text())[1], 'base64url'));
    const { token: followToken, saved: shown } = await pageConfig(opened);
    assert.equal(shown, 'team=2&theme=light');
    const snapshot = (query) => server.get(`/api/module/${followToken}/snapshot${query}`);
    const following = `?${new URLSearchParams({ saved: shown })}`;
    assert.equal((await snapshot(following)).reload, undefined);
    await post('source-settings', { id: 'score-board', source: 'main', values: { team: '3' } });
    assert.equal((await snapshot(following)).reload, true);
    assert.equal((await snapshot('')).reload, undefined, 'a URL with fixed options never reloads');
    const refreshed = await fetch(opened.url);
    assert.equal(new URL(refreshed.url).search, '?options=saved&demo=1&team=3', 'reloading the old address drops options no longer saved');
    await post('source-settings', { id: 'score-board', source: 'main', values: {} });
    const emptied = await fetch(refreshed.url);
    assert.equal(new URL(emptied.url).search, '?options=saved&demo=1');
    assert.equal((await pageConfig(emptied)).saved, '');
    const fixed = await fetch(`${server.base}/m/score-board/main?team=3`);
    assert.equal(fixed.redirected, false);
    assert.equal((await pageConfig(fixed)).saved, undefined);
    await post('source-settings', { id: 'score-board', source: 'main', values: { team: '2', theme: 'light' } });

    const position = { x: 320, y: 180 };
    const positionSource = '/m/score-board/main';
    assert.deepEqual((await post('settings', { positionSource, position })).settings.sourcePositions[positionSource], position);
    await post('settings', { positionSource: '/m/soul-tracker/table', position }, 400);
    await post('settings', { positionSource, position: { x: 1920, y: 0 } }, 400);
    await post('module-manager/action', { id: 'score-board', action: 'disable' });
    const disabled = (await server.get('/api/module-manager/list')).modules.find(({ id }) => id === 'score-board');
    assert.equal(disabled.enabled, false);
    assert.equal(disabled.name, 'Score Board');
    assert.deepEqual(disabled.sources.map(({ id }) => id), ['main']);
    assert.deepEqual(metadata(disabled), metadata(JSON.parse(readFileSync(path.join(modules, 'score-board', 'module.json'), 'utf8'))));
    await post('module-manager/action', { id: 'score-board', action: 'enable' });
    assert.equal((await server.get('/api/state')).program, '');
    assert.deepEqual((await server.get('/api/state')).settings.sourcePositions[positionSource], position);
    assert.equal((await post('settings', { broadcast: '/m/score-board/main' })).program, '/m/score-board/main?team=2&theme=light');

    await post('finished-match', { match: 123, mode: 'download' });
    const { matches, live } = await server.get('/api/matches');
    assert.equal(live, null);
    const saved = matches.find(({ folder }) => folder === '123-demo');
    assert.equal(saved.state, 'downloaded');
    assert.deepEqual(saved.teamNames, names);
    await post('overlay', { match: saved.folder }, 400);
    await post('open-match', { match: saved.folder, mode: 'final' });
    assert.deepEqual((await waitFinished(server, 10000)).teamNames, names);
    assert.equal((await server.get('/api/matches')).live, saved.folder);
    await post('sync', { clock: '7:60' }, 400);
    assert.equal((await post('nudge', { seconds: -0.5 })).sync.offsetSeconds, -0.5);
    assert.equal((await post('clear-offset', {})).sync.offsetSeconds, 0);
    const renamed = { 2: 'Amber Arc', 3: 'Blue Circuit' };
    await post('match-teams', { match: saved.folder, teamNames: renamed });
    for (const folder of [archive, path.join(data, saved.folder)]) {
        assert.deepEqual(JSON.parse(readFileSync(path.join(folder, 'meta.json'), 'utf8')).teamNames, renamed);
    }
    await post('module-settings', { id: 'soul-tracker', values: { clockLabel: 'Souls as of' } });
    for (const route of ['/m/soul-tracker/table', '/m/score-board/main', '/m/soul-tracker/table?demo=1']) {
        const html = await (await fetch(server.base + route)).text();
        const manifest = /<meta name="patrons-box-module" content="([\w-]+)">/.exec(html);
        const { token, demo } = JSON.parse(Buffer.from(manifest[1], 'base64url'));
        const snapshot = await server.get(`/api/module/${token}/snapshot${demo ? '?demo=1' : ''}`);
        assert.deepEqual(snapshot.match.teamNames, renamed);
        if (route.includes('soul-tracker')) assert.equal(snapshot.settings.clockLabel, 'Souls as of');
    }
    const catalog = await server.get('/api/modules');
    const tracker = catalog.modules.find(({ id }) => id === 'soul-tracker');
    const { modules: rows } = await server.get('/api/module-manager/list');
    for (const id of ['soul-tracker', 'score-board']) {
        const declared = metadata(JSON.parse(readFileSync(path.join(modules, id, 'module.json'), 'utf8')));
        assert.ok(Object.values(declared).every((value) => typeof value === 'string' && value), id);
        assert.deepEqual(metadata(catalog.modules.find((module) => module.id === id)), declared);
        assert.deepEqual(metadata(rows.find((module) => module.id === id)), declared);
    }
    assert.deepEqual(tracker.inspections, [
        { title: 'Test match summary', path: '/m/soul-tracker/inspect-summary', enabled: true, matches: 'single' },
        { title: 'Test drops', path: '/m/soul-tracker/inspect-drops', enabled: true, matches: 'single' },
    ]);
    await post('inspection-settings', { id: 'soul-tracker', route: 'inspect-drops', enabled: false });
    const hidden = (await server.get('/api/modules')).modules.find(({ id }) => id === 'soul-tracker');
    assert.deepEqual(hidden.inspections.map(({ enabled }) => enabled), [true, false]);
    await post('inspection-settings', { id: 'soul-tracker', route: 'inspect-drops', enabled: true });
    assert.equal((await fetch(`${server.base}/api/inspection-settings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'soul-tracker', route: 'inspect-nope', enabled: false }) })).status >= 400, true);
    assert.ok(!tracker.sources.some(({ id }) => id.startsWith('inspect')));
    assert.match(await (await fetch(`${server.base}/m/soul-tracker/inspect-drops?match=${saved.folder}`)).text(), /<title>Test drops<\/title>/);
    const html = await (await fetch(`${server.base}/m/soul-tracker/inspect-summary?match=${saved.folder}`)).text();
    const config = /<meta name="patrons-box-module" content="([\w-]+)">/.exec(html)[1];
    const { token, match, inspection } = JSON.parse(Buffer.from(config, 'base64url'));
    assert.equal(inspection, true);
    assert.equal(match, saved.folder);
    const feed = `/api/module/${token}`;
    assert.deepEqual((await server.get(`${feed}/snapshot?match=${match}`)).match.teamNames, renamed);
    assert.equal((await fetch(`${server.base}${feed}/command?match=${match}`, { method: 'POST' })).status, 403);
    assert.equal((await fetch(`${server.base}${feed}/snapshot?match=missing`)).status, 404);
    cpSync(replay, replayFile(data, 124));
    await post('open-match', { match: '124-demo', mode: 'final' });
    await waitFinished(server, 10000);
    const archived = await server.get(`${feed}/snapshot?match=${match}`);
    assert.equal(archived.match.id, '123');
    assert.deepEqual(archived.match.teamNames, renamed);
    assert.ok(archived.state.players.length);
    await post('module-manager/action', { id: 'soul-tracker', action: 'disable' });
    assert.equal((await fetch(`${server.base}/m/soul-tracker/inspect-summary?match=${match}`)).status, 404);

    async function waitForCatalog(id, visible) {
        for (let attempt = 0; attempt < 40; attempt++) {
            if ((await server.get('/api/modules')).modules.some((module) => module.id === id) === visible) return;
            await delay(100);
        }
        assert.fail(`Module ${id} did not become ${visible ? 'available' : 'unavailable'}`);
    }
    const staged = path.join(root, 'input-lab');
    cpSync(fileURLToPath(new URL('../fixtures/modules/input-lab', import.meta.url)), staged, { recursive: true });
    renameSync(staged, path.join(modules, 'input-lab'));
    await waitForCatalog('input-lab', true);
    assert.equal((await server.get('/api/module-manager/list')).modules.find(({ id }) => id === 'input-lab').enabled, true);
    await post('module-manager/action', { id: 'score-board', action: 'remove' }, 400);
    renameSync(path.join(modules, 'score-board'), path.join(root, 'score-board'));
    await waitForCatalog('score-board', false);
    assert.ok(!(await server.get('/api/module-manager/list')).modules.some(({ id }) => id === 'score-board'));
    assert.equal((await server.get('/api/state')).program, '');
    renameSync(path.join(root, 'score-board'), path.join(modules, 'score-board'));
    await waitForCatalog('score-board', true);
    assert.equal((await server.get('/api/state')).program, '');

    const upload = (body) => fetch(`${server.base}/api/replay-upload?name=125_456.dem&mode=final`, {
        method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body,
    });
    const rejected = await upload('invalid replay');
    assert.equal(rejected.status, 400);
    assert.equal((await server.get('/api/state')).session.id, '124');
    const accepted = await upload(readFileSync(replay));
    assert.equal(accepted.status, 200, await accepted.text());
    assert.equal((await waitFinished(server, 10000)).id, '125');
    const uploaded = (await server.get('/api/matches')).matches.find(({ folder }) => folder === '125-demo');
    assert.equal(uploaded.recording, 'demo');
    await post('open-match', { match: uploaded.folder, mode: 'final' });
    assert.equal((await waitFinished(server, 10000)).id, '125');
    await post('overlay', { match: '123-demo' });
    assert.equal((await post('clear-match')).cleared, true);
    const cleared = await server.get('/api/state');
    assert.equal(cleared.session, null);
    assert.equal(cleared.history.overlay, '123-demo');
    assert.ok(cleared.history.matches.some(({ folder }) => folder === uploaded.folder));
    await post('open-match', { match: uploaded.folder, mode: 'final' });
    assert.equal((await waitFinished(server, 10000)).id, '125');
    await post('overlay', { match: null });
    const unpinned = await server.get('/api/state');
    assert.equal(unpinned.session.id, '125');
    assert.equal(unpinned.history.overlay, null);
});

test('observer history uses the first full line and rejects anchors from a previous broadcast', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-observer-'));
    const file = path.join(root, 'console.log');
    const url = 'http://localhost:8500/tv/123_456';
    const tick = '[HLTV Broadcast] 40310. Stream State Before Delta Frames -> Delta Frames, fragment 162';
    const observer = new ObserverLog(file);
    const urls = [];
    const anchors = [];
    observer.on('url', (value) => urls.push(value));
    observer.on('anchor', (value) => anchors.push(value));
    try {
        writeFileSync(file, `Playing Broadcast (${url})\n${tick}\n`);
        await observer.start();
        observer.stop();
        assert.equal(urls[0].url, url);
        assert.equal(urls[0].active, true);
        assert.equal(anchors[0].tick, 40310);
        writeFileSync(file, `Playing Broadcast (${url})\n${tick}\nPlaying Broadcast (${url.replace('123', '789')})\n`);
        await observer.start();
        assert.equal(urls[1].active, false);
        assert.equal(anchors.length, 1);
    } finally {
        observer.stop();
        rmSync(root, { recursive: true, force: true });
    }
});

test('stopping console follow cancels its pending connection and leaves a manual connection open', async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-stop-follow-'));
    const port = await freePort();
    const cdn = createServer((_req, res) => res.writeHead(404).end('Broadcast has not started yet'));
    await new Promise((resolve) => cdn.listen(port, '127.0.0.1', resolve));
    let server;
    t.after(async () => {
        await server?.stop();
        cdn.closeAllConnections();
        await new Promise((resolve) => cdn.close(resolve));
        rmSync(root, { recursive: true, force: true });
    });
    const log = path.join(root, 'console.log');
    const input = `http://127.0.0.1:${port}/tv/123_456`;
    writeFileSync(log, '');
    server = await startServer({ port: await freePort(), data: path.join(root, 'data'), modules: path.join(root, 'modules'),
        input: { args: [] }, extra: ['--log', log], observe: true });
    const post = async (route, body = {}) => {
        const response = await fetch(`${server.base}/api/${route}`, { method: 'POST', body: JSON.stringify(body) });
        assert.equal(response.status, 200);
        return response.json();
    };
    await post('follow');
    writeFileSync(log, `Playing Broadcast (${input})\n`);
    for (let attempt = 0; attempt < 30; attempt++) {
        if ((await server.get('/api/state')).session?.status.state === 'waiting') break;
        await delay(100);
    }
    assert.equal((await server.get('/api/state')).session?.id, '123_456');
    assert.equal((await post('stop-follow')).canceled, true);
    assert.equal((await server.get('/api/state')).session, null);
    await post('connect', { input });
    assert.equal((await post('stop-follow')).canceled, false);
    assert.equal((await server.get('/api/state')).session?.id, '123_456');
});
