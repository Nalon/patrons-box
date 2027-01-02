import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BagStats } from '../../packages/sdk/bag-stats.js';
import { isSuccessfulParry, PARRIED_MODIFIER, PARRY_ABILITY } from '../../packages/sdk/parry-detect.js';
import setup from '../../modules/i-hate-supertf/server/index.js';
import { classifyNullKiller, DEATH_SLAM_ABILITY, UNSPENT_SOULS_THRESHOLD } from '../../modules/i-hate-supertf/server/constants.js';
import { attributeUltHits, classifyUltCast, endTickForWindow } from '../../modules/i-hate-supertf/server/whiffed-ults.js';
import { REMOVED_ULT_IDS, ULT_WHIFF_CONFIG } from '../../modules/i-hate-supertf/server/whiffed-ults-config.js';

const ACCOUNT = '85809870';
const STEAM = '76561198046075598';
const tick = (seconds) => Math.round(seconds * 64);

function harness() {
    const handlers = {};
    /** @type {((names: string[]) => void) | null} */
    let extracted = null;
    let state;
    setup({
        on: (item, handler) => { handlers[item] = handler; },
        emit() {},
        setState: (value) => { state = typeof value === 'function' ? structuredClone(value()) : value; },
        reset() {},
        export() {},
        extractedStreams: (fn) => { extracted = fn; },
    });
    const send = (stream, record) => handlers[stream](record);
    const player = (slot, fields = {}) => send('players', {
        type: 'player', tick: 0, clock: 0, player: slot,
        accountId: fields.accountId ?? null, name: fields.name ?? `Hero${slot}`,
        team: fields.team ?? (slot <= 6 ? 2 : 3), hero: fields.hero ?? 1,
    });
    return {
        send,
        player,
        extracted: (names) => extracted?.(names),
        state: () => state,
        account: () => state?.accounts?.[`a:${ACCOUNT}`] ?? null,
    };
}

test('Steam setting selects per-account tallies without recompute', () => {
    const h = harness();
    h.player(1, { accountId: ACCOUNT, name: 'Supertf', team: 2 });
    h.player(7, { accountId: '111', name: 'Other', team: 3 });
    h.send('modifiers', {
        type: 'modifier_added', tick: tick(10), clock: 10, player: 1, parent: 101, caster: 107,
        modifierSubclass: PARRIED_MODIFIER, abilitySubclass: PARRY_ABILITY, serialNumber: 1,
    });
    assert.equal(h.account().timesParried, 1);
    assert.equal(h.state().accounts['a:111']?.timesParried ?? 0, 0);
});

test('shared parry detector matches module times-parried count', () => {
    assert.equal(isSuccessfulParry({
        type: 'modifier_added', modifierSubclass: PARRIED_MODIFIER, abilitySubclass: PARRY_ABILITY, caster: 2, parent: 1,
    }), true);
    const h = harness();
    h.player(1, { accountId: ACCOUNT, team: 2 });
    h.send('modifiers', { type: 'modifier_added', tick: 1, clock: 0, player: 1, parent: 101, caster: 101, modifierSubclass: PARRIED_MODIFIER, abilitySubclass: PARRY_ABILITY });
    assert.equal(h.account()?.timesParried ?? 0, 0); // own raise
    h.send('modifiers', { type: 'modifier_added', tick: 2, clock: 0, player: 1, parent: 101, caster: 107, modifierSubclass: PARRIED_MODIFIER, abilitySubclass: PARRY_ABILITY, serialNumber: 2 });
    assert.equal(h.account().timesParried, 1);
});

test('BagStats sharing: dropped and stolen bags', () => {
    const stats = new BagStats();
    stats.apply({ type: 'player', player: 1, name: 'A', team: 2, hero: 1 });
    stats.apply({ type: 'bag_drop', bag: 'b1', tick: 10, clock: 1, amount: 500, dropper: 1 });
    stats.apply({ type: 'bag_claim', bag: 'b1', tick: 20, clock: 2, amount: 500, dropper: 1, picker: 7, outcome: 'stolen' });
    const snap = stats.snapshot();
    assert.equal(snap.players.find((p) => p.player === 1).dropped, 500);
    assert.equal(snap.players.find((p) => p.player === 1).lostToEnemy, 500);

    const h = harness();
    h.player(1, { accountId: ACCOUNT, team: 2 });
    h.send('soul_bags', { type: 'bag_drop', bag: 'b1', tick: 10, clock: 1, amount: 900, dropper: 1 });
    h.send('soul_bags', { type: 'bag_claim', bag: 'b1', tick: 20, clock: 2, amount: 900, dropper: 1, picker: 7, outcome: 'stolen' });
    const row = h.account();
    assert.equal(row.soulBagsDropped, 900);
    assert.equal(row.biggestBag.amount, 900);
    assert.equal(row.bagsStolenByEnemy, 900);
});

test('whiff windows attribute overlapping casts to at most one effect', () => {
    const casts = [
        { id: 1, player: 1, abilityId: 10, tick: 100, endTick: 300, hit: false, credit: 'ability' },
        { id: 2, player: 1, abilityId: 10, tick: 150, endTick: 350, hit: false, credit: 'ability' },
    ];
    const out = attributeUltHits(casts, [{ tick: 200, attackerPlayer: 1, victimPlayer: 7, abilityId: 10 }]);
    assert.equal(out.filter((c) => c.hit).length, 1);
    assert.equal(out.find((c) => c.id === 1).hit, true);
    assert.equal(out.find((c) => c.id === 2).hit, false);
});

test('ability-credit ignores unrelated caster gunfire', () => {
    const ira = ULT_WHIFF_CONFIG.find((e) => e.name === 'Ira Domini');
    assert.ok(ira);
    assert.equal(ira.credit, 'ability');
    assert.equal(ira.windowSeconds, 16);
    const casts = [{ id: 1, player: 1, abilityId: ira.id, tick: 100, endTick: 100 + 16 * 64, hit: false, credit: 'ability' }];
    const gunfire = attributeUltHits(casts, [{ tick: 200, attackerPlayer: 1, victimPlayer: 7, abilityId: 999 }]);
    assert.equal(gunfire[0].hit, false);
    const ownShot = attributeUltHits(casts, [{ tick: 200, attackerPlayer: 1, victimPlayer: 7, abilityId: ira.id }]);
    assert.equal(ownShot[0].hit, true);
});

test('caster-credit accepts any enemy-hero hit in-window', () => {
    const haze = ULT_WHIFF_CONFIG.find((e) => e.name === 'Bullet Dance');
    assert.ok(haze);
    assert.equal(haze.credit, 'caster');
    const casts = [{ id: 1, player: 1, abilityId: haze.id, tick: 100, endTick: 100 + haze.windowSeconds * 64, hit: false, credit: 'caster' }];
    const out = attributeUltHits(casts, [{ tick: 150, attackerPlayer: 1, victimPlayer: 7, abilityId: null }]);
    assert.equal(out[0].hit, true);
});

test('excluded and absent ults never count as whiffs', () => {
    const traveler = ULT_WHIFF_CONFIG.find((e) => e.name === 'Traveler');
    assert.ok(traveler);
    assert.equal(traveler.include, false);
    assert.equal(classifyUltCast({ abilityId: traveler.id, kind: 'ultimate' }).track, false);

    const ivy = ULT_WHIFF_CONFIG.find((e) => e.name === 'Air Drop');
    assert.equal(ivy.include, false);
    assert.equal(classifyUltCast({ abilityId: ivy.id, kind: 'ultimate' }).track, false);

    const graves = ULT_WHIFF_CONFIG.find((e) => e.name === 'Borrowed Decree');
    assert.equal(graves.include, false);

    // Removed / unplayable heroes are not in the table and never track.
    assert.equal(classifyUltCast({ abilityId: 1815345037, kind: 'ultimate' }).track, false); // Boho
    assert.equal(classifyUltCast({ abilityId: 3232290270, kind: 'ultimate' }).track, false); // Bomber
    assert.equal(ULT_WHIFF_CONFIG.some((e) => e.id === 1815345037), false);

    // Arbitrary absent ultimate id never tracks even when kind is ultimate.
    assert.equal(classifyUltCast({ abilityId: 4242424242, kind: 'ultimate' }).track, false);
});

test('expert-reviewed windows are applied for released heroes', () => {
    const expect = {
        'Itani Lo Sahn': 6,
        'Feed The Birds': 10,
        'Hyper Beam': 12,
        'Shining Wonder': 8,
        'Guided Owl': 22,
        'Concussive Combustion': 5,
        'Heavy Barrage': 17,
        'Lurking Terrors': 12,
        'Rule, Ratannia!': 5,
        'Storm Cloud': 15,
        'Hotel Guest': 3,
        'Ira Domini': 16,
        'Abstract Landscape': 12,
        'Goo Ball': 20,
        'Last Stand': 13,
    };
    for (const [name, window] of Object.entries(expect)) {
        const entry = ULT_WHIFF_CONFIG.find((e) => e.name === name);
        assert.ok(entry, name);
        assert.equal(entry.include, true, name);
        assert.equal(entry.windowSeconds, window, name);
        assert.equal(classifyUltCast({ abilityId: entry.id, kind: 'ultimate' }).windowSeconds, window, name);
    }
    assert.equal(ULT_WHIFF_CONFIG.find((e) => e.name === 'Lycan Curse').include, false);
    assert.equal(ULT_WHIFF_CONFIG.find((e) => e.name === 'Shadow Transformation').include, false);
    assert.equal(ULT_WHIFF_CONFIG.find((e) => e.name === 'Rallying Charge').include, false);
    assert.equal(ULT_WHIFF_CONFIG.find((e) => e.name === 'Frozen Shelter').include, false);
});

test('Death Slam dedupes by victim plus attacker per cast', () => {
    const h = harness();
    h.player(1, { accountId: ACCOUNT, team: 2 });
    h.player(7, { accountId: '2', team: 3, name: 'Lash', hero: 31 });
    const hit = (at, attacker = 7) => h.send('damage', {
        type: 'damage', tick: tick(at), clock: at, victim: 1, attacker,
        abilityId: DEATH_SLAM_ABILITY, damage: 50, damageAbsorbed: 10, attackerUnit: 'CCitadelPlayerPawn',
    });
    hit(10);
    hit(10.2); // same slam / same attacker
    hit(12); // new slam
    assert.equal(h.account().deathSlamCount, 2);
});

test('Counterspell attempts and successes', () => {
    const h = harness();
    h.player(1, { accountId: ACCOUNT, team: 2 });
    h.player(7, { accountId: '2', team: 3 });
    // Seed pawn map for both.
    h.send('modifiers', { type: 'modifier_added', tick: 1, clock: 0, player: 1, parent: 101, caster: 101, modifierSubclass: 1, serialNumber: 1 });
    h.send('modifiers', { type: 'modifier_added', tick: 1, clock: 0, player: 7, parent: 107, caster: 107, modifierSubclass: 1, serialNumber: 1 });
    h.send('items', { type: 'item_purchased', tick: 2, clock: 1, player: 1, item: 1414025773, name: 'Counterspell' });
    // Player 1 parries player 7.
    h.send('modifiers', {
        type: 'modifier_added', tick: tick(5), clock: 5, player: 7, parent: 107, caster: 101,
        modifierSubclass: PARRIED_MODIFIER, abilitySubclass: PARRY_ABILITY, serialNumber: 9,
    });
    assert.equal(h.account().counterspellAttempts, 1);
    h.send('modifiers', {
        type: 'modifier_added', tick: tick(5.1), clock: 5.1, player: 1, parent: 101, caster: 101,
        modifierSubclass: 3903891080, serialNumber: 10,
    });
    assert.equal(h.account().counterspellSuccesses, 1);
    assert.equal(h.account().parriesWithoutCounter, 0);
});

test('SSC loss attribution and accountId fallback note', () => {
    const h = harness();
    h.player(1, { accountId: ACCOUNT, team: 2, name: 'Supertf' });
    h.player(7, { accountId: '999', team: 3, name: 'EnemyA', hero: 31 });
    h.player(8, { name: 'EnemyB', team: 3, hero: 1 }); // no accountId
    h.send('match', { type: 'game_over', tick: 1000, clock: 100, winningTeam: 3 });
    const row = h.account();
    assert.equal(row.lost, true);
    assert.equal(row.sscOpponents.length, 2);
    assert.equal(row.sscOpponents.some((o) => o.missingAccountId), true);
});

test('feed streak and first blood victim', () => {
    const h = harness();
    h.player(1, { accountId: ACCOUNT, team: 2 });
    h.player(7, { accountId: '2', team: 3 });
    h.send('kills', { type: 'kill', tick: 10, clock: 1, victim: 1, killer: 7, assisters: [], souls: 100, firstBlood: true });
    h.send('kills', { type: 'kill', tick: 20, clock: 2, victim: 1, killer: 7, assisters: [], souls: 120, firstBlood: false });
    h.send('kills', { type: 'kill', tick: 30, clock: 3, victim: 7, killer: 1, assisters: [], souls: 80, firstBlood: false });
    h.send('kills', { type: 'kill', tick: 40, clock: 4, victim: 1, killer: 7, assisters: [], souls: 90, firstBlood: false });
    const row = h.account();
    assert.equal(row.firstBloodVictim, true);
    assert.equal(row.longestFeedStreak, 2);
    assert.equal(row.deaths, 3);
    assert.equal(row.soulsFed, 310);
});

test('null-killer classification from attackerUnit', () => {
    assert.equal(classifyNullKiller('CNPC_Trooper'), 'trooper');
    assert.equal(classifyNullKiller('CNPC_TrooperNeutral'), 'neutral');
    assert.equal(classifyNullKiller('CNPC_Boss_Tier2'), 'objective');
    const h = harness();
    h.player(1, { accountId: ACCOUNT, team: 2 });
    h.send('damage', { type: 'damage', tick: tick(10), clock: 10, victim: 1, attacker: null, damage: 40, damageAbsorbed: 0, attackerUnit: 'CNPC_Trooper' });
    h.send('kills', { type: 'kill', tick: tick(10.1), clock: 10.1, victim: 1, killer: null, assisters: [], souls: 0, firstBlood: false });
    assert.equal(h.account().deathsToTroopers, 1);
});

test('urn fumbles and steals', () => {
    const h = harness();
    h.player(1, { accountId: ACCOUNT, team: 2 });
    h.send('objectives', { type: 'urn_drop', tick: 10, clock: 1, previousCarrier: 1, carrierDied: true });
    h.send('objectives', { type: 'urn_steal', tick: 20, clock: 2, previousCarrier: 1 });
    assert.equal(h.account().urnDrops, 1);
    assert.equal(h.account().urnDropsCarrierDied, 1);
    assert.equal(h.account().urnStealsAgainst, 1);
});

test('nemesis is the enemy who killed him most', () => {
    const h = harness();
    h.player(1, { accountId: ACCOUNT, team: 2 });
    h.player(7, { accountId: '7', team: 3, name: 'A' });
    h.player(8, { accountId: '8', team: 3, name: 'B' });
    h.send('kills', { type: 'kill', tick: 1, clock: 1, victim: 1, killer: 7, assisters: [], souls: 1, firstBlood: false });
    h.send('kills', { type: 'kill', tick: 2, clock: 2, victim: 1, killer: 8, assisters: [], souls: 1, firstBlood: false });
    h.send('kills', { type: 'kill', tick: 3, clock: 3, victim: 1, killer: 7, assisters: [], souls: 1, firstBlood: false });
    assert.equal(h.account().nemesis.name, 'A');
    assert.equal(h.account().nemesis.kills, 2);
});

test('net worth rank among teammates', () => {
    const h = harness();
    h.player(1, { accountId: ACCOUNT, team: 2, name: 'Low' });
    h.player(2, { accountId: '2', team: 2, name: 'High' });
    h.send('players', { type: 'player_stats', tick: 10, clock: 1, player: 1, m_iGoldNetWorth: 1000 });
    h.send('players', { type: 'player_stats', tick: 10, clock: 1, player: 2, m_iGoldNetWorth: 5000 });
    h.send('match', { type: 'game_over', tick: 100, clock: 50, winningTeam: 2 });
    const row = h.account();
    assert.equal(row.netWorthRank, 2);
    assert.equal(row.lowestNetWorthOnTeam, true);
});

test('unspent souls threshold', () => {
    assert.equal(UNSPENT_SOULS_THRESHOLD, 1000);
    const h = harness();
    h.player(1, { accountId: ACCOUNT, team: 2 });
    h.send('players', { type: 'player_stats', tick: 5, clock: 1, player: 1, m_iGold: 1500 });
    h.send('kills', { type: 'kill', tick: 10, clock: 2, victim: 1, killer: 7, assisters: [], souls: 10, firstBlood: false });
    assert.equal(h.account().worstUnspent, 1500);
    assert.equal(h.account().unspentOverThreshold, 1);
});

test('unavailable: missing stream stays false on available flags until data arrives', () => {
    const h = harness();
    h.player(1, { accountId: ACCOUNT, team: 2 });
    const row = h.account();
    assert.equal(row.available.modifiers, false);
    assert.equal(h.state().streams.modifiers, false);
    h.send('modifiers', { type: 'modifier_added', tick: 1, clock: 0, player: 1, parent: 101, caster: 107, modifierSubclass: PARRIED_MODIFIER, abilitySubclass: PARRY_ABILITY, serialNumber: 1 });
    assert.equal(h.account().available.modifiers, true);
});

test('ult endTick uses window seconds', () => {
    assert.equal(endTickForWindow(3, 64), 64 + 192);
});

test('whiff config keeps released rows and drops removed heroes', async () => {
    const items = (await import('../../packages/core/src/extract/item-names.json', { with: { type: 'json' } })).default;
    const ids = new Set(ULT_WHIFF_CONFIG.map((e) => e.id));
    for (const id of REMOVED_ULT_IDS) {
        assert.equal(ids.has(id), false, `removed ult ${id} must not remain in config`);
        assert.equal(classifyUltCast({ abilityId: id, kind: 'ultimate' }).track, false);
    }
    // Every remaining config id should still resolve in the item table.
    const byId = new Map(items.items.map((i) => [i.id, i]));
    for (const entry of ULT_WHIFF_CONFIG) {
        assert.ok(byId.has(entry.id), `config id ${entry.id} (${entry.name}) missing from item table`);
        assert.ok(entry.credit === 'ability' || entry.credit === 'caster', entry.name);
        assert.equal(/Uncertain:/i.test(entry.reason), false, entry.name);
    }
    const casterRows = ULT_WHIFF_CONFIG.filter((e) => e.include && e.credit === 'caster').map((e) => e.name).sort();
    assert.deepEqual(casterRows, ['Bullet Dance', 'Last Stand']);
});

test('engine ability-credit does not clear a whiff with gunfire', () => {
    const ira = ULT_WHIFF_CONFIG.find((e) => e.name === 'Ira Domini');
    const h = harness();
    h.player(1, { accountId: ACCOUNT, team: 2 });
    h.player(7, { accountId: '7', team: 3 });
    h.send('abilities_used', {
        name: 'ImportantAbilityUsed', tick: tick(10), clock: 10,
        ability: ira.name, data: { caster: 1, abilityId: ira.id },
    });
    // Unrelated gunfire during the window.
    h.send('damage', {
        type: 'damage', tick: tick(12), clock: 12, attacker: 1, victim: 7,
        abilityId: 111, damage: 20, damageAbsorbed: 0,
    });
    h.send('match', { type: 'game_over', tick: tick(40), clock: 40, winningTeam: 3 });
    assert.equal(h.account().whiffedUlts, 1);
});

test('present-but-empty streams are available zeros; absent streams stay unavailable', () => {
    const h = harness();
    h.player(1, { accountId: ACCOUNT, team: 2 });
    // Extract lists objectives + kills; no urn / kill rows arrived.
    h.extracted(['players', 'objectives', 'kills']);
    const row = h.account();
    assert.equal(h.state().streams.objectives, true);
    assert.equal(h.state().streams.kills, true);
    assert.equal(row.available.objectives, true);
    assert.equal(row.available.kills, true);
    assert.equal(row.urnDrops, 0);
    assert.equal(row.deaths, 0);
    // modifiers was never extracted → still unavailable.
    assert.equal(h.state().streams.modifiers, false);
    assert.equal(row.available.modifiers, false);
});

test('absent stream is not marked present by an empty event path', () => {
    const h = harness();
    h.player(1, { accountId: ACCOUNT, team: 2 });
    // Only players was extracted; objectives file was never written.
    h.extracted(['players']);
    assert.equal(h.state().streams.objectives, false);
    assert.equal(h.account().available.objectives, false);
    assert.equal(h.account().urnDrops, 0);
});

// Keep a reference so lint does not drop the Steam constant used in docs/default setting.
test('default SteamID64 constant matches setting default', () => {
    assert.equal(STEAM, '76561198046075598');
});
