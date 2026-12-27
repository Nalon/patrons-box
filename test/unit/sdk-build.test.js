import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildAt, isBuildAbility, normalizeAbilityTier, apSpentForTier, AP_COST } from '../../packages/sdk/build.js';
import { itemName, itemIcon, buildAt as uiBuildAt, hitTestHero } from '../../packages/sdk/ui.js';

const WEAPON = { id: 26002154, name: 'Melee Charge', slot: 'weapon', tier: 2, cost: 1600 };
const VITALITY = { id: 112198670, name: 'Spirit Shielding', slot: 'vitality', tier: 2, cost: 1600 };
const SPIRIT = { id: 7409189, name: 'Improved Spirit', slot: 'spirit', tier: 2, cost: 1600 };
const COMPONENT = { id: 668299740, name: 'Rapid Rounds', slot: 'weapon', tier: 1, cost: 800 };
const SIGNATURE = { id: 11154161, name: 'Hex-Lined Snap Trap', className: 'ability_priest_beartrap' };
const ULTIMATE = { id: 100068731, name: 'Magnetic Flux', className: 'ability_wrecker_ultimate' };
const INNATE_ZIP = { id: 875395762, name: null, className: 'citadel_ability_zipline_boost' };
const MELEE = { id: 11664367, name: 'Melee', className: 'citadel_ability_melee_shiv' };

function row(partial) {
    return { tick: 0, clock: 0, player: 1, ...partial };
}

test('ui.buildAt is the same helper as packages/sdk/build.js', () => {
    assert.equal(uiBuildAt, buildAt);
});

test('empty / missing records → hasData: false', () => {
    for (const records of [null, undefined, [], new Set()]) {
        const build = buildAt(records, 1);
        assert.equal(build.hasData, false);
        assert.equal(build.totalItems, 0);
        assert.equal(build.abilities.length, 0);
        assert.equal(build.totalApSpent, 0);
    }
});

test('final build vs build at timestamp T (121s = 2:01)', () => {
    const records = [
        row({ type: 'item_changed', tick: 100, clock: 60, changeName: 'added', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot, tier: WEAPON.tier, cost: WEAPON.cost, entity: 501 }),
        row({ type: 'item_changed', tick: 200, clock: 100, changeName: 'added', itemType: 'upgrade', item: SPIRIT.id, name: SPIRIT.name, slot: SPIRIT.slot, tier: SPIRIT.tier, cost: SPIRIT.cost, entity: 502 }),
        row({ type: 'item_changed', tick: 300, clock: 121, changeName: 'added', itemType: 'upgrade', item: VITALITY.id, name: VITALITY.name, slot: VITALITY.slot, tier: VITALITY.tier, cost: VITALITY.cost, entity: 503 }),
        row({ type: 'item_changed', tick: 400, clock: 180, changeName: 'added', itemType: 'upgrade', item: COMPONENT.id, name: COMPONENT.name, slot: COMPONENT.slot, tier: COMPONENT.tier, cost: COMPONENT.cost, entity: 504 }),
        row({ type: 'ability_added', tick: 50, clock: 10, itemType: 'ability', item: SIGNATURE.id, name: SIGNATURE.name, className: SIGNATURE.className, entity: 601, upgrades: 0 }),
        row({ type: 'ability_state', tick: 250, clock: 110, item: SIGNATURE.id, name: SIGNATURE.name, entity: 601, upgrades: 2 }),
        row({ type: 'ability_state', tick: 350, clock: 150, item: SIGNATURE.id, name: SIGNATURE.name, entity: 601, upgrades: 3 }),
    ];

    const atT = buildAt(records, 1, 121);
    assert.equal(atT.hasData, true);
    assert.equal(atT.totalItems, 3);
    assert.deepEqual(atT.items.weapon.map((i) => i.id), [WEAPON.id]);
    assert.deepEqual(atT.items.spirit.map((i) => i.id), [SPIRIT.id]);
    assert.deepEqual(atT.items.vitality.map((i) => i.id), [VITALITY.id]);
    assert.equal(atT.abilities.length, 1);
    assert.equal(atT.abilities[0].tier, 2);
    assert.equal(atT.abilities[0].apSpent, 3);
    assert.equal(atT.totalApSpent, 3);

    const final = buildAt(records, 1);
    assert.equal(final.totalItems, 4);
    assert.deepEqual(final.items.weapon.map((i) => i.id).sort(), [WEAPON.id, COMPONENT.id].sort());
    assert.equal(final.abilities[0].tier, 3);
    assert.equal(final.totalApSpent, 8);

    // Inclusive boundary: clock === T is kept.
    assert.equal(buildAt(records, 1, 121).items.vitality.length, 1);
    assert.equal(buildAt(records, 1, 120).items.vitality.length, 0);
});

test('item_changed purchase + sale + component removal; item_purchased/item_sold are ignored', () => {
    const records = [
        row({ type: 'item_purchased', tick: 10, clock: 30, itemType: 'upgrade', item: COMPONENT.id, name: COMPONENT.name, slot: COMPONENT.slot, changeName: 'added' }),
        row({ type: 'item_changed', tick: 10, clock: 30, changeName: 'added', itemType: 'upgrade', item: COMPONENT.id, name: COMPONENT.name, slot: COMPONENT.slot, tier: 1, cost: 800, entity: 11 }),
        row({ type: 'item_purchased', tick: 20, clock: 45, itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot, changeName: 'added' }),
        row({ type: 'item_changed', tick: 20, clock: 45, changeName: 'removed', itemType: 'upgrade', item: COMPONENT.id, name: COMPONENT.name, slot: COMPONENT.slot, entity: 11 }),
        row({ type: 'item_changed', tick: 20, clock: 45, changeName: 'added', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot, tier: 2, cost: 1600, entity: 12 }),
        row({ type: 'item_sold', tick: 30, clock: 90, itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, changeName: 'removed' }),
        row({ type: 'item_changed', tick: 30, clock: 90, changeName: 'removed', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, entity: 12 }),
        row({ type: 'item_changed', tick: 40, clock: 100, changeName: 'added', itemType: 'upgrade', item: SPIRIT.id, name: SPIRIT.name, slot: SPIRIT.slot, tier: 2, cost: 1600, entity: 13 }),
    ];

    const mid = buildAt(records, 1, 45);
    assert.equal(mid.totalItems, 1);
    assert.equal(mid.items.weapon[0].id, WEAPON.id);

    const end = buildAt(records, 1);
    assert.equal(end.totalItems, 1);
    assert.equal(end.items.spirit[0].id, SPIRIT.id);
    assert.equal(end.items.weapon.length, 0);
});

test('late-join CDN ability_added/ability_removed with itemType upgrade dedupes by entity/item', () => {
    const records = [
        // Join-time inventory snapshot (CDN late join).
        row({ type: 'ability_added', tick: 1000, clock: 200, itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot, tier: WEAPON.tier, cost: WEAPON.cost, entity: 77 }),
        row({ type: 'ability_added', tick: 1000, clock: 200, itemType: 'upgrade', item: SPIRIT.id, name: SPIRIT.name, slot: SPIRIT.slot, tier: SPIRIT.tier, cost: SPIRIT.cost, entity: 78 }),
        // Same items later via item_changed must not duplicate.
        row({ type: 'item_changed', tick: 1000, clock: 200, changeName: 'added', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot, tier: WEAPON.tier, cost: WEAPON.cost, entity: 77 }),
        row({ type: 'item_changed', tick: 1100, clock: 220, changeName: 'added', itemType: 'upgrade', item: SPIRIT.id, name: SPIRIT.name, slot: SPIRIT.slot, tier: SPIRIT.tier, cost: SPIRIT.cost, entity: 78 }),
        // Remove via late-join ability_removed.
        row({ type: 'ability_removed', tick: 1200, clock: 240, itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, entity: 77 }),
    ];

    const build = buildAt(records, 1);
    assert.equal(build.totalItems, 1);
    assert.equal(build.items.spirit.length, 1);
    assert.equal(build.items.weapon.length, 0);
    assert.equal(build.items.spirit[0].id, SPIRIT.id);
});

test('slot grouping + ui.itemName fallback when name is missing', () => {
    const records = [
        row({ type: 'item_changed', tick: 1, clock: 10, changeName: 'added', itemType: 'upgrade', item: WEAPON.id, slot: 'weapon', tier: 2, cost: 1600, entity: 1 }),
        row({ type: 'item_changed', tick: 2, clock: 11, changeName: 'added', itemType: 'upgrade', item: VITALITY.id, slot: 'vitality', tier: 2, cost: 1600, entity: 2 }),
        row({ type: 'item_changed', tick: 3, clock: 12, changeName: 'added', itemType: 'upgrade', item: SPIRIT.id, slot: 'spirit', tier: 2, cost: 1600, entity: 3 }),
        // Unknown slot → other; name filled from ui.itemName / name-table.
        row({ type: 'item_changed', tick: 4, clock: 13, changeName: 'added', itemType: 'upgrade', item: COMPONENT.id, slot: 'backpack', entity: 4 }),
    ];

    const build = buildAt(records, 1);
    assert.equal(build.items.weapon[0].name, itemName(WEAPON.id));
    assert.equal(build.items.vitality[0].name, itemName(VITALITY.id));
    assert.equal(build.items.spirit[0].name, itemName(SPIRIT.id));
    assert.equal(build.items.other.length, 1);
    assert.equal(build.items.other[0].id, COMPONENT.id);
    assert.equal(build.items.other[0].name, itemName(COMPONENT.id));
    assert.equal(build.totalItems, 4);
});

test('ability unlock + carried-forward upgrades 0→1→2→3; ability_state omits itemType; innate filtered', () => {
    const records = [
        row({ type: 'ability_added', tick: 1, clock: 5, itemType: 'ability', item: SIGNATURE.id, name: SIGNATURE.name, className: SIGNATURE.className, entity: 9, upgrades: 0 }),
        row({ type: 'ability_added', tick: 1, clock: 5, itemType: 'ability', item: ULTIMATE.id, name: ULTIMATE.name, className: ULTIMATE.className, entity: 10, upgrades: 0 }),
        row({ type: 'ability_added', tick: 1, clock: 5, itemType: 'ability', item: INNATE_ZIP.id, name: INNATE_ZIP.name, className: INNATE_ZIP.className, entity: 11, upgrades: 0 }),
        row({ type: 'ability_added', tick: 1, clock: 5, itemType: 'ability', item: MELEE.id, name: MELEE.name, className: MELEE.className, entity: 12, upgrades: 0 }),
        // ability_state often omits itemType — still advances the tracked ability.
        row({ type: 'ability_state', tick: 2, clock: 20, item: SIGNATURE.id, name: SIGNATURE.name, entity: 9, upgrades: 1 }),
        row({ type: 'ability_state', tick: 3, clock: 40, item: SIGNATURE.id, entity: 9, upgrades: 2 }),
        row({ type: 'ability_state', tick: 4, clock: 60, item: SIGNATURE.id, entity: 9, upgrades: 3 }),
        row({ type: 'ability_state', tick: 5, clock: 70, item: ULTIMATE.id, entity: 10, upgrades: 1 }),
        row({ type: 'ability_removed', tick: 6, clock: 80, item: ULTIMATE.id, entity: 10 }),
    ];

    assert.equal(isBuildAbility(SIGNATURE.id), true);
    assert.equal(isBuildAbility(INNATE_ZIP.id), false);
    assert.equal(isBuildAbility(MELEE.id), false);

    const at20 = buildAt(records, 1, 20);
    assert.deepEqual(at20.abilities.map((a) => [a.id, a.tier]).sort((a, b) => a[0] - b[0]), [
        [SIGNATURE.id, 1],
        [ULTIMATE.id, 0],
    ]);

    const end = buildAt(records, 1);
    assert.equal(end.abilities.length, 1);
    assert.equal(end.abilities[0].id, SIGNATURE.id);
    assert.equal(end.abilities[0].tier, 3);
    assert.equal(end.abilities[0].apSpent, 8);
    assert.equal(end.totalApSpent, 8);
});

test('totalApSpent follows 0→0, 1→1, 2→3, 3→8', () => {
    assert.deepEqual(AP_COST, { 0: 0, 1: 1, 2: 3, 3: 8 });
    assert.equal(apSpentForTier(0), 0);
    assert.equal(apSpentForTier(1), 1);
    assert.equal(apSpentForTier(2), 3);
    assert.equal(apSpentForTier(3), 8);
    assert.equal(normalizeAbilityTier(-2), 0);
    assert.equal(normalizeAbilityTier(9), 3);
    assert.equal(normalizeAbilityTier(null), null);

    const records = [
        row({ type: 'ability_added', tick: 1, clock: 1, itemType: 'ability', item: SIGNATURE.id, name: SIGNATURE.name, className: SIGNATURE.className, entity: 1, upgrades: 0 }),
        row({ type: 'ability_added', tick: 1, clock: 1, itemType: 'ability', item: ULTIMATE.id, name: ULTIMATE.name, className: ULTIMATE.className, entity: 2, upgrades: 2 }),
    ];
    const build = buildAt(records, 1);
    assert.equal(build.totalApSpent, 0 + 3);
    const tiers = Object.fromEntries(build.abilities.map((a) => [a.id, a.apSpent]));
    assert.equal(tiers[SIGNATURE.id], 0);
    assert.equal(tiers[ULTIMATE.id], 3);
});

test('ui.itemIcon mirrors ui.heroIcon validation', () => {
    assert.equal(itemIcon(WEAPON.id), `/item/${WEAPON.id}`);
    assert.equal(itemIcon(String(WEAPON.id)), `/item/${WEAPON.id}`);
    assert.equal(itemIcon(0), '');
    assert.equal(itemIcon(-1), '');
    assert.equal(itemIcon(null), '');
    assert.equal(itemIcon(undefined), '');
    assert.equal(itemIcon('nope'), '');
});

test('records without clock are kept when filtering by T; other players ignored', () => {
    const records = [
        row({ type: 'item_changed', tick: 1, clock: null, changeName: 'added', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: 'weapon', entity: 1 }),
        row({ type: 'item_changed', tick: 2, clock: 50, changeName: 'added', itemType: 'upgrade', item: SPIRIT.id, name: SPIRIT.name, slot: 'spirit', entity: 2, player: 2 }),
    ];
    const build = buildAt(records, 1, 10);
    assert.equal(build.totalItems, 1);
    assert.equal(build.items.weapon[0].id, WEAPON.id);
});

test('ui.hitTestHero picks the closest portrait circle', () => {
    const hits = [
        { player: 1, x: 100, y: 100, r: 20 },
        { player: 2, x: 110, y: 100, r: 20 },
    ];
    assert.equal(hitTestHero(hits, 100, 100), 1);
    assert.equal(hitTestHero(hits, 110, 100), 2);
    assert.equal(hitTestHero(hits, 0, 0), null);
});
