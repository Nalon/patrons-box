// Reading a recorded broadcast with missing fragments: what is replayed, and what extract/index.json says about it.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { zstdDecompressSync } from 'node:zlib';
import { ArchivingGateway, archiveGaps, extractRecording, LiveBroadcastAgent, reextractMatch, StandardStore, writeJson } from '@patrons-box/core';
import { writeBroadcastArchive } from '../fixtures/broadcast-archive.mjs';

const soultest = fileURLToPath(new URL('../fixtures/soultest.dem', import.meta.url));

function scratch(t) {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-gaps-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

/** An archive whose fragments hold only their own names ("7/delta"). */
function namedArchive(t, names) {
    const dir = scratch(t);
    for (const name of names) writeFileSync(path.join(dir, `${name.replace('/', '_')}.bin`), name);
    return dir;
}

/** Replays an archive through the agent alone: what the parser would get, and the statuses along the way. */
function replay(dir) {
    return new Promise((resolve) => {
        const sent = [], statuses = [];
        const agent = new LiveBroadcastAgent(new ArchivingGateway({ scheme: 'http', base: 'offline', dir, offline: true }), '123_456', { onStatus: (s) => statuses.push(s) });
        agent.subscribe((chunk) => {
            if (chunk) sent.push(Buffer.from(chunk).toString());
            else resolve({ sent, statuses, gaps: statuses.filter((s) => s.state === 'gap').map(({ from, to }) => ({ from, to })) });
        });
        agent.start();
    });
}

const readIndex = (match) => JSON.parse(readFileSync(path.join(match, 'extract', 'index.json'), 'utf8'));
const read = (match, item) => zstdDecompressSync(readFileSync(path.join(match, 'extract', 'standard', `${item}.jsonl.zst`)))
    .toString('utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));

test('an archive without gaps replays from start to end', async (t) => {
    const names = ['0/start', '1/full', '1/delta', '2/delta', '3/delta'];
    const dir = namedArchive(t, names);
    const { sent, gaps, statuses } = await replay(dir);
    assert.deepEqual(sent, names);
    assert.deepEqual(gaps, []);
    assert.deepEqual(archiveGaps(dir), []);
    assert.equal(statuses.at(-1).state, 'streaming');
});

test('every part of a gapped archive is replayed, each from its keyframe', async (t) => {
    const names = ['0/start', '1/full', '1/delta', '2/delta', '5/full', '5/delta', '6/delta', '9/full', '9/delta'];
    const dir = namedArchive(t, names);
    const { sent, gaps, statuses } = await replay(dir);
    assert.deepEqual(sent, names);
    assert.deepEqual(gaps, [{ from: 3, to: 5 }, { from: 7, to: 9 }]);
    assert.deepEqual(archiveGaps(dir), gaps);
    assert.equal(statuses.at(-1).state, 'streaming', 'the gap status does not stick');
});

test('deltas after a gap are left out until the next keyframe', async (t) => {
    const dir = namedArchive(t, ['0/start', '1/full', '1/delta', '4/delta', '5/full', '5/delta', '8/delta']);
    const { sent, gaps } = await replay(dir);
    assert.deepEqual(sent, ['0/start', '1/full', '1/delta', '5/full', '5/delta']);
    assert.deepEqual(gaps, [{ from: 2, to: 5 }, { from: 6, to: null }], 'null: nothing after it can be read');
    assert.deepEqual(archiveGaps(dir), gaps);
});

test('keyframes without their own delta are replayed too', async (t) => {
    const names = ['0/start', '1/full', '1/delta', '3/full', '5/full', '5/delta', '7/full'];
    const dir = namedArchive(t, names);
    const { sent, gaps } = await replay(dir);
    assert.deepEqual(sent, names.slice(0, -1), 'the archive ends with its last delta');
    assert.deepEqual(gaps, [{ from: 2, to: 3 }, { from: 3, to: 5 }]);
    assert.deepEqual(archiveGaps(dir), gaps);
});

test('a gapped recording is extracted on both sides of the gap, and the index lists the gap', async (t) => {
    const root = scratch(t);
    const [whole, gapped] = ['whole', 'gapped'].map((name) => path.join(root, name));
    writeBroadcastArchive(soultest, whole);
    writeBroadcastArchive(soultest, gapped, { gap: { from: 10, to: 20 } });
    const items = ['positions', 'soul_bags'];
    for (const match of [whole, gapped]) await extractRecording({ kind: 'archive', input: match }, match, { items });

    assert.equal(readIndex(whole).status, 'complete');
    assert.deepEqual(readIndex(whole).gaps, [], 'known to have none');
    assert.equal(readIndex(gapped).status, 'complete');
    assert.deepEqual(readIndex(gapped).gaps, [{ from: 10, to: 20 }]);

    // Nothing but the missing 30 seconds differs: the same positions before and after it, none during it.
    const ticks = (match) => read(match, 'positions').map((row) => row.tick);
    const kept = new Set(ticks(gapped));
    const lost = [...new Set(ticks(whole))].filter((tick) => !kept.has(tick));
    assert.ok(lost.length > 0);
    const [from, to] = [Math.min(...lost), Math.max(...lost)];
    assert.ok(to - from <= 30 * 64, `${(to - from) / 64} s lost`);
    assert.ok(ticks(gapped).some((tick) => tick < from), 'data before the gap');
    assert.ok(ticks(gapped).some((tick) => tick > to), 'data after the gap');
    // The bag is dropped and stolen long after the gap.
    assert.deepEqual(read(gapped, 'soul_bags').map((row) => [row.type, row.amount]), [['bag_drop', 126], ['bag_claim', 126]]);
    assert.deepEqual(read(gapped, 'soul_bags'), read(whole, 'soul_bags'));
});

test('re-extracting a gapped recording keeps the gap in the index', async (t) => {
    const root = scratch(t);
    const match = path.join(root, '123_456');
    writeBroadcastArchive(soultest, match, { gap: { from: 10, to: 20 } });
    writeJson(path.join(match, 'meta.json'), { id: '123_456' });
    for (const useWorker of [false, true]) {
        const { index } = await reextractMatch(root, '123_456', { items: ['soul_bags'], force: true, useWorker });
        assert.deepEqual(index.gaps, [{ from: 10, to: 20 }], `useWorker: ${useWorker}`);
        assert.equal(read(match, 'soul_bags').length, 2);
    }
});

test('a broadcast session records the gaps of its own archive', async (t) => {
    const match = scratch(t);
    const fragments = path.join(match, 'recording', 'fragments');
    mkdirSync(fragments, { recursive: true });
    for (const name of ['0_start', '1_full', '1_delta', '4_full', '4_delta']) writeFileSync(path.join(fragments, `${name}.bin`), '');
    await new StandardStore(match).finish('complete', { input: 'cdn' });
    assert.deepEqual(readIndex(match).gaps, [{ from: 2, to: 4 }]);
});

test('replays have no gaps entry', async (t) => {
    const match = scratch(t);
    await extractRecording({ kind: 'demo', input: soultest }, match, { items: ['soul_bags'] });
    assert.equal(readIndex(match).status, 'complete');
    assert.equal('gaps' in readIndex(match), false);
    assert.equal(read(match, 'soul_bags').length, 2);
});

test('an archive that cannot be read fails instead of passing as an empty match', async (t) => {
    const root = scratch(t);
    const noStart = path.join(root, 'no-start');
    writeBroadcastArchive(soultest, noStart);
    rmSync(path.join(noStart, 'recording', 'fragments', '0_start.bin'));
    await assert.rejects(extractRecording({ kind: 'archive', input: noStart }, noStart, { items: ['soul_bags'] }), /not in archive: 0\/start/);
    assert.equal(readIndex(noStart).status, 'failed');

    const unreadable = path.join(root, 'unreadable');
    writeBroadcastArchive(soultest, unreadable);
    const delta = path.join(unreadable, 'recording', 'fragments', '10_delta.bin');
    rmSync(delta);
    mkdirSync(delta);
    await assert.rejects(extractRecording({ kind: 'archive', input: unreadable }, unreadable, { items: ['soul_bags'] }), /EISDIR/);
});
