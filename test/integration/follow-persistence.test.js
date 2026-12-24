import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { freePort, startServer } from '../../packages/cli/lib/inputs.mjs';

const demo = fileURLToPath(new URL('../fixtures/soultest.dem', import.meta.url));
const readSettings = (data) => JSON.parse(readFileSync(path.join(data, 'settings.json'), 'utf8'));

test('Following turns itself off when it cannot work, also at startup, and says why', async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-location-'));
    const data = path.join(root, 'data');
    const modules = path.join(root, 'modules');
    const citadel = path.join(root, 'Deadlock', 'game', 'citadel');
    const log = path.join(citadel, 'console.log');
    mkdirSync(modules, { recursive: true });
    mkdirSync(citadel, { recursive: true });
    let server;
    t.after(async () => { await server?.stop(); rmSync(root, { recursive: true, force: true }); });
    const boot = async () => { server = await startServer({ port: await freePort(), data, modules, input: { args: [] }, observe: true }); };
    const post = async (route, body = {}) => {
        const response = await fetch(`${server.base}/api/${route}`, { method: 'POST', body: JSON.stringify(body) });
        return { status: response.status, ...await response.json() };
    };
    const observer = async () => (await server.get('/api/state')).observer;
    const until = async (check) => {
        for (let i = 0; i < 100; i++) { const now = await observer(); if (check(now)) return now; await delay(100); }
        return observer();
    };

    await boot();
    assert.notEqual((await post('observer-path', { path: path.join(root, 'nowhere') })).status, 200);
    const set = (await post('observer-path', { path: path.join(root, 'Deadlock') })).observer;
    assert.deepEqual([set.path, set.log, set.problem], [log, null, null], 'saved, but not read while Following is off');

    const refused = (await post('follow')).observer;
    assert.deepEqual([refused.following, refused.problem], [false, 'no-log']);
    assert.notEqual(readSettings(data).followConsole, true);
    writeFileSync(log, 'hello\n');
    await delay(300);
    assert.equal((await observer()).following, false, 'nothing keeps looking in the background');

    const on = (await post('follow')).observer;
    assert.deepEqual([on.following, on.problem, on.log, on.quietSince], [true, null, log, null]);
    await server.stop();

    // Started with Following on, before the game: the log is from an earlier launch.
    utimesSync(log, 1000, 1000);
    await boot();
    const early = await until((now) => now.log);
    assert.deepEqual([early.following, early.log, early.quietSince], [true, log, 1_000_000]);
    writeFileSync(log, ''); // the game starts: a new log
    await delay(300);
    writeFileSync(log, 'Playing Broadcast (http://127.0.0.1:9/tv/123_456)\n');
    const followed = await until((now) => now.lastUrl);
    assert.deepEqual([followed.lastUrl, followed.quietSince], ['http://127.0.0.1:9/tv/123_456', null]);
    for (let i = 0; i < 50 && !(await server.get('/api/state')).session; i++) await delay(100);
    assert.equal((await server.get('/api/state')).session.id, '123_456', 'the match opened after startup is followed');

    // The log goes away while following.
    rmSync(path.join(root, 'Deadlock'), { recursive: true, force: true });
    const lost = await until((now) => now.problem);
    assert.deepEqual([lost.following, lost.problem], [false, 'lost']);
    await server.stop();

    // Started with Following on, but it can't work.
    writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ ...readSettings(data), followConsole: true }));
    await boot();
    const failed = await until((now) => now.problem);
    assert.deepEqual([failed.following, failed.problem], [false, 'path-missing']);
    assert.equal(readSettings(data).followConsole, false);

    assert.equal((await post('observer-path', { path: '' })).observer.path, null);
    assert.equal('deadlockPath' in readSettings(data), false);
});

test('turning Following on or off keeps the match being tracked; a match the observer opens replaces it', async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-switch-'));
    const log = path.join(root, 'console.log');
    mkdirSync(path.join(root, 'modules'));
    const opened = (id) => `Playing Broadcast (http://127.0.0.1:9/tv/${id})\n`;
    const state = (from, to) => `[HLTV Broadcast] 40310. Stream State ${from} -> ${to}, fragment 162\n`;
    const plays = state('Before Delta Frames', 'Delta Frames');
    const stops = state('Delta Frames', 'Stop');
    const server = await startServer({ port: await freePort(), data: path.join(root, 'data'), modules: path.join(root, 'modules'), input: { args: ['--demo', demo] }, extra: ['--log', log], observe: true });
    t.after(async () => { await server.stop(); rmSync(root, { recursive: true, force: true }); });
    const post = async (route, body = {}) => (await fetch(`${server.base}/api/${route}`, { method: 'POST', body: JSON.stringify(body) })).json();
    const session = async () => (await server.get('/api/state')).session?.id;
    const becomes = async (id) => { for (let i = 0; i < 80 && await session() !== id; i++) await delay(50); assert.equal(await session(), id); };
    await becomes('soultest');

    // The log ends with a match the observer already left.
    writeFileSync(log, opened('100_1') + plays + stops);
    assert.equal((await post('follow')).observer.following, true);
    await delay(300);
    assert.equal(await session(), 'soultest', 'turning it on does not jump to an old match');
    await post('stop-follow');
    assert.equal(await session(), 'soultest', 'turning it off keeps the match');

    // An old log of a game that was closed while a match played.
    writeFileSync(log, opened('100_1') + plays);
    utimesSync(log, 1000, 1000);
    await post('follow');
    await delay(300);
    assert.equal(await session(), 'soultest', 'nobody is writing to that log');
    appendFileSync(log, 'still here\n');
    await becomes('100_1');

    // The observer changes streams, and back.
    appendFileSync(log, stops + opened('200_1'));
    await becomes('200_1');
    appendFileSync(log, plays + stops + opened('300_1') + plays);
    await becomes('300_1');
    appendFileSync(log, stops + opened('200_1'));
    await becomes('200_1');

    // Off, on again: still the match on screen.
    await post('connect', { url: 'http://127.0.0.1:9/tv/400_1' });
    assert.equal((await server.get('/api/state')).observer.following, false, 'opening a match by hand pauses Following');
    await post('stop-follow');
    appendFileSync(log, stops);
    await post('follow');
    await delay(300);
    assert.equal(await session(), '400_1');
});

test('the Following preference defaults off, reads console.log only while on, and survives full server restarts', async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-follow-'));
    const data = path.join(root, 'data');
    const modules = path.join(root, 'modules');
    const log = path.join(root, 'console.log');
    mkdirSync(modules, { recursive: true });
    writeFileSync(log, 'Playing Broadcast (http://127.0.0.1:9/tv/123_456)\n');
    let server;
    t.after(async () => { await server?.stop(); rmSync(root, { recursive: true, force: true }); });

    const boot = async () => {
        server = await startServer({ port: await freePort(), data, modules, input: { args: [] }, extra: ['--log', log], observe: true });
        return server;
    };
    const post = async (route) => {
        const response = await fetch(`${server.base}/api/${route}`, { method: 'POST', body: '{}' });
        assert.equal(response.status, 200);
        return response.json();
    };
    const following = async () => (await server.get('/api/state')).observer.following;

    await boot();
    assert.equal(await following(), false, 'fresh install does not follow the observer');
    const idle = (await server.get('/api/state')).observer;
    assert.deepEqual([idle.log, idle.lastUrl], [null, null], 'console.log is not read');
    assert.equal(existsSync(path.join(data, 'settings.json')) ? readSettings(data).followConsole : undefined, undefined);

    const on = (await post('follow')).observer;
    assert.deepEqual([on.following, on.log, on.lastUrl], [true, log, 'http://127.0.0.1:9/tv/123_456']);
    const off = (await post('stop-follow')).observer;
    assert.deepEqual([off.following, off.log, off.lastUrl], [false, null, null]);
    assert.equal(readSettings(data).followConsole, false);
    await server.stop();

    await boot();
    assert.equal(await following(), false, 'Following stays off after a restart');

    // Other commands that change the input never rewrite the saved preference.
    await post('clear-match');
    assert.equal(readSettings(data).followConsole, false);

    assert.equal((await post('follow')).observer.following, true);
    assert.equal(readSettings(data).followConsole, true);
    await server.stop();

    await boot();
    assert.equal(await following(), true, 'Following stays on after a restart');
});
