// The page SDK (packages/sdk/module.js) against a running app: whole-match history, its cursors and refreshed states.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { zstdCompressSync } from 'node:zlib';
import { moduleFile, replayFile, RequestedStore, requestSpec } from '@patrons-box/core';
import { startServer, waitFinished } from '../../packages/cli/lib/inputs.mjs';
import { connect } from '../../packages/sdk/module.js';

const KILLS = 4500;
const MOVES = 5001;
const REQUEST = { as: 'moves', entity: 'CCitadelPlayerPawn', fields: ['m_iHealth'] };

/** Enough of a document for the SDK: its configuration, and somewhere to put the loading indicator. */
function fakeDocument(config) {
    const element = () => ({ style: {}, classList: { toggle() {} }, append() {}, setAttribute() {}, remove() {} });
    return {
        querySelector: () => ({ content: config }), createElement: element, documentElement: element(), body: element(),
    };
}

function writeModule(modules) {
    const folder = path.join(modules, 'history-lab');
    mkdirSync(path.join(folder, 'server'), { recursive: true });
    mkdirSync(path.join(folder, 'control'));
    mkdirSync(path.join(folder, 'sources'));
    writeFileSync(path.join(folder, 'control', 'page.html'), '<!doctype html><title>History lab</title>');
    writeFileSync(path.join(folder, 'sources', 'feed.html'), '<!doctype html><title>Feed</title>');
    writeFileSync(path.join(folder, 'demo.json'), JSON.stringify({
        match: { id: 'demo', displayClock: 60 }, events: { kills: Array.from({ length: 2300 }, (_, i) => ({ type: 'kill', tick: i, clock: i })) },
    }));
    writeFileSync(path.join(folder, 'server', 'index.js'), `export default function setup(mod) {
        let kills = 0;
        mod.on('kills', () => { mod.setState({ kills: ++kills }); mod.emit('count', { kills }); });
        mod.reset(() => { kills = 0; });
    }\n`);
    writeFileSync(path.join(folder, 'module.json'), JSON.stringify({
        id: 'history-lab', name: 'History lab', version: '1.0.0', api: '^1.0.0', author: 'test-author', github: 'https://github.com/test-author/modules',
        description: 'A module made for this test', kind: 'logic', permissions: ['logic'], server: 'server/index.js', demo: 'demo.json',
        data: { use: ['match', 'kills', 'moves', 'history-lab.count'], request: [REQUEST], inputs: ['replay', 'cdn'] },
        sources: [{ id: 'feed', title: 'Feed', page: 'sources/feed.html', size: [400, 300] }],
        inspection: { title: 'History', page: 'control/page.html' },
    }));
}

/** A stored match with more of everything than one request returns. */
function writeMatch(data, folder) {
    const dir = path.join(data, folder);
    mkdirSync(path.join(dir, 'extract', 'standard'), { recursive: true });
    writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({
        id: folder, kind: 'demo', state: 'closed', startedAt: 50, teamNames: { 2: 'Hidden King', 3: 'Archmother' }, matchClock: KILLS, clockAnchors: [{ tick: 0, seconds: 0 }],
    }));
    const kills = Array.from({ length: KILLS }, (_, i) => ({ type: 'kill', tick: i * 64, clock: i, killer: 1, victim: 2 }));
    writeFileSync(path.join(dir, 'extract', 'standard', 'kills.jsonl.zst'), zstdCompressSync(kills.map((row) => JSON.stringify(row)).join('\n') + '\n'));
    writeFileSync(path.join(dir, 'extract', 'index.json'), JSON.stringify({
        version: 1, status: 'complete', input: 'replay', items: { kills: { records: KILLS, file: 'standard/kills.jsonl.zst' } }, requests: [],
    }));
    const { hash } = requestSpec(REQUEST);
    const store = new RequestedStore(dir);
    store.update(new Map([[hash, {}]]));
    // Four records share each second, so pages end between records of the same moment.
    const moves = Array.from({ length: MOVES }, (_, i) => ({ type: 'entity_change', tick: Math.floor(i / 4) * 64, clock: Math.floor(i / 4), entity: i % 4, data: { m_iHealth: i } }));
    for (const move of moves) store.write(hash, move);
    store.finish(true, true);
    mkdirSync(path.dirname(moduleFile(dir, 'history-lab', 'state.json')), { recursive: true });
    writeFileSync(moduleFile(dir, 'history-lab', 'state.json'), JSON.stringify({ kills: 7, stale: true }));
    return { dir, kills, moves };
}

/** deepEqual for long lists: describing how two of them differ takes the assertion very long. */
function sameRecords(actual, expected, message) {
    assert.equal(actual.length, expected.length, message);
    const at = actual.findIndex((record, index) => !isDeepStrictEqual(record, expected[index]));
    if (at >= 0) assert.deepEqual(actual[at], expected[at], `${message ?? 'record'} ${at}`);
}

async function prepare(t) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-sdk-history-'));
    const data = path.join(root, 'data');
    const modules = path.join(root, 'modules');
    writeModule(modules);
    cpSync(fileURLToPath(new URL('../../modules/soul-tracker', import.meta.url)), path.join(modules, 'soul-tracker'), { recursive: true });
    const match = writeMatch(data, 'long-demo');
    const replay = replayFile(data, 401);
    mkdirSync(path.dirname(replay), { recursive: true });
    cpSync(fileURLToPath(new URL('../fixtures/soultest.dem', import.meta.url)), replay);
    const server = await startServer({ data, modules, input: { args: [] } });
    const clients = [];
    const realFetch = globalThis.fetch;
    /** Every request pages sent, as [path, query]. */
    const sent = [];
    globalThis.fetch = (url, options) => {
        const { pathname, searchParams } = new URL(url);
        sent.push([pathname.split('/').at(-1), Object.fromEntries(searchParams)]);
        return realFetch(url, options);
    };
    t.after(async () => {
        for (const client of clients) client.close();
        globalThis.fetch = realFetch;
        delete globalThis.document;
        delete globalThis.location;
        await server.stop();
        rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    });
    const open = async (page) => {
        const html = await (await realFetch(server.base + page)).text();
        globalThis.document = fakeDocument(/<meta name="patrons-box-module" content="([\w-]+)">/.exec(html)[1]);
        globalThis.location = new URL(page, server.base);
        const client = await connect();
        clients.push(client);
        return client;
    };
    const requests = async (path, run) => {
        sent.length = 0;
        const result = await run();
        return { result, asked: sent.filter(([name]) => name === path).map(([, query]) => query) };
    };
    return { ...match, replay, server, open, requests, realFetch };
}

test('historyAll reads a whole match, where history keeps the latest records', async (t) => {
    const { open, requests, kills, moves } = await prepare(t);
    const m = await open('/m/history-lab/inspect?match=long-demo');
    for (const [item, all, same] of [
        ['kills', kills, (row) => row], ['moves', moves, (row) => row], ['history-lab.count', kills.map((_, i) => i + 1), (row) => row.kills],
    ]) {
        sameRecords((await m.history(item)).map(same), all.slice(-250), item);
        sameRecords((await m.history(item, { limit: 9999 })).map(same), all.slice(-2000), item);
        const { result, asked } = await requests('history', () => m.historyAll(item));
        sameRecords(result.map(same), all, item);
        assert.equal(asked.length, Math.ceil(all.length / 2000), item);
        sameRecords((await m.historyAll(item, { limit: 700 })).map(same), all, item);
    }
    sameRecords(await m.historyAll('kills', { from: 100, to: 4400, limit: 1000 }), kills.slice(100, 4401));
    sameRecords(await m.historyAll('moves', { from: 10, to: 1000.5, limit: 333 }), moves.slice(40, 4004));
    assert.deepEqual(await m.historyAll('moves', { from: 90000 }), []);
    await assert.rejects(m.historyAll('kills', { maxPages: 2 }), /more than 2 pages/);
    await assert.rejects(m.historyAll('items'), /not declared/);
});

test('historyPage walks the match shown the way historyFor walks another one', async (t) => {
    const { open, server, realFetch, kills, moves } = await prepare(t);
    const m = await open('/m/history-lab/inspect?match=long-demo');
    const first = await m.historyPage('kills', { limit: 2000 });
    const other = await m.historyFor('long-demo', 'kills', { limit: 2000 });
    assert.deepEqual({ ...first, nextCursor: null }, { ...other, nextCursor: null });
    assert.deepEqual([first.truncated, first.offset, first.total, first.records.length], [true, 0, KILLS, 2000]);
    assert.equal((await m.historyPage('kills')).records.length, 250);
    const last = await m.historyPage('kills', { cursor: first.nextCursor, limit: 2500 });
    assert.deepEqual([last.records.length, last.truncated], [2000, true]);
    const whole = await m.historyPage('kills', { from: 0, to: 9 });
    assert.deepEqual([whole.records.length, whole.nextCursor, whole.truncated, whole.total], [10, null, false, 10]);
    // Exactly one page: no empty page after it.
    const exact = await m.historyPage('moves', { from: 0, to: 499, limit: 2000 });
    assert.deepEqual([exact.records.length, exact.nextCursor], [2000, null]);

    sameRecords(await m.historyAll('kills', { after: first.nextCursor }), kills.slice(2000));
    const moved = await m.historyPage('moves', { limit: 1001 });
    sameRecords(await m.historyAll('moves', { after: moved.nextCursor, limit: 1000 }), moves.slice(1001));
    sameRecords(await m.historyForAll('long-demo', 'kills', { after: other.nextCursor }), kills.slice(2000));

    const status = async (item, cursor) => {
        const url = new URL(`/api/module/${JSON.parse(Buffer.from(globalThis.document.querySelector().content, 'base64url')).token}/history`, server.base);
        url.search = String(new URLSearchParams({ match: 'long-demo', paged: '1', item, cursor }));
        return (await realFetch(url)).status;
    };
    assert.equal(await status('kills', first.nextCursor), 200);
    for (const cursor of ['nonsense', other.nextCursor, moved.nextCursor]) assert.equal(await status('kills', cursor), 400);
    const old = Buffer.from(JSON.stringify({ context: 'another/1', item: 'kills', next: 2000 })).toString('base64url');
    assert.equal(await status('kills', old), 409);
    await assert.rejects(m.historyAll('kills', { after: old }), { status: 409 });
    await assert.rejects(m.historyForAll('long-demo', 'kills', { after: 'nonsense' }), /Invalid history cursor/);
});

test('historyForAll reads a whole stored match from the library', async (t) => {
    const { open, requests, kills, moves } = await prepare(t);
    const m = await open('/m/history-lab/inspect');
    assert.equal(m.match, null);
    assert.deepEqual(await m.historyAll('kills'), []);
    const { result, asked } = await requests('history-for', () => m.historyForAll('long-demo', 'kills', { forceRefresh: true }));
    sameRecords(result, kills);
    assert.deepEqual(asked.map(({ refresh, limit }) => [refresh, limit]), [['1', '2000'], [undefined, '2000'], [undefined, '2000']]);
    sameRecords(await m.historyForAll('long-demo', 'moves', { from: 1, to: 1200, limit: 999 }), moves.slice(4, 4804));
    assert.equal((await m.historyForAll('long-demo', 'history-lab.count')).at(-1).kills, KILLS);
    await assert.rejects(m.historyForAll('long-demo', 'kills', { maxPages: 1 }), /more than 1 pages/);
    await assert.rejects(m.historyForAll('missing-demo', 'kills'), /unavailable/);
    // The page calls are as they were.
    const page = await m.historyFor('long-demo', 'kills');
    assert.deepEqual([page.records.length, page.offset, page.total, page.truncated], [250, 0, KILLS, true]);
});

test('historyAll with forceRefresh reads the match again once', async (t) => {
    const { open, requests, kills } = await prepare(t);
    const m = await open('/m/history-lab/inspect?match=long-demo');
    const stale = await m.historyPage('kills', { limit: 1000 });
    const { result, asked } = await requests('history', () => m.historyAll('kills', { forceRefresh: true }));
    sameRecords(result, kills);
    assert.deepEqual(asked.map(({ refresh }) => refresh), ['1', undefined, undefined]);
    // The match was read again, so what was counted in the old reading is refused.
    await assert.rejects(m.historyPage('kills', { cursor: stale.nextCursor }), { status: 409 });
});

test('stateFor with forceRefresh works the state out again and leaves the saved one', async (t) => {
    const { open, requests, dir } = await prepare(t);
    const m = await open('/m/history-lab/inspect');
    const saved = moduleFile(dir, 'history-lab', 'state.json');
    const before = readFileSync(saved, 'utf8');
    const plain = await requests('state-for', () => m.stateFor('long-demo'));
    assert.deepEqual(plain.result, { kills: 7, stale: true });
    assert.deepEqual(plain.asked, [{ id: 'long-demo' }]);
    const fresh = await requests('state-for', () => m.stateFor('long-demo', { forceRefresh: true }));
    assert.deepEqual(fresh.result, { kills: KILLS });
    assert.deepEqual(fresh.asked, [{ id: 'long-demo', refresh: '1' }]);
    assert.equal(readFileSync(saved, 'utf8'), before);
    assert.deepEqual(await m.stateFor('long-demo', { forceRefresh: false }), { kills: 7, stale: true });

    // Changed data shows up, not a match kept in memory.
    const kill = { type: 'kill', tick: 1, clock: 0, killer: 1, victim: 2 };
    writeFileSync(path.join(dir, 'extract', 'standard', 'kills.jsonl.zst'), zstdCompressSync(`${JSON.stringify(kill)}\n`));
    assert.deepEqual(await m.stateFor('long-demo', { forceRefresh: true }), { kills: 1 });
    // Without extracted records there is nothing to work out: the saved state still answers.
    writeFileSync(path.join(dir, 'extract', 'index.json'), JSON.stringify({ version: 1, status: 'pending', items: {}, requests: [] }));
    assert.deepEqual(await m.stateFor('long-demo', { forceRefresh: true }), { kills: 7, stale: true });
});

test('historyAll works on sources: the active match and sample data', async (t) => {
    const { open, server, replay } = await prepare(t);
    const demo = await open('/m/history-lab/feed?demo=1');
    assert.equal((await demo.history('kills', { limit: 2000 })).length, 2000);
    assert.equal((await demo.historyAll('kills')).length, 2300);

    const post = async (route, body) => assert.equal((await fetch(`${server.base}/api/${route}`, { method: 'POST', body: JSON.stringify(body) })).status, 200);
    await post('replay', { kind: 'demo', input: replay, mode: 'final' });
    await waitFinished(server, 15000);
    const m = await open('/m/soul-tracker/table');
    for (const item of ['kills', 'players']) {
        const latest = await m.history(item, { limit: 2000 });
        const all = await m.historyAll(item, { limit: 50 });
        assert.ok(latest.length, item);
        sameRecords(all.slice(-latest.length), latest, item);
    }
    await assert.rejects(m.historyForAll('long-demo', 'kills'), /only available on inspection pages/);
});
