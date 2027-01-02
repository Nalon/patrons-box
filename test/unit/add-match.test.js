import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
    AddMatchError,
    MAX_REPLAY_BYTES,
    REPLAY_ACCEPT,
    buildConnectBody,
    checkCdnBase,
    checkMatchIdOverride,
    checkReplayFile,
    checkStreamInput,
    connectStream,
    formatBytes,
    matchImportRequest,
    parseMatchIds,
    replayUploadError,
    replayUploadUrl,
    uploadReplay,
} from '../../packages/ui/src/api/addMatch.ts';

const readUi = (file) => readFileSync(new URL(`../../packages/ui/src/${file}`, import.meta.url), 'utf8');

test('parseMatchIds keeps the batch grammar: separators, URLs, duplicates, invalid tokens', () => {
    assert.deepEqual(parseMatchIds('151783842\n151783843, 151783844;151783845'), {
        ids: ['151783842', '151783843', '151783844', '151783845'], invalid: [], duplicateCount: 0,
    });
    const parsed = parseMatchIds('601, 602, 601 https://example.test/matches/603 nope');
    assert.deepEqual(parsed.ids, ['601', '602', '603']);
    assert.equal(parsed.duplicateCount, 1);
    assert.deepEqual(parsed.invalid, ['nope']);
    assert.deepEqual(parseMatchIds('  , \n '), { ids: [], invalid: [], duplicateCount: 0 });
});

test('matchImportRequest routes one ID to finished-match and many to import-batch', () => {
    assert.deepEqual(matchImportRequest(['123456'], 'follow'), {
        route: '/api/finished-match', body: { match: '123456', mode: 'follow' },
    });
    assert.deepEqual(matchImportRequest(['1', '2'], 'download'), {
        route: '/api/matches/import-batch', body: { matches: ['1', '2'], mode: 'download' },
    });
});

test('checkStreamInput mirrors the broadcast URL / matchId_key grammar', () => {
    assert.deepEqual(checkStreamInput('https://dist1-ord1.steamcontent.com/tv/123456_7890'), { ok: true, kind: 'url', matchId: '123456' });
    assert.deepEqual(checkStreamInput(' http://cdn.test/tv/42_9/sync/ '), { ok: true, kind: 'url', matchId: '42' });
    assert.deepEqual(checkStreamInput('123456_7890'), { ok: true, kind: 'shorthand', matchId: '123456' });
    assert.equal(checkStreamInput('').ok, false);
    assert.match(checkStreamInput('https://cdn.test/tv/').error, /matchId>_<key/);
    assert.equal(checkStreamInput('123456').ok, false);
    assert.equal(checkCdnBase(''), null);
    assert.equal(checkCdnBase('https://custom-cdn.example.com/tv'), null);
    assert.match(checkCdnBase('custom-cdn.example.com'), /http/);
    assert.equal(checkMatchIdOverride(''), null);
    assert.equal(checkMatchIdOverride('123456'), null);
    assert.match(checkMatchIdOverride('12a'), /digits/);
});

test('buildConnectBody omits blank optional fields and keeps backfill', () => {
    assert.deepEqual(buildConnectBody({ url: ' 123456_7890 ', cdn: '  ', matchId: '', backfill: true }), {
        url: '123456_7890', backfill: true,
    });
    assert.deepEqual(buildConnectBody({
        url: 'https://dist1-ord1.steamcontent.com/tv/123456_7890/',
        cdn: 'https://custom-cdn.example.com/tv/',
        matchId: ' 123456 ',
        backfill: false,
    }), {
        url: 'https://dist1-ord1.steamcontent.com/tv/123456_7890',
        cdn: 'https://custom-cdn.example.com/tv',
        matchId: '123456',
        backfill: false,
    });
});

test('connectStream posts JSON to /api/connect and maps 400 / 403 / network errors', async () => {
    const calls = [];
    const ok = async (route, init) => {
        calls.push({ route, init });
        return new Response(JSON.stringify({ ok: true, session: { id: 's1', kind: 'broadcast', url: 'u', matchId: '123456' } }), { status: 200 });
    };
    const session = await connectStream({ url: '123456_7890', backfill: true }, ok);
    assert.deepEqual(session, { id: 's1', kind: 'broadcast', url: 'u', matchId: '123456' });
    assert.equal(calls[0].route, '/api/connect');
    assert.equal(calls[0].init.method, 'POST');
    assert.match(calls[0].init.headers['content-type'], /application\/json/);
    assert.deepEqual(JSON.parse(calls[0].init.body), { url: '123456_7890', backfill: true });

    const status = (code, error) => async () => new Response(JSON.stringify({ error }), { status: code });
    await assert.rejects(connectStream({ url: 'x', backfill: true }, status(400, 'Not a broadcast URL')), (error) => (
        error instanceof AddMatchError && error.status === 400 && error.title === 'Stream rejected' && error.message === 'Not a broadcast URL'
    ));
    await assert.rejects(connectStream({ url: 'x', backfill: true }, status(403, 'Open the local producer page')), (error) => (
        error.status === 403 && error.title === 'Not allowed'
    ));
    await assert.rejects(connectStream({ url: 'x', backfill: true }, async () => { throw new TypeError('fetch failed'); }), (error) => (
        error.status === 0 && error.title === 'Network error'
    ));
});

test('replay file validation accepts .dem / .dem.bz2 / .dem.zst / .dem.compressed within 4 GB', () => {
    for (const name of ['a.dem', 'b.DEM.bz2', 'c.dem.zst', 'd.dem.compressed']) assert.equal(checkReplayFile({ name, size: 1024 }), null, name);
    assert.match(checkReplayFile({ name: 'clip.mp4', size: 1024 }), /\.dem/);
    assert.match(checkReplayFile({ name: 'a.dem.gz', size: 1024 }), /\.dem/);
    assert.match(checkReplayFile({ name: 'a.dem', size: MAX_REPLAY_BYTES + 1 }), /4 GB/);
    assert.match(checkReplayFile({ name: 'a.dem', size: 0 }), /empty/);
    assert.equal(REPLAY_ACCEPT, '.dem,.dem.bz2,.dem.zst,.dem.compressed');
    assert.equal(formatBytes(512), '512 B');
    assert.equal(formatBytes(1536), '1.5 KB');
    assert.equal(formatBytes(250 * 1024 ** 2), '250 MB');
    assert.equal(formatBytes(3.2 * 1024 ** 3), '3.2 GB');
    assert.equal(replayUploadUrl('my match #1.dem', 'final'), '/api/replay-upload?name=my%20match%20%231.dem&mode=final');
});

test('replayUploadError gives a headline for each documented status', () => {
    assert.equal(replayUploadError(400, 'Choose a Deadlock .dem replay').title, 'Not a valid replay');
    assert.equal(replayUploadError(400, 'Choose a Deadlock .dem replay').message, 'Choose a Deadlock .dem replay');
    assert.equal(replayUploadError(403).title, 'Not allowed');
    assert.equal(replayUploadError(409).title, 'Upload already in progress');
    assert.equal(replayUploadError(413).title, 'Replay too large');
    assert.match(replayUploadError(413).message, /4 GB/);
    assert.equal(replayUploadError(500, 'boom').title, 'Upload failed');
});

class FakeXhr {
    constructor() {
        this.headers = {};
        this.upload = {};
        this.status = 0;
        this.responseText = '';
    }
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader(name, value) { this.headers[name] = value; }
    send(body) { this.body = body; }
    abort() { this.onabort?.(); }
    progress(loaded, total) { this.upload.onprogress?.({ loaded, total, lengthComputable: true }); }
    respond(status, body) {
        this.status = status;
        this.responseText = JSON.stringify(body);
        this.onload?.();
    }
}

test('uploadReplay streams the raw file with progress, then resolves with the ingested match', async () => {
    const xhr = new FakeXhr();
    const file = new Blob([new Uint8Array(100)]);
    file.name = 'Amber vs Sapphire.dem.bz2';
    const progress = [];
    let uploaded = 0;
    const handle = uploadReplay(file, 'follow', {
        onProgress: (loaded, total) => progress.push([loaded, total]),
        onUploaded: () => { uploaded += 1; },
    }, () => xhr);
    assert.equal(xhr.method, 'POST');
    assert.equal(xhr.url, '/api/replay-upload?name=Amber%20vs%20Sapphire.dem.bz2&mode=follow');
    assert.equal(xhr.headers['Content-Type'], 'application/octet-stream');
    assert.equal(xhr.body, file);
    xhr.progress(40, 100);
    assert.equal(uploaded, 0);
    xhr.progress(100, 100);
    xhr.upload.onload?.();
    assert.equal(uploaded, 1, 'onUploaded fires once at 100%');
    const match = { id: '123456', folder: '123456_1', filename: 'Amber vs Sapphire.dem.bz2', mode: 'follow', size: 100 };
    xhr.respond(200, { ok: true, match });
    assert.deepEqual(await handle.promise, match);
    assert.deepEqual(progress, [[40, 100], [100, 100]]);
});

test('uploadReplay rejects with status-specific errors and supports cancel', async () => {
    for (const [status, title] of [[400, 'Not a valid replay'], [403, 'Not allowed'], [409, 'Upload already in progress'], [413, 'Replay too large']]) {
        const xhr = new FakeXhr();
        const file = Object.assign(new Blob(['12345678']), { name: 'a.dem' });
        const handle = uploadReplay(file, 'final', {}, () => xhr);
        xhr.respond(status, { error: `server says ${status}` });
        await assert.rejects(handle.promise, (error) => error.status === status && error.title === title && error.message === `server says ${status}`);
    }

    const network = new FakeXhr();
    const networkHandle = uploadReplay(Object.assign(new Blob(['12345678']), { name: 'a.dem' }), 'final', {}, () => network);
    network.onerror();
    await assert.rejects(networkHandle.promise, (error) => error.title === 'Network error' && !error.aborted);

    const aborted = new FakeXhr();
    const abortedHandle = uploadReplay(Object.assign(new Blob(['12345678']), { name: 'a.dem' }), 'final', {}, () => aborted);
    abortedHandle.abort();
    await assert.rejects(abortedHandle.promise, (error) => error.aborted === true && error.title === 'Upload canceled');
});

test('Add Match dialog declares four tabs and stays CSP-clean (no inline style attributes)', () => {
    const dialog = readUi('components/AddMatchDialog.tsx');
    for (const label of ['Match IDs', 'Manual CDN Stream', 'Local Replay File', 'From player', "Import a player's recent matches", 'Start Stream', 'Ingesting replay…', 'Cancel upload']) {
        assert.ok(dialog.includes(label), label);
    }
    assert.doesNotMatch(dialog, /I Hate Supertf/);
    const fromPlayer = readUi('components/FromPlayerPanel.tsx');
    assert.match(fromPlayer, /Show in Matches/);
    assert.match(fromPlayer, /inputRef\.current\?\.focus\(\)/);
    assert.match(fromPlayer, /feedback\?\.tone !== 'error'/);
    assert.doesNotMatch(fromPlayer, /style=\{/);
    assert.match(dialog, /role="tablist"/);
    assert.match(dialog, /accept=\{REPLAY_ACCEPT\}/);
    assert.match(dialog, /barRef\.current\.style\.width/);
    for (const file of ['components/AddMatchDialog.tsx', 'pages/MatchesPage.tsx']) {
        assert.doesNotMatch(readUi(file), /style=\{/, `${file} must not use inline style attributes`);
    }
    // One app-wide dialog, so Add match works in place on every page.
    assert.match(readUi('state/AddMatch.tsx'), /<AddMatchDialog/);
    for (const file of ['pages/MatchesPage.tsx', 'pages/StudioPage.tsx']) assert.match(readUi(file), /useAddMatch\(\)/, file);
    assert.match(readUi('styles/index.css'), /add-match\.css/);
});
