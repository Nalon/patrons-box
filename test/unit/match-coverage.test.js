// Recording coverage metadata for stored broadcast/archive matches.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, test } from 'node:test';
import {
    computeMatchCoverage,
    coverageApplies,
    coverageScanCount,
    earliestRecordedClock,
    invalidateMatchCoverage,
    matchCoverage,
    resolveGaps,
} from '../../packages/server/src/match-coverage.js';
import { invalidateCaches } from '../../packages/server/src/modules/cache.js';

const roots = [];
afterEach(() => {
    invalidateMatchCoverage();
    while (roots.length) rmSync(roots.pop(), { recursive: true, force: true });
});

function scratch() {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-coverage-'));
    roots.push(root);
    return root;
}

function writeMatch(root, folder, {
    meta = {},
    index = null,
    events = null,
    fragments = null,
    lastSync = null,
} = {}) {
    const dir = path.join(root, folder);
    mkdirSync(path.join(dir, 'extract'), { recursive: true });
    writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({
        id: folder, kind: 'broadcast', state: 'ended', matchClock: 600, startedAt: 1, ...meta,
    }));
    if (index) writeFileSync(path.join(dir, 'extract', 'index.json'), JSON.stringify(index));
    if (events != null) writeFileSync(path.join(dir, 'events.jsonl'), events);
    if (fragments) {
        const fragDir = path.join(dir, 'recording', 'fragments');
        mkdirSync(fragDir, { recursive: true });
        for (const name of fragments) writeFileSync(path.join(fragDir, name), 'x');
    }
    if (lastSync) {
        mkdirSync(path.join(dir, 'recording'), { recursive: true });
        writeFileSync(path.join(dir, 'recording', 'last_sync.json'), JSON.stringify(lastSync));
    }
    return dir;
}

test('coverageApplies only for stored non-live broadcast/archive without replacedFrom', () => {
    assert.equal(coverageApplies({ kind: 'broadcast', state: 'ended' }), true);
    assert.equal(coverageApplies({ kind: 'archive', state: 'ended' }), true);
    assert.equal(coverageApplies({ kind: 'broadcast' }, { live: true }), false);
    assert.equal(coverageApplies({ kind: 'demo', state: 'finished' }), false);
    assert.equal(coverageApplies({ kind: 'broadcast', replacedFrom: 'broadcast' }), false);
});

test('late-start broadcast from fragments well after signup', () => {
    const dir = writeMatch(scratch(), 'late_1', {
        fragments: ['100_full.bin', '100_delta.bin', '101_delta.bin'],
        lastSync: { signup_fragment: 0 },
        events: '{"type":"x","clock":310}\n{"type":"y","clock":311}\n',
        index: { version: 1, status: 'complete' },
        meta: { state: 'ended', matchClock: 900 },
    });
    const coverage = computeMatchCoverage(dir, JSON.parse(readFileSync(path.join(dir, 'meta.json'), 'utf8')));
    assert.equal(coverage.partial, true);
    assert.deepEqual(coverage.reasons, ['late-start']);
    assert.equal(coverage.recordedFromClock, 310);
    assert.equal(coverage.recordedToClock, 900);
    assert.equal(coverage.gapCount, 0);
});

test('late-start ignores 0_start.bin and uses late gameplay fragments', () => {
    const dir = writeMatch(scratch(), 'late_start_bin', {
        fragments: ['0_start.bin', '100_full.bin', '100_delta.bin', '101_delta.bin'],
        lastSync: { signup_fragment: 0 },
        events: '{"type":"x","clock":5}\n',
        index: { version: 1, status: 'complete', gaps: [] },
        meta: { state: 'ended', matchClock: 900 },
    });
    const coverage = computeMatchCoverage(dir, { kind: 'broadcast', state: 'ended', matchClock: 900 });
    assert.equal(coverage.partial, true);
    assert.deepEqual(coverage.reasons, ['late-start']);
});

test('late-start from recordedFromClock when fragments are absent', () => {
    const dir = writeMatch(scratch(), 'late_clock', {
        events: '{"type":"x","clock":90}\n',
        index: { version: 1, status: 'complete' },
        meta: { state: 'ended', matchClock: 200 },
    });
    const coverage = computeMatchCoverage(dir, { kind: 'broadcast', state: 'ended', matchClock: 200 });
    assert.equal(coverage.partial, true);
    assert.ok(coverage.reasons.includes('late-start'));
    assert.equal(coverage.recordedFromClock, 90);
});

test('late-start from recordedFromClock even when fragments/ dir exists (no duplicate reason)', () => {
    for (const fromClock of [450.4, 1204.3]) {
        const dir = writeMatch(scratch(), `late_clock_with_frags_${fromClock}`, {
            fragments: ['0_start.bin', '1_full.bin', '1_delta.bin', '2_delta.bin'],
            lastSync: { signup_fragment: 0 },
            events: `{"type":"x","clock":${fromClock}}\n`,
            index: { version: 1, status: 'complete', gaps: [] },
            meta: { state: 'ended', matchClock: 2000 },
        });
        const coverage = computeMatchCoverage(
            dir,
            { kind: 'broadcast', state: 'ended', matchClock: 2000 },
            { recordedFromClock: fromClock },
        );
        assert.equal(coverage.partial, true, String(fromClock));
        assert.deepEqual(coverage.reasons, ['late-start'], String(fromClock));
        assert.equal(coverage.recordedFromClock, fromClock);
        assert.equal(coverage.reasons.filter((r) => r === 'late-start').length, 1);
    }
});

test('full broadcast with 0_start.bin, early fragments, and recordedFromClock 0 is not partial', () => {
    const dir = writeMatch(scratch(), 'clean_start_bin', {
        fragments: ['0_start.bin', '1_full.bin', '1_delta.bin', '2_delta.bin'],
        lastSync: { signup_fragment: 0 },
        events: '{"type":"x","clock":0}\n',
        index: { version: 1, status: 'complete', gaps: [] },
        meta: { state: 'ended', matchClock: 1200 },
    });
    const coverage = computeMatchCoverage(
        dir,
        { kind: 'broadcast', state: 'ended', matchClock: 1200 },
        { recordedFromClock: 0 },
    );
    assert.equal(coverage.partial, false);
    assert.deepEqual(coverage.reasons, []);
    assert.equal(coverage.recordedFromClock, 0);
});

test('gaps from extract/index.json', () => {
    const dir = writeMatch(scratch(), 'gapped_index', {
        fragments: ['1_full.bin', '1_delta.bin', '5_full.bin', '5_delta.bin'],
        index: { version: 1, status: 'complete', gaps: [{ from: 2, to: 5 }] },
        events: '{"type":"x","clock":3}\n',
        meta: { state: 'ended' },
    });
    const coverage = computeMatchCoverage(dir, { kind: 'broadcast', state: 'ended', matchClock: 100 });
    assert.equal(coverage.partial, true);
    assert.deepEqual(coverage.reasons, ['gaps']);
    assert.equal(coverage.gapCount, 1);
    assert.equal(resolveGaps(dir).fromIndex, true);
});

test('gaps fall back to archiveGaps() when extract/index.json omits gaps', () => {
    const dir = writeMatch(scratch(), 'gapped_legacy', {
        // full at 1, deltas 1 then jump to 5 with a later full — classic archive gap
        fragments: ['1_full.bin', '1_delta.bin', '5_full.bin', '5_delta.bin', '6_delta.bin'],
        index: { version: 1, status: 'complete' }, // no gaps key
        events: '{"type":"x","clock":3}\n',
        meta: { state: 'ended' },
    });
    const { gaps, fromIndex } = resolveGaps(dir);
    assert.equal(fromIndex, false);
    assert.ok(gaps.length > 0);
    const coverage = computeMatchCoverage(dir, { kind: 'broadcast', state: 'ended', matchClock: 100 });
    assert.equal(coverage.partial, true);
    assert.ok(coverage.reasons.includes('gaps'));
    assert.equal(coverage.gapCount, gaps.length);
    assert.ok(coverage.gapCount > 0);
});

test('ended-early for closed, error, stale running states, and extract partial/recording', () => {
    for (const state of ['closed', 'error', 'streaming', 'waiting', 'starting']) {
        const dir = writeMatch(scratch(), `early_${state}`, {
            fragments: ['1_full.bin', '1_delta.bin'],
            index: { version: 1, status: 'complete' },
            events: '{"type":"x","clock":1}\n',
            meta: { state },
        });
        const coverage = computeMatchCoverage(dir, { kind: 'broadcast', state, matchClock: 50 });
        assert.equal(coverage.partial, true, state);
        assert.ok(coverage.reasons.includes('ended-early'), state);
    }
    for (const status of ['partial', 'recording']) {
        const dir = writeMatch(scratch(), `extract_${status}`, {
            fragments: ['1_full.bin', '1_delta.bin'],
            index: { version: 1, status },
            events: '{"type":"x","clock":1}\n',
            meta: { state: 'ended' },
        });
        const coverage = computeMatchCoverage(dir, { kind: 'broadcast', state: 'ended', matchClock: 50 });
        assert.ok(coverage.reasons.includes('ended-early'), status);
    }
});

test('state ended alone is not ended-early', () => {
    const dir = writeMatch(scratch(), 'clean_ended', {
        fragments: ['1_full.bin', '1_delta.bin', '2_delta.bin'],
        lastSync: { signup_fragment: 0 },
        index: { version: 1, status: 'complete', gaps: [] },
        events: '{"type":"x","clock":1}\n',
        meta: { state: 'ended', matchClock: 400 },
    });
    const coverage = computeMatchCoverage(dir, { kind: 'broadcast', state: 'ended', matchClock: 400 });
    assert.equal(coverage.partial, false);
    assert.deepEqual(coverage.reasons, []);
    assert.equal(coverage.gapCount, 0);
    assert.ok(!coverage.reasons.includes('ended-early'));
});

test('full clean broadcast is partial false', () => {
    const dir = writeMatch(scratch(), 'clean', {
        fragments: ['0_start.bin', '1_full.bin', '1_delta.bin', '2_delta.bin'],
        lastSync: { signup_fragment: 0 },
        index: { version: 1, status: 'complete', gaps: [] },
        events: '{"type":"x","clock":0}\n{"type":"y","clock":3}\n',
        meta: { state: 'ended', matchClock: 1200 },
    });
    const coverage = matchCoverage(dir, { kind: 'broadcast', state: 'ended', matchClock: 1200 });
    assert.deepEqual(coverage, {
        partial: false,
        reasons: [],
        recordedFromClock: 0,
        recordedToClock: 1200,
        gapCount: 0,
    });
});

test('demo and live and replacedFrom omit coverage', () => {
    const root = scratch();
    const demo = writeMatch(root, '9-demo', { meta: { kind: 'demo', state: 'finished' }, events: '{"clock":0}\n' });
    assert.equal(computeMatchCoverage(demo, { kind: 'demo', state: 'finished' }), undefined);
    const live = writeMatch(root, 'live_1', {
        meta: { kind: 'broadcast', state: 'streaming' },
        fragments: ['50_full.bin'],
        events: '{"clock":150}\n',
    });
    assert.equal(computeMatchCoverage(live, { kind: 'broadcast', state: 'streaming' }, { live: true }), undefined);
    const upgraded = writeMatch(root, 'upgraded_1', {
        meta: { kind: 'demo', state: 'finished', replacedFrom: 'broadcast' },
        events: '{"clock":0}\n',
    });
    assert.equal(computeMatchCoverage(upgraded, { kind: 'demo', replacedFrom: 'broadcast', state: 'finished' }), undefined);
});

test('recordedFromClock head-reads events.jsonl and mtime cache skips rescans', () => {
    const dir = writeMatch(scratch(), 'cache_1', {
        fragments: ['1_full.bin', '1_delta.bin'],
        lastSync: { signup_fragment: 0 },
        index: { version: 1, status: 'complete', gaps: [] },
        events: '{"type":"pad","clock":null}\n{"type":"x","clock":4}\n{"type":"y","clock":999}\n',
        meta: { state: 'ended', matchClock: 50 },
    });
    assert.equal(earliestRecordedClock(dir), 4);
    const first = matchCoverage(dir, { kind: 'broadcast', state: 'ended', matchClock: 50 });
    assert.equal(first.recordedFromClock, 4);
    assert.equal(coverageScanCount(dir), 1);
    const second = matchCoverage(dir, { kind: 'broadcast', state: 'ended', matchClock: 50 });
    assert.equal(second.recordedFromClock, 4);
    assert.equal(coverageScanCount(dir), 1, 'unchanged mtimes must not rescan');

    const events = path.join(dir, 'events.jsonl');
    const later = new Date(Date.now() + 5_000);
    writeFileSync(events, '{"type":"x","clock":12}\n');
    utimesSync(events, later, later);
    const third = matchCoverage(dir, { kind: 'broadcast', state: 'ended', matchClock: 50 });
    assert.equal(third.recordedFromClock, 12);
    assert.equal(coverageScanCount(dir), 2);

    invalidateCaches({ dataDir: path.dirname(dir), folder: path.basename(dir) });
    assert.equal(coverageScanCount(dir), 0);
});
