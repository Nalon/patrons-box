import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { zstdCompressSync } from 'node:zlib';
import { replayFile } from '@patrons-box/core';
import { createModule } from '@patrons-box/server/authoring';
import { freePort, startServer, waitFinished } from '../../packages/cli/lib/inputs.mjs';
import { SUMMARY_CACHE_FILE } from '../../packages/server/src/modules/cache.js';

const fixtureDem = fileURLToPath(new URL('../fixtures/soultest.dem', import.meta.url));

function writeJsonlZst(file, rows) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, zstdCompressSync(Buffer.from(rows.map((row) => JSON.stringify(row)).join('\n') + '\n')));
}

async function prepare(t) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-cache-api-'));
    let server;
    t.after(async () => { await server?.stop(); rmSync(root, { recursive: true, force: true }); });
    const data = path.join(root, 'data');
    const modules = path.join(root, 'modules');
    mkdirSync(data, { recursive: true });
    mkdirSync(modules, { recursive: true });
    cpSync(fileURLToPath(new URL('../../modules/soul-tracker', import.meta.url)), path.join(modules, 'soul-tracker'), { recursive: true });
    createModule({ author: 'test-author', github: 'https://github.com/test-author/modules', id: 'score-board', root: modules });
    writeFileSync(path.join(root, 'modules.lock.json'), JSON.stringify({
        version: 1,
        modules: { 'soul-tracker': { enabled: true }, 'score-board': { enabled: true } },
    }));

    // Synthetic stored match (no need to extract a full demo for most cache API tests).
    const folder = '500-demo';
    const matchDir = path.join(data, folder);
    mkdirSync(path.join(matchDir, 'extract', 'standard'), { recursive: true });
    writeFileSync(path.join(matchDir, 'meta.json'), JSON.stringify({
        id: '500', kind: 'demo', state: 'closed', startedAt: 10,
        teamNames: { 2: 'Hidden King', 3: 'Archmother' }, matchClock: 100,
    }));
    writeJsonlZst(path.join(matchDir, 'extract', 'standard', 'players.jsonl.zst'), [
        { type: 'player', tick: 1, clock: 0, player: 1, name: 'Rook', team: 2, hero: 31 },
    ]);
    writeJsonlZst(path.join(matchDir, 'extract', 'standard', 'kills.jsonl.zst'), [
        { type: 'kill', tick: 10, clock: 1, killer: 1, victim: 2, souls: 100 },
        { type: 'kill', tick: 20, clock: 2, killer: 2, victim: 1, souls: 200 },
    ]);
    writeFileSync(path.join(matchDir, 'extract', 'index.json'), JSON.stringify({
        version: 1, status: 'ready', input: 'replay',
        items: {
            players: { records: 1, file: 'standard/players.jsonl.zst' },
            kills: { records: 2, file: 'standard/kills.jsonl.zst' },
        },
        requests: [],
    }, null, 2));

    server = await startServer({ port: await freePort(), data, modules, input: { args: [] } });
    const post = async (route, body, status = 200) => {
        const response = await fetch(`${server.base}/api/${route}`, { method: 'POST', body: JSON.stringify(body) });
        const result = await response.json();
        assert.equal(response.status, status, result.error);
        return result;
    };
    return { server, post, data, folder, matchDir };
}

async function inspectionFeed(server) {
    const html = await (await fetch(`${server.base}/m/soul-tracker/inspect`)).text();
    const token = JSON.parse(Buffer.from(
        /<meta name="patrons-box-module" content="([\w-]+)">/.exec(html)[1],
        'base64url',
    ).toString('utf8')).token;
    return `/api/module/${token}`;
}

test('matchSummary writes on-disk cache; refresh=1 and POST /api/cache/refresh invalidate', async (t) => {
    const { server, post, folder, matchDir } = await prepare(t);
    const feed = await inspectionFeed(server);

    const summary = await server.get(`${feed}/match-summary?id=${folder}`);
    assert.equal(summary.folder, folder);
    assert.ok(summary.roster.length);
    assert.ok(existsSync(path.join(matchDir, SUMMARY_CACHE_FILE)));

    const cached = await server.get(`${feed}/match-summary?id=${folder}`);
    assert.deepEqual(cached.roster, summary.roster);

    const refreshed = await server.get(`${feed}/match-summary?id=${folder}&refresh=1`);
    assert.equal(refreshed.folder, folder);

    const clearOne = await post('cache/refresh', { folder });
    assert.equal(clearOne.ok, true);
    assert.ok(clearOne.cleared.disk >= 0);

    const clearAll = await post('cache/refresh', {});
    assert.equal(clearAll.ok, true);

    await post('cache/refresh', { folder: '../etc' }, 400);
    await post('cache/refresh', { folder: 'missing-folder' }, 404);
});

test('history-for standard item paging stays available with refresh=1', async (t) => {
    const { server, folder } = await prepare(t);
    const feed = await inspectionFeed(server);
    const page = await server.get(`${feed}/history-for?id=${folder}&item=kills&limit=1&refresh=1`);
    assert.equal(page.records.length, 1);
    assert.equal(page.total, 2);
    assert.equal(page.truncated, true);
    assert.ok(page.nextCursor);
});

test('finished-match defaults to final mode and import-batch queues without single-flight rejection', async (t) => {
    const { server, post, data } = await prepare(t);
    const replayA = replayFile(data, 601);
    const replayB = replayFile(data, 602);
    mkdirSync(path.dirname(replayA), { recursive: true });
    cpSync(fixtureDem, replayA);
    cpSync(fixtureDem, replayB);

    // Two concurrent finished-match downloads must both enqueue (no "already fetching").
    const first = post('finished-match', { match: 601, mode: 'download' });
    const second = post('finished-match', { match: 602, mode: 'download' });
    const [a, b] = await Promise.all([first, second]);
    assert.equal(a.ok, true);
    assert.equal(b.ok, true);
    assert.ok(a.batchId);
    assert.ok(b.batchId);

    const batch = await fetch(`${server.base}/api/matches/import-batch`, {
        method: 'POST',
        body: JSON.stringify({ matches: [601, 602, 601], mode: 'download' }),
    });
    assert.equal(batch.status, 202);
    const body = await batch.json();
    assert.equal(body.ok, true);
    assert.equal(body.queue.length, 2); // deduped within the batch
    assert.ok(['queued', 'downloading', 'extracting', 'done', 'error'].includes(body.queue[0].status));

    // Default mode is final when mode is omitted (enqueue only; drain may still be busy with downloads).
    const defaulted = await fetch(`${server.base}/api/matches/import-batch`, {
        method: 'POST',
        body: JSON.stringify({ matches: ['602'] }),
    });
    assert.equal(defaulted.status, 202);
    const defaultBody = await defaulted.json();
    assert.equal(defaultBody.queue[0].mode, 'final');

    // Omitted mode on finished-match also defaults to final.
    const single = await post('finished-match', { match: 601 });
    assert.equal(single.queue[0].mode, 'final');

    // Wait for the queue to drain (downloads + any final extracts on the tiny fixture).
    for (let i = 0; i < 200; i++) {
        const queue = await server.get('/api/matches/import-queue');
        const pending = queue.queue.filter((row) => !['done', 'error'].includes(row.status));
        if (!pending.length) break;
        await delay(100);
    }
    const queue = await server.get('/api/matches/import-queue');
    assert.ok(Array.isArray(queue.queue));
    assert.ok(existsSync(replayFile(data, 601)));
});

test('broadcastSources syncs with broadcast; sourcePositions supports width/height/scale and reset', async (t) => {
    const { server, post } = await prepare(t);

    const setOne = await post('settings', { broadcast: '/m/score-board/main' });
    assert.equal(setOne.settings.broadcast, '/m/score-board/main');
    assert.deepEqual(setOne.settings.broadcastSources, ['/m/score-board/main']);
    assert.equal(setOne.program, '/m/score-board/main');

    const multi = await post('settings', {
        broadcastSources: ['/m/score-board/main', '/m/soul-tracker/table'],
    });
    assert.deepEqual(multi.settings.broadcastSources, ['/m/score-board/main', '/m/soul-tracker/table']);
    assert.equal(multi.settings.broadcast, '/m/score-board/main');
    assert.ok(Array.isArray((await server.get('/api/state')).programs));
    assert.ok((await server.get('/api/state')).programs.length >= 1);

    const route = '/m/score-board/main';
    const transform = { x: 10, y: 20, width: 800, height: 600, scale: 1.25 };
    const placed = await post('settings', { positionSource: route, position: transform });
    assert.deepEqual(placed.settings.sourcePositions[route], transform);

    await post('settings', { positionSource: route, position: { x: 0, y: 0, width: 0 } }, 400);
    await post('settings', { positionSource: route, position: { x: 0, y: 0, scale: 0 } }, 400);

    const reset = await post('settings', { positionSource: route, position: null });
    assert.equal(reset.settings.sourcePositions?.[route], undefined);

    const cleared = await post('settings', { broadcast: '' });
    assert.equal(cleared.settings.broadcast, '');
    assert.deepEqual(cleared.settings.broadcastSources, []);
});

test('broadcastBlank hides the broadcast without touching its layers', async (t) => {
    const { server, post } = await prepare(t);
    const sources = ['/m/score-board/main', '/m/soul-tracker/table'];
    const position = { x: 10, y: 20, width: 800, height: 600 };
    await post('settings', { broadcastSources: sources, positionSource: sources[0], position });

    const blank = await post('settings', { broadcastBlank: true });
    assert.equal(blank.settings.broadcastBlank, true);
    assert.deepEqual(blank.settings.broadcastSources, sources);
    assert.deepEqual(blank.settings.sourcePositions[sources[0]], position);

    const sent = await post('settings', { broadcastSources: [...sources].reverse() });
    assert.equal(sent.settings.broadcastBlank, true, 'changing Program does not end the blank');
    await post('settings', { broadcastBlank: 'no' }, 400);

    assert.equal((await post('settings', { broadcastBlank: false })).settings.broadcastBlank, false);
    assert.deepEqual((await server.get('/api/state')).settings.broadcastSources, [...sources].reverse());
});

test('POST /api/matches/:folder/reextract validates folder and rejects unknown matches', async (t) => {
    const { server, folder } = await prepare(t);

    assert.equal((await fetch(`${server.base}/api/matches/${encodeURIComponent('../x')}/reextract`, {
        method: 'POST', body: '{}',
    })).status, 400);

    assert.equal((await fetch(`${server.base}/api/matches/missing-demo/reextract`, {
        method: 'POST', body: '{}',
    })).status, 404);

    // Synthetic match has no retained recording → 400 after path validation.
    const response = await fetch(`${server.base}/api/matches/${folder}/reextract`, {
        method: 'POST', body: '{}',
    });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /recording/i);
});

test('waiting imports can be removed from the queue, started ones cannot', async (t) => {
    const { server, post, data } = await prepare(t);
    // The fixture imports in a moment: a long batch keeps the last ones waiting while the test runs.
    const all = Array.from({ length: 30 }, (_, index) => String(801 + index));
    for (const id of all) {
        const replay = replayFile(data, id);
        mkdirSync(path.dirname(replay), { recursive: true });
        cpSync(fixtureDem, replay);
    }
    const batch = await fetch(`${server.base}/api/matches/import-batch`, {
        method: 'POST', body: JSON.stringify({ matches: all, mode: 'final' }),
    });
    const { batchId } = await batch.json();
    const ids = async () => (await server.get('/api/matches/import-queue')).queue.map((row) => row.matchId);
    assert.equal((await post('import-remove', { items: [{ batchId, matchId: '829' }] })).removed, 1);
    assert.deepEqual(await ids(), all.filter((id) => id !== '829'));
    const again = await fetch(`${server.base}/api/import-remove`, { method: 'POST', body: JSON.stringify({ items: [{ batchId, matchId: '829' }, { batchId, matchId: '801' }] }) });
    assert.equal(again.status, 400, 'a removed or started import is refused');
    assert.ok((await post('import-remove', { all: true })).removed >= 1);
    for (let i = 0; i < 100; i++) {
        if ((await server.get('/api/matches/import-queue')).queue.every((row) => row.status === 'done')) break;
        await delay(100);
    }
    assert.ok(!(await ids()).includes('830'));
    assert.ok(!existsSync(path.join(data, '829-demo')) && !existsSync(path.join(data, '830-demo')));
});

test('a batch reads every match to its end, and never cuts off the match before it', async (t) => {
    const { server, post, data } = await prepare(t);
    const ids = ['801', '802', '803'];
    mkdirSync(path.dirname(replayFile(data, 1)), { recursive: true });
    for (const id of ids) cpSync(fixtureDem, replayFile(data, id));

    await post('finished-match', { match: '801', mode: 'follow' }); // plays in real time, so it is still running below
    for (let i = 0; i < 100 && (await server.get('/api/state')).session?.status.state !== 'replaying'; i++) await delay(50);
    const batch = await fetch(`${server.base}/api/matches/import-batch`, { method: 'POST', body: JSON.stringify({ matches: ['802', '803'] }) });
    assert.equal(batch.status, 202);

    const statusOf = async (id) => (await server.get('/api/matches/import-queue')).queue.find((row) => row.matchId === id)?.status;
    for (let i = 0; i < 100 && await statusOf('803') !== 'waiting'; i++) await delay(50);
    await delay(500);
    assert.deepEqual([await statusOf('802'), await statusOf('803')], ['waiting', 'waiting'], 'both are downloaded, neither is read yet');
    assert.equal((await server.get('/api/state')).session.id, '801', 'the match being followed stays open');

    await post('clear-match', {});
    for (let i = 0; i < 300 && await statusOf('803') !== 'done'; i++) await delay(100);
    assert.deepEqual([await statusOf('802'), await statusOf('803')], ['done', 'done']);
    for (const id of ['802', '803']) {
        const index = JSON.parse(readFileSync(path.join(data, `${id}-demo`, 'extract', 'index.json'), 'utf8'));
        assert.equal(index.status, 'complete', `match ${id} was read to its end`);
    }

    const follow = await fetch(`${server.base}/api/matches/import-batch`, { method: 'POST', body: JSON.stringify({ matches: ids, mode: 'follow' }) });
    assert.equal(follow.status, 400, 'Follow along takes one match at a time');
});

test('match list fingerprint skip still reflects live session changes', async (t) => {
    const { server, post, data } = await prepare(t);
    const replay = replayFile(data, 701);
    mkdirSync(path.dirname(replay), { recursive: true });
    cpSync(fixtureDem, replay);

    const before = await server.get('/api/matches');
    assert.equal(before.live, null);

    await post('finished-match', { match: 701, mode: 'download' });
    for (let i = 0; i < 50; i++) {
        const q = await server.get('/api/matches/import-queue');
        if (!q.queue.some((row) => row.matchId === '701' && !['done', 'error'].includes(row.status))) break;
        await delay(100);
    }
    await post('open-match', { match: '701-demo', mode: 'final' });
    await waitFinished(server, 15000);
    const after = await server.get('/api/matches');
    assert.equal(after.live, '701-demo');
});
