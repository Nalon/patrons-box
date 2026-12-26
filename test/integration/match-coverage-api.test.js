// coverage on stored match list / detail APIs (scratch --data, port 0).
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startServer } from '../../packages/cli/lib/inputs.mjs';

const modules = fileURLToPath(new URL('../../modules', import.meta.url));

let root;
let data;
let server;

before(async () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-coverage-api-'));
    data = path.join(root, 'data');
    mkdirSync(path.join(data, '_replays'), { recursive: true });

    writeBroadcast(data, 'late_start', {
        meta: { id: 'late_start', kind: 'broadcast', state: 'ended', matchClock: 800, startedAt: 10 },
        index: { version: 1, status: 'complete', gaps: [] },
        fragments: ['100_full.bin', '100_delta.bin', '101_delta.bin'],
        lastSync: { signup_fragment: 0 },
        events: '{"type":"x","clock":300}\n',
    });
    writeBroadcast(data, 'gapped', {
        meta: { id: 'gapped', kind: 'broadcast', state: 'ended', matchClock: 500, startedAt: 9 },
        index: { version: 1, status: 'complete', gaps: [{ from: 2, to: 5 }] },
        fragments: ['1_full.bin', '1_delta.bin', '5_full.bin', '5_delta.bin'],
        events: '{"type":"x","clock":3}\n',
    });
    writeBroadcast(data, 'closed_early', {
        meta: { id: 'closed_early', kind: 'broadcast', state: 'closed', matchClock: 120, startedAt: 8 },
        index: { version: 1, status: 'partial' },
        fragments: ['1_full.bin', '1_delta.bin'],
        lastSync: { signup_fragment: 0 },
        events: '{"type":"x","clock":2}\n',
    });
    writeBroadcast(data, 'clean', {
        meta: { id: 'clean', kind: 'broadcast', state: 'ended', matchClock: 900, startedAt: 7 },
        index: { version: 1, status: 'complete', gaps: [] },
        fragments: ['1_full.bin', '1_delta.bin', '2_delta.bin'],
        lastSync: { signup_fragment: 0 },
        events: '{"type":"x","clock":1}\n',
    });
    writeBroadcast(data, 'upgraded', {
        meta: {
            id: 'upgraded', kind: 'demo', state: 'finished', matchClock: 900, startedAt: 6,
            replacedFrom: 'broadcast', replacedAt: new Date().toISOString(),
        },
        index: { version: 1, status: 'complete' },
        events: '{"type":"x","clock":0}\n',
    });
    writeFileSync(path.join(data, '_replays', '42.dem.compressed'), 'demo');

    server = await startServer({ data, modules, input: { args: [] } });
});

after(async () => {
    await server?.stop();
    rmSync(root, { recursive: true, force: true });
});

function writeBroadcast(dataDir, folder, { meta, index, fragments, lastSync, events }) {
    const dir = path.join(dataDir, folder);
    mkdirSync(path.join(dir, 'extract'), { recursive: true });
    writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta));
    writeFileSync(path.join(dir, 'extract', 'index.json'), JSON.stringify(index));
    if (events) writeFileSync(path.join(dir, 'events.jsonl'), events);
    if (fragments) {
        const frag = path.join(dir, 'recording', 'fragments');
        mkdirSync(frag, { recursive: true });
        for (const name of fragments) writeFileSync(path.join(frag, name), 'x');
    }
    if (lastSync) {
        mkdirSync(path.join(dir, 'recording'), { recursive: true });
        writeFileSync(path.join(dir, 'recording', 'last_sync.json'), JSON.stringify(lastSync));
    }
}

async function get(route) {
    const response = await fetch(`${server.base}${route}`);
    return { status: response.status, body: await response.json() };
}

test('GET /api/matches includes coverage on broadcast rows and omits it for demos / upgraded', async () => {
    const { status, body } = await get('/api/matches');
    assert.equal(status, 200);
    const byFolder = Object.fromEntries(body.matches.map((row) => [row.folder, row]));

    assert.equal(byFolder.late_start.coverage.partial, true);
    assert.ok(byFolder.late_start.coverage.reasons.includes('late-start'));
    assert.equal(byFolder.gapped.coverage.partial, true);
    assert.ok(byFolder.gapped.coverage.reasons.includes('gaps'));
    assert.ok(byFolder.gapped.coverage.gapCount > 0);
    assert.ok(byFolder.closed_early.coverage.reasons.includes('ended-early'));
    assert.deepEqual(byFolder.clean.coverage.reasons, []);
    assert.equal(byFolder.clean.coverage.partial, false);
    assert.equal(byFolder.upgraded.coverage, undefined);
    assert.equal(byFolder['42-demo']?.kind, 'demo');
    assert.equal(byFolder['42-demo'].coverage, undefined);
    assert.ok(body.importQueue);
});

test('GET /api/matches/:folder includes coverage', async () => {
    const { status, body } = await get('/api/matches/late_start');
    assert.equal(status, 200);
    assert.equal(body.coverage.partial, true);
    assert.ok(body.coverage.reasons.includes('late-start'));
    assert.equal(body.coverage.recordedFromClock, 300);
    assert.equal(body.coverage.recordedToClock, 800);

    const clean = await get('/api/matches/clean');
    assert.equal(clean.body.coverage.partial, false);
    assert.deepEqual(clean.body.coverage.reasons, []);

    const upgraded = await get('/api/matches/upgraded');
    assert.equal(upgraded.body.coverage, undefined);
});

test('GET /api/matches/import-queue is available alongside coverage matches', async () => {
    const { status, body } = await get('/api/matches/import-queue');
    assert.equal(status, 200);
    assert.ok(Array.isArray(body.queue));
});
