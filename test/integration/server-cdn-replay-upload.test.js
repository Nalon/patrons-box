import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { freePort, startServer, waitFinished } from '../../packages/cli/lib/inputs.mjs';

const FIXTURE = fileURLToPath(new URL('../fixtures/soultest.dem', import.meta.url));

function hasBzip2() {
    try { execFileSync('bzip2', ['--help'], { stdio: 'ignore' }); return true; } catch { return false; }
}

async function fakeCdn(t) {
    const port = await freePort();
    const hits = [];
    const cdn = createServer((req, res) => { hits.push(req.url); res.writeHead(404).end('Broadcast has not started yet'); });
    await new Promise((resolve) => cdn.listen(port, '127.0.0.1', resolve));
    t.after(async () => { cdn.closeAllConnections(); await new Promise((resolve) => cdn.close(resolve)); });
    return { base: `http://127.0.0.1:${port}`, hits };
}

async function boot(t, extra = []) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-intake-'));
    const data = path.join(root, 'data');
    const server = await startServer({ port: await freePort(), data, modules: path.join(root, 'modules'), input: { args: [] }, extra });
    t.after(async () => { await server.stop(); rmSync(root, { recursive: true, force: true }); });
    const post = async (route, body) => {
        const response = await fetch(`${server.base}/api/${route}`, { method: 'POST', body: JSON.stringify(body) });
        return { status: response.status, body: await response.json() };
    };
    return { server, data, post };
}

test('POST /api/connect starts a manual CDN stream with url, input, cdn, matchId and backfill', async (t) => {
    const cdn = await fakeCdn(t);
    const { server, data, post } = await boot(t, ['--cdn', `${cdn.base}/tv`]);

    const byUrl = await post('connect', { url: `${cdn.base}/tv/123_456` });
    assert.equal(byUrl.status, 200, byUrl.body.error);
    assert.deepEqual(byUrl.body, { ok: true, session: { id: '123_456', kind: 'broadcast', url: `${cdn.base}/tv/123_456`, matchId: null } });
    assert.equal((await server.get('/api/state')).session.id, '123_456');

    const byInput = await post('connect', { input: '124_456' });
    assert.equal(byInput.status, 200, byInput.body.error);
    assert.equal(byInput.body.session.url, `${cdn.base}/tv/124_456`);

    const mirror = await post('connect', { input: '125_456', cdn: `${cdn.base}/mirror/` });
    assert.equal(mirror.status, 200, mirror.body.error);
    assert.deepEqual(mirror.body.session, { id: '125_456', kind: 'broadcast', url: `${cdn.base}/mirror/125_456`, matchId: null });
    for (let attempt = 0; attempt < 50 && !cdn.hits.some((hit) => hit.startsWith('/mirror/125_456/')); attempt++) await delay(100);
    assert.ok(cdn.hits.some((hit) => hit.startsWith('/mirror/125_456/')), `custom CDN was not polled: ${cdn.hits.join(', ')}`);
    const state = await server.get('/api/state');
    assert.equal(state.session.url, `${cdn.base}/mirror/125_456`);

    const full = await post('connect', { url: `${cdn.base}/tv/126_456`, matchId: 126, backfill: false });
    assert.equal(full.status, 200, full.body.error);
    assert.deepEqual(full.body.session, { id: '126_456', kind: 'broadcast', url: `${cdn.base}/tv/126_456`, matchId: '126' });
    for (let attempt = 0; attempt < 30; attempt++) {
        try { if (JSON.parse(readFileSync(path.join(data, '126_456', 'meta.json'), 'utf8')).matchId) break; } catch { /* not written yet */ }
        await delay(100);
    }
    assert.equal(JSON.parse(readFileSync(path.join(data, '126_456', 'meta.json'), 'utf8')).matchId, '126');

    for (const [body, pattern] of [
        [{ url: 'file:///etc/passwd' }, /http:\/\/ or https:\/\//],
        [{ url: 'javascript:alert(1)' }, /http:\/\/ or https:\/\//],
        [{ url: 'http://' }, /not a valid URL/],
        [{ url: `${cdn.base}/tv/not-a-match` }, /Not a broadcast URL/],
        [{}, /broadcast URL/],
        [{ input: '   ' }, /broadcast URL/],
        [{ input: '127_456', cdn: 'file:///tmp' }, /CDN base URL/],
        [{ input: '127_456', matchId: 999 }, /does not match/],
    ]) {
        const rejected = await post('connect', body);
        assert.equal(rejected.status, 400, JSON.stringify(body));
        assert.match(rejected.body.error, pattern);
    }
    const bad = await fetch(`${server.base}/api/connect`, { method: 'POST', body: '{not json' });
    assert.equal(bad.status, 400);
    assert.equal((await server.get('/api/state')).session.id, '126_456');
});

test('POST /api/replay-upload accepts octet-stream and multipart replays end to end', async (t) => {
    const { server, data } = await boot(t);
    const replay = readFileSync(FIXTURE);
    const leftovers = () => readdirSync(data).filter((name) => name.startsWith('_upload-'));
    const upload = async (query, body, headers) => {
        const response = await fetch(`${server.base}/api/replay-upload${query}`, {
            method: 'POST', headers, body, ...(body instanceof ReadableStream ? { duplex: 'half' } : {}),
        });
        return { status: response.status, body: await response.json() };
    };
    const multipart = (fields, file) => {
        const form = new FormData();
        for (const [key, value] of Object.entries(fields)) form.append(key, value);
        form.append(file.field ?? 'file', new Blob([file.bytes]), file.name);
        return form;
    };

    const control = new WebSocket(`${server.base.replace('http', 'ws')}/ws?role=control`);
    t.after(() => control.close());
    const libraries = [];
    control.addEventListener('message', (event) => {
        const { type, data: payload } = JSON.parse(event.data);
        if (type === 'matches') libraries.push(payload.matches.map(({ folder }) => folder));
    });
    await new Promise((resolve, reject) => { control.addEventListener('open', resolve); control.addEventListener('error', reject); });

    const octet = await upload('?name=200_1.dem', replay, { 'content-type': 'application/octet-stream' });
    assert.equal(octet.status, 200, octet.body.error);
    assert.deepEqual(octet.body, { ok: true, match: { id: '200', folder: '200-demo', filename: '200_1.dem', mode: 'final', size: replay.length } });
    assert.ok((await server.get('/api/matches')).matches.some(({ folder }) => folder === '200-demo'));
    for (let attempt = 0; attempt < 20 && !libraries.some((folders) => folders.includes('200-demo')); attempt++) await delay(50);
    assert.ok(libraries.some((folders) => folders.includes('200-demo')), 'control clients did not receive the updated match library');
    assert.equal((await waitFinished(server, 30000)).id, '200');
    assert.equal((await server.get('/api/matches')).matches.find(({ folder }) => folder === '200-demo').recording, 'demo');

    if (hasBzip2()) {
        const compressed = execFileSync('bzip2', ['-c', FIXTURE], { maxBuffer: 64 * 1024 * 1024 });
        const bz2 = await upload('', multipart({ mode: 'final' }, { field: 'replay', name: '201_9.DEM.BZ2', bytes: compressed }));
        assert.equal(bz2.status, 200, bz2.body.error);
        assert.deepEqual(bz2.body.match, { id: '201', folder: '201-demo', filename: '201_9.dem.bz2', mode: 'final', size: compressed.length });
        assert.equal((await waitFinished(server, 60000)).id, '201');
    } else {
        t.diagnostic('bzip2 not installed: skipped the .dem.bz2 end-to-end upload');
    }

    const traversal = await upload('', multipart({ mode: 'follow' }, { name: '../../202.dem', bytes: replay }));
    assert.equal(traversal.status, 200, traversal.body.error);
    assert.deepEqual(traversal.body.match, { id: '202', folder: '202-demo', filename: '202.dem', mode: 'follow', size: replay.length });
    assert.equal((await server.get('/api/state')).session.id, '202');
    assert.ok(readdirSync(path.join(data, '202-demo', 'recording')).some((name) => name.endsWith('.dem')));

    let finish;
    const gate = new Promise((resolve) => { finish = resolve; });
    let sent = 0;
    const slow = upload('?name=203.dem&mode=final', new ReadableStream({
        async pull(controller) {
            if (sent === 0) { controller.enqueue(new Uint8Array(replay.subarray(0, 1024))); sent = 1024; return; }
            await gate;
            controller.enqueue(new Uint8Array(replay.subarray(sent)));
            controller.close();
        },
    }), { 'content-type': 'application/octet-stream' });
    await delay(500);
    const busy = await upload('?name=204.dem', replay, { 'content-type': 'application/octet-stream' });
    assert.equal(busy.status, 409);
    assert.deepEqual(busy.body, { error: 'Another local replay is uploading' });
    finish();
    const chunked = await slow;
    assert.equal(chunked.status, 200, chunked.body.error);
    assert.deepEqual(chunked.body.match, { id: '203', folder: '203-demo', filename: '203.dem', mode: 'final', size: replay.length });
    assert.equal((await waitFinished(server, 30000)).id, '203');

    const invalid = await upload('?name=205.dem', Buffer.from('not a replay at all'), { 'content-type': 'application/octet-stream' });
    assert.equal(invalid.status, 400);
    const extension = await upload('', multipart({}, { name: 'replay.zip', bytes: replay }));
    assert.equal(extension.status, 400);
    const mode = await upload('?name=206.dem&mode=later', replay, { 'content-type': 'application/octet-stream' });
    assert.equal(mode.status, 400);

    const oversized = await new Promise((resolve, reject) => {
        const url = new URL(`${server.base}/api/replay-upload?name=207.dem`);
        const req = httpRequest(url, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'content-length': String(5 * 1024 ** 3) } }, (res) => {
            let text = '';
            res.on('data', (chunk) => { text += chunk; });
            res.on('end', () => { req.destroy(); resolve({ status: res.statusCode, body: JSON.parse(text) }); });
        });
        req.on('error', reject);
        req.write(replay.subarray(0, 4096));
    });
    assert.equal(oversized.status, 413);
    assert.match(oversized.body.error, /larger than 4 GB/);

    assert.equal((await server.get('/api/state')).session.id, '203');
    assert.deepEqual(leftovers(), []);
});
