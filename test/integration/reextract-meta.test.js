import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeReextractMeta } from '../../packages/cli/lib/reextract-meta.mjs';

test('reextract meta keeps original provenance and refreshes only core fields', () => {
    const oldMeta = {
        id: '123_456',
        kind: 'broadcast',
        startedAt: 1_000,
        closedAt: 2_000,
        input: 'cdn',
        teams: { 2: { net: 10 }, 3: { net: -10 } },
        trackingFrom: 90,
        matchClock: 100,
        teamNames: { 2: 'Old Amber', 3: 'Old Sapphire' },
        players: 12,
        state: 'closed',
    };
    const sessionMeta = {
        id: 'work-copy',
        kind: 'demo',
        startedAt: 9_999,
        input: 'replay',
        matchClock: 1325,
        gameStart: 50,
        clockAnchors: [{ tick: 1, seconds: 0 }],
        teamNames: { 2: 'Hidden King', 3: 'Archmother' },
        players: 12,
        state: 'finished',
    };
    const merged = mergeReextractMeta(oldMeta, sessionMeta, { now: Date.UTC(2026, 0, 2) });
    assert.equal(merged.id, '123_456');
    assert.equal(merged.kind, 'broadcast');
    assert.equal(merged.startedAt, 1_000);
    assert.equal(merged.closedAt, 2_000);
    assert.equal(merged.input, 'cdn');
    assert.equal(merged.state, 'closed');
    assert.deepEqual(merged.teams, oldMeta.teams);
    assert.equal(merged.trackingFrom, 90);
    assert.equal(merged.matchClock, 1325);
    assert.equal(merged.gameStart, 50);
    assert.deepEqual(merged.clockAnchors, sessionMeta.clockAnchors);
    assert.deepEqual(merged.teamNames, sessionMeta.teamNames);
    assert.equal(merged.players, 12);
    assert.equal(merged.reextractedAt, '2026-01-02T00:00:00.000Z');
});
