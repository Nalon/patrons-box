import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apply, emptyState, restore, snapshot } from '../../modules/dynamic-map/sources/map-state.js';

test('players carry m_iHealth / m_iHealthMax into roster and keep them across deltas', () => {
    const state = emptyState();
    apply(state, 'players', {
        type: 'player', tick: 1, clock: 0, player: 3, team: 2, hero: 15,
        m_iHealth: 900, m_iHealthMax: 1200, m_bAlive: true,
    });
    assert.equal(state.roster[3].health, 900);
    assert.equal(state.roster[3].maxHealth, 1200);
    assert.equal(state.alive[3], true);

    // Health-only delta updates current HP without touching max.
    apply(state, 'players', { tick: 2, clock: 1, player: 3, m_iHealth: 420 });
    assert.equal(state.roster[3].health, 420);
    assert.equal(state.roster[3].maxHealth, 1200);

    // Max-only delta updates max without clobbering current HP.
    apply(state, 'players', { tick: 3, clock: 2, player: 3, m_iHealthMax: 1300 });
    assert.equal(state.roster[3].health, 420);
    assert.equal(state.roster[3].maxHealth, 1300);

    // Omitting both leaves the last known values (change-only deltas).
    apply(state, 'players', { tick: 4, clock: 3, player: 3, m_bAlive: true });
    assert.equal(state.roster[3].health, 420);
    assert.equal(state.roster[3].maxHealth, 1300);

    // Non-finite values must not overwrite known health.
    apply(state, 'players', { tick: 5, clock: 4, player: 3, m_iHealth: Number.NaN, m_iHealthMax: undefined });
    assert.equal(state.roster[3].health, 420);
    assert.equal(state.roster[3].maxHealth, 1300);
});

test('snapshot and restore preserve roster health fields for keyframes', () => {
    const state = emptyState();
    apply(state, 'players', {
        type: 'player', tick: 10, clock: 30, player: 1, team: 3, hero: 19,
        m_iHealth: 200, m_iHealthMax: 1100,
    });
    apply(state, 'players', { tick: 11, clock: 31, player: 2, m_iHealth: 780, m_iHealthMax: 1200 });
    apply(state, 'positions', {
        tick: 11, clock: 31,
        heroes: [{ player: 1, x: 100, y: 200 }, { player: 2, x: -50, y: 80 }],
    });

    const keyframe = snapshot(state);
    assert.equal(keyframe.roster[1].health, 200);
    assert.equal(keyframe.roster[1].maxHealth, 1100);
    assert.equal(keyframe.roster[2].health, 780);
    assert.equal(keyframe.roster[2].maxHealth, 1200);
    assert.equal(keyframe.zipGeo, undefined);

    const restored = restore(keyframe, { 1: { c: [], x: 0, y: 0 } });
    assert.equal(restored.roster[1].health, 200);
    assert.equal(restored.roster[1].maxHealth, 1100);
    assert.equal(restored.roster[2].health, 780);
    assert.equal(restored.roster[2].maxHealth, 1200);
    assert.deepEqual(restored.zipGeo[1].c, []);
});
