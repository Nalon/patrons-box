// Finished matches read for their final stats: in a worker, beside the active match, with the same saved data.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { zstdDecompressSync } from 'node:zlib';
import { replayFile } from '@patrons-box/core';
import { startServer, waitFinished } from '../../packages/cli/lib/inputs.mjs';
import { slowModules } from '../fixtures/slow-modules.mjs';

const fixture = fileURLToPath(new URL('../fixtures/soultest.dem', import.meta.url));
const bundled = fileURLToPath(new URL('../../modules', import.meta.url));
const TIMES = ['startedAt', 'updatedAt', 'endedAt', 'closedAt', 'extractedAt'];

async function prepare(t, ids, { modules = bundled } = {}) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-worker-import-'));
    const data = path.join(root, 'data');
    for (const id of ids) {
        mkdirSync(path.dirname(replayFile(data, id)), { recursive: true });
        cpSync(fixture, replayFile(data, id));
    }
    const app = { data, server: null };
    t.after(async () => { await app.server?.stop(); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
    app.start = async () => { app.server = await startServer({ data, modules, input: { args: [] } }); };
    app.post = async (route, body = {}, status = 200) => {
        const response = await fetch(`${app.server.base}/api/${route}`, { method: 'POST', body: JSON.stringify(body) });
        const result = await response.json();
        assert.equal(response.status, status, result.error);
        return result;
    };
    // importQueueStatus is newest-first, so the first row for a matchId is the latest attempt.
    app.job = async (id) => (await app.server.get('/api/matches/import-queue')).queue.find(({ matchId }) => matchId === String(id));
    app.until = async (check, message) => {
        for (let attempt = 0; attempt < 600; attempt++) {
            const result = await check();
            if (result) return result;
            await delay(50);
        }
        assert.fail(message);
    };
    app.imported = (id) => app.until(async () => {
        const job = await app.job(id);
        return ['done', 'error'].includes(job?.status) && job;
    }, `match ${id} was not imported`);
    await app.start();
    return app;
}

/** Every file a match saved, by path: text as it is, JSON without the times it was read at. */
function savedData(dir) {
    const files = readdirSync(dir, { recursive: true }).filter((file) => statSync(path.join(dir, file)).isFile() && !file.startsWith('recording')).sort();
    return Object.fromEntries(files.map((file) => {
        const contents = readFileSync(path.join(dir, file));
        if (file.endsWith('.zst')) return [file, zstdDecompressSync(contents).toString()];
        if (!file.endsWith('.json')) return [file, contents.toString()];
        const value = JSON.parse(contents);
        if (!Array.isArray(value) && value) for (const key of TIMES) delete value[key];
        return [file, value];
    }));
}

test('an import read in a worker saves the same data as the same replay opened as the active match', async (t) => {
    const app = await prepare(t, [123]);
    await app.post('replay', { kind: 'demo', input: replayFile(app.data, 123), mode: 'final' });
    await waitFinished(app.server, 20_000);
    await app.post('clear-match');
    const folder = path.join(app.data, '123-demo');
    const opened = savedData(folder);
    rmSync(folder, { recursive: true });

    await app.post('finished-match', { match: 123 });
    assert.equal((await app.imported(123)).status, 'done');
    const { matches, live } = await app.server.get('/api/matches');
    assert.equal(live, null, 'the import did not become the active match');
    assert.deepEqual(matches.map((row) => [row.folder, row.state, row.live]), [['123-demo', 'finished', false]], 'it is listed as read right away');

    const imported = savedData(folder);
    assert.deepEqual(Object.keys(imported), Object.keys(opened));
    for (const file of ['meta.json', path.join('extract', 'index.json'), path.join('modules', 'soul-tracker', 'state.json')]) assert.ok(imported[file], file);
    assert.ok(imported[path.join('modules', 'soul-tracker', 'state.json')].players.length, 'the module kept tallies');
    for (const [file, contents] of Object.entries(opened)) assert.deepEqual(imported[file], contents, file);
});

test('final imports leave the active match, its team names and Program alone', async (t) => {
    const app = await prepare(t, [801, 802, 803]);
    await app.post('finished-match', { match: 801, mode: 'follow' });
    await app.until(async () => (await app.server.get('/api/state')).session?.status.state === 'replaying', 'the match did not start');
    const names = { 2: 'Blue Team', 3: 'Orange Team' };
    await app.post('settings', { teamNames: names, broadcastSources: ['/m/soul-tracker/table'] });
    const before = await app.server.get('/api/state');

    await app.post('match-teams', { match: '802-demo', teamNames: { 2: 'Other', 3: 'Names' } });
    await app.post('matches/import-batch', { matches: ['802'] }, 202);
    const sessions = new Set();
    await app.until(async () => {
        const { session } = await app.server.get('/api/state');
        sessions.add(`${session?.id} ${session?.status.state}`);
        return ['done', 'error'].includes((await app.job(802)).status);
    }, 'match 802 was not imported');
    assert.equal((await app.job(802)).status, 'done');
    assert.deepEqual([...sessions], ['801 replaying']);

    const after = await app.server.get('/api/state');
    assert.deepEqual(after.session.teamNames, names);
    assert.deepEqual(after.settings, before.settings);
    assert.ok(after.session.sync.displayTick >= before.session.sync.displayTick, 'it kept playing');
    assert.deepEqual(JSON.parse(readFileSync(path.join(app.data, '802-demo', 'meta.json'), 'utf8')).teamNames, { 2: 'Other', 3: 'Names' });

    // Only one of them may write a match folder: the active one keeps it.
    await app.post('finished-match', { match: 801 });
    assert.match((await app.imported(801)).error, /open in Studio/);
    assert.equal((await app.server.get('/api/state')).session.status.state, 'replaying');

    // Same for a match the graphics show.
    await app.post('overlay', { match: '802-demo' });
    await app.post('finished-match', { match: 802 });
    assert.match((await app.imported(802)).error, /pinned/);
    await app.post('overlay', { match: null });

    // Follow along opens its match, so it still waits for the active one.
    await app.post('finished-match', { match: 803, mode: 'follow' });
    await app.until(async () => (await app.job(803)).status === 'waiting', 'match 803 was not downloaded');
    await delay(300);
    assert.equal((await app.job(803)).status, 'waiting');
    await app.post('clear-match');
    await app.until(async () => (await app.server.get('/api/state')).session?.id === '803', 'match 803 did not open');
});

test('a match being imported counts as unread, can be renamed, and gives way when it is opened', async (t) => {
    const app = await prepare(t, [901, 902], { modules: slowModules(t, 1500) });
    const reading = (id) => app.until(async () => (await app.job(id)).status === 'extracting' && existsSync(path.join(app.data, `${id}-demo`, 'meta.json')), `match ${id} was not being read`);
    const meta = (id) => JSON.parse(readFileSync(path.join(app.data, `${id}-demo`, 'meta.json'), 'utf8'));

    await app.post('finished-match', { match: 901 });
    await reading(901);
    const row = (await app.server.get('/api/matches')).matches.find(({ folder }) => folder === '901-demo');
    assert.deepEqual([row.state, row.live], ['downloaded', false]);
    await app.post('overlay', { match: '901-demo' }, 400);
    await app.post('matches/901-demo/reextract', {}, 404);
    await app.post('match-teams', { match: '901-demo', teamNames: { 2: 'Renamed', 3: 'Meanwhile' } });
    assert.equal((await app.imported(901)).status, 'done');
    assert.deepEqual(meta(901).teamNames, { 2: 'Renamed', 3: 'Meanwhile' });
    assert.equal(meta(901).state, 'finished');

    await app.post('finished-match', { match: 902 });
    await reading(902);
    await app.post('open-match', { match: '902-demo', mode: 'final' });
    assert.match((await app.imported(902)).error, /opened in Studio/);
    assert.equal((await waitFinished(app.server, 20_000)).id, '902');
    assert.equal(JSON.parse(readFileSync(path.join(app.data, '902-demo', 'extract', 'index.json'), 'utf8')).status, 'complete');
});

test('a replay that cannot be read fails its own import only', async (t) => {
    const app = await prepare(t, [701, 702]);
    writeFileSync(replayFile(app.data, 701), 'not a replay');
    await app.post('matches/import-batch', { matches: ['701', '702'] }, 202);
    assert.equal((await app.imported(702)).status, 'done');
    const failed = await app.job(701);
    assert.equal(failed.status, 'error');
    assert.ok(failed.error);
});

test('from-player retry of a download-only match extracts and applies tag+note', async (t) => {
    const app = await prepare(t, [162116860]);
    const listed = (await app.server.get('/api/matches')).matches;
    assert.equal(listed.length, 1);
    assert.equal(listed[0].state, 'downloaded');
    assert.ok(!existsSync(path.join(app.data, '162116860-demo', 'meta.json')));

    const player = { accountId: '85809870', personaName: 'RaringGarlic118' };
    await app.post('finished-match', { match: '162116860', mode: 'final', player });
    const job = await app.imported(162116860);
    assert.equal(job.status, 'done', job.error);
    assert.equal(job.attributionOnly, false, 'download-only must not become attribution-only');

    const meta = JSON.parse(readFileSync(path.join(app.data, '162116860-demo', 'meta.json'), 'utf8'));
    assert.equal(meta.state, 'finished');
    assert.ok(meta.tags?.includes('imported:RaringGarlic118-85809870'), JSON.stringify(meta.tags));
    assert.match(String(meta.notes ?? ''), /Imported for RaringGarlic118 \(85809870\)/);
});

test('from-player retry after a failed extract re-extracts then applies tag+note', async (t) => {
    const matchId = '162116861';
    const app = await prepare(t, [matchId]);
    const replay = replayFile(app.data, matchId);
    const full = readFileSync(replay);
    // Corrupt the cached replay so the first extract fails and leaves state:error.
    writeFileSync(replay, 'not a replay');

    const player = { accountId: '85809870', personaName: 'RaringGarlic118' };
    await app.post('finished-match', { match: matchId, mode: 'final', player });
    const failed = await app.imported(matchId);
    assert.equal(failed.status, 'error', failed.error);
    assert.ok(failed.error);

    const broken = (await app.server.get('/api/matches')).matches.find((row) => row.folder === `${matchId}-demo`);
    assert.equal(broken?.state, 'error');

    writeFileSync(replay, full);
    const retry = await app.post('finished-match', { match: matchId, mode: 'final', player });
    assert.deepEqual(retry.attributed, []);
    assert.equal(retry.queue?.[0]?.attributionOnly, false);

    const job = await app.imported(matchId);
    assert.equal(job.status, 'done', job.error);
    assert.equal(job.attributionOnly, false);

    const meta = JSON.parse(readFileSync(path.join(app.data, `${matchId}-demo`, 'meta.json'), 'utf8'));
    assert.equal(meta.state, 'finished');
    assert.ok(meta.tags?.includes('imported:RaringGarlic118-85809870'), JSON.stringify(meta.tags));
    assert.match(String(meta.notes ?? ''), /Imported for RaringGarlic118 \(85809870\)/);
});

test('GET /broadcast answers within 10 ms (p95) while a match is imported', async (t) => {
    const ids = Array.from({ length: 9 }, (_, index) => String(601 + index));
    const app = await prepare(t, ids);
    const request = async () => {
        const started = performance.now();
        const response = await fetch(`${app.server.base}/broadcast`);
        await response.arrayBuffer();
        assert.equal(response.status, 200);
        return performance.now() - started;
    };
    for (let i = 0; i < 20; i++) await request();
    // Other test files share the CPU, so one slow batch proves nothing. Parsing in the app's own thread fails every batch.
    const results = [];
    while (ids.length) {
        const batch = ids.splice(0, 3);
        await app.post('matches/import-batch', { matches: batch }, 202);
        const times = [];
        for (let busy = true; busy;) {
            for (let i = 0; i < 20; i++) { times.push(await request()); await delay(2); }
            const { queue } = await app.server.get('/api/matches/import-queue');
            busy = queue.some(({ status }) => !['done', 'error'].includes(status));
        }
        for (const id of batch) assert.equal((await app.job(id)).status, 'done');
        times.sort((a, b) => a - b);
        const p95 = times[Math.floor(times.length * 0.95)];
        results.push(`${p95.toFixed(1)} ms of ${times.length}`);
        if (p95 < 10) { t.diagnostic(`/broadcast p95 during an import: ${results.at(-1)} requests`); return; }
    }
    assert.fail(`/broadcast p95 during imports: ${results.join(', ')}`);
});
