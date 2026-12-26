// deleteMatch() on its own: which files go, what it refuses, and the order it works in.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { deleteMatch } from '../../packages/server/src/match-deletion.js';

/** The parts of App (packages/server/src/main.js) that a deletion uses, on a scratch data folder. */
function stub(t) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-delete-unit-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const data = path.join(root, 'data');
    mkdirSync(path.join(data, '_replays'), { recursive: true });
    const app = {
        root, args: { data }, calls: [],
        importQueue: [], importing: null, deletions: new Map(), reextracting: new Set(), replacing: new Map(),
        overlayMatch: null, session: null, observer: { matchId: null, stopped: false }, followLog: false,
        log() {}, invalidateMatchList() {}, matchesPayload: () => ({ deleting: [...app.deletions.keys()] }),
        broadcast: (type, payload) => app.calls.push([type, payload]),
        helloAll: () => app.calls.push(['hello']),
        selectInput: () => { app.followLog = false; },
        removeQueuedImports: ({ items }) => { app.importQueue = app.importQueue.filter((job) => !items.includes(job)); },
        clearSession: async (session) => { app.session = null; await session.stop(); },
        replay: (id) => path.join(data, '_replays', `${id}.dem.compressed`),
        match(folder, replay) {
            const recording = path.join(data, folder, 'recording');
            mkdirSync(recording, { recursive: true });
            writeFileSync(path.join(data, folder, 'meta.json'), '{"id":"1"}');
            if (replay) writeFileSync(path.join(recording, 'replay.json'), JSON.stringify({ file: replay }));
            return path.join(data, folder);
        },
    };
    return app;
}

const rejects = (app, folder, status, message) => assert.rejects(deleteMatch(app, folder), (error) => {
    assert.equal(error.status, status, error.message);
    assert.match(error.message, message);
    return true;
});

test('a replay.json only takes along a replay in _replays', async (t) => {
    const app = stub(t);
    writeFileSync(app.replay(7), 'replay');
    writeFileSync(path.join(app.root, '8.dem.compressed'), 'outside');
    app.match('scrim', path.join('..', '..', '..', '8.dem.compressed'));
    app.match('final', path.join('..', '..', '_replays', '7.dem.compressed'));
    assert.deepEqual(await deleteMatch(app, 'scrim'), { ok: true, deleted: 'scrim', deletedCachedReplay: false });
    assert.ok(existsSync(path.join(app.root, '8.dem.compressed')));
    assert.deepEqual(await deleteMatch(app, 'final'), { ok: true, deleted: 'final', deletedCachedReplay: true });
    assert.deepEqual(readdirSync(path.join(app.args.data, '_replays')), []);
});

test('a replay that an import has yet to read stays', async (t) => {
    const app = stub(t);
    writeFileSync(app.replay(7), 'replay');
    app.match('final', path.join('..', '..', '_replays', '7.dem.compressed'));
    app.importQueue = [{ matchId: '7', status: 'waiting' }];
    assert.equal((await deleteMatch(app, 'final')).deletedCachedReplay, false);
    assert.ok(existsSync(app.replay(7)));
    assert.equal(app.importQueue.length, 1);
});

test('a match being replaced with its replay is refused', async (t) => {
    const app = stub(t);
    const dir = app.match('123_456');
    app.replacing.set('123_456', { reading: null });
    await rejects(app, '123_456', 409, /replaced with its replay/);
    assert.ok(existsSync(dir));
    assert.equal(app.deletions.size, 0);
});

test('links are neither followed nor deleted', { skip: process.platform === 'win32' && 'links need extra rights on Windows' }, async (t) => {
    const app = stub(t);
    const outside = path.join(app.root, 'outside');
    mkdirSync(outside);
    writeFileSync(path.join(outside, '9.dem.compressed'), 'replay');
    symlinkSync(outside, path.join(app.args.data, 'linked'));
    await rejects(app, 'linked', 404, /unknown match/);

    symlinkSync(outside, path.join(app.match('9_1'), 'recording', 'fragments'));
    await deleteMatch(app, '9_1');
    assert.ok(existsSync(path.join(outside, '9.dem.compressed')), 'a link in a match goes, not what it points to');

    rmSync(path.join(app.args.data, '_replays'), { recursive: true });
    symlinkSync(outside, path.join(app.args.data, '_replays'));
    const dir = app.match('9-demo');
    app.overlayMatch = '9-demo';
    await rejects(app, '9-demo', 409, /outside the data folder/);
    assert.ok(existsSync(dir) && existsSync(path.join(outside, '9.dem.compressed')));
    assert.equal(app.overlayMatch, '9-demo', 'a refusal changes nothing');
});

test('a data folder that is itself a link works', { skip: process.platform === 'win32' && 'links need extra rights on Windows' }, async (t) => {
    const app = stub(t);
    app.match('1_2');
    const link = path.join(app.root, 'link');
    symlinkSync(app.args.data, link);
    app.args.data = link;
    assert.equal((await deleteMatch(app, '1_2')).ok, true);
    assert.ok(!existsSync(path.join(link, '1_2')));
});

test('files go only after everything that writes them has ended', async (t) => {
    const app = stub(t);
    const dir = app.match('5_6');
    const steps = [];
    const step = (name) => async () => { await new Promise((resolve) => setImmediate(resolve)); assert.ok(existsSync(dir), name); steps.push(name); };
    app.sessionChange = step('earlier change')();
    app.session = { dir, id: '5_6', kind: 'broadcast', stop: step('session') };
    app.importing = { folder: '5_6', stop: async () => { await step('import')(); app.importing = null; } };
    app.overlayMatch = '5_6';
    app.followLog = true;
    app.observer = { matchId: '5_6', stopped: false };
    const [first, second] = await Promise.all([deleteMatch(app, '5_6'), deleteMatch(app, '5_6')]);
    assert.deepEqual(steps, ['earlier change', 'session', 'import'], 'once for both requests');
    assert.equal(first, second);
    assert.ok(!existsSync(dir));
    assert.deepEqual([app.session, app.overlayMatch, app.deletions.size], [null, null, 0]);
    assert.equal(app.followLog, false, 'Following would open it again');
    assert.deepEqual(app.calls.at(-1), ['matches', { deleting: [] }]);
});

test('Following stays on for the next match once the observer has left this one', async (t) => {
    const app = stub(t);
    app.session = { dir: app.match('5_6'), id: '5_6', kind: 'broadcast', stop: async () => {} };
    app.followLog = true;
    app.observer = { matchId: '5_6', stopped: true };
    await deleteMatch(app, '5_6');
    assert.equal(app.followLog, true);
});

test('a locked file is reported with its path, and the match stays listed', async (t) => {
    const app = stub(t);
    writeFileSync(app.replay(3), 'replay');
    const dir = app.match('3-demo');
    const locked = path.join(dir, 'events.jsonl');
    writeFileSync(locked, '');
    const options = [];
    // As on Windows: what isn't open goes, then the file that is open stops it.
    const mock = t.mock.method(fs, 'rm', async (file, given) => {
        options.push(given);
        rmSync(path.join(file, 'meta.json'));
        throw Object.assign(new Error('busy'), { code: 'EBUSY', path: locked });
    });
    syncBuiltinESMExports();
    t.after(() => { mock.mock.restore(); syncBuiltinESMExports(); });
    await rejects(app, '3-demo', 500, /events\.jsonl \(EBUSY\)/);
    assert.deepEqual(options, [{ recursive: true, force: true, maxRetries: 5, retryDelay: 100 }]);
    assert.ok(existsSync(path.join(dir, 'meta.json')));
    assert.ok(existsSync(app.replay(3)));
    assert.deepEqual(app.calls.at(-1), ['matches', { deleting: [] }]);

    // Claiming success is not enough either.
    mock.mock.mockImplementation(async () => {});
    await rejects(app, '3-demo', 500, /Could not delete .*3-demo/);

    mock.mock.restore();
    syncBuiltinESMExports();
    assert.deepEqual(await deleteMatch(app, '3-demo'), { ok: true, deleted: '3-demo', deletedCachedReplay: true });
});
