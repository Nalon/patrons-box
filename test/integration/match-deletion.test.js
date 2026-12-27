// DELETE /api/matches/<folder> against the real app: what is gone afterwards, what stays, and what clients are told.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { zstdCompressSync } from 'node:zlib';
import { replayFile } from '@patrons-box/core';
import { startServer, waitFinished } from '../../packages/cli/lib/inputs.mjs';
import { writeBroadcastArchive } from '../fixtures/broadcast-archive.mjs';

const fixture = fileURLToPath(new URL('../fixtures/soultest.dem', import.meta.url));
// Downloads in the app never get an answer, so no test reaches the network.
const OFFLINE = `--import=data:text/javascript,${encodeURIComponent('globalThis.fetch = () => new Promise(() => {});')}`;
const hasBzip2 = (() => { try { execFileSync('bzip2', ['--help'], { stdio: 'ignore' }); return true; } catch { return false; } })();

/** The app on a scratch data folder. `replays` are downloaded already: match IDs, or [ID, file contents]. */
async function boot(t, { replays = [], input = { args: [] }, modules, offline = false, setup = () => {} } = {}) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-delete-'));
    const data = path.join(root, 'data');
    const app = { root, data, server: null, messages: [] };
    t.after(async () => { app.socket?.close(); await app.server?.stop(); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
    mkdirSync(path.join(data, '_replays'), { recursive: true });
    for (const entry of replays) {
        const [id, contents] = Array.isArray(entry) ? entry : [entry];
        if (contents) writeFileSync(replayFile(data, id), contents); else cpSync(fixture, replayFile(data, id));
    }
    setup(app);

    const options = process.env.NODE_OPTIONS;
    if (offline) process.env.NODE_OPTIONS = `${options ?? ''} ${OFFLINE}`.trim();
    try {
        app.server = await startServer({ data, modules: modules ?? path.join(root, 'modules'), input: typeof input === 'function' ? input(app) : input });
    } finally {
        if (options === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = options;
    }

    app.socket = new WebSocket(`${app.server.base.replace('http', 'ws')}/ws?role=control`);
    app.socket.addEventListener('message', ({ data: text }) => app.messages.push(JSON.parse(text)));
    await new Promise((resolve, reject) => { app.socket.addEventListener('open', resolve); app.socket.addEventListener('error', reject); });

    app.post = async (route, body = {}) => {
        const response = await fetch(`${app.server.base}/api/${route}`, { method: 'POST', body: JSON.stringify(body) });
        const result = await response.json();
        assert.ok(response.ok, result.error);
        return result;
    };
    app.delete = async (folder, options) => {
        const response = await fetch(`${app.server.base}/api/matches/${folder}`, { method: 'DELETE', ...options });
        return { status: response.status, body: await response.json() };
    };
    app.folders = async () => (await app.server.get('/api/matches')).matches.map(({ folder }) => folder).sort();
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
    app.imported = async (id) => {
        await app.post('finished-match', { match: id });
        const job = await app.until(async () => { const found = await app.job(id); return ['done', 'error'].includes(found?.status) && found; }, `match ${id} was not imported`);
        assert.equal(job.status, 'done', job.error);
    };
    app.dir = (folder) => path.join(data, folder);
    /** The last library sent over the WebSocket after `from`, once it no longer lists `folder`. */
    app.told = (folder, from) => app.until(() => {
        const lists = app.messages.slice(from).filter(({ type }) => type === 'matches');
        return lists.length && !lists.at(-1).data.matches.some((row) => row.folder === folder) && lists.at(-1).data;
    }, `clients were not told that ${folder} is gone`);
    return app;
}

/** Nothing the app still has open is in a deleted file, and no unpacker is left. Linux only. */
function assertReleased(app) {
    if (process.platform !== 'linux') return;
    const { pid } = app.server.child;
    const open = readdirSync(`/proc/${pid}/fd`).map((fd) => { try { return readlinkSync(`/proc/${pid}/fd/${fd}`); } catch { return ''; } });
    assert.deepEqual(open.filter((file) => file.startsWith(app.data)), []);
    assert.equal(readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim(), '');
}

test('a finished demo goes with its downloaded replay, and does not come back', async (t) => {
    const app = await boot(t, { replays: [101, 102] });
    await app.imported(101);
    assert.deepEqual(await app.folders(), ['101-demo', '102-demo']);

    const from = app.messages.length;
    assert.deepEqual(await app.delete('101-demo'), { status: 200, body: { ok: true, deleted: '101-demo', deletedCachedReplay: true } });
    assert.ok(!existsSync(app.dir('101-demo')));
    assert.ok(!existsSync(replayFile(app.data, 101)));
    await app.told('101-demo', from);
    assert.deepEqual(await app.folders(), ['102-demo']);
    assert.ok(existsSync(replayFile(app.data, 102)));

    assert.deepEqual(await app.delete('101-demo'), { status: 404, body: { error: 'unknown match' } });
    await app.server.stop();
    app.server = await startServer({ data: app.data, modules: path.join(app.root, 'modules'), input: { args: [] } });
    assert.deepEqual(await app.folders(), ['102-demo']);
});

test('an uploaded demo goes with its own recording', async (t) => {
    const app = await boot(t);
    const response = await fetch(`${app.server.base}/api/replay-upload?name=200_1.dem`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: readFileSync(fixture) });
    assert.equal(response.status, 200);
    await waitFinished(app.server, 30_000);
    await app.post('clear-match');
    assert.deepEqual(readdirSync(path.join(app.dir('200-demo'), 'recording')).filter((name) => name.endsWith('.dem')).length, 1);

    assert.deepEqual(await app.delete('200-demo'), { status: 200, body: { ok: true, deleted: '200-demo', deletedCachedReplay: false } });
    assert.ok(!existsSync(app.dir('200-demo')));
    assert.deepEqual(await app.folders(), []);
});

test('a stored broadcast goes with its fragments, and downloads stay', async (t) => {
    const app = await boot(t, {
        replays: [123],
        setup: ({ data }) => {
            writeBroadcastArchive(fixture, path.join(data, '123_456'));
            writeFileSync(path.join(data, '123_456', 'meta.json'), JSON.stringify({ id: '123_456', kind: 'broadcast', state: 'ended', startedAt: 1 }));
        },
    });
    assert.deepEqual(await app.folders(), ['123-demo', '123_456']);
    assert.deepEqual(await app.delete('123_456'), { status: 200, body: { ok: true, deleted: '123_456', deletedCachedReplay: false } });
    assert.ok(!existsSync(app.dir('123_456')));
    assert.deepEqual(await app.folders(), ['123-demo'], 'the replay of the same match is another entry');
});

test('a live broadcast stops recording at once, even while its CDN does not answer', async (t) => {
    const cdn = http.createServer(() => {}); // takes requests, never answers
    await new Promise((resolve) => cdn.listen(0, '127.0.0.1', resolve));
    t.after(() => { cdn.closeAllConnections(); cdn.close(); });
    const app = await boot(t);
    await app.post('connect', { url: `http://127.0.0.1:${cdn.address().port}/tv/123_456` });
    await app.until(() => existsSync(path.join(app.dir('123_456'), 'meta.json')), 'the broadcast was not opened');

    const started = performance.now();
    assert.equal((await app.delete('123_456')).status, 200);
    assert.ok(performance.now() - started < 5000, 'it did not wait for the request to time out');
    await delay(1500);
    assert.ok(!existsSync(app.dir('123_456')), 'nothing wrote to it afterwards');
    assert.equal((await app.server.get('/api/state')).session, null);
});

test('a replay that was only downloaded can be deleted', async (t) => {
    const app = await boot(t, { replays: [301] });
    assert.equal((await app.server.get('/api/matches')).matches[0].state, 'downloaded');
    assert.deepEqual(await app.delete('301-demo'), { status: 200, body: { ok: true, deleted: '301-demo', deletedCachedReplay: true } });
    assert.ok(!existsSync(replayFile(app.data, 301)));
    assert.deepEqual(await app.folders(), []);
});

const formats = [['plain', (file) => file], ['zstd', (file) => zstdCompressSync(file)], ['bzip2', () => hasBzip2 && execFileSync('bzip2', ['-c', fixture], { maxBuffer: 64 * 1024 * 1024 })]];
for (const [format, compress] of formats) {
    test(`the active match (${format}) is closed first, while it is still being read`, { skip: format === 'bzip2' && !hasBzip2 && 'bzip2 is not installed' }, async (t) => {
        const app = await boot(t, { replays: [[401, compress(readFileSync(fixture))]] });
        await app.post('open-match', { match: '401-demo' });
        const from = app.messages.length;
        assert.deepEqual(await app.delete('401-demo'), { status: 200, body: { ok: true, deleted: '401-demo', deletedCachedReplay: true } });
        assertReleased(app);
        assert.equal((await app.told('401-demo', from)).live, null);
        const hello = app.messages.slice(from).findLast(({ type }) => type === 'hello').data;
        assert.equal(hello.session, null);
        assert.deepEqual(hello.history.matches, []);
        await delay(1200); // longer than the active match's save timer
        assert.deepEqual(readdirSync(app.data).filter((name) => !name.startsWith('_') && name !== 'settings.json'), []);
        assert.equal((await app.server.get('/api/state')).session, null);
    });
}

test('opening a match while it is being deleted does not bring it back', async (t) => {
    const app = await boot(t, { replays: [451] });
    await app.post('open-match', { match: '451-demo' });
    const [deleted] = await Promise.all([
        app.delete('451-demo'),
        fetch(`${app.server.base}/api/replay`, { method: 'POST', body: JSON.stringify({ kind: 'demo', input: replayFile(app.data, 451) }) }),
        fetch(`${app.server.base}/api/open-match`, { method: 'POST', body: JSON.stringify({ match: '451-demo' }) }),
    ]);
    assert.equal(deleted.status, 200);
    await delay(300);
    assert.deepEqual(await app.folders(), []);
    assert.ok(!existsSync(app.dir('451-demo')));
    assert.equal((await app.server.get('/api/state')).session, null);
});

test('a pinned match is unpinned, and the active one plays on', async (t) => {
    const app = await boot(t, { replays: [501, 502] });
    await app.imported(501);
    await app.post('open-match', { match: '502-demo' });
    await app.post('overlay', { match: '501-demo' });
    const overlay = [];
    const socket = new WebSocket(`${app.server.base.replace('http', 'ws')}/ws?role=overlay`);
    t.after(() => socket.close());
    socket.addEventListener('message', ({ data }) => overlay.push(JSON.parse(data)));
    await app.until(() => overlay.some(({ type, data }) => type === 'hello' && data.session?.pinned), 'the overlay was not pinned');

    const from = app.messages.length;
    assert.equal((await app.delete('501-demo')).status, 200);
    assert.equal((await app.told('501-demo', from)).overlay, null);
    await app.until(() => { const hello = overlay.findLast(({ type }) => type === 'hello').data; return hello.session?.id === '502' && !hello.session.pinned; }, 'the overlay did not go back to the active match');
    assert.equal((await app.server.get('/api/matches')).live, '502-demo');
});

test('deleting the active match that is pinned too clears both', async (t) => {
    const app = await boot(t, { replays: [511] });
    await app.imported(511);
    await app.post('overlay', { match: '511-demo' });
    await app.post('open-match', { match: '511-demo' });
    const { overlay, live } = await app.server.get('/api/matches');
    assert.deepEqual([overlay, live], ['511-demo', '511-demo']);
    assert.equal((await app.delete('511-demo')).status, 200);
    const after = await app.server.get('/api/matches');
    assert.deepEqual([after.overlay, after.live, after.matches], [null, null, []]);
});

test('a match that is downloading is refused; one waiting for its download leaves the queue', async (t) => {
    const app = await boot(t, {
        replays: [602], offline: true,
        setup: ({ data }) => {
            mkdirSync(path.join(data, '601-demo'));
            writeFileSync(path.join(data, '601-demo', 'meta.json'), JSON.stringify({ id: '601', kind: 'demo', state: 'finished' }));
        },
    });
    await app.post('matches/import-batch', { matches: ['601', '602', '603'] });
    assert.equal((await app.job(601)).status, 'downloading');
    const refused = await app.delete('601-demo');
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, /still downloading/);
    assert.ok(existsSync(path.join(app.dir('601-demo'), 'meta.json')));
    assert.equal((await app.job(601)).status, 'downloading');

    assert.equal((await app.delete('602-demo')).status, 200);
    assert.equal(await app.job(602), undefined);
    assert.equal((await app.job(603)).status, 'queued');
    assert.deepEqual(app.messages.findLast(({ type }) => type === 'import-queue').data.map(({ matchId }) => matchId), ['603', '601']);
    assert.ok(!existsSync(replayFile(app.data, 602)));
});

test('an import that waits to be read leaves the queue', async (t) => {
    const app = await boot(t, { replays: [611, 612] });
    await app.post('open-match', { match: '611-demo' });
    await app.post('finished-match', { match: 612, mode: 'follow' });
    await app.until(async () => (await app.job(612)).status === 'waiting', 'match 612 is not waiting');
    assert.equal((await app.delete('612-demo')).status, 200);
    assert.equal(await app.job(612), undefined);
    await app.post('clear-match');
    await delay(300);
    assert.equal((await app.server.get('/api/state')).session, null, 'it did not open after all');
    assert.deepEqual(await app.folders(), ['611-demo']);
});

/** A module that takes `ms` over its first kill, so a test can act while the match is being read. */
function slowModules({ root }, ms) {
    const folder = path.join(root, 'modules', 'slow-lab');
    mkdirSync(path.join(folder, 'server'), { recursive: true });
    mkdirSync(path.join(folder, 'control'));
    writeFileSync(path.join(folder, 'control', 'page.html'), '<!doctype html><title>Slow lab</title>');
    writeFileSync(path.join(folder, 'server', 'index.js'), `export default function setup(mod) {
        let kills = 0;
        mod.on('kills', () => { const end = performance.now() + (kills++ ? 0 : ${ms}); while (performance.now() < end); mod.setState({ kills }); });
    }\n`);
    writeFileSync(path.join(folder, 'module.json'), JSON.stringify({
        id: 'slow-lab', name: 'Slow lab', version: '1.0.0', api: '^1.0.0', author: 'test-author', github: 'https://github.com/test-author/modules', description: 'A module made for this test', kind: 'logic', permissions: ['logic'], server: 'server/index.js',
        data: { use: ['kills'], inputs: ['replay', 'cdn'] }, sources: [], inspection: { title: 'Slow', page: 'control/page.html' },
    }));
}

test('an import that is reading the match is stopped, and the next one goes on', async (t) => {
    const app = await boot(t, { replays: [701, 702], setup: (scratch) => slowModules(scratch, 1500) });
    await app.post('matches/import-batch', { matches: ['701', '702'] });
    await app.until(async () => (await app.job(701)).status === 'extracting' && existsSync(path.join(app.dir('701-demo'), 'meta.json')), 'match 701 was not being read');
    // Asked twice, as by an impatient click: both get the same answer.
    const results = await Promise.all([app.delete('701-demo'), app.delete('701-demo')]);
    for (const result of results) assert.deepEqual(result, { status: 200, body: { ok: true, deleted: '701-demo', deletedCachedReplay: true } });
    const job = await app.until(async () => { const found = await app.job(701); return found.status === 'error' && found; }, 'the import did not stop');
    assert.match(job.error, /deleted/);
    await app.until(async () => (await app.job(702)).status === 'done', 'match 702 was not imported');
    assert.deepEqual(await app.folders(), ['702-demo']);
    assert.ok(!existsSync(app.dir('701-demo')));
});

test('a match being re-extracted is refused until that is done', async (t) => {
    const app = await boot(t, { replays: [711] });
    await app.imported(711);
    const reextracting = app.post('matches/711-demo/reextract');
    await app.until(() => readdirSync(app.dir('711-demo')).some((name) => name.startsWith('.staging-')), 'it was not being re-extracted');
    const refused = await app.delete('711-demo');
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, /re-extracted/);
    await reextracting;
    assert.equal((await app.delete('711-demo')).status, 200);
    assert.deepEqual(await app.folders(), []);
});

test('invalid, unknown and foreign requests change nothing', async (t) => {
    const app = await boot(t, { replays: [801], setup: ({ root }) => { mkdirSync(path.join(root, 'outside')); writeFileSync(path.join(root, 'outside', 'keep.txt'), 'keep'); } });
    for (const folder of ['..%2Foutside', '..%5Coutside', '%2e%2e%2foutside', '_replays', '_hero-icons', 'C%3A', '801-demo.', '%00', 'a..b', '%20']) {
        assert.deepEqual(await app.delete(folder), { status: 400, body: { error: 'invalid match id' } }, folder);
    }
    for (const folder of ['999-demo', '801', '801-DEMO', 'settings.json']) assert.deepEqual(await app.delete(folder), { status: 404, body: { error: 'unknown match' } }, folder);
    const foreign = await app.delete('801-demo', { headers: { origin: 'http://example.com' } });
    assert.equal(foreign.status, 403);
    assert.ok(existsSync(path.join(app.root, 'outside', 'keep.txt')));
    assert.deepEqual(await app.folders(), ['801-demo']);
});

test('a replay that another match still uses stays', async (t) => {
    const app = await boot(t, {
        replays: [901],
        setup: ({ data }) => {
            for (const folder of ['901-demo', '901-copy']) {
                mkdirSync(path.join(data, folder, 'recording'), { recursive: true });
                writeFileSync(path.join(data, folder, 'meta.json'), JSON.stringify({ id: '901', kind: 'demo', state: 'finished' }));
                writeFileSync(path.join(data, folder, 'recording', 'replay.json'), JSON.stringify({ file: path.join('..', '..', '_replays', '901.dem.compressed') }));
            }
        },
    });
    assert.deepEqual(await app.delete('901-demo'), { status: 200, body: { ok: true, deleted: '901-demo', deletedCachedReplay: false } });
    assert.ok(!existsSync(app.dir('901-demo')));
    assert.ok(existsSync(replayFile(app.data, 901)));
    assert.deepEqual(await app.delete('901-copy'), { status: 200, body: { ok: true, deleted: '901-copy', deletedCachedReplay: true } }, 'the last one takes it along');
    assert.deepEqual(await app.folders(), []);
});

test('a failed deletion says so, keeps the match listed and can be repeated', { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'needs a folder that this user may not change' }, async (t) => {
    const app = await boot(t, { replays: [951] });
    await app.imported(951);
    const locked = path.join(app.dir('951-demo'), 'extract', 'standard');
    chmodSync(locked, 0o555);
    t.after(() => { if (existsSync(locked)) chmodSync(locked, 0o755); });

    const failed = await app.delete('951-demo');
    assert.equal(failed.status, 500);
    assert.ok(failed.body.error.includes(app.dir('951-demo')) && failed.body.error.includes('EACCES'), failed.body.error);
    assert.deepEqual(await app.folders(), ['951-demo']);
    assert.ok(existsSync(replayFile(app.data, 951)));
    assert.match(app.server.output(), /could not delete match 951-demo/);

    chmodSync(locked, 0o755);
    assert.deepEqual(await app.delete('951-demo'), { status: 200, body: { ok: true, deleted: '951-demo', deletedCachedReplay: true } });
    assert.deepEqual(await app.folders(), []);
});
