import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    UNSECURED_CURRENCY_TYPE,
    abilityTimerAt,
    cooldownAt,
    formatCooldown,
    formatSouls,
    gameTimeToMatchClock,
    healthBarAt,
    itemAbilityStatesAt,
    itemTimerAt,
    playerStatsAt,
    soulsAt,
    sortTeamPlayers,
    teamColumnOrder,
    ultimateFallbackFromPlayer,
    unsecuredSoulsAt,
} from '../../modules/dynamic-map/sources/player-sheet.js';

test('healthBarAt clamps pct and marks dead', () => {
    assert.deepEqual(healthBarAt(0, 1200), { health: 0, maxHealth: 1200, pct: 0, dead: true });
    assert.deepEqual(healthBarAt(600, 1200), { health: 600, maxHealth: 1200, pct: 50, dead: false });
    assert.deepEqual(healthBarAt(1200, 1200), { health: 1200, maxHealth: 1200, pct: 100, dead: false });
    assert.deepEqual(healthBarAt(1500, 1200), { health: 1500, maxHealth: 1200, pct: 100, dead: false });
    assert.deepEqual(healthBarAt(100, 0), { health: 100, maxHealth: 0, pct: 100, dead: false });
    assert.deepEqual(healthBarAt(0, 0), { health: 0, maxHealth: 0, pct: 0, dead: true });
    assert.equal(healthBarAt(800, 1000, { alive: false }).dead, true);
    assert.equal(healthBarAt(800, 1000, { lifeState: 2 }).dead, true);
    assert.equal(healthBarAt(-5, 1000).dead, true);
    assert.equal(healthBarAt(-5, 1000).health, 0);
});

test('formatCooldown: >=10s whole seconds, <10s one decimal', () => {
    assert.equal(formatCooldown(12), '12s');
    assert.equal(formatCooldown(12.9), '12s');
    assert.equal(formatCooldown(10), '10s');
    assert.equal(formatCooldown(9.99), '10.0s');
    assert.equal(formatCooldown(1.4), '1.4s');
    assert.equal(formatCooldown(0.05), '0.1s');
    assert.equal(formatCooldown(0), null);
    assert.equal(formatCooldown(null), null);
    assert.equal(formatCooldown(-1), null);
});

test('formatCooldown sub-10 uses one decimal (explicit)', () => {
    assert.equal(formatCooldown(9.94), '9.9s');
    assert.equal(formatCooldown(1.41), '1.4s');
});

test('cooldownAt: active, expired, stoppedRemaining', () => {
    const active = cooldownAt(100, { cooldownStart: 95, cooldownEnd: 112 });
    assert.equal(active.onCooldown, true);
    assert.equal(active.remaining, 12);
    assert.equal(formatCooldown(active.remaining), '12s');

    const sub = cooldownAt(110.6, { cooldownStart: 100, cooldownEnd: 112 });
    assert.equal(sub.onCooldown, true);
    assert.ok(Math.abs(sub.remaining - 1.4) < 1e-9);
    assert.equal(formatCooldown(sub.remaining), '1.4s');

    const done = cooldownAt(112, { cooldownStart: 100, cooldownEnd: 112 });
    assert.equal(done.onCooldown, false);
    assert.equal(done.remaining, null);

    const past = cooldownAt(120, { cooldownStart: 100, cooldownEnd: 112 });
    assert.equal(past.onCooldown, false);

    const paused = cooldownAt(200, {
        cooldownStart: 100, cooldownEnd: 112, stoppedRemaining: 7.5,
    });
    assert.equal(paused.onCooldown, true);
    assert.equal(paused.remaining, 7.5);
    assert.equal(formatCooldown(paused.remaining), '7.5s');
});

test('cooldownAt: charges and recharge timer', () => {
    const charged = cooldownAt(50, {
        charges: 2, chargeStart: 40, chargeEnd: 55, cooldownEnd: null,
    });
    assert.equal(charged.charges, 2);
    assert.equal(charged.onCooldown, false);
    assert.equal(charged.recharging, true);
    assert.equal(charged.chargeRemaining, 5);

    const empty = cooldownAt(50, {
        charges: 0, chargeStart: 40, chargeEnd: 54.4,
    });
    assert.equal(empty.charges, 0);
    assert.equal(empty.recharging, true);
    assert.ok(Math.abs(empty.chargeRemaining - 4.4) < 1e-9);
    assert.equal(formatCooldown(empty.chargeRemaining), '4.4s');

    const full = cooldownAt(60, { charges: 3, chargeEnd: 55 });
    assert.equal(full.recharging, false);
    assert.equal(full.chargeRemaining, null);
});

test('ultimateCooldown fallback via abilityTimerAt', () => {
    const states = itemAbilityStatesAt([
        {
            type: 'ability_added', player: 1, clock: 0, item: 100068731, entity: 50,
            name: 'Ultimate', itemType: 'ability',
        },
        // Signature on CD — must not be overwritten by ultimate fallback.
        {
            type: 'ability_state', player: 1, clock: 90, item: 10116178, entity: 49,
            cooldownStart: 80, cooldownEnd: 100,
        },
    ], 1, 95);

    const ultNoStateCd = abilityTimerAt(
        { id: 100068731, entity: 50, ultimate: true },
        states,
        95,
        { cooldownStart: 90, cooldownEnd: 110, stoppedRemaining: null },
    );
    assert.equal(ultNoStateCd.onCooldown, true);
    assert.equal(ultNoStateCd.remaining, 15);

    // ability_state already has an active CD → keep it, ignore fallback.
    const withState = itemAbilityStatesAt([
        {
            type: 'ability_added', player: 1, clock: 0, item: 100068731, entity: 50,
            name: 'Ultimate', itemType: 'ability',
        },
        {
            type: 'ability_state', player: 1, clock: 90, item: 100068731, entity: 50,
            cooldownStart: 90, cooldownEnd: 105,
        },
    ], 1, 95);
    const preferState = abilityTimerAt(
        { id: 100068731, entity: 50, ultimate: true },
        withState,
        95,
        { cooldownStart: 90, cooldownEnd: 200 },
    );
    assert.equal(preferState.remaining, 10);

    // Non-ultimate abilities ignore the fallback.
    const sig = abilityTimerAt(
        { id: 10116178, entity: 49, ultimate: false },
        states,
        95,
        { cooldownStart: 90, cooldownEnd: 200 },
    );
    assert.equal(sig.remaining, 5);
});

test('ultimateFallbackFromPlayer converts GameTime with gameStart', () => {
    const fb = ultimateFallbackFromPlayer({
        m_flUltimateCooldownStart: 1100,
        m_flUltimateCooldownEnd: 1120,
        m_flUltimateStoppedCooldownRemaining: 0,
    }, 1000);
    assert.deepEqual(fb, { cooldownStart: 100, cooldownEnd: 120, stoppedRemaining: null });

    const paused = ultimateFallbackFromPlayer({
        m_flUltimateCooldownStart: 1100,
        m_flUltimateCooldownEnd: 1120,
        m_flUltimateStoppedCooldownRemaining: 8,
    }, 1000);
    assert.equal(paused.stoppedRemaining, 8);

    assert.equal(ultimateFallbackFromPlayer({ m_flUltimateCooldownEnd: 0 }, 1000), null);
    // Huge GameTime without gameStart is rejected (would dwarf match clock).
    assert.equal(ultimateFallbackFromPlayer({ m_flUltimateCooldownEnd: 50000 }, null), null);
    // Fixture-scale match-clock values without gameStart still work.
    const raw = ultimateFallbackFromPlayer({ m_flUltimateCooldownEnd: 120 }, null);
    assert.equal(raw.cooldownEnd, 120);
});

test('gameTimeToMatchClock', () => {
    assert.equal(gameTimeToMatchClock(1120.5, 1000), 120.5);
    assert.equal(gameTimeToMatchClock(0, 1000), null);
    assert.equal(gameTimeToMatchClock(1120, null), null);
});

test('soulsAt: total, unspent, unsecured currencyType 3', () => {
    const stats = { m_iGoldNetWorth: 14250, m_iGold: 1420 };
    const currency = [
        { type: 'currency', player: 3, clock: 10, tick: 1, currencyType: 0, newValue: 500, amount: 500, source: 1 },
        { type: 'currency', player: 3, clock: 20, tick: 2, currencyType: 3, newValue: 80, amount: 80, source: 8 },
        { type: 'currency', player: 3, clock: 40, tick: 3, currencyType: 3, newValue: 120, amount: 40, source: 8 },
        { type: 'currency', player: 3, clock: 60, tick: 4, currencyType: 1, newValue: 2, amount: 1, source: 4 },
        { type: 'currency', player: 7, clock: 40, tick: 5, currencyType: 3, newValue: 999, amount: 999, source: 8 },
        { type: 'currency', player: 3, clock: 80, tick: 6, currencyType: 3, newValue: 200, amount: 80, source: 8 },
    ];

    const mid = soulsAt(stats, currency, 3, 50);
    assert.equal(mid.total, 14250);
    assert.equal(mid.unspent, 1420);
    assert.equal(mid.unsecured, 120);
    assert.equal(formatSouls(mid.total), '14,250');
    assert.equal(formatSouls(mid.unspent), '1,420');
    assert.equal(formatSouls(mid.unsecured), '120');

    // Later type-3 row must not apply before its clock.
    assert.equal(unsecuredSoulsAt(currency, 3, 40), 120);
    assert.equal(unsecuredSoulsAt(currency, 3, 80), 200);

    // Soft-fail: missing / empty / no type-3 → null (render as —).
    assert.equal(soulsAt(stats, null, 3, 50).unsecured, null);
    assert.equal(soulsAt(stats, [], 3, 50).unsecured, null);
    assert.equal(unsecuredSoulsAt(
        [{ type: 'currency', player: 3, clock: 10, currencyType: 0, newValue: 1, amount: 1, source: 1 }],
        3,
        50,
    ), null);
    assert.equal(formatSouls(null), null);
    assert.equal(UNSECURED_CURRENCY_TYPE, 3);
});

test('playerStatsAt folds deltas at clock', () => {
    const rows = [
        { type: 'player', player: 2, clock: 0, team: 2, hero: 15, name: 'A', m_iHealth: 1000, m_iHealthMax: 1000, m_iGold: 600 },
        { type: 'player_stats', player: 2, clock: 30, m_iHealth: 700, m_iGoldNetWorth: 2000 },
        { type: 'player_stats', player: 2, clock: 60, m_iHealth: 0, m_bAlive: false, m_iGold: 400 },
        { type: 'player_stats', player: 2, clock: 90, m_iHealth: 800, m_bAlive: true },
    ];
    const mid = playerStatsAt(rows, 2, 45);
    assert.equal(mid.m_iHealth, 700);
    assert.equal(mid.m_iGoldNetWorth, 2000);
    assert.equal(mid.m_iGold, 600);
    assert.equal(mid.name, 'A');

    const dead = playerStatsAt(rows, 2, 60);
    assert.equal(dead.m_iHealth, 0);
    assert.equal(dead.m_bAlive, false);

    assert.equal(playerStatsAt(rows, 2, 100).m_iHealth, 800);
    assert.equal(playerStatsAt(null, 2, 10), null);
});

test('itemAbilityStatesAt tracks cooldowns and removals', () => {
    const states = itemAbilityStatesAt([
        { type: 'ability_added', player: 1, clock: 0, item: 111, entity: 9, itemType: 'ability' },
        {
            type: 'ability_state', player: 1, clock: 20, item: 111, entity: 9,
            cooldownStart: 20, cooldownEnd: 35, charges: 1,
        },
        {
            type: 'ability_state', player: 1, clock: 25, item: 111, entity: 9,
            charges: 0, chargeStart: 25, chargeEnd: 40,
        },
        { type: 'ability_added', player: 1, clock: 10, item: 222, entity: 10, itemType: 'upgrade' },
        {
            type: 'ability_state', player: 1, clock: 30, item: 222, entity: 10,
            cooldownStart: 30, cooldownEnd: 42,
        },
        { type: 'ability_removed', player: 1, clock: 50, item: 222, entity: 10 },
    ], 1, 32);

    const ab = abilityTimerAt({ id: 111, entity: 9 }, states, 32);
    assert.equal(ab.onCooldown, true);
    assert.equal(ab.remaining, 3);
    assert.equal(ab.charges, 0);
    assert.equal(ab.recharging, true);

    const item = itemTimerAt({ id: 222, entity: 10 }, states, 32);
    assert.equal(item.onCooldown, true);
    assert.equal(item.remaining, 10);

    const afterSell = itemAbilityStatesAt([
        { type: 'ability_added', player: 1, clock: 10, item: 222, entity: 10, itemType: 'upgrade' },
        {
            type: 'ability_state', player: 1, clock: 30, item: 222, entity: 10,
            cooldownStart: 30, cooldownEnd: 42,
        },
        { type: 'ability_removed', player: 1, clock: 50, item: 222, entity: 10 },
    ], 1, 55);
    assert.equal(itemTimerAt({ id: 222, entity: 10 }, afterSell, 55).onCooldown, false);
});

test('sortTeamPlayers and teamColumnOrder', () => {
    const sorted = sortTeamPlayers([
        { player: 5, originalLane: 1 },
        { player: 2, originalLane: 6 },
        { player: 3, originalLane: 6 },
        { player: 4, originalLane: 4 },
    ]);
    assert.deepEqual(sorted.map((p) => p.player), [2, 3, 4, 5]);
    assert.deepEqual(teamColumnOrder(null), [2, 3]);
    assert.deepEqual(teamColumnOrder(2), [2, 3]);
    assert.deepEqual(teamColumnOrder(3), [3, 2]);
});
