// AutoPurge on its own: which matches a pass deletes, which it leaves alone, and when passes run.
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { AutoPurge, changedAutoPurge, daysParam, purgePreview, savedAutoPurge } from '../../packages/server/src/auto-purge.js';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const ago = (days) => Date.now() - days * DAY;

/** The parts of App (packages/server/src/main.js) that auto-purge and deletions use, on a scratch data folder. */
function stub(t, autoPurge = { enabled: true, days: 7 }) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-purge-unit-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const data = path.join(root, 'data');
    const replay = (id) => path.join(data, '_replays', `${id}.dem.compressed`);
    mkdirSync(path.join(data, '_replays'), { recursive: true });
    const app = {
        root, args: { data }, settings: { autoPurge }, lastAutoPurge: null, sent: [], logged: [],
        importQueue: [], importing: null, deletions: new Map(), reextracting: new Set(), replacing: new Map(),
        overlayMatch: null, session: null, observer: {}, followLog: false,
        log: (line) => app.logged.push(line), invalidateMatchList() {}, matchesPayload: () => ({}), helloAll() {}, selectInput() {},
        broadcast: (type, payload, role) => app.sent.push([type, payload, role]),
        clearSession: async () => { app.session = null; },
        cachedReplay(folder) {
            const file = statSync(replay(/^(\d+)-demo$/.exec(folder)?.[1]), { throwIfNoEntry: false });
            return file ? { startedAt: file.mtimeMs } : null;
        },
        // As the real list does: a folder counts once its meta.json can be read, and any other replay as a download.
        listMatches() {
            const folders = readdirSync(data).filter((name) => !name.startsWith('_') && lstatSync(path.join(data, name)).isDirectory() && existsSync(path.join(data, name, 'meta.json')));
            const downloads = readdirSync(path.join(data, '_replays')).map((name) => `${name.split('.')[0]}-demo`);
            return [...new Set([...folders, ...downloads])].filter((folder) => !app.deletions.has(folder)).map((folder) => ({ folder }));
        },
        dir: (folder) => path.join(data, folder),
        replay(id, days) {
            writeFileSync(replay(id), 'replay');
            utimesSync(replay(id), ago(days) / 1000, ago(days) / 1000);
            return replay(id);
        },
        match(folder, days, { replay: file, ...meta } = {}) {
            const recording = path.join(data, folder, 'recording');
            mkdirSync(recording, { recursive: true });
            writeFileSync(path.join(data, folder, 'meta.json'), JSON.stringify({ startedAt: ago(days), ...meta }));
            if (file) writeFileSync(path.join(recording, 'replay.json'), JSON.stringify({ file: path.relative(recording, file) }));
            return path.join(data, folder);
        },
        stored: () => readdirSync(data).filter((name) => name !== '_replays').sort(),
        replays: () => readdirSync(path.join(data, '_replays')).map((name) => name.split('.')[0]).sort(),
    };
    app.autoPurge = new AutoPurge(app);
    t.after(() => app.autoPurge.stop());
    return app;
}

const result = ({ lastAutoPurge }) => {
    const { at, ...rest } = lastAutoPurge;
    assert.equal(new Date(at).toISOString(), at);
    return rest;
};

test('days is a whole number from 1 to 3650, everywhere it can be set', () => {
    const off = { enabled: false, days: 7 };
    for (const days of [1, 30, 3650]) {
        assert.deepEqual(changedAutoPurge(off, { days }), { enabled: false, days });
        assert.deepEqual(savedAutoPurge({ enabled: true, days }), { enabled: true, days });
        assert.equal(daysParam(String(days)), days);
    }
    for (const days of [0, -1, 1.5, NaN, Infinity, 'abc', '7', 3651, null, true, [7]]) {
        assert.throws(() => changedAutoPurge(off, { enabled: true, days }), { status: 400, message: /autoPurge\.days/ }, String(days));
        assert.deepEqual(savedAutoPurge({ enabled: true, days }), off, `${days} in settings.json turns it off`);
    }
    for (const days of [null, '', '0', '-1', '1.5', 'abc', '3651', 'NaN', '1e2', '0x10', ' 7', '99999999999999999999']) {
        assert.throws(() => daysParam(days), { status: 400, message: /days must be/ }, String(days));
    }
});

test('auto-purge is on only when enabled is exactly true', () => {
    for (const saved of [undefined, null, {}, true, 'on', [], { days: 7 }, { enabled: 'true' }, { enabled: 1 }]) assert.equal(savedAutoPurge(saved).enabled, false);
    assert.deepEqual(savedAutoPurge({ enabled: true }), { enabled: true, days: 7 });
    for (const change of [null, true, 7, 'on', [], { enabled: 'true' }, { enabled: 1 }, { enabled: null }]) {
        assert.throws(() => changedAutoPurge({ enabled: false, days: 7 }, change), { status: 400 }, JSON.stringify(change));
    }
    assert.deepEqual(changedAutoPurge({ enabled: false, days: 30 }, { enabled: true }), { enabled: true, days: 30 }, 'what is left out stays');
});

test('older matches and downloads go, by startedAt and not updatedAt; newer ones stay', async (t) => {
    const app = stub(t);
    app.match('1_1', 8, { updatedAt: Date.now() });
    app.match('2_2', 6, { updatedAt: 1 });
    app.match('3-demo', 9, { replay: app.replay(3, 1) });
    app.match('4-demo', 1, { replay: app.replay(4, 90) });
    app.match('5_5', 0, { startedAt: new Date(ago(10)).toISOString() });
    app.replay(6, 7.01);
    app.replay(7, 6.99);

    const preview = purgePreview(app, 7);
    assert.deepEqual([...preview.folders].sort(), ['1_1', '3-demo', '5_5', '6-demo']);
    assert.deepEqual([preview.days, preview.count, preview.skippedCount], [7, 4, 0]);
    assert.equal(purgePreview(app, 3650).count, 0);
    assert.equal(app.stored().length, 5, 'the preview deletes nothing');

    await app.autoPurge.run();
    assert.deepEqual([app.stored(), app.replays()], [['2_2', '4-demo'], ['4', '7']]);
    assert.deepEqual(result(app), { deletedCount: 4, skippedCount: 0, errors: [] });
    assert.deepEqual(app.sent.at(-1), ['auto-purge', app.lastAutoPurge, 'control']);
});

test('nothing runs while it is off, and passes run at startup and every hour until it stops', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const app = stub(t, { enabled: false, days: 1 });
    app.match('1_1', 100);
    await app.autoPurge.start();
    t.mock.timers.tick(5 * HOUR);
    await app.autoPurge.run();
    assert.deepEqual([app.stored(), app.lastAutoPurge], [['1_1'], null]);

    app.settings.autoPurge = { enabled: true, days: 1 };
    t.mock.timers.tick(HOUR);
    await app.autoPurge.running;
    assert.deepEqual([app.stored(), result(app).deletedCount], [[], 1]);

    app.match('2_2', 100);
    t.mock.timers.tick(HOUR - 1);
    assert.equal(app.autoPurge.running, null);
    app.autoPurge.stop();
    t.mock.timers.tick(5 * HOUR);
    await app.autoPurge.run();
    assert.deepEqual(app.stored(), ['2_2']);

    const enabled = stub(t);
    enabled.match('1_1', 100);
    await enabled.autoPurge.start();
    assert.deepEqual(enabled.stored(), [], 'once at startup');
});

test('the timer does not keep the process alive', (t) => {
    const app = stub(t);
    app.autoPurge.start();
    assert.equal(app.autoPurge.timer.hasRef(), false);
    app.autoPurge.stop();
    assert.equal(app.autoPurge.timer, null);
});

test('a match in use stays, however old', async (t) => {
    const cases = {
        active: (app, dir) => { app.session = { dir }; },
        'read by the active match': (app, dir) => { app.session = { dir: app.dir('1-demo-replay'), gateway: { dir: path.join(dir, 'recording', 'fragments') } }; },
        pinned: (app) => { app.overlayMatch = '1-demo'; },
        importing: (app) => { app.importing = { folder: '1-demo' }; },
        're-extracting': (app) => { app.reextracting.add({ folder: '1-demo' }); },
        'being replaced with a replay': (app) => { app.replacing = new Map([['1-demo', { reading: null }]]); },
        'being deleted': (app) => { app.deletions.set('1-demo', Promise.resolve()); },
        ...Object.fromEntries(['queued', 'downloading', 'waiting', 'extracting'].map((status) => [status, (app) => { app.importQueue = [{ matchId: '1', status }]; }])),
    };
    for (const [name, use] of Object.entries(cases)) {
        const app = stub(t);
        const dir = app.match('1-demo', 100, { replay: app.replay(1, 100) });
        app.match('2_2', 100);
        use(app, dir);
        const listed = name !== 'being deleted';
        assert.deepEqual(purgePreview(app, 7), { days: 7, count: 1, folders: ['2_2'], skippedCount: listed ? 1 : 0 }, name);
        await app.autoPurge.run();
        assert.deepEqual([app.stored(), app.replays()], [['1-demo'], ['1']], name);
        assert.deepEqual(result(app), { deletedCount: 1, skippedCount: listed ? 1 : 0, errors: [] }, name);
    }
    const app = stub(t);
    app.replay(1, 100);
    app.importQueue = [{ matchId: '1', status: 'queued' }];
    assert.equal(purgePreview(app, 7).skippedCount, 1, 'a download on its own too');
    app.importQueue[0].status = 'error';
    assert.equal(purgePreview(app, 7).count, 1, 'an import that has ended does not hold it');
});

test('a match without a usable date stays', async (t) => {
    const app = stub(t);
    for (const [index, startedAt] of [undefined, null, 0, -1, '', 'yesterday', 'match 5', '2020-99-99', true, {}, [1]].entries()) app.match(`${index}_1`, 0, { startedAt });
    writeFileSync(path.join(app.match('20_1', 100), 'meta.json'), '{"startedAt": 1');
    // The replay is old, but its match folder does not say when it is from.
    writeFileSync(path.join(app.match('30-demo', 100, { replay: app.replay(30, 100) }), 'meta.json'), 'null');
    mkdirSync(app.dir('31-demo'));
    app.replay(31, 100);
    const before = [app.stored(), app.replays()];
    assert.deepEqual(purgePreview(app, 1), { days: 1, count: 0, folders: [], skippedCount: 14 });
    await app.autoPurge.run();
    assert.deepEqual([app.stored(), app.replays()], before);
    assert.deepEqual(result(app), { deletedCount: 0, skippedCount: 14, errors: [] });
});

test('a download that a newer match reads stays, and is not counted as deleted every hour', async (t) => {
    const app = stub(t);
    app.match('scrim', 1, { replay: app.replay(1, 100) });
    app.match('1-demo', 100);
    await app.autoPurge.run();
    assert.deepEqual([app.stored(), app.replays()], [['scrim'], ['1']]);
    assert.deepEqual(result(app), { deletedCount: 1, skippedCount: 1, errors: [] });
    await app.autoPurge.run();
    assert.deepEqual(result(app), { deletedCount: 0, skippedCount: 1, errors: [] });
    app.match('scrim', 100, { replay: path.join(app.args.data, '_replays', '1.dem.compressed') });
    await app.autoPurge.run();
    assert.deepEqual([app.stored(), app.replays()], [[], []], 'the last match that reads it takes it along');
});

test('a match that cannot be deleted is reported, and the others still go', async (t) => {
    const app = stub(t);
    for (const id of [1, 2, 3]) app.match(`${id}_1`, 100);
    const { rm } = fs;
    const mock = t.mock.method(fs, 'rm', async (file, options) => {
        if (file === app.dir('2_1')) throw Object.assign(new Error('busy'), { code: 'EBUSY', path: file });
        return rm(file, options);
    });
    syncBuiltinESMExports();
    t.after(() => { mock.mock.restore(); syncBuiltinESMExports(); });
    await app.autoPurge.run();
    assert.deepEqual(app.stored(), ['2_1']);
    const { deletedCount, errors } = result(app);
    assert.deepEqual([deletedCount, errors.length, errors[0].folder], [2, 1, '2_1']);
    assert.match(errors[0].error, /EBUSY/);
    assert.ok(app.logged.some((line) => /could not delete match 2_1/.test(line)));

    mock.mock.restore();
    syncBuiltinESMExports();
    await app.autoPurge.run();
    assert.deepEqual([app.stored(), result(app)], [[], { deletedCount: 1, skippedCount: 0, errors: [] }], 'the next pass tries again');
});

test('a pass that fails altogether is logged, and the next one runs', async (t) => {
    const app = stub(t);
    const { listMatches } = app;
    app.listMatches = () => { throw new Error('disk gone'); };
    await app.autoPurge.run();
    assert.deepEqual([app.logged, app.lastAutoPurge], [['auto-purge failed: disk gone'], null]);
    app.listMatches = listMatches;
    await app.autoPurge.run();
    assert.equal(result(app).deletedCount, 0);
});

/** Deletions wait for `release()`, one at a time; `started` lists them. */
function slowDeletions(t) {
    const { rm } = fs;
    const started = [];
    let next = Promise.withResolvers();
    let begun = Promise.withResolvers();
    const mock = t.mock.method(fs, 'rm', async (file, options) => {
        started.push(path.basename(file));
        begun.resolve();
        await next.promise;
        return rm(file, options);
    });
    syncBuiltinESMExports();
    t.after(() => { mock.mock.restore(); syncBuiltinESMExports(); });
    return {
        started,
        begun: () => begun.promise,
        release() { begun = Promise.withResolvers(); next.resolve(); next = Promise.withResolvers(); },
    };
}

test('passes never overlap, and one under way follows a changed setting', async (t) => {
    const app = stub(t, { enabled: true, days: 30 });
    app.match('1_1', 100);
    app.match('2_1', 10);
    const slow = slowDeletions(t);
    const passes = [app.autoPurge.run(), app.autoPurge.run()];
    await slow.begun();
    app.settings.autoPurge = { enabled: true, days: 7 };
    passes.push(app.autoPurge.run());
    assert.deepEqual(slow.started, ['1_1']);
    slow.release();
    await slow.begun();
    assert.deepEqual(slow.started, ['1_1', '2_1']);
    slow.release();
    await Promise.all(passes);
    assert.deepEqual(result(app), { deletedCount: 2, skippedCount: 0, errors: [] });
    assert.equal(app.sent.filter(([type]) => type === 'auto-purge').length, 1);
});

for (const [name, change] of [
    ['turning it off', (app) => { app.settings.autoPurge = { enabled: false, days: 7 }; }],
    ['closing the app', (app) => app.autoPurge.stop()],
    ['pinning the next match', (app, folder) => { app.overlayMatch = folder; }],
    ['opening the next match', (app, folder) => { app.sessionChange = app.sessionChange.then(async () => { await new Promise(setImmediate); app.session = { dir: app.dir(folder) }; }); }],
]) {
    test(`${name} during a pass keeps the matches that are left`, async (t) => {
        const app = stub(t);
        app.match('1_1', 100);
        app.match('2_1', 100);
        const slow = slowDeletions(t);
        const pass = app.autoPurge.run();
        await slow.begun();
        const other = slow.started[0] === '1_1' ? '2_1' : '1_1';
        change(app, other);
        slow.release();
        await pass;
        assert.deepEqual(app.stored(), [other]);
        assert.deepEqual([slow.started.length, result(app).deletedCount], [1, 1]);
    });
}

test('a match being opened when the pass starts stays open', async (t) => {
    const app = stub(t);
    const dir = app.match('1_1', 100);
    app.sessionChange = new Promise(setImmediate).then(() => { app.session = { dir }; });
    await app.autoPurge.run();
    assert.deepEqual([app.stored(), app.session?.dir], [['1_1'], dir]);
});

test('replays outside the data folder are left alone', { skip: process.platform === 'win32' && 'links need extra rights on Windows' }, async (t) => {
    const app = stub(t);
    app.replay(1, 100);
    await fs.rename(path.join(app.args.data, '_replays'), path.join(app.root, 'elsewhere'));
    symlinkSync(path.join(app.root, 'elsewhere'), path.join(app.args.data, '_replays'));
    assert.deepEqual(purgePreview(app, 7), { days: 7, count: 0, folders: [], skippedCount: 1 });
    await app.autoPurge.run();
    assert.deepEqual([app.replays(), result(app)], [['1'], { deletedCount: 0, skippedCount: 1, errors: [] }]);
});
