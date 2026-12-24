import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { checkConsoleLog, consoleLogAt, locateConsoleLog, ObserverLog } from '@patrons-box/core';
import { canBrowse, pickDeadlockFile } from '../../packages/server/src/pick-file.js';
import { observerProblem } from '../../packages/ui/src/lib/observer.ts';

const CITADEL = path.join('steamapps', 'common', 'Deadlock', 'game', 'citadel');

function scratch(t) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-install-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    return root;
}

test('locateConsoleLog covers no Steam, no Deadlock, no log yet, and several libraries', async (t) => {
    const root = scratch(t);
    const steam = path.join(root, 'Steam');
    const library = path.join(root, 'Library');
    assert.equal(await locateConsoleLog([steam]), null, 'no Steam');

    mkdirSync(path.join(steam, 'steamapps'), { recursive: true });
    writeFileSync(path.join(steam, 'steamapps', 'libraryfolders.vdf'), `"libraryfolders" { "0" { "path" "${library.replaceAll('\\', '\\\\')}" } }`);
    assert.equal(await locateConsoleLog([steam]), null, 'Steam without Deadlock');

    const log = path.join(library, CITADEL, 'console.log');
    mkdirSync(path.dirname(log), { recursive: true });
    assert.deepEqual(await locateConsoleLog([steam]), { file: log, folder: true, exists: false, modified: 0 }, 'never launched with -condebug');
    writeFileSync(log, 'x');
    assert.equal((await locateConsoleLog([steam])).exists, true);

    const older = path.join(steam, CITADEL, 'console.log');
    mkdirSync(path.dirname(older), { recursive: true });
    writeFileSync(older, 'x');
    utimesSync(older, 1, 1);
    assert.equal((await locateConsoleLog([steam])).file, log, 'the log written last wins');
});

test('consoleLogAt accepts the log, the game or the folders around them, and rejects the rest', async (t) => {
    const root = scratch(t);
    const citadel = path.join(root, CITADEL);
    const log = path.join(citadel, 'console.log');
    const exe = path.join(root, 'steamapps', 'common', 'Deadlock', 'game', 'bin', 'win64', 'deadlock.exe');
    mkdirSync(citadel, { recursive: true });
    mkdirSync(path.dirname(exe), { recursive: true });
    writeFileSync(exe, '');
    for (const given of [root, path.join(root, 'steamapps', 'common', 'Deadlock'), path.dirname(citadel), citadel, log, exe, ` "${log}" `]) {
        assert.equal((await consoleLogAt(given)).file, log, given);
    }
    mkdirSync(path.join(root, 'other'));
    writeFileSync(path.join(root, 'other', 'notes.txt'), '');
    for (const given of ['', 'Deadlock', path.join(root, 'other'), path.join(root, 'other', 'notes.txt'), path.join(root, 'missing'), path.join(root, 'missing', 'console.log')]) {
        await assert.rejects(consoleLogAt(given), Error, given);
    }
});

test('a PC that does not answer is given up on quickly, without holding up the app', { skip: process.platform !== 'win32' }, async () => {
    let ticks = 0;
    const timer = setInterval(() => { ticks++; }, 50);
    const started = Date.now();
    const log = await checkConsoleLog('\\\\192.0.2.1\\Deadlock\\console.log'); // an address reserved for documentation
    clearInterval(timer);
    assert.deepEqual([log.exists, log.folder], [false, false]);
    assert.ok(Date.now() - started < 10_000);
    assert.ok(ticks >= (Date.now() - started) / 50 / 3, 'the app kept running');
});

test('the log reader never overlaps reads, survives a short gap, and stops for good after a long one', async (t) => {
    const file = path.join(scratch(t), 'console.log');
    writeFileSync(file, 'old\n');
    const log = new ObserverLog(file, { pollMs: 5, graceMs: 200 });
    t.after(() => log.stop());
    const seen = { active: 0, error: 0, url: [] };
    log.on('active', () => { seen.active++; });
    log.on('error', () => { seen.error++; });
    log.on('url', ({ url }) => seen.url.push(url));
    let running = 0;
    let most = 0;
    const read = log._read.bind(log);
    log._read = async (history) => { most = Math.max(most, ++running); try { await delay(15); await read(history); } finally { running--; } };
    await log.start();
    appendFileSync(file, 'Playing Broadcast (http://127.0.0.1:9/tv/1_2)\n');
    await delay(150);
    assert.deepEqual([most, seen.active, seen.url], [1, 1, ['http://127.0.0.1:9/tv/1_2']]);

    rmSync(file);
    await delay(60);
    writeFileSync(file, 'x\n'); // the game started again
    await delay(400);
    assert.equal(seen.error, 0, 'a short gap is not a failure');
    rmSync(file);
    await delay(600);
    assert.equal(seen.error, 1, 'reported once, then no more reads');
});

test('observerProblem explains why Following turned itself off', () => {
    assert.equal(observerProblem({ problem: null }), null);
    assert.equal(observerProblem(undefined), null);
    assert.match(observerProblem({ problem: 'no-log' }).detail, /-condebug/);
    for (const problem of ['not-found', 'path-missing', 'no-log', 'unreadable', 'lost', 'disabled']) assert.ok(observerProblem({ problem }).action, problem);
});

test('Browse returns the picked path, null when canceled, and opens one dialog at a time', { skip: !canBrowse }, async () => {
    let calls = 0;
    const answers = (out) => (_file, _args, _options, done) => { calls++; setTimeout(done, 20, null, out); };
    const [first, second] = await Promise.all([pickDeadlockFile(answers('D:\\Deadlock\\console.log')), pickDeadlockFile(answers('other'))]);
    assert.deepEqual([first, second, calls], ['D:\\Deadlock\\console.log', 'D:\\Deadlock\\console.log', 1]);
    assert.equal(await pickDeadlockFile(answers('')), null);
    await assert.rejects(pickDeadlockFile((_file, _args, _options, done) => done(new Error('no'))), /Enter the path/);
});
