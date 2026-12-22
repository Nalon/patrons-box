import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { demoId } from '@patrons-box/core';
import { multipartBoundary, partHeaders } from '../../packages/server/src/multipart.js';
import { closeAfterReply, receiveReplay, replayMode, sanitizeReplayName } from '../../packages/server/src/replay-upload.js';

const DEMO = Buffer.concat([Buffer.from('PBDEMS2\0'), Buffer.alloc(4096, 7)]);
const BZIP2 = Buffer.concat([Buffer.from('BZh91AY&SY'), Buffer.alloc(2048, 3)]);

/** The /api/replay-upload route of packages/server/src/http.js, against a stub app. */
async function harness(t, { maxBytes = 64 * 1024, openDelay } = {}) {
    const data = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-upload-'));
    const opened = [];
    const app = {
        args: { data },
        uploadingReplay: false,
        async openUploadedReplay(file, mode) {
            if (openDelay) await openDelay;
            const id = demoId(file);
            const dir = path.join(data, `${id}-demo`);
            mkdirSync(path.join(dir, 'recording'), { recursive: true });
            const retained = path.join(dir, 'recording', path.basename(file));
            renameSync(file, retained);
            opened.push({ file, mode, retained, bytes: readFileSync(retained) });
            return { id, dir };
        },
    };
    const server = http.createServer(async (req, res) => {
        const url = new URL(req.url, 'http://localhost');
        const reply = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
        try {
            reply(200, { ok: true, match: await receiveReplay(app, req, url, { maxBytes }) });
        } catch (error) {
            closeAfterReply(req, res, 1000);
            reply(error.status ?? 400, { error: error.message });
        }
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    t.after(async () => {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
        rmSync(data, { recursive: true, force: true });
    });
    const leftovers = () => readdirSync(data).filter((name) => name.startsWith('_upload-'));
    return { app, base, data, opened, leftovers };
}

async function send(base, query, body, headers = {}) {
    const response = await fetch(`${base}/api/replay-upload${query}`, {
        method: 'POST',
        headers,
        body,
        ...(body instanceof ReadableStream ? { duplex: 'half' } : {}),
    });
    return { status: response.status, body: await response.json() };
}

const octet = (base, query, body, headers = {}) => send(base, query, body, { 'content-type': 'application/octet-stream', ...headers });

function multipartBody(parts, boundary = '----pbtest7MA4YWxkTrZu0gW') {
    const chunks = [];
    for (const part of parts) {
        const disposition = `form-data; name="${part.name}"${part.filename !== undefined ? `; filename="${part.filename}"` : ''}`;
        chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: ${disposition}\r\n${part.filename !== undefined ? 'Content-Type: application/octet-stream\r\n' : ''}\r\n`));
        chunks.push(Buffer.isBuffer(part.value) ? part.value : Buffer.from(part.value));
        chunks.push(Buffer.from('\r\n'));
    }
    chunks.push(Buffer.from(`--${boundary}--\r\n`));
    return { body: Buffer.concat(chunks), type: `multipart/form-data; boundary=${boundary}` };
}

/** A request body that arrives in small pieces with no Content-Length (chunked transfer encoding). */
function chunked(buffer, size = 7) {
    let offset = 0;
    return new ReadableStream({
        pull(controller) {
            if (offset >= buffer.length) return controller.close();
            controller.enqueue(new Uint8Array(buffer.subarray(offset, offset + size)));
            offset += size;
        },
    });
}

test('sanitizeReplayName keeps the base name and safe characters only', () => {
    assert.equal(sanitizeReplayName('125_456.dem'), '125_456.dem');
    assert.equal(sanitizeReplayName('../../etc/passwd.dem'), 'passwd.dem');
    assert.equal(sanitizeReplayName('..\\..\\Windows\\evil 1.DEM.ZST'), 'evil 1.dem.zst');
    assert.equal(sanitizeReplayName('C:\\replays\\match.dem.BZ2'), 'match.dem.bz2');
    assert.equal(sanitizeReplayName('m<a>t;c|h$.dem.compressed'), 'm-a-t-c-h-.dem.compressed');
    assert.equal(sanitizeReplayName('...dem'), null);
    assert.equal(sanitizeReplayName('.dem'), null);
    assert.equal(sanitizeReplayName('..dem.bz2.dem'), 'dem.bz2.dem');
    assert.equal(sanitizeReplayName('replay.dem.exe'), null);
    assert.equal(sanitizeReplayName('replay.zip'), null);
    assert.equal(sanitizeReplayName(''), null);
    assert.equal(sanitizeReplayName(null), null);
    assert.equal(sanitizeReplayName('x\u0000y\nz.dem'), 'xyz.dem');
    assert.equal(sanitizeReplayName('-.dem'), null);
    assert.equal(sanitizeReplayName(`${'a'.repeat(400)}.dem`), `${'a'.repeat(120)}.dem`);
});

test('replayMode defaults to final and validates explicit values', () => {
    assert.equal(replayMode(null), 'final');
    assert.equal(replayMode(''), 'final');
    assert.equal(replayMode('follow'), 'follow');
    assert.throws(() => replayMode('fast'), (error) => error.status === 400);
});

test('multipart headers parse boundary, names and filenames', () => {
    assert.equal(multipartBoundary('multipart/form-data; boundary=abc'), 'abc');
    assert.equal(multipartBoundary('Multipart/Form-Data; charset=utf-8; boundary="a b"'), 'a b');
    assert.equal(multipartBoundary('multipart/form-data'), null);
    assert.equal(multipartBoundary('application/json; boundary=abc'), null);
    assert.deepEqual(partHeaders('Content-Disposition: form-data; name="file"; filename="a \\"b\\".dem"\r\nContent-Type: application/octet-stream'),
        { name: 'file', filename: 'a "b".dem', contentType: 'application/octet-stream' });
    assert.equal(partHeaders("Content-Disposition: form-data; name=replay; filename*=UTF-8''r%C3%A9play.dem").filename, 'réplay.dem');
    assert.throws(() => partHeaders('Content-Type: text/plain'), (error) => error.status === 400);
});

test('octet-stream upload defaults to final mode and returns the match', async (t) => {
    const { base, opened, leftovers } = await harness(t);
    const response = await octet(base, '?name=125_456.dem', DEMO);
    assert.equal(response.status, 200, response.body.error);
    assert.deepEqual(response.body, { ok: true, match: { id: '125', folder: '125-demo', filename: '125_456.dem', mode: 'final', size: DEMO.length } });
    assert.equal(opened.length, 1);
    assert.equal(opened[0].mode, 'final');
    assert.deepEqual(opened[0].bytes, DEMO);
    assert.deepEqual(leftovers(), []);
});

test('octet-stream upload honours mode=follow and the X-Filename header', async (t) => {
    const { base, opened } = await harness(t);
    const response = await octet(base, '?mode=follow', DEMO, { 'x-filename': encodeURIComponent('My Match 77.dem') });
    assert.equal(response.status, 200, response.body.error);
    assert.equal(response.body.match.mode, 'follow');
    assert.equal(response.body.match.filename, 'My Match 77.dem');
    assert.equal(opened[0].mode, 'follow');
});

test('multipart upload streams a .dem.bz2 file part with a mode field', async (t) => {
    const { base, opened, leftovers } = await harness(t);
    const { body, type } = multipartBody([
        { name: 'mode', value: 'follow' },
        { name: 'replay', filename: '130_789.dem.bz2', value: BZIP2 },
    ]);
    const response = await send(base, '', body, { 'content-type': type });
    assert.equal(response.status, 200, response.body.error);
    assert.deepEqual(response.body.match, { id: '130', folder: '130-demo', filename: '130_789.dem.bz2', mode: 'follow', size: BZIP2.length });
    assert.deepEqual(opened[0].bytes, BZIP2);
    assert.deepEqual(leftovers(), []);
});

test('multipart upload uses the first file part, reads mode after the file, and survives 1-byte chunks', async (t) => {
    const { base, opened } = await harness(t);
    const { body, type } = multipartBody([
        { name: 'note', value: 'ignored text field' },
        { name: 'upload', filename: '140.dem', value: DEMO },
        { name: 'file', filename: '141.dem', value: BZIP2 },
        { name: 'mode', value: 'follow' },
    ]);
    const response = await send(base, '?mode=final', chunked(body, 1), { 'content-type': type });
    assert.equal(response.status, 200, response.body.error);
    assert.equal(response.body.match.filename, '140.dem');
    assert.equal(response.body.match.mode, 'follow');
    assert.deepEqual(opened[0].bytes, DEMO);
});

test('multipart upload defaults to final and falls back to the query mode', async (t) => {
    const { base } = await harness(t);
    const file = multipartBody([{ name: 'file', filename: '150.dem', value: DEMO }]);
    assert.equal((await send(base, '', file.body, { 'content-type': file.type })).body.match.mode, 'final');
    assert.equal((await send(base, '?mode=follow', file.body, { 'content-type': file.type })).body.match.mode, 'follow');
});

test('uploads sanitize path traversal in file names', async (t) => {
    const { base, data, opened } = await harness(t);
    const first = await octet(base, `?name=${encodeURIComponent('../../../etc/160.dem')}`, DEMO);
    assert.equal(first.status, 200, first.body.error);
    assert.equal(first.body.match.filename, '160.dem');
    const { body, type } = multipartBody([{ name: 'file', filename: '..\\..\\outside\\161.DEM', value: DEMO }]);
    const second = await send(base, '', body, { 'content-type': type });
    assert.equal(second.status, 200, second.body.error);
    assert.equal(second.body.match.filename, '161.dem');
    for (const { retained } of opened) assert.ok(path.resolve(retained).startsWith(data + path.sep));
    assert.equal(existsSync(path.join(path.dirname(data), 'outside')), false);
});

test('uploads reject unsupported names, modes and content types with 400', async (t) => {
    const { base, opened, leftovers } = await harness(t);
    for (const name of ['replay.zip', 'replay.dem.exe', '', '...dem']) {
        const response = await octet(base, `?name=${encodeURIComponent(name)}`, DEMO);
        assert.equal(response.status, 400, name);
        assert.match(response.body.error, /\.dem/);
    }
    assert.equal((await octet(base, '?name=a.dem&mode=fast', DEMO)).status, 400);
    assert.equal((await send(base, '?name=a.dem', DEMO, { 'content-type': 'text/plain' })).status, 400);
    assert.equal((await send(base, '?name=a.dem', DEMO, { 'content-type': 'multipart/form-data' })).status, 400);
    const badMode = multipartBody([{ name: 'file', filename: 'a.dem', value: DEMO }, { name: 'mode', value: 'later' }]);
    assert.equal((await send(base, '', badMode.body, { 'content-type': badMode.type })).status, 400);
    const badName = multipartBody([{ name: 'file', filename: 'notes.txt', value: DEMO }]);
    assert.equal((await send(base, '', badName.body, { 'content-type': badName.type })).status, 400);
    const noFile = multipartBody([{ name: 'mode', value: 'final' }]);
    const missing = await send(base, '', noFile.body, { 'content-type': noFile.type });
    assert.equal(missing.status, 400);
    assert.match(missing.body.error, /No replay file/);
    const truncated = multipartBody([{ name: 'file', filename: 'a.dem', value: DEMO }]);
    assert.equal((await send(base, '', truncated.body.subarray(0, truncated.body.length - 20), { 'content-type': truncated.type })).status, 400);
    assert.equal(opened.length, 0);
    assert.deepEqual(leftovers(), []);
});

test('uploads reject invalid demo bytes and tiny files with 400 and clean up', async (t) => {
    const { base, opened, leftovers } = await harness(t);
    const invalid = await octet(base, '?name=a.dem', Buffer.from('definitely not a replay'));
    assert.equal(invalid.status, 400);
    assert.match(invalid.body.error, /Not a Deadlock replay/);
    assert.equal((await octet(base, '?name=a.dem', Buffer.from('PBDE'))).status, 400);
    const tiny = await octet(base, '?name=a.dem', chunked(Buffer.from('PBDE')));
    assert.equal(tiny.status, 400);
    assert.match(tiny.body.error, /smaller than 8 bytes/);
    const { body, type } = multipartBody([{ name: 'file', filename: 'a.dem.zst', value: Buffer.from('garbage bytes here') }]);
    assert.equal((await send(base, '', body, { 'content-type': type })).status, 400);
    assert.equal(opened.length, 0);
    assert.deepEqual(leftovers(), []);
});

test('uploads larger than the limit fail with 413 while streaming, with or without Content-Length', async (t) => {
    const maxBytes = 16 * 1024;
    const { app, base, opened, leftovers } = await harness(t, { maxBytes });
    const big = Buffer.concat([DEMO, Buffer.alloc(maxBytes)]);
    const declared = await octet(base, '?name=a.dem', big);
    assert.equal(declared.status, 413);
    const streamed = await octet(base, '?name=a.dem', chunked(big, 1024));
    assert.equal(streamed.status, 413);
    assert.match(streamed.body.error, /larger than/);
    const { body, type } = multipartBody([{ name: 'file', filename: 'a.dem', value: big }]);
    assert.equal((await send(base, '', chunked(body, 1024), { 'content-type': type })).status, 413);
    assert.equal(opened.length, 0);
    assert.equal(app.uploadingReplay, false);
    assert.deepEqual(leftovers(), []);
    const exact = Buffer.concat([DEMO, Buffer.alloc(maxBytes - DEMO.length)]);
    assert.equal((await octet(base, '?name=a.dem', chunked(exact, 1000))).status, 200);
});

test('chunked uploads without Content-Length succeed', async (t) => {
    const { base, opened } = await harness(t);
    const response = await octet(base, '?name=170.dem&mode=follow', chunked(DEMO, 333));
    assert.equal(response.status, 200, response.body.error);
    assert.equal(response.body.match.size, DEMO.length);
    assert.deepEqual(opened[0].bytes, DEMO);
});

test('a second upload while one is in progress gets 409', async (t) => {
    let release;
    const { app, base, opened } = await harness(t, { openDelay: new Promise((resolve) => { release = resolve; }) });
    const first = octet(base, '?name=180.dem', DEMO);
    for (let attempt = 0; attempt < 100 && !app.uploadingReplay; attempt++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(app.uploadingReplay, true);
    const second = await octet(base, '?name=181.dem', DEMO);
    assert.equal(second.status, 409);
    assert.deepEqual(second.body, { error: 'Another local replay is uploading' });
    const { body, type } = multipartBody([{ name: 'file', filename: '182.dem', value: DEMO }]);
    assert.equal((await send(base, '', body, { 'content-type': type })).status, 409);
    release();
    assert.equal((await first).status, 200);
    assert.equal(opened.length, 1);
    assert.equal(app.uploadingReplay, false);
});
