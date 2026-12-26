import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
    extractRecording, extractReplayInWorker, findMissingStandardItems, getExtractedStandardItems,
    makeMatchLayout, reextractMatch, retainReplay, StandardStore, updateMatchAnnotations, writeJson,
} from '@patrons-box/core';

const soultest = fileURLToPath(new URL('../fixtures/soultest.dem', import.meta.url));

test('StandardStore writes only selected streams and records standardItems', async (t) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-selective-store-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const store = new StandardStore(dir, { items: ['match', 'players', 'kills'] });
    store.write('match', { type: 'match_state', tick: 1 });
    store.write('players', { type: 'player', tick: 1, player: 1 });
    store.write('kills', { type: 'kill', tick: 2, killer: 1, victim: 2 });
    store.write('damage', { type: 'damage', tick: 3 }); // dropped
    await store.finish('complete', { input: 'replay', matchId: 'selective' });

    const index = JSON.parse(readFileSync(path.join(dir, 'extract', 'index.json'), 'utf8'));
    assert.deepEqual(index.standardItems, ['match', 'players', 'kills']);
    assert.deepEqual(Object.keys(index.items).sort(), ['kills', 'match', 'players']);
    assert.equal(existsSync(path.join(dir, 'extract', 'standard', 'damage.jsonl.zst')), false);
    assert.equal(existsSync(path.join(dir, 'extract', 'standard', 'kills.jsonl.zst')), true);
});

test('extractRecording selective vs all on soultest fixture', async (t) => {
    const data = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-selective-ext-'));
    t.after(() => rmSync(data, { recursive: true, force: true }));

    const selectiveDir = path.join(data, 'selective-demo');
    makeMatchLayout(selectiveDir);
    retainReplay(selectiveDir, data, 'selective', soultest);
    const selective = await extractRecording(
        { kind: 'demo', input: path.join(selectiveDir, 'recording', path.basename(soultest)) },
        selectiveDir,
        { items: ['kills'] },
    );
    assert.equal(selective.ok, true);
    assert.deepEqual(selective.items, ['match', 'players', 'kills']);
    assert.deepEqual(getExtractedStandardItems(selectiveDir), ['match', 'players', 'kills']);
    assert.deepEqual(findMissingStandardItems(selectiveDir, ['damage', 'kills']), ['damage']);
    const selectiveFiles = readdirSync(path.join(selectiveDir, 'extract', 'standard'));
    assert.deepEqual(selectiveFiles.sort(), ['kills.jsonl.zst', 'match.jsonl.zst', 'players.jsonl.zst']);

    const allDir = path.join(data, 'all-demo');
    makeMatchLayout(allDir);
    retainReplay(allDir, data, 'all', soultest);
    const all = await extractRecording(
        { kind: 'demo', input: path.join(allDir, 'recording', path.basename(soultest)) },
        allDir,
        { all: true },
    );
    assert.ok(all.items.length >= 10);
    assert.equal(all.index.status, 'complete');
    assert.ok(all.index.standardItems.includes('damage'));
    assert.ok((all.index.items.kills?.records ?? 0) >= 1);
});

test('reextractMatch stages, swaps atomically, and preserves annotations', async (t) => {
    const data = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-reextract-'));
    t.after(() => rmSync(data, { recursive: true, force: true }));

    const matchDir = path.join(data, 'soultest-demo');
    makeMatchLayout(matchDir);
    retainReplay(matchDir, data, 'soultest', soultest);
    await extractRecording(
        { kind: 'demo', input: findDemo(matchDir) },
        matchDir,
        { items: ['kills'] },
    );

    writeJson(path.join(matchDir, 'meta.json'), {
        id: 'soultest',
        kind: 'demo',
        startedAt: 1_700_000_000_000,
        input: 'original-path',
        tags: ['scrim', 'week-1'],
        series: 'Spring Invitational',
        opponent: 'Team Example',
        notes: 'Keep these notes',
        teamNames: { 2: 'Us', 3: 'Them' },
        players: 12,
    });

    const beforeIndex = readFileSync(path.join(matchDir, 'extract', 'index.json'), 'utf8');
    const result = await reextractMatch(data, 'soultest-demo', {
        items: ['kills', 'damage'],
        force: true,
    });
    assert.equal(result.ok, true);
    assert.equal(result.skipped, false);
    assert.ok(result.items.includes('damage'));

    const meta = JSON.parse(readFileSync(path.join(matchDir, 'meta.json'), 'utf8'));
    assert.equal(meta.startedAt, 1_700_000_000_000);
    assert.equal(meta.input, 'original-path');
    assert.deepEqual(meta.tags, ['scrim', 'week-1']);
    assert.equal(meta.series, 'Spring Invitational');
    assert.equal(meta.opponent, 'Team Example');
    assert.equal(meta.notes, 'Keep these notes');
    assert.ok(meta.reextractedAt);

    const afterIndex = JSON.parse(readFileSync(path.join(matchDir, 'extract', 'index.json'), 'utf8'));
    assert.notEqual(JSON.stringify(afterIndex), beforeIndex);
    assert.ok(afterIndex.standardItems.includes('damage'));
    assert.equal(existsSync(path.join(matchDir, 'extract', 'standard', 'damage.jsonl.zst')), true);
});

test('reextractMatch keeps what is saved to meta.json while it runs', async (t) => {
    const data = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-reextract-meta-'));
    t.after(() => rmSync(data, { recursive: true, force: true }));

    const matchDir = path.join(data, 'soultest-demo');
    const metaFile = path.join(matchDir, 'meta.json');
    makeMatchLayout(matchDir);
    retainReplay(matchDir, data, 'soultest', soultest);
    writeJson(metaFile, { id: 'soultest', kind: 'demo', startedAt: 42, tags: ['old'], notes: 'Before', teamNames: { 2: 'Us', 3: 'Them' } });

    const during = { tags: ['scrim', 'finals'], series: 'Week 3', opponent: 'Archons', notes: 'During' };
    let saved = 0;
    const result = await reextractMatch(data, 'soultest-demo', {
        items: ['kills'], force: true, useWorker: true,
        onProgress: ({ stage }) => {
            if (stage !== 'reextract-start') return;
            saved++;
            updateMatchAnnotations(matchDir, during);
            writeJson(metaFile, { ...JSON.parse(readFileSync(metaFile, 'utf8')), teamNames: { 2: 'Alpha', 3: 'Beta' } });
        },
    });
    assert.equal(saved, 1);

    const meta = JSON.parse(readFileSync(metaFile, 'utf8'));
    for (const [key, value] of Object.entries(during)) assert.deepEqual(meta[key], value, key);
    assert.deepEqual(meta.teamNames, { 2: 'Alpha', 3: 'Beta' });
    assert.equal(meta.startedAt, 42);
    assert.ok(meta.reextractedAt);
    assert.deepEqual(result.meta, meta);
});

test('reextractMatch failure cleanup leaves prior extract intact', async (t) => {
    const data = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-reextract-fail-'));
    t.after(() => rmSync(data, { recursive: true, force: true }));

    const matchDir = path.join(data, 'soultest-demo');
    makeMatchLayout(matchDir);
    retainReplay(matchDir, data, 'soultest', soultest);
    await extractRecording({ kind: 'demo', input: findDemo(matchDir) }, matchDir, { items: ['kills'] });
    const before = readFileSync(path.join(matchDir, 'extract', 'index.json'), 'utf8');
    writeJson(path.join(matchDir, 'meta.json'), {
        id: 'soultest', tags: ['keep'], series: 'S', opponent: 'O', notes: 'N', startedAt: 42,
    });

    rmSync(path.join(matchDir, 'recording'), { recursive: true, force: true });
    await assert.rejects(
        () => reextractMatch(data, 'soultest-demo', { force: true, items: ['damage'] }),
        /No recording retained/,
    );

    assert.equal(readFileSync(path.join(matchDir, 'extract', 'index.json'), 'utf8'), before);
    assert.equal(existsSync(path.join(matchDir, 'extract', 'standard', 'kills.jsonl.zst')), true);
    const meta = JSON.parse(readFileSync(path.join(matchDir, 'meta.json'), 'utf8'));
    assert.deepEqual(meta.tags, ['keep']);
    assert.equal(meta.notes, 'N');
});

test('worker_threads extraction matches in-process output', async (t) => {
    const data = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-worker-ext-'));
    t.after(() => rmSync(data, { recursive: true, force: true }));

    const inDir = path.join(data, 'in-process');
    const workerDir = path.join(data, 'worker');
    for (const dir of [inDir, workerDir]) {
        makeMatchLayout(dir);
        retainReplay(dir, data, path.basename(dir), soultest);
    }

    const items = ['match', 'players', 'kills'];
    let eventLoopBeats = 0;
    const beat = setInterval(() => { eventLoopBeats += 1; }, 10);

    const [inProcess, worker] = await Promise.all([
        extractRecording({ kind: 'demo', input: findDemo(inDir) }, inDir, { items }),
        extractReplayInWorker({ kind: 'demo', input: findDemo(workerDir) }, workerDir, { items }),
    ]);
    clearInterval(beat);

    assert.equal(inProcess.index.status, 'complete');
    assert.equal(worker.index.status, 'complete');
    assert.deepEqual(inProcess.items, worker.items);
    assert.equal(inProcess.index.items.kills.records, worker.index.items.kills.records);
    assert.ok(eventLoopBeats > 0, 'event loop should keep ticking while the worker parses');
});

function findDemo(matchDir) {
    const recording = path.join(matchDir, 'recording');
    const demo = readdirSync(recording).find((name) => name.endsWith('.dem') || name.endsWith('.dem.compressed'));
    assert.ok(demo, 'retained demo');
    return path.join(recording, demo);
}
