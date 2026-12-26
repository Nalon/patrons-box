// Live recording against a fake CDN on localhost: what gets archived, and what happens when the CDN misbehaves.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { BroadcastFragmentType as T } from 'deadem';
import { ArchivingGateway, LiveBroadcastAgent } from '@patrons-box/core';

const MATCH = '123_456';

/** Serves `sync` and the listed fragments, each as its own name ("7/delta"). `once` overrides the next reply to a route. */
async function fakeCdn(t, { sync, fragments = [] }) {
    const cdn = {
        sync: { signup_fragment: 0, rcvage: 0, ...sync },
        fragments: new Set(['0/start', ...fragments]),
        once: new Map(),
        requests: [],
        add(from, to = from) { for (let n = from; n <= to; n++) this.fragments.add(`${n}/full`).add(`${n}/delta`); return this; },
        drop(from, to = from) { for (let n = from; n <= to; n++) { this.fragments.delete(`${n}/full`); this.fragments.delete(`${n}/delta`); } return this; },
        count(route) { return this.requests.filter((r) => r === `GET ${route}`).length; },
    };
    const server = http.createServer((req, res) => {
        const route = req.url.replace(`/tv/${MATCH}/`, '');
        cdn.requests.push(`${req.method} ${route}`);
        const override = cdn.once.get(route);
        if (override && req.method === 'GET') {
            cdn.once.delete(route);
            override(res);
        } else if (route === 'sync') res.end(JSON.stringify(cdn.sync));
        else if (cdn.fragments.has(route)) res.end(req.method === 'HEAD' ? undefined : route);
        else res.writeHead(404).end();
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const dir = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-cdn-'));
    t.after(async () => {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
        rmSync(dir, { recursive: true, force: true });
    });
    cdn.dir = dir;
    cdn.gateway = (options) => new ArchivingGateway({ scheme: 'http', base: `127.0.0.1:${server.address().port}/tv`, dir, ...options });
    return cdn;
}

/** Runs an agent and keeps what it sent to the parser and every status it reported. */
function record(t, gateway, options) {
    const run = { sent: [], statuses: [], ended: false };
    const agent = new LiveBroadcastAgent(gateway, MATCH, { pollMs: 5, onStatus: (s) => { delete s.id; run.statuses.push(s); }, ...options });
    agent.subscribe((chunk) => { if (chunk) run.sent.push(Buffer.from(chunk).toString()); else run.ended = true; });
    t.after(() => agent.stop());
    agent.start();
    run.states = (state) => run.statuses.filter((s) => s.state === state);
    run.gaps = () => run.states('gap').map(({ from, to }) => [from, to]);
    return run;
}

async function until(what, check) {
    for (const end = Date.now() + 5000; Date.now() < end; await delay(2)) if (check()) return;
    assert.fail(`timed out waiting for: ${what}`);
}

const deltas = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => `${from + i}/delta`);

/** Starts a reply and never finishes it. */
const hang = (res) => { res.writeHead(200, { 'content-length': 100 }); res.write('part'); };

test('an interrupted download leaves nothing in the archive, and the next one succeeds', async (t) => {
    const cdn = await fakeCdn(t, { fragments: ['5/delta'] });
    const gateway = cdn.gateway();
    cdn.once.set('5/delta', (res) => { hang(res); setImmediate(() => res.destroy()); });

    await assert.rejects(gateway.getFragment(MATCH, T.DELTA, 5));
    assert.deepEqual(readdirSync(cdn.dir), []);

    assert.equal(Buffer.from(await gateway.getFragment(MATCH, T.DELTA, 5)).toString(), '5/delta');
    assert.deepEqual(readdirSync(cdn.dir), ['5_delta.bin']);
    assert.equal(readFileSync(path.join(cdn.dir, '5_delta.bin'), 'utf8'), '5/delta');

    await gateway.getFragment(MATCH, T.DELTA, 5);
    assert.equal(cdn.count('5/delta'), 2, 'an archived fragment is not downloaded again');
});

test('a write cut off halfway never looks like an archived fragment', { skip: process.platform === 'win32' && 'needs ulimit' }, async (t) => {
    const cdn = await fakeCdn(t, { fragments: ['5/delta'] });
    const whole = Buffer.alloc(64 * 1024, 7);
    const reply = (res) => res.end(whole);
    cdn.once.set('5/delta', reply);
    // A process that may write no file over 8 KB: its write stops partway, as in a crash or on a full disk.
    const script = `
        import { BroadcastFragmentType as T } from 'deadem';
        import { ArchivingGateway } from '@patrons-box/core';
        const gateway = new ArchivingGateway(${JSON.stringify({ scheme: 'http', base: cdn.gateway().base, dir: cdn.dir })});
        await gateway.getFragment('${MATCH}', T.DELTA, 5);`;
    const child = spawn('bash', ['-c', 'ulimit -f 8; exec "$0" --input-type=module -e "$1"', process.execPath, script], { stdio: 'ignore' });
    const [code] = await once(child, 'exit');
    assert.notEqual(code, 0);
    assert.equal(cdn.count('5/delta'), 1, 'the download itself succeeded');
    assert.equal(existsSync(path.join(cdn.dir, '5_delta.bin')), false);

    cdn.once.set('5/delta', reply);
    assert.deepEqual(Buffer.from(await cdn.gateway().getFragment(MATCH, T.DELTA, 5)), whole);
    assert.deepEqual(readFileSync(path.join(cdn.dir, '5_delta.bin')), whole);
});

test('a fragment that cannot be saved leaves no temporary file', async (t) => {
    const cdn = await fakeCdn(t, { fragments: ['5/delta'] });
    const target = path.join(cdn.dir, '5_delta.bin');
    cdn.once.set('5/delta', (res) => { mkdirSync(path.join(target, 'in-the-way'), { recursive: true }); res.end('5/delta'); });
    await assert.rejects(cdn.gateway().getFragment(MATCH, T.DELTA, 5));
    assert.deepEqual(readdirSync(cdn.dir), ['5_delta.bin']);
});

test('a temporary file left by a crash is not taken for a fragment', async (t) => {
    const cdn = await fakeCdn(t, { fragments: ['5/delta'] });
    writeFileSync(path.join(cdn.dir, '5_delta.bin.1234.tmp'), 'half');
    const gateway = cdn.gateway();
    assert.deepEqual(gateway.cached(T.DELTA), []);
    assert.equal(Buffer.from(await gateway.getFragment(MATCH, T.DELTA, 5)).toString(), '5/delta');
});

test('requests the CDN never finishes answering are given up after the timeout', async (t) => {
    const cdn = await fakeCdn(t, { sync: { fragment: 5 }, fragments: ['5/delta'] });
    const gateway = cdn.gateway({ timeoutMs: 60 });
    const started = Date.now();
    cdn.once.set('5/delta', () => {});
    await assert.rejects(gateway.getFragment(MATCH, T.DELTA, 5), /no answer from the CDN within 0\.06 s for 5\/delta/);
    cdn.once.set('5/delta', hang);
    await assert.rejects(gateway.getFragment(MATCH, T.DELTA, 5), /no answer from the CDN/);
    cdn.once.set('sync', hang);
    await assert.rejects(gateway.getSync(MATCH), /no answer from the CDN within 0\.06 s for sync/);
    assert.ok(Date.now() - started < 3000);
    assert.deepEqual(readdirSync(cdn.dir), []);

    assert.equal((await gateway.getSync(MATCH)).fragment, 5);
    assert.equal(Buffer.from(await gateway.getFragment(MATCH, T.DELTA, 5)).toString(), '5/delta');
});

test('recording carries on after hung requests, without losing a fragment', async (t) => {
    const cdn = await fakeCdn(t, { sync: { fragment: 6 } });
    cdn.add(1, 6);
    for (const route of ['sync', '0/start', '2/full', '4/delta']) cdn.once.set(route, hang);
    const run = record(t, cdn.gateway({ timeoutMs: 60 }));
    await until('all fragments', () => run.sent.includes('6/delta'));
    assert.deepEqual(run.sent, ['0/start', '2/full', ...deltas(2, 6)]);
    assert.deepEqual(run.states('waiting').map((s) => s.reason.split(' for ')[1]), ['sync', '0/start', '2/full', '4/delta']);
    assert.equal(run.statuses.at(-1).state, 'streaming');
    assert.deepEqual(run.gaps(), []);
});

test('once stopped, the agent ends without waiting for a request, and archives nothing more', async (t) => {
    const cdn = await fakeCdn(t, { sync: { fragment: 6 } });
    cdn.add(1, 6);
    let asked = false;
    cdn.once.set('4/delta', () => { asked = true; });
    const gateway = cdn.gateway();
    const agent = new LiveBroadcastAgent(gateway, MATCH, { pollMs: 5 });
    agent.subscribe(() => {});
    agent.start();
    await until('the hung request', () => asked);
    agent.pause(); // as the parser does when it can't keep up
    const started = Date.now();
    agent.stop();
    await agent.done;
    assert.ok(Date.now() - started < 1000);
    assert.ok(!existsSync(gateway.file(T.DELTA, 4)));
});

test('a missing fragment at the live edge: asks for sync again, reports waiting, resumes when it arrives', async (t) => {
    const cdn = await fakeCdn(t, { sync: { fragment: 6 } });
    cdn.add(1, 5);
    const run = record(t, cdn.gateway());
    await until('waiting', () => run.states('waiting').length);
    const syncs = cdn.count('sync');
    await until('more syncs', () => cdn.count('sync') > syncs + 2);
    assert.deepEqual(run.statuses.at(-1), { state: 'waiting', reason: 'HTTP 404 for 6/delta', fragment: 6, liveFragment: 6 });
    assert.equal(run.states('waiting').length, 1, 'an unchanged status is not repeated on every retry');

    cdn.add(6);
    await until('streaming again', () => run.statuses.at(-1).state === 'streaming');
    assert.deepEqual(run.sent, ['0/start', '2/full', ...deltas(2, 6)]);
    assert.deepEqual(run.gaps(), []);
});

test('a fragment that never arrives is skipped once the CDN has moved past it, and only that one', async (t) => {
    const cdn = await fakeCdn(t, { sync: { fragment: 6 } });
    cdn.add(1, 5);
    const run = record(t, cdn.gateway());
    await until('waiting', () => run.states('waiting').length);
    cdn.add(7, 8).sync.fragment = 8;
    const syncs = cdn.count('sync');
    await until('more syncs', () => cdn.count('sync') > syncs + 2);
    assert.deepEqual(run.gaps(), [], 'two fragments on, it may still be on its way');

    cdn.add(9).sync.fragment = 9;
    await until('the live edge', () => run.sent.includes('9/delta'));
    assert.deepEqual(run.gaps(), [[6, 7]]);
    assert.deepEqual(run.sent, ['0/start', '2/full', ...deltas(2, 5), '7/full', ...deltas(7, 9)]);
    assert.equal(run.statuses.at(-1).state, 'streaming');
});

test('a server error is retried, not skipped', async (t) => {
    const cdn = await fakeCdn(t, { sync: { fragment: 9 } });
    cdn.add(1, 9);
    let left = 4;
    const fail = (res) => { if (--left) cdn.once.set('6/delta', fail); res.writeHead(503).end(); };
    cdn.once.set('6/delta', fail);
    const run = record(t, cdn.gateway());
    await until('the live edge', () => run.sent.includes('9/delta'));
    assert.deepEqual(run.sent, ['0/start', '5/full', ...deltas(5, 9)]);
    assert.equal(run.states('waiting')[0].reason, 'HTTP 503 for 6/delta');
    assert.deepEqual(run.gaps(), []);
});

test('expired fragments: skips to the oldest left, and again if that one expires too', async (t) => {
    const cdn = await fakeCdn(t, { sync: { fragment: 100 } });
    cdn.add(1, 100);
    // By the time fragment 3 is asked for, the CDN has deleted up to 40; when 44 is, up to 50.
    cdn.once.set('3/delta', (res) => { cdn.drop(1, 40); res.writeHead(404).end(); });
    cdn.once.set('44/full', (res) => { cdn.drop(41, 50); res.writeHead(404).end(); });
    const run = record(t, cdn.gateway(), { backfill: true });
    await until('the live edge', () => run.sent.includes('100/delta'));
    assert.deepEqual(run.gaps(), [[3, 44], [44, 54]]);
    assert.deepEqual(run.sent, ['0/start', '1/full', '1/delta', '2/delta', '54/full', ...deltas(54, 100)]);
    assert.deepEqual(run.states('error'), []);
});

test('resuming a gapped archive replays every archived part, then goes on from the CDN', async (t) => {
    const cdn = await fakeCdn(t, { sync: { fragment: 60 } });
    cdn.add(30, 60);
    for (const name of ['0_start', '1_full', '1_delta', '2_delta', '6_full', '6_delta', '7_delta']) {
        writeFileSync(path.join(cdn.dir, `${name}.bin`), name.replace('_', '/'));
    }
    const run = record(t, cdn.gateway(), { backfill: true });
    await until('the live edge', () => run.sent.includes('60/delta'));
    assert.deepEqual(run.gaps(), [[3, 6], [8, 33]]);
    assert.deepEqual(run.sent, ['0/start', '1/full', '1/delta', '2/delta', '6/full', '6/delta', '7/delta', '33/full', ...deltas(33, 60)]);
    assert.ok(existsSync(path.join(cdn.dir, '33_full.bin')));
});

test('a CDN that stops advancing is reported as waiting, then as the end of the match', async (t) => {
    const cdn = await fakeCdn(t, { sync: { fragment: 5 } });
    cdn.add(1, 5);
    t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
    const run = record(t, cdn.gateway());
    const poll = async (check) => { for (let i = 0; i < 1000 && !check(); i++) await delay(2); assert.ok(check()); };
    await poll(() => run.sent.includes('5/delta') && cdn.count('sync') > 3);
    assert.equal(run.statuses.at(-1).state, 'streaming');

    t.mock.timers.tick(11_000);
    await poll(() => run.statuses.at(-1).state === 'waiting');
    assert.equal(run.statuses.at(-1).reason, 'no new fragments on the CDN');

    cdn.sync.rcvage = 50;
    t.mock.timers.tick(40_000);
    await poll(() => run.ended);
    assert.deepEqual(run.statuses.at(-1), { state: 'ended', fragment: 5, rcvage: 50 });
});

test('after an outage, fragments still on the CDN are read before the match counts as over', async (t) => {
    const cdn = await fakeCdn(t, { sync: { fragment: 5 } });
    cdn.add(1, 5);
    t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
    const run = record(t, cdn.gateway());
    const poll = async (check) => { for (let i = 0; i < 1000 && !check(); i++) await delay(2); assert.ok(check()); };
    await poll(() => run.sent.includes('5/delta'));
    // Everything after fragment 5 came while the connection was down, and the match ended meanwhile.
    cdn.add(6, 12);
    Object.assign(cdn.sync, { fragment: 12, rcvage: 50 });
    t.mock.timers.tick(60_000);
    await poll(() => run.sent.includes('12/delta'));
    t.mock.timers.tick(60_000);
    await poll(() => run.ended);
    assert.deepEqual(run.sent.slice(-8), deltas(5, 12));
    assert.equal(run.statuses.at(-1).state, 'ended');
});
