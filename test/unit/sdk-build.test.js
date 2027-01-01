import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    buildAt,
    isBuildAbility,
    normalizeAbilityTier,
    apSpentForTier,
    AP_COST,
    abilityProgressFromUpgradeInfo,
    resolveAbilityProgress,
    BASE_MAIN_SLOTS,
    MAX_FLEX_SLOTS,
    WALKER_CLASS,
    unlockedFlexSlotsFromEvents,
    unlockedFlexSlotsFromObjectives,
    walkerDestroyed,
    resolveUnlockedFlexSlots,
} from '../../packages/sdk/build.js';
import {
    itemName, itemIcon, buildAt as uiBuildAt, hitTestHero, buildBodyHtml, hudCapCount,
    hudMainTilesHtml, buildHover, FLEX_SLOT_ORDER, MAIN_SLOT_ORDER, lockedFlexCells,
} from '../../packages/sdk/ui.js';
import { heroBuildAbilityIds } from '../../packages/sdk/item-lookup.js';

const WEAPON = { id: 26002154, name: 'Melee Charge', slot: 'weapon', tier: 2, cost: 1600 };
const VITALITY = { id: 112198670, name: 'Spirit Shielding', slot: 'vitality', tier: 2, cost: 1600 };
const SPIRIT = { id: 7409189, name: 'Improved Spirit', slot: 'spirit', tier: 2, cost: 1600 };
const COMPONENT = { id: 668299740, name: 'Rapid Rounds', slot: 'weapon', tier: 1, cost: 800 };
const LEECH = { id: 865846625, name: 'Leech', slot: 'vitality', tier: 4, cost: 6400 };
const WARP_STONE = { id: 3270001687, name: 'Warp Stone', slot: 'vitality', tier: 3, cost: 3200 };
const COLD_FRONT = { id: 1976391348, name: 'Cold Front', slot: 'spirit', tier: 2, cost: 1600 };
const MAJESTIC_LEAP = { id: 600033864, name: 'Majestic Leap', slot: 'vitality', tier: 3, cost: 3200 };
const HAND_WARMERS = { id: 3600916897, name: 'Hand Warmers', className: 'upgrade_hand_warmers', slot: 'weapon', tier: 1, cost: 800 };
const SUGAR_COOKIE = { id: 1883017096, name: 'Sugar Cookie', className: 'upgrade_sugar_cookie', slot: 'spirit', tier: 1, cost: 800 };
const YULE_LOG = { id: 3083953864, name: 'Yule Log', className: 'upgrade_yule_log', slot: 'weapon', tier: 2, cost: 1600 };
const SIGNATURE = { id: 11154161, name: 'Hex-Lined Snap Trap', className: 'ability_priest_beartrap' };
const ULTIMATE = { id: 100068731, name: 'Magnetic Flux', className: 'ability_wrecker_ultimate' };
const INNATE_ZIP = { id: 875395762, name: null, className: 'citadel_ability_zipline_boost' };
const MELEE = { id: 11664367, name: 'Melee', className: 'citadel_ability_melee_shiv' };

/** Pack bits 16–19 into upgradeInfo the way the game emits m_nUpgradeInfo. */
const upgradeInfoBits = (bits) => (bits & 0xf) << 16;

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
        assert.deepEqual(build.orderedItems, []);
        assert.deepEqual(build.mainItems, []);
        assert.deepEqual(build.holidayItems, []);
        assert.deepEqual(build.activeItems, []);
        assert.equal(build.isHolidayEvent, false);
        assert.equal(build.maxActiveSlots, 4);
        assert.equal(build.unlockedFlexSlots, 3);
        assert.equal(build.unlockedMainSlots, 12);
        assert.equal(build.abilities.length, 0);
        assert.equal(build.totalApSpent, 0);
    }
});

test('final build vs build at timestamp T (121s = 2:01)', () => {
    const records = [
        row({ type: 'item_changed', tick: 100, clock: 60, changeName: 'added', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot, tier: WEAPON.tier, cost: WEAPON.cost }),
        row({ type: 'item_changed', tick: 200, clock: 100, changeName: 'added', itemType: 'upgrade', item: SPIRIT.id, name: SPIRIT.name, slot: SPIRIT.slot, tier: SPIRIT.tier, cost: SPIRIT.cost }),
        row({ type: 'item_changed', tick: 300, clock: 121, changeName: 'added', itemType: 'upgrade', item: VITALITY.id, name: VITALITY.name, slot: VITALITY.slot, tier: VITALITY.tier, cost: VITALITY.cost }),
        row({ type: 'item_changed', tick: 400, clock: 180, changeName: 'added', itemType: 'upgrade', item: COMPONENT.id, name: COMPONENT.name, slot: COMPONENT.slot, tier: COMPONENT.tier, cost: COMPONENT.cost }),
        row({ type: 'ability_added', tick: 50, clock: 10, itemType: 'ability', item: SIGNATURE.id, name: SIGNATURE.name, className: SIGNATURE.className, entity: 601, upgradeInfo: upgradeInfoBits(1) }),
        row({ type: 'ability_state', tick: 250, clock: 110, item: SIGNATURE.id, name: SIGNATURE.name, entity: 601, upgradeInfo: upgradeInfoBits(7) }),
        row({ type: 'ability_state', tick: 350, clock: 150, item: SIGNATURE.id, name: SIGNATURE.name, entity: 601, upgradeInfo: upgradeInfoBits(15) }),
    ];

    const atT = buildAt(records, 1, 121);
    assert.equal(atT.hasData, true);
    assert.equal(atT.totalItems, 3);
    assert.deepEqual(atT.items.weapon.map((i) => i.id), [WEAPON.id]);
    assert.deepEqual(atT.items.spirit.map((i) => i.id), [SPIRIT.id]);
    assert.deepEqual(atT.items.vitality.map((i) => i.id), [VITALITY.id]);
    assert.equal(atT.abilities.length, 1);
    assert.equal(atT.abilities[0].unlocked, true);
    assert.equal(atT.abilities[0].tier, 2);
    assert.equal(atT.abilities[0].apSpent, 3);
    assert.equal(atT.totalApSpent, 3);

    const final = buildAt(records, 1);
    assert.equal(final.totalItems, 4);
    assert.deepEqual(final.items.weapon.map((i) => i.id).sort(), [WEAPON.id, COMPONENT.id].sort());
    assert.equal(final.abilities[0].tier, 3);
    assert.equal(final.totalApSpent, 8);

    assert.equal(buildAt(records, 1, 121).items.vitality.length, 1);
    assert.equal(buildAt(records, 1, 120).items.vitality.length, 0);
});

test('item_changed purchase + sale + component removal; item_purchased/item_sold are ignored', () => {
    const records = [
        row({ type: 'item_purchased', tick: 10, clock: 30, itemType: 'upgrade', item: COMPONENT.id, name: COMPONENT.name, slot: COMPONENT.slot, changeName: 'added' }),
        row({ type: 'item_changed', tick: 10, clock: 30, changeName: 'added', itemType: 'upgrade', item: COMPONENT.id, name: COMPONENT.name, slot: COMPONENT.slot, tier: 1, cost: 800 }),
        row({ type: 'item_purchased', tick: 20, clock: 45, itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot, changeName: 'added' }),
        row({ type: 'item_changed', tick: 20, clock: 45, changeName: 'removed', itemType: 'upgrade', item: COMPONENT.id, name: COMPONENT.name, slot: COMPONENT.slot }),
        row({ type: 'item_changed', tick: 20, clock: 45, changeName: 'added', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot, tier: 2, cost: 1600 }),
        row({ type: 'item_sold', tick: 30, clock: 90, itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, changeName: 'removed' }),
        row({ type: 'item_changed', tick: 30, clock: 90, changeName: 'removed', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name }),
        row({ type: 'item_changed', tick: 40, clock: 100, changeName: 'added', itemType: 'upgrade', item: SPIRIT.id, name: SPIRIT.name, slot: SPIRIT.slot, tier: 2, cost: 1600 }),
    ];

    const mid = buildAt(records, 1, 45);
    assert.equal(mid.totalItems, 1);
    assert.equal(mid.items.weapon[0].id, WEAPON.id);

    const end = buildAt(records, 1);
    assert.equal(end.totalItems, 1);
    assert.equal(end.items.spirit[0].id, SPIRIT.id);
    assert.equal(end.items.weapon.length, 0);
});

test('(a) purchase emits item_changed + ability_added upgrade → exactly one owned item', () => {
    const records = [
        // Real extract order: AbilitiesChanged (item_changed, no entity) then entity ability_added.
        row({ type: 'item_changed', tick: 100, clock: 50, changeName: 'added', itemType: 'upgrade', item: LEECH.id, name: LEECH.name, slot: LEECH.slot, tier: LEECH.tier, cost: LEECH.cost }),
        row({ type: 'ability_added', tick: 100, clock: 50, itemType: 'upgrade', item: LEECH.id, name: LEECH.name, slot: LEECH.slot, tier: LEECH.tier, cost: LEECH.cost, entity: 9001 }),
        // Reverse order must also dedupe.
        row({ type: 'ability_added', tick: 200, clock: 80, itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot, tier: WEAPON.tier, cost: WEAPON.cost, entity: 9002 }),
        row({ type: 'item_changed', tick: 200, clock: 80, changeName: 'added', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot, tier: WEAPON.tier, cost: WEAPON.cost }),
    ];

    const build = buildAt(records, 1);
    assert.equal(build.totalItems, 2);
    assert.equal(build.items.vitality.filter((i) => i.id === LEECH.id).length, 1);
    assert.equal(build.items.weapon.filter((i) => i.id === WEAPON.id).length, 1);
});

test('(b) sell: item_changed removed + ability_removed without itemType clears the item', () => {
    const records = [
        row({ type: 'item_changed', tick: 10, clock: 20, changeName: 'added', itemType: 'upgrade', item: LEECH.id, name: LEECH.name, slot: LEECH.slot, tier: LEECH.tier, cost: LEECH.cost }),
        row({ type: 'ability_added', tick: 10, clock: 20, itemType: 'upgrade', item: LEECH.id, name: LEECH.name, slot: LEECH.slot, entity: 42 }),
        // Sell: item_changed removes by id (no entity); ability_removed omits itemType (extractor).
        row({ type: 'item_changed', tick: 20, clock: 40, changeName: 'removed', itemType: 'upgrade', item: LEECH.id, name: LEECH.name }),
        row({ type: 'ability_removed', tick: 20, clock: 40, item: LEECH.id, name: LEECH.name, entity: 42 }),
    ];
    assert.equal(buildAt(records, 1, 20).totalItems, 1);
    assert.equal(buildAt(records, 1).totalItems, 0);

    // ability_removed alone (no itemType) for a tracked entity also clears the item.
    const entityOnly = [
        row({ type: 'item_changed', tick: 1, clock: 1, changeName: 'added', itemType: 'upgrade', item: SPIRIT.id, name: SPIRIT.name, slot: SPIRIT.slot }),
        row({ type: 'ability_added', tick: 1, clock: 1, itemType: 'upgrade', item: SPIRIT.id, name: SPIRIT.name, slot: SPIRIT.slot, entity: 55 }),
        row({ type: 'ability_removed', tick: 2, clock: 2, item: SPIRIT.id, name: SPIRIT.name, entity: 55 }),
    ];
    assert.equal(buildAt(entityOnly, 1).totalItems, 0);
});

test('(c) upgrade consumes base component → only higher-tier item remains', () => {
    const records = [
        row({ type: 'item_changed', tick: 10, clock: 30, changeName: 'added', itemType: 'upgrade', item: COMPONENT.id, name: COMPONENT.name, slot: COMPONENT.slot, tier: 1, cost: 800 }),
        row({ type: 'ability_added', tick: 10, clock: 30, itemType: 'upgrade', item: COMPONENT.id, name: COMPONENT.name, slot: COMPONENT.slot, entity: 11 }),
        // Same tick: component removed, upgraded item added (both as item_changed + ability_*).
        row({ type: 'item_changed', tick: 20, clock: 45, changeName: 'removed', itemType: 'upgrade', item: COMPONENT.id, name: COMPONENT.name }),
        row({ type: 'ability_removed', tick: 20, clock: 45, item: COMPONENT.id, name: COMPONENT.name, entity: 11 }),
        row({ type: 'item_changed', tick: 20, clock: 45, changeName: 'added', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot, tier: 2, cost: 1600 }),
        row({ type: 'ability_added', tick: 20, clock: 45, itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot, entity: 12 }),
    ];

    const build = buildAt(records, 1);
    assert.equal(build.totalItems, 1);
    assert.equal(build.items.weapon.length, 1);
    assert.equal(build.items.weapon[0].id, WEAPON.id);
    assert.equal(build.items.weapon.filter((i) => i.id === COMPONENT.id).length, 0);
});

test('purchase order is preserved across paired upserts, sells, and component upgrades', () => {
    const records = [
        // Buy WEAPON then SPIRIT; paired ability_added must not reshuffle.
        row({ type: 'item_changed', tick: 10, clock: 10, changeName: 'added', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot, tier: WEAPON.tier, cost: WEAPON.cost }),
        row({ type: 'ability_added', tick: 10, clock: 10, itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot, entity: 1 }),
        row({ type: 'item_changed', tick: 20, clock: 20, changeName: 'added', itemType: 'upgrade', item: SPIRIT.id, name: SPIRIT.name, slot: SPIRIT.slot, tier: SPIRIT.tier, cost: SPIRIT.cost }),
        row({ type: 'ability_added', tick: 20, clock: 20, itemType: 'upgrade', item: SPIRIT.id, name: SPIRIT.name, slot: SPIRIT.slot, entity: 2 }),
        // Component then consume into VITALITY (new id appends at end after SPIRIT).
        row({ type: 'item_changed', tick: 30, clock: 30, changeName: 'added', itemType: 'upgrade', item: COMPONENT.id, name: COMPONENT.name, slot: COMPONENT.slot, tier: 1, cost: 800 }),
        row({ type: 'ability_added', tick: 30, clock: 30, itemType: 'upgrade', item: COMPONENT.id, name: COMPONENT.name, slot: COMPONENT.slot, entity: 3 }),
        row({ type: 'item_changed', tick: 40, clock: 40, changeName: 'removed', itemType: 'upgrade', item: COMPONENT.id, name: COMPONENT.name }),
        row({ type: 'ability_removed', tick: 40, clock: 40, item: COMPONENT.id, name: COMPONENT.name, entity: 3 }),
        row({ type: 'item_changed', tick: 40, clock: 40, changeName: 'added', itemType: 'upgrade', item: VITALITY.id, name: VITALITY.name, slot: VITALITY.slot, tier: VITALITY.tier, cost: VITALITY.cost }),
        row({ type: 'ability_added', tick: 40, clock: 40, itemType: 'upgrade', item: VITALITY.id, name: VITALITY.name, slot: VITALITY.slot, entity: 4 }),
        // Sell WEAPON (first purchase) — SPIRIT stays ahead of VITALITY.
        row({ type: 'item_changed', tick: 50, clock: 50, changeName: 'removed', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name }),
        row({ type: 'ability_removed', tick: 50, clock: 50, item: WEAPON.id, name: WEAPON.name, entity: 1 }),
        // Late metadata update for SPIRIT must not move it to the end.
        row({ type: 'ability_added', tick: 60, clock: 60, itemType: 'upgrade', item: SPIRIT.id, name: SPIRIT.name, slot: SPIRIT.slot, tier: SPIRIT.tier, cost: SPIRIT.cost, entity: 2 }),
    ];

    assert.deepEqual(buildAt(records, 1, 20).orderedItems.map((i) => i.id), [WEAPON.id, SPIRIT.id]);
    assert.deepEqual(buildAt(records, 1, 40).orderedItems.map((i) => i.id), [WEAPON.id, SPIRIT.id, VITALITY.id]);
    const end = buildAt(records, 1);
    assert.deepEqual(end.orderedItems.map((i) => i.id), [SPIRIT.id, VITALITY.id]);
    assert.equal(end.totalItems, 2);
});

test('active flag from SHOP_META fills item.active and activeItems in purchase order', () => {
    const records = [
        row({ type: 'item_changed', tick: 1, clock: 10, changeName: 'added', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot, tier: WEAPON.tier, cost: WEAPON.cost }),
        row({ type: 'item_changed', tick: 2, clock: 20, changeName: 'added', itemType: 'upgrade', item: WARP_STONE.id, name: WARP_STONE.name, slot: WARP_STONE.slot, tier: WARP_STONE.tier, cost: WARP_STONE.cost }),
        row({ type: 'item_changed', tick: 3, clock: 30, changeName: 'added', itemType: 'upgrade', item: SPIRIT.id, name: SPIRIT.name, slot: SPIRIT.slot, tier: SPIRIT.tier, cost: SPIRIT.cost }),
        row({ type: 'item_changed', tick: 4, clock: 40, changeName: 'added', itemType: 'upgrade', item: COLD_FRONT.id, name: COLD_FRONT.name, slot: COLD_FRONT.slot, tier: COLD_FRONT.tier, cost: COLD_FRONT.cost }),
        row({ type: 'ability_added', tick: 4, clock: 40, itemType: 'upgrade', item: COLD_FRONT.id, name: COLD_FRONT.name, slot: COLD_FRONT.slot, entity: 9 }),
        row({ type: 'item_changed', tick: 5, clock: 50, changeName: 'added', itemType: 'upgrade', item: MAJESTIC_LEAP.id, name: MAJESTIC_LEAP.name, slot: MAJESTIC_LEAP.slot, tier: MAJESTIC_LEAP.tier, cost: MAJESTIC_LEAP.cost }),
    ];

    const build = buildAt(records, 1);
    assert.deepEqual(build.orderedItems.map((i) => [i.id, i.active]), [
        [WEAPON.id, false],
        [WARP_STONE.id, true],
        [SPIRIT.id, false],
        [COLD_FRONT.id, true],
        [MAJESTIC_LEAP.id, true],
    ]);
    assert.deepEqual(build.activeItems.map((i) => i.id), [WARP_STONE.id, COLD_FRONT.id, MAJESTIC_LEAP.id]);
    assert.equal(build.items.weapon[0].active, false);
    assert.equal(build.items.vitality.find((i) => i.id === WARP_STONE.id).active, true);

    // Fixture override: record.active boolean wins over SHOP_META.
    const override = buildAt([
        row({ type: 'item_changed', tick: 1, clock: 1, changeName: 'added', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot, active: true }),
        row({ type: 'item_changed', tick: 2, clock: 2, changeName: 'added', itemType: 'upgrade', item: WARP_STONE.id, name: WARP_STONE.name, slot: WARP_STONE.slot, active: false }),
    ], 1);
    assert.equal(override.orderedItems[0].active, true);
    assert.equal(override.orderedItems[1].active, false);
    assert.deepEqual(override.activeItems.map((i) => i.id), [WEAPON.id]);
});

test('special/event other-slot items stay in orderedItems even past 12 total', () => {
    const records = [];
    for (let i = 0; i < 12; i++) {
        const id = 9_000_000 + i;
        records.push(row({
            type: 'item_changed', tick: i + 1, clock: i + 1, changeName: 'added', itemType: 'upgrade',
            item: id, name: `Shop ${i}`, slot: i % 3 === 0 ? 'weapon' : i % 3 === 1 ? 'vitality' : 'spirit', tier: 1, cost: 800,
        }));
    }
    // Christmas broker / event items → other slot; must not be dropped.
    records.push(row({
        type: 'item_changed', tick: 100, clock: 100, changeName: 'added', itemType: 'upgrade',
        item: 9_000_100, name: 'Holiday Charm', slot: 'event',
    }));
    records.push(row({
        type: 'item_changed', tick: 101, clock: 101, changeName: 'added', itemType: 'upgrade',
        item: 9_000_101, name: 'Broker Trinket', slot: 'other', active: true,
    }));

    const build = buildAt(records, 1);
    assert.equal(build.totalItems, 14);
    assert.equal(build.orderedItems.length, 14);
    assert.deepEqual(build.orderedItems.slice(-2).map((i) => [i.id, i.slot, i.active, i.holiday]), [
        [9_000_100, 'other', false, true],
        [9_000_101, 'other', true, true],
    ]);
    assert.equal(build.items.other.length, 2);
    assert.deepEqual(build.activeItems.map((i) => i.id), [9_000_101]);
    assert.deepEqual(build.holidayItems.map((i) => i.id), [9_000_100, 9_000_101]);
    assert.equal(build.mainItems.length, 12);
    assert.equal(build.isHolidayEvent, true);
    assert.equal(build.maxActiveSlots, 5);
});

test('(a) normal match: no holiday event, maxActiveSlots 4, holidayItems empty', () => {
    const records = [
        row({ type: 'item_changed', tick: 1, clock: 10, changeName: 'added', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot, tier: WEAPON.tier, cost: WEAPON.cost }),
        row({ type: 'item_changed', tick: 2, clock: 20, changeName: 'added', itemType: 'upgrade', item: WARP_STONE.id, name: WARP_STONE.name, slot: WARP_STONE.slot, tier: WARP_STONE.tier, cost: WARP_STONE.cost }),
        row({ type: 'item_changed', tick: 3, clock: 30, changeName: 'added', itemType: 'upgrade', item: SPIRIT.id, name: SPIRIT.name, slot: SPIRIT.slot, tier: SPIRIT.tier, cost: SPIRIT.cost }),
        row({ type: 'ability_added', tick: 2, clock: 20, itemType: 'upgrade', item: WARP_STONE.id, name: WARP_STONE.name, slot: WARP_STONE.slot, entity: 8 }),
    ];

    const build = buildAt(records, 1);
    assert.equal(build.isHolidayEvent, false);
    assert.equal(build.maxActiveSlots, 4);
    assert.deepEqual(build.holidayItems, []);
    assert.deepEqual(build.mainItems.map((i) => i.id), [WEAPON.id, WARP_STONE.id, SPIRIT.id]);
    assert.deepEqual(build.orderedItems.map((i) => i.id), build.mainItems.map((i) => i.id));
    assert.ok(build.mainItems.every((i) => i.holiday === false));
    assert.ok(build.mainItems.every((i) => i.slot === 'weapon' || i.slot === 'vitality' || i.slot === 'spirit'));
    assert.deepEqual(build.activeItems.map((i) => i.id), [WARP_STONE.id]);
});

test('(b) holiday-event match: separates holidayItems, maxActiveSlots 5, match-level detection', () => {
    const records = [
        row({ type: 'item_changed', tick: 1, clock: 10, changeName: 'added', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot, tier: WEAPON.tier, cost: WEAPON.cost }),
        row({ type: 'item_changed', tick: 2, clock: 20, changeName: 'added', itemType: 'upgrade', item: HAND_WARMERS.id, name: HAND_WARMERS.name, className: HAND_WARMERS.className, slot: HAND_WARMERS.slot, tier: HAND_WARMERS.tier, cost: HAND_WARMERS.cost }),
        row({ type: 'ability_added', tick: 2, clock: 20, itemType: 'upgrade', item: HAND_WARMERS.id, name: HAND_WARMERS.name, className: HAND_WARMERS.className, slot: HAND_WARMERS.slot, entity: 11 }),
        row({ type: 'item_changed', tick: 3, clock: 30, changeName: 'added', itemType: 'upgrade', item: SUGAR_COOKIE.id, name: SUGAR_COOKIE.name, className: SUGAR_COOKIE.className, slot: SUGAR_COOKIE.slot, tier: SUGAR_COOKIE.tier, cost: SUGAR_COOKIE.cost }),
        row({ type: 'item_changed', tick: 4, clock: 40, changeName: 'added', itemType: 'upgrade', item: YULE_LOG.id, name: YULE_LOG.name, className: YULE_LOG.className, slot: YULE_LOG.slot, tier: YULE_LOG.tier, cost: YULE_LOG.cost }),
        row({ type: 'item_changed', tick: 5, clock: 50, changeName: 'added', itemType: 'upgrade', item: SPIRIT.id, name: SPIRIT.name, slot: SPIRIT.slot, tier: SPIRIT.tier, cost: SPIRIT.cost }),
    ];

    const build = buildAt(records, 1);
    assert.equal(build.isHolidayEvent, true);
    assert.equal(build.maxActiveSlots, 5);
    assert.deepEqual(build.mainItems.map((i) => i.id), [WEAPON.id, SPIRIT.id]);
    assert.deepEqual(build.holidayItems.map((i) => i.id), [HAND_WARMERS.id, SUGAR_COOKIE.id, YULE_LOG.id]);
    assert.ok(build.holidayItems.every((i) => i.holiday === true));
    assert.ok(build.mainItems.every((i) => i.holiday === false));
    assert.deepEqual(build.orderedItems.map((i) => i.id), [
        WEAPON.id, HAND_WARMERS.id, SUGAR_COOKIE.id, YULE_LOG.id, SPIRIT.id,
    ]);
    assert.deepEqual(build.activeItems.map((i) => i.id), [SUGAR_COOKIE.id, YULE_LOG.id]);

    // Match-level: another player bought a holiday item; queried player owns none.
    const otherPlayerOnly = [
        row({ type: 'item_changed', tick: 1, clock: 10, changeName: 'added', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot, player: 1 }),
        row({
            type: 'item_changed', tick: 2, clock: 20, changeName: 'added', itemType: 'upgrade',
            item: HAND_WARMERS.id, name: HAND_WARMERS.name, className: HAND_WARMERS.className,
            slot: HAND_WARMERS.slot, player: 2,
        }),
    ];
    const peer = buildAt(otherPlayerOnly, 1);
    assert.equal(peer.isHolidayEvent, true);
    assert.equal(peer.maxActiveSlots, 5);
    assert.deepEqual(peer.holidayItems, []);
    assert.deepEqual(peer.mainItems.map((i) => i.id), [WEAPON.id]);
});

function flexEvent(partial = {}) {
    const { data, ...rest } = partial;
    return {
        type: 'user_message',
        name: 'FlexSlotUnlocked',
        tick: 0,
        clock: 0,
        ...rest,
        data: { ...(data || {}) },
    };
}

test('flex slots: 0 unlocked early → unlockedFlexSlots 0, unlockedMainSlots 9', () => {
    assert.equal(BASE_MAIN_SLOTS, 9);
    assert.equal(MAX_FLEX_SLOTS, 3);
    const records = [
        row({ type: 'item_changed', tick: 1, clock: 30, changeName: 'added', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot }),
    ];
    const events = [
        flexEvent({ tick: 100, clock: 120, data: { teamNumber: 2, flexslotUnlocked: 1 } }),
    ];
    const early = buildAt(records, 1, 60, { gameEvents: events, team: 2 });
    assert.equal(early.unlockedFlexSlots, 0);
    assert.equal(early.unlockedMainSlots, 9);
    assert.equal(unlockedFlexSlotsFromEvents(events, 2, 60), 0);
});

test('flex slots: team isolation + clock filtering for FlexSlotUnlocked 1..3', () => {
    const records = [
        row({ type: 'item_changed', tick: 1, clock: 10, changeName: 'added', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot }),
    ];
    const events = [
        flexEvent({ tick: 10, clock: 100, data: { teamNumber: 2, flexslotUnlocked: 1 } }),
        flexEvent({ tick: 20, clock: 200, data: { teamNumber: 2, flexslotUnlocked: 2 } }),
        flexEvent({ tick: 30, clock: 300, data: { teamNumber: 3, flexslotUnlocked: 1 } }),
        flexEvent({ tick: 40, clock: 400, data: { teamNumber: 2, flexslotUnlocked: 3 } }),
        // Duplicate / replayed message must not inflate past 3.
        flexEvent({ tick: 41, clock: 401, data: { teamNumber: 2, flexslotUnlocked: 3 } }),
        // snake_case fixture still parses.
        flexEvent({ tick: 50, clock: 500, data: { team_number: 3, flexslot_unlocked: 2 } }),
    ];

    assert.equal(buildAt(records, 1, 150, { gameEvents: events, team: 2 }).unlockedFlexSlots, 1);
    assert.equal(buildAt(records, 1, 250, { gameEvents: events, team: 2 }).unlockedFlexSlots, 2);
    assert.equal(buildAt(records, 1, 250, { gameEvents: events, team: 2 }).unlockedMainSlots, 11);
    assert.equal(buildAt(records, 1, null, { gameEvents: events, team: 2 }).unlockedFlexSlots, 3);
    assert.equal(buildAt(records, 1, null, { gameEvents: events, team: 2 }).unlockedMainSlots, 12);
    assert.equal(buildAt(records, 1, 350, { gameEvents: events, team: 3 }).unlockedFlexSlots, 1);
    assert.equal(buildAt(records, 1, null, { gameEvents: events, team: 3 }).unlockedFlexSlots, 2);
    assert.equal(buildAt(records, 1, null, { gameEvents: events, team: 3 }).unlockedMainSlots, 11);

    // 0-based index observation → count = max + 1.
    assert.equal(unlockedFlexSlotsFromEvents([
        flexEvent({ clock: 1, data: { teamNumber: 2, flexslotUnlocked: 0 } }),
        flexEvent({ clock: 2, data: { teamNumber: 2, flexslotUnlocked: 1 } }),
    ], 2), 2);
});

test('flex slots: late-join floor when mainItems.length > 9 with 0 FlexSlotUnlocked events', () => {
    const records = [];
    for (let i = 0; i < 11; i++) {
        records.push(row({
            type: 'item_changed', tick: i + 1, clock: i + 1, changeName: 'added', itemType: 'upgrade',
            item: 8_100_000 + i, name: `Main ${i}`, slot: i % 3 === 0 ? 'weapon' : i % 3 === 1 ? 'vitality' : 'spirit',
        }));
    }
    const build = buildAt(records, 1, null, { gameEvents: [], team: 2 });
    assert.equal(build.mainItems.length, 11);
    assert.equal(build.unlockedFlexSlots, 2); // min(3, 11 - 9)
    assert.equal(build.unlockedMainSlots, 11);
    assert.equal(resolveUnlockedFlexSlots({ gameEvents: [], team: 2 }, 12, null), 3);
    assert.equal(resolveUnlockedFlexSlots({ gameEvents: [], team: 2 }, 9, null), 0);
});

test('flex slots: missing objectives/gameEvents/team defaults to unlockedFlexSlots 3 / main 12', () => {
    const records = [
        row({ type: 'item_changed', tick: 1, clock: 10, changeName: 'added', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot }),
    ];
    for (const options of [
        undefined, null, {},
        { gameEvents: null, team: 2 },
        { objectives: null, team: 2 },
        { gameEvents: [], team: null },
        { objectives: [], team: null },
        { team: 2 },
    ]) {
        const build = options === undefined ? buildAt(records, 1) : buildAt(records, 1, null, options);
        assert.equal(build.unlockedFlexSlots, 3, JSON.stringify(options));
        assert.equal(build.unlockedMainSlots, 12, JSON.stringify(options));
    }
    // Explicit empty streams + team → 0 (no unlocks yet), not the default.
    const trackedEvents = buildAt(records, 1, null, { gameEvents: [], team: 2 });
    assert.equal(trackedEvents.unlockedFlexSlots, 0);
    assert.equal(trackedEvents.unlockedMainSlots, 9);
    const trackedObj = buildAt(records, 1, null, { objectives: [], team: 2 });
    assert.equal(trackedObj.unlockedFlexSlots, 0);
    assert.equal(trackedObj.unlockedMainSlots, 9);
});

function walkerState(partial = {}) {
    return {
        type: 'objective_state',
        name: WALKER_CLASS,
        tick: 0,
        clock: 0,
        ...partial,
    };
}

function bossKilled(partial = {}) {
    const { data, ...rest } = partial;
    return {
        type: 'objective',
        name: 'BossKilled',
        tick: 0,
        clock: 0,
        ...rest,
        data: { ...(data || {}) },
    };
}

test('walkerDestroyed: m_bDestroyed / m_lifeState; m_iHealth===0 only after positive health', () => {
    assert.equal(walkerDestroyed({ m_bDestroyed: true }, { sawPositiveHealth: false }), true);
    assert.equal(walkerDestroyed({ m_lifeState: 2 }, { sawPositiveHealth: false }), true);
    assert.equal(walkerDestroyed({ m_lifeState: 0 }, { sawPositiveHealth: false }), false);
    // Spawn / pre-init zero health must not false-positive.
    assert.equal(walkerDestroyed({ m_iHealth: 0 }, { sawPositiveHealth: false }), false);
    assert.equal(walkerDestroyed({ m_iHealth: 0 }, { sawPositiveHealth: true }), true);
});

test('flex slots from objectives: 0/1/2/3 enemy Walkers with realistic delta rows', () => {
    const records = [
        row({ type: 'item_changed', tick: 1, clock: 10, changeName: 'added', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot }),
    ];
    // Team 3 Walkers (enemies for team 2). m_iTeamNum only on spawn; later deltas omit it.
    const objectives = [
        walkerState({ entity: 201, clock: 10, tick: 10, m_iTeamNum: 3, m_iHealth: 12000, m_lifeState: 0, m_bDestroyed: false }),
        walkerState({ entity: 201, clock: 100, tick: 100, m_iHealth: 8000 }),
        walkerState({ entity: 202, clock: 20, tick: 20, m_iTeamNum: 3, m_iHealth: 12000, m_lifeState: 0 }),
        walkerState({ entity: 203, clock: 30, tick: 30, m_iTeamNum: 3, m_iHealth: 12000, m_lifeState: 0 }),
        // Own (team 2) Walkers — must never unlock team 2.
        walkerState({ entity: 301, clock: 40, tick: 40, m_iTeamNum: 2, m_iHealth: 12000, m_lifeState: 0 }),
        walkerState({ entity: 301, clock: 50, tick: 50, m_bDestroyed: true, m_lifeState: 2, m_iHealth: 0 }),
    ];
    assert.equal(buildAt(records, 1, null, { objectives, team: 2 }).unlockedFlexSlots, 0);
    assert.equal(unlockedFlexSlotsFromObjectives(objectives, 2, null), 0);

    const after1 = [
        ...objectives,
        walkerState({ entity: 201, clock: 200, tick: 200, m_lifeState: 2, m_iHealth: 0, m_bDestroyed: true }),
    ];
    assert.equal(buildAt(records, 1, null, { objectives: after1, team: 2 }).unlockedFlexSlots, 1);
    assert.equal(buildAt(records, 1, null, { objectives: after1, team: 2 }).unlockedMainSlots, 10);

    const after2 = [
        ...after1,
        walkerState({ entity: 202, clock: 300, tick: 300, m_bDestroyed: true }),
    ];
    assert.equal(buildAt(records, 1, null, { objectives: after2, team: 2 }).unlockedFlexSlots, 2);

    const after3 = [
        ...after2,
        walkerState({ entity: 203, clock: 400, tick: 400, m_lifeState: 1 }),
    ];
    assert.equal(buildAt(records, 1, null, { objectives: after3, team: 2 }).unlockedFlexSlots, 3);
    assert.equal(buildAt(records, 1, null, { objectives: after3, team: 2 }).unlockedMainSlots, 12);
});

test('flex slots from objectives: strict team isolation (enemy Walkers only)', () => {
    const records = [
        row({ type: 'item_changed', tick: 1, clock: 10, changeName: 'added', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot }),
    ];
    // Destroy all three of team 3's Walkers → unlocks team 2, NOT team 3.
    const killTeam3 = [
        walkerState({ entity: 1, clock: 1, m_iTeamNum: 3, m_iHealth: 5000 }),
        walkerState({ entity: 2, clock: 2, m_iTeamNum: 3, m_iHealth: 5000 }),
        walkerState({ entity: 3, clock: 3, m_iTeamNum: 3, m_iHealth: 5000 }),
        walkerState({ entity: 1, clock: 100, m_bDestroyed: true, m_lifeState: 2, m_iHealth: 0 }),
        walkerState({ entity: 2, clock: 200, m_bDestroyed: true, m_lifeState: 2, m_iHealth: 0 }),
        walkerState({ entity: 3, clock: 300, m_bDestroyed: true, m_lifeState: 2, m_iHealth: 0 }),
    ];
    assert.equal(buildAt(records, 1, null, { objectives: killTeam3, team: 2 }).unlockedFlexSlots, 3);
    assert.equal(buildAt(records, 1, null, { objectives: killTeam3, team: 3 }).unlockedFlexSlots, 0);

    // Destroy team 2's Walkers → unlocks team 3 only.
    const killTeam2 = [
        walkerState({ entity: 10, clock: 1, m_iTeamNum: 2, m_iHealth: 5000 }),
        walkerState({ entity: 11, clock: 2, m_iTeamNum: 2, m_iHealth: 5000 }),
        walkerState({ entity: 10, clock: 100, m_bDestroyed: true }),
        walkerState({ entity: 11, clock: 200, m_lifeState: 2 }),
    ];
    assert.equal(buildAt(records, 1, null, { objectives: killTeam2, team: 3 }).unlockedFlexSlots, 2);
    assert.equal(buildAt(records, 1, null, { objectives: killTeam2, team: 2 }).unlockedFlexSlots, 0);
});

test('flex slots from objectives: point-in-time clock filtering', () => {
    const records = [
        row({ type: 'item_changed', tick: 1, clock: 10, changeName: 'added', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot }),
    ];
    const objectives = [
        walkerState({ entity: 1, clock: 10, m_iTeamNum: 3, m_iHealth: 9000 }),
        walkerState({ entity: 2, clock: 20, m_iTeamNum: 3, m_iHealth: 9000 }),
        walkerState({ entity: 3, clock: 30, m_iTeamNum: 3, m_iHealth: 9000 }),
        walkerState({ entity: 1, clock: 100, m_bDestroyed: true, m_lifeState: 2, m_iHealth: 0 }),
        walkerState({ entity: 2, clock: 200, m_bDestroyed: true, m_lifeState: 2, m_iHealth: 0 }),
        walkerState({ entity: 3, clock: 300, m_bDestroyed: true, m_lifeState: 2, m_iHealth: 0 }),
    ];
    assert.equal(buildAt(records, 1, 50, { objectives, team: 2 }).unlockedFlexSlots, 0);
    assert.equal(buildAt(records, 1, 100, { objectives, team: 2 }).unlockedFlexSlots, 1);
    assert.equal(buildAt(records, 1, 200, { objectives, team: 2 }).unlockedFlexSlots, 2);
    assert.equal(buildAt(records, 1, 300, { objectives, team: 2 }).unlockedFlexSlots, 3);
    assert.equal(unlockedFlexSlotsFromObjectives(objectives, 2, 150), 1);
});

test('flex slots from objectives: BossKilled + no double-count with objective_state', () => {
    const records = [
        row({ type: 'item_changed', tick: 1, clock: 10, changeName: 'added', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot }),
    ];
    const objectives = [
        walkerState({ entity: 55, clock: 10, m_iTeamNum: 3, m_iHealth: 8000 }),
        walkerState({ entity: 55, clock: 100, m_bDestroyed: true, m_lifeState: 2, m_iHealth: 0 }),
        bossKilled({
            clock: 100.1, tick: 101,
            data: {
                entityKilled: 55,
                entityKilledClassName: WALKER_CLASS,
                objectiveTeam: 3,
            },
        }),
        // BossKilled-only Walker (no prior objective_state destroy) still counts once.
        bossKilled({
            clock: 200, tick: 200,
            data: {
                entityKilled: 66,
                entityKilledClassName: WALKER_CLASS,
                objectiveTeam: 3,
            },
        }),
        // Non-Walker BossKilled must not count.
        bossKilled({
            clock: 210, tick: 210,
            data: {
                entityKilled: 77,
                entityKilledClassName: 'CNPC_TrooperBoss',
                objectiveTeam: 3,
            },
        }),
    ];
    assert.equal(unlockedFlexSlotsFromObjectives(objectives, 2, null), 2);
    assert.equal(buildAt(records, 1, null, { objectives, team: 2 }).unlockedFlexSlots, 2);

    // objectives present → ignore bogus/inverted FlexSlotUnlocked for the wrong team.
    const bogusEvents = [
        flexEvent({ clock: 50, data: { teamNumber: 2, flexslotUnlocked: 3 } }),
    ];
    assert.equal(buildAt(records, 1, null, {
        objectives: [],
        gameEvents: bogusEvents,
        team: 2,
    }).unlockedFlexSlots, 0);
    assert.equal(buildAt(records, 1, null, {
        objectives,
        gameEvents: bogusEvents,
        team: 2,
    }).unlockedFlexSlots, 2);
});

test('flex slots from objectives: unlock positions 10 → 5 → 11 via buildBodyHtml', () => {
    const records = [
        row({ type: 'item_changed', tick: 1, clock: 10, changeName: 'added', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot }),
    ];
    const base = [
        walkerState({ entity: 1, clock: 1, m_iTeamNum: 3, m_iHealth: 5000 }),
        walkerState({ entity: 2, clock: 2, m_iTeamNum: 3, m_iHealth: 5000 }),
        walkerState({ entity: 3, clock: 3, m_iTeamNum: 3, m_iHealth: 5000 }),
    ];
    assert.deepEqual([...FLEX_SLOT_ORDER], [10, 5, 11]);

    const zero = buildBodyHtml(buildAt(records, 1, null, { objectives: base, team: 2 }));
    assert.deepEqual(lockedCellIndices(zero), [5, 10, 11]);

    const one = buildBodyHtml(buildAt(records, 1, null, {
        objectives: [...base, walkerState({ entity: 1, clock: 100, m_bDestroyed: true })],
        team: 2,
    }));
    assert.deepEqual(lockedCellIndices(one), [5, 11]); // unlocked cell 10

    const two = buildBodyHtml(buildAt(records, 1, null, {
        objectives: [
            ...base,
            walkerState({ entity: 1, clock: 100, m_bDestroyed: true }),
            walkerState({ entity: 2, clock: 200, m_bDestroyed: true }),
        ],
        team: 2,
    }));
    assert.deepEqual(lockedCellIndices(two), [11]); // unlocked 10 then 5

    const three = buildBodyHtml(buildAt(records, 1, null, {
        objectives: [
            ...base,
            walkerState({ entity: 1, clock: 100, m_bDestroyed: true }),
            walkerState({ entity: 2, clock: 200, m_bDestroyed: true }),
            walkerState({ entity: 3, clock: 300, m_bDestroyed: true }),
        ],
        team: 2,
    }));
    assert.deepEqual(lockedCellIndices(three), []);
});

test('flex slots from objectives: late-join floor still applies', () => {
    const records = [];
    for (let i = 0; i < 11; i++) {
        records.push(row({
            type: 'item_changed', tick: i + 1, clock: i + 1, changeName: 'added', itemType: 'upgrade',
            item: 8_200_000 + i, name: `Main ${i}`, slot: i % 3 === 0 ? 'weapon' : i % 3 === 1 ? 'vitality' : 'spirit',
        }));
    }
    const build = buildAt(records, 1, null, { objectives: [], team: 2 });
    assert.equal(build.mainItems.length, 11);
    assert.equal(build.unlockedFlexSlots, 2);
    assert.equal(resolveUnlockedFlexSlots({ objectives: [], team: 2 }, 12, null), 3);
    assert.equal(resolveUnlockedFlexSlots({ objectives: [], team: 2 }, 9, null), 0);
});

test('(d) late-join CDN inventory via ability_added upgrade, then sold/upgraded', () => {
    const records = [
        row({ type: 'ability_added', tick: 1000, clock: 200, itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot, tier: WEAPON.tier, cost: WEAPON.cost, entity: 77 }),
        row({ type: 'ability_added', tick: 1000, clock: 200, itemType: 'upgrade', item: SPIRIT.id, name: SPIRIT.name, slot: SPIRIT.slot, tier: SPIRIT.tier, cost: SPIRIT.cost, entity: 78 }),
        // Later duplicate item_changed must not inflate counts.
        row({ type: 'item_changed', tick: 1000, clock: 200, changeName: 'added', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot, tier: WEAPON.tier, cost: WEAPON.cost }),
        row({ type: 'item_changed', tick: 1100, clock: 220, changeName: 'added', itemType: 'upgrade', item: SPIRIT.id, name: SPIRIT.name, slot: SPIRIT.slot, tier: SPIRIT.tier, cost: SPIRIT.cost }),
        // Sell weapon via entity ability_removed (no itemType) after join.
        row({ type: 'ability_removed', tick: 1200, clock: 240, item: WEAPON.id, name: WEAPON.name, entity: 77 }),
        // Upgrade spirit component-style into Leech.
        row({ type: 'item_changed', tick: 1300, clock: 260, changeName: 'removed', itemType: 'upgrade', item: SPIRIT.id, name: SPIRIT.name }),
        row({ type: 'ability_removed', tick: 1300, clock: 260, item: SPIRIT.id, name: SPIRIT.name, entity: 78 }),
        row({ type: 'item_changed', tick: 1300, clock: 260, changeName: 'added', itemType: 'upgrade', item: LEECH.id, name: LEECH.name, slot: LEECH.slot, tier: LEECH.tier, cost: LEECH.cost }),
        row({ type: 'ability_added', tick: 1300, clock: 260, itemType: 'upgrade', item: LEECH.id, name: LEECH.name, slot: LEECH.slot, entity: 79 }),
    ];

    const afterJoin = buildAt(records, 1, 220);
    assert.equal(afterJoin.totalItems, 2);

    const end = buildAt(records, 1);
    assert.equal(end.totalItems, 1);
    assert.equal(end.items.vitality[0].id, LEECH.id);
    assert.equal(end.items.weapon.length, 0);
    assert.equal(end.items.spirit.length, 0);
});

test('late-join CDN ability_added/ability_removed with itemType upgrade dedupes by entity/item', () => {
    const records = [
        row({ type: 'ability_added', tick: 1000, clock: 200, itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot, tier: WEAPON.tier, cost: WEAPON.cost, entity: 77 }),
        row({ type: 'ability_added', tick: 1000, clock: 200, itemType: 'upgrade', item: SPIRIT.id, name: SPIRIT.name, slot: SPIRIT.slot, tier: SPIRIT.tier, cost: SPIRIT.cost, entity: 78 }),
        row({ type: 'item_changed', tick: 1000, clock: 200, changeName: 'added', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: WEAPON.slot, tier: WEAPON.tier, cost: WEAPON.cost, entity: 77 }),
        row({ type: 'item_changed', tick: 1100, clock: 220, changeName: 'added', itemType: 'upgrade', item: SPIRIT.id, name: SPIRIT.name, slot: SPIRIT.slot, tier: SPIRIT.tier, cost: SPIRIT.cost, entity: 78 }),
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
        row({ type: 'item_changed', tick: 1, clock: 10, changeName: 'added', itemType: 'upgrade', item: WEAPON.id, slot: 'weapon', tier: 2, cost: 1600 }),
        row({ type: 'item_changed', tick: 2, clock: 11, changeName: 'added', itemType: 'upgrade', item: VITALITY.id, slot: 'vitality', tier: 2, cost: 1600 }),
        row({ type: 'item_changed', tick: 3, clock: 12, changeName: 'added', itemType: 'upgrade', item: SPIRIT.id, slot: 'spirit', tier: 2, cost: 1600 }),
        row({ type: 'item_changed', tick: 4, clock: 13, changeName: 'added', itemType: 'upgrade', item: COMPONENT.id, slot: 'backpack' }),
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

test('ability unlock + carried-forward upgrades; ability_state omits itemType; innate filtered', () => {
    const records = [
        row({ type: 'ability_added', tick: 1, clock: 5, itemType: 'ability', item: SIGNATURE.id, name: SIGNATURE.name, className: SIGNATURE.className, entity: 9, upgrades: 0 }),
        row({ type: 'ability_added', tick: 1, clock: 5, itemType: 'ability', item: ULTIMATE.id, name: ULTIMATE.name, className: ULTIMATE.className, entity: 10, upgrades: 0 }),
        row({ type: 'ability_added', tick: 1, clock: 5, itemType: 'ability', item: INNATE_ZIP.id, name: INNATE_ZIP.name, className: INNATE_ZIP.className, entity: 11, upgrades: 0 }),
        row({ type: 'ability_added', tick: 1, clock: 5, itemType: 'ability', item: MELEE.id, name: MELEE.name, className: MELEE.className, entity: 12, upgrades: 0 }),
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
    assert.deepEqual(at20.abilities.map((a) => [a.id, a.tier, a.unlocked]).sort((a, b) => a[0] - b[0]), [
        [SIGNATURE.id, 1, true],
        [ULTIMATE.id, 0, true],
    ]);

    const end = buildAt(records, 1);
    assert.equal(end.abilities.length, 1);
    assert.equal(end.abilities[0].id, SIGNATURE.id);
    assert.equal(end.abilities[0].unlocked, true);
    assert.equal(end.abilities[0].tier, 3);
    assert.equal(end.abilities[0].apSpent, 8);
    assert.equal(end.totalApSpent, 8);
});

test('upgradeInfo bits: locked → unlocked T0 → T1 → T2 → T3 across clocks; carry-forward when omitted', () => {
    assert.deepEqual(abilityProgressFromUpgradeInfo(0), { unlocked: false, tier: 0 });
    assert.deepEqual(abilityProgressFromUpgradeInfo(upgradeInfoBits(1)), { unlocked: true, tier: 0 });
    assert.deepEqual(abilityProgressFromUpgradeInfo(upgradeInfoBits(3)), { unlocked: true, tier: 1 });
    assert.deepEqual(abilityProgressFromUpgradeInfo(upgradeInfoBits(7)), { unlocked: true, tier: 2 });
    assert.deepEqual(abilityProgressFromUpgradeInfo(upgradeInfoBits(15)), { unlocked: true, tier: 3 });
    assert.equal(abilityProgressFromUpgradeInfo(null), null);

    // Prefer upgradeInfo over collapsing upgrades:0.
    assert.deepEqual(
        resolveAbilityProgress({ upgradeInfo: 0, upgrades: 0 }, null),
        { unlocked: false, tier: 0 },
    );
    assert.deepEqual(
        resolveAbilityProgress({ upgradeInfo: upgradeInfoBits(1), upgrades: 0 }, null),
        { unlocked: true, tier: 0 },
    );

    const records = [
        row({ type: 'ability_added', tick: 1, clock: 10, itemType: 'ability', item: SIGNATURE.id, name: SIGNATURE.name, className: SIGNATURE.className, entity: 1, upgradeInfo: 0 }),
        row({ type: 'ability_state', tick: 2, clock: 20, item: SIGNATURE.id, entity: 1, upgradeInfo: upgradeInfoBits(1) }),
        row({ type: 'ability_state', tick: 3, clock: 30, item: SIGNATURE.id, entity: 1, upgradeInfo: upgradeInfoBits(3) }),
        row({ type: 'ability_state', tick: 4, clock: 40, item: SIGNATURE.id, entity: 1, upgradeInfo: upgradeInfoBits(7) }),
        // Omit upgradeInfo — carry unlocked + tier forward.
        row({ type: 'ability_state', tick: 5, clock: 50, item: SIGNATURE.id, entity: 1, cooldownEnd: 51 }),
        row({ type: 'ability_state', tick: 6, clock: 60, item: SIGNATURE.id, entity: 1, upgradeInfo: upgradeInfoBits(15) }),
    ];

    assert.deepEqual(buildAt(records, 1, 10).abilities[0], {
        id: SIGNATURE.id, name: SIGNATURE.name, unlocked: false, tier: 0, apSpent: 0,
    });
    assert.deepEqual(buildAt(records, 1, 20).abilities[0], {
        id: SIGNATURE.id, name: SIGNATURE.name, unlocked: true, tier: 0, apSpent: 0,
    });
    assert.equal(buildAt(records, 1, 30).abilities[0].tier, 1);
    assert.equal(buildAt(records, 1, 30).abilities[0].apSpent, 1);
    assert.equal(buildAt(records, 1, 40).abilities[0].tier, 2);
    assert.equal(buildAt(records, 1, 40).abilities[0].apSpent, 3);
    // Clock 50: upgradeInfo omitted — still T2 unlocked.
    assert.deepEqual(buildAt(records, 1, 50).abilities[0], {
        id: SIGNATURE.id, name: SIGNATURE.name, unlocked: true, tier: 2, apSpent: 3,
    });
    assert.deepEqual(buildAt(records, 1, 60).abilities[0], {
        id: SIGNATURE.id, name: SIGNATURE.name, unlocked: true, tier: 3, apSpent: 8,
    });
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
        row({ type: 'item_changed', tick: 1, clock: null, changeName: 'added', itemType: 'upgrade', item: WEAPON.id, name: WEAPON.name, slot: 'weapon' }),
        row({ type: 'item_changed', tick: 2, clock: 50, changeName: 'added', itemType: 'upgrade', item: SPIRIT.id, name: SPIRIT.name, slot: 'spirit', player: 2 }),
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

test('hudCapCount clamps to a fixed slot budget', () => {
    assert.equal(hudCapCount(0, 12), 0);
    assert.equal(hudCapCount(5, 12), 5);
    assert.equal(hudCapCount(12, 12), 12);
    assert.equal(hudCapCount(14, 12), 12);
    assert.equal(hudCapCount(5, 4), 4);
});

test('buildBodyHtml normal match: strictly 12 main + 4 active, no Holiday section', () => {
    const emptyItems = { weapon: [], vitality: [], spirit: [], other: [] };
    const mainItems = [
        { id: WEAPON.id, name: WEAPON.name, slot: 'weapon', tier: 2, cost: 1600, active: false, holiday: false },
        { id: VITALITY.id, name: VITALITY.name, slot: 'vitality', tier: 2, cost: 1600, active: false, holiday: false },
        { id: SPIRIT.id, name: SPIRIT.name, slot: 'spirit', tier: 2, cost: 1600, active: false, holiday: false },
        { id: WARP_STONE.id, name: WARP_STONE.name, slot: 'vitality', tier: 3, cost: 3200, active: true, holiday: false },
        { id: COMPONENT.id, name: COMPONENT.name, slot: 'weapon', tier: 1, cost: 800, active: false, holiday: false },
        // Extra past 12 must not create a 3rd row.
        ...Array.from({ length: 10 }, (_, i) => ({
            id: 8_000_000 + i, name: `Extra ${i}`, slot: 'weapon', tier: 1, cost: 500, active: false, holiday: false,
        })),
    ];
    const actives = [
        ...mainItems.filter((i) => i.active),
        { id: 8_000_100, name: 'Extra Active', slot: 'spirit', tier: 2, cost: 1600, active: true, holiday: false },
        { id: 8_000_101, name: 'Extra Active 2', slot: 'spirit', tier: 2, cost: 1600, active: true, holiday: false },
        { id: 8_000_102, name: 'Extra Active 3', slot: 'spirit', tier: 2, cost: 1600, active: true, holiday: false },
        { id: 8_000_103, name: 'Extra Active 4', slot: 'spirit', tier: 2, cost: 1600, active: true, holiday: false },
    ];
    assert.ok(mainItems.length > 12);
    assert.ok(actives.length > 4);

    const html = buildBodyHtml({
        hasData: true,
        totalItems: mainItems.length,
        items: emptyItems,
        orderedItems: mainItems,
        mainItems,
        holidayItems: [],
        activeItems: actives,
        maxActiveSlots: 4,
        isHolidayEvent: false,
        totalApSpent: 1,
        abilities: [
            { id: SIGNATURE.id, name: SIGNATURE.name, unlocked: false, tier: 0, apSpent: 0 },
            { id: ULTIMATE.id, name: ULTIMATE.name, unlocked: true, tier: 1, apSpent: 1 },
            { id: 10116178, name: 'Sleep Dagger', tier: 0, apSpent: 0 },
            { id: 152191637, name: 'Hyper Beam', unlocked: false, tier: 0, apSpent: 0 },
        ],
    });

    assert.match(html, /class="build-hud"/);
    assert.doesNotMatch(html, /is-holiday|build-holiday|>Holiday</);
    assert.doesNotMatch(html, /build-slot|>Weapon<|>Vitality<|>Spirit<|>Other</);
    assert.doesNotMatch(html, /build-tier|>T[1-4]</);

    const mainBlock = html.match(/<ul class="build-hud-items">([\s\S]*?)<\/ul>/)[1];
    assert.equal((mainBlock.match(/<li\b/g) || []).length, 12);
    assert.equal((mainBlock.match(/is-empty/g) || []).length, 0); // first 12 filled
    assert.doesNotMatch(html, /Extra 9/); // 13th+ main item dropped from HUD

    const activeBlock = html.match(/<ul class="build-hud-actives">([\s\S]*?)<\/ul>/)[1];
    assert.equal((activeBlock.match(/<li\b/g) || []).length, 4);
    assert.doesNotMatch(html, /Extra Active 4/); // 5th active capped away
    assert.match(html, /build-tile is-vitality is-active/);

    assert.match(html, /class="build-abilities"/);
    assert.equal((html.match(/build-popover-locked/g) || []).length, 2);
    assert.equal((html.match(/build-pips/g) || []).length, 2);
});

test('buildBodyHtml holiday match: 12 main + 5 actives + 4-slot Holiday row', () => {
    const emptyItems = { weapon: [], vitality: [], spirit: [], other: [] };
    const mainItems = [
        { id: WEAPON.id, name: WEAPON.name, slot: 'weapon', tier: 2, cost: 1600, active: false, holiday: false },
        { id: SPIRIT.id, name: SPIRIT.name, slot: 'spirit', tier: 2, cost: 1600, active: false, holiday: false },
        { id: WARP_STONE.id, name: WARP_STONE.name, slot: 'vitality', tier: 3, cost: 3200, active: true, holiday: false },
        { id: COLD_FRONT.id, name: COLD_FRONT.name, slot: 'spirit', tier: 2, cost: 1600, active: true, holiday: false },
        { id: MAJESTIC_LEAP.id, name: MAJESTIC_LEAP.name, slot: 'vitality', tier: 3, cost: 3200, active: true, holiday: false },
    ];
    const holidayItems = [
        { id: HAND_WARMERS.id, name: HAND_WARMERS.name, slot: 'weapon', tier: 1, cost: 800, active: false, holiday: true },
        { id: SUGAR_COOKIE.id, name: SUGAR_COOKIE.name, slot: 'spirit', tier: 1, cost: 800, active: true, holiday: true },
        { id: 382309054, name: 'Christmas Cracker', slot: 'other', tier: 1, cost: 500, active: false, holiday: true },
    ];
    const activeItems = [
        ...mainItems.filter((i) => i.active),
        { id: SUGAR_COOKIE.id, name: SUGAR_COOKIE.name, slot: 'spirit', tier: 1, cost: 800, active: true, holiday: true },
        { id: 8_000_201, name: 'Fifth Active', slot: 'spirit', tier: 2, cost: 1600, active: true, holiday: false },
    ];

    const html = buildBodyHtml({
        hasData: true,
        totalItems: mainItems.length + holidayItems.length,
        items: emptyItems,
        orderedItems: [...mainItems, ...holidayItems],
        mainItems,
        holidayItems,
        activeItems,
        maxActiveSlots: 5,
        isHolidayEvent: true,
        totalApSpent: 0,
        abilities: [
            { id: SIGNATURE.id, name: SIGNATURE.name, unlocked: true, tier: 0, apSpent: 0 },
        ],
    });

    assert.match(html, /class="build-hud is-holiday"/);
    assert.match(html, /class="build-hud-actives is-holiday"/);
    assert.match(html, /class="build-holiday"/);
    assert.match(html, /<h3>Holiday<\/h3>/);

    const mainBlock = html.match(/<ul class="build-hud-items">([\s\S]*?)<\/ul>/)[1];
    assert.equal((mainBlock.match(/<li\b/g) || []).length, 12);

    const activeBlock = html.match(/<ul class="build-hud-actives is-holiday">([\s\S]*?)<\/ul>/)[1];
    assert.equal((activeBlock.match(/<li\b/g) || []).length, 5); // exactly 5, no 6th cell
    assert.match(html, /Fifth Active/);

    const holidayBlock = html.match(/<ul class="build-holiday-items">([\s\S]*?)<\/ul>/)[1];
    assert.equal((holidayBlock.match(/<li\b/g) || []).length, 4);
    assert.equal((holidayBlock.match(/is-empty/g) || []).length, 1); // 3 filled + 1 empty
    assert.match(html, /Hand Warmers/);
    assert.match(html, /Christmas Cracker/);
    assert.match(html, /Sugar Cookie/);
});

test('buildBodyHtml empty / no-data fallbacks', () => {
    assert.equal(buildBodyHtml({ hasData: false }), '<p class="build-empty">No item data for this match</p>');

    // Zero-item player with hasData: always render empty HUD + 4 ability slots (no "No items" copy).
    const empty = buildBodyHtml({
        hasData: true,
        totalItems: 0,
        items: { weapon: [], vitality: [], spirit: [], other: [] },
        orderedItems: [],
        mainItems: [],
        holidayItems: [],
        activeItems: [],
        maxActiveSlots: 4,
        isHolidayEvent: false,
        unlockedFlexSlots: 0,
        unlockedMainSlots: 9,
        abilities: [],
        totalApSpent: 0,
    });
    assert.doesNotMatch(empty, /No items bought yet/);
    assert.match(empty, /class="build-hud"/);
    assert.match(empty, /class="build-abilities"/);
    assert.match(empty, /0 AP/);
    const mainBlock = empty.match(/<ul class="build-hud-items">([\s\S]*?)<\/ul>/)[1];
    assert.equal((mainBlock.match(/<li\b/g) || []).length, 12);
    assert.equal((mainBlock.match(/is-locked/g) || []).length, 3); // flex 10/5/11 locked
    const activeBlock = empty.match(/<ul class="build-hud-actives">([\s\S]*?)<\/ul>/)[1];
    assert.equal((activeBlock.match(/<li\b/g) || []).length, 4);
    assert.equal((activeBlock.match(/is-empty/g) || []).length, 4);
    const abilityLis = empty.match(/<section class="build-abilities">[\s\S]*?<ul>([\s\S]*?)<\/ul>/)[1];
    assert.equal((abilityLis.match(/<li\b/g) || []).length, 4);
    assert.equal((abilityLis.match(/build-popover-locked/g) || []).length, 4);
    assert.doesNotMatch(empty, /class="build-holiday"/);
});

test('buildAt hero catalog fills locked abilities when extract has no signature rows', () => {
    // Seven (hero 2): signature1…4 catalog. Empty extract → 4 named locked abilities, 0 AP.
    const catalog = heroBuildAbilityIds(2);
    assert.ok(catalog && catalog.length === 4, 'Seven catalog');
    const empty = buildAt([{ type: 'item_changed', player: 2, clock: 0, changeName: 'added', item: WEAPON.id, itemType: 'upgrade' }], 1, 60, { hero: 2 });
    // Player 1 has no rows but stream hasData; abilities come from catalog.
    assert.equal(empty.hasData, true);
    assert.equal(empty.totalItems, 0);
    assert.deepEqual(empty.abilities.map((a) => a.id), [...catalog]);
    assert.ok(empty.abilities.every((a) => a.unlocked === false && a.tier === 0 && a.apSpent === 0));
    assert.ok(empty.abilities.every((a) => typeof a.name === 'string' && a.name.length > 0 && a.name !== String(a.id)));
    assert.equal(empty.totalApSpent, 0);
    assert.match(buildBodyHtml(empty), /Lightning Ball/);
    assert.match(buildBodyHtml(empty), /Storm Cloud/);
    assert.doesNotMatch(buildBodyHtml(empty), /No items bought yet/);

    // Extract ability_added wins over the catalog for that id; others stay locked placeholders.
    const lightning = catalog[0];
    const withRow = buildAt([
        {
            type: 'ability_added', player: 1, clock: 10, item: lightning, itemType: 'ability',
            className: 'citadel_ability_lightning_ball', name: 'Lightning Ball',
            upgradeInfo: upgradeInfoBits(0b0011), // unlocked T1
        },
    ], 1, 60, { hero: 2 });
    assert.equal(withRow.abilities.length, 4);
    assert.deepEqual(withRow.abilities[0], {
        id: lightning, name: 'Lightning Ball', unlocked: true, tier: 1, apSpent: 1,
    });
    assert.ok(withRow.abilities.slice(1).every((a) => a.unlocked === false && a.apSpent === 0));
    assert.equal(withRow.totalApSpent, 1);

    // Without hero option, empty extract abilities stay empty (no invented ids).
    const noHero = buildAt([
        { type: 'item_changed', player: 1, clock: 0, changeName: 'added', item: WEAPON.id, itemType: 'upgrade' },
    ], 1, 60);
    assert.equal(noHero.abilities.length, 0);
    assert.equal(noHero.totalItems, 1);
});

test('buildBodyHtml zero items still shows abilities when present', () => {
    const html = buildBodyHtml({
        hasData: true,
        totalItems: 0,
        items: { weapon: [], vitality: [], spirit: [], other: [] },
        orderedItems: [],
        mainItems: [],
        holidayItems: [],
        activeItems: [],
        maxActiveSlots: 4,
        isHolidayEvent: false,
        unlockedFlexSlots: 3,
        unlockedMainSlots: 12,
        totalApSpent: 1,
        abilities: [
            { id: SIGNATURE.id, name: SIGNATURE.name, unlocked: true, tier: 1, apSpent: 1 },
            { id: 1, name: 'Ability 2', unlocked: true, tier: 0, apSpent: 0 },
            { id: 2, name: 'Ability 3', unlocked: false, tier: 0, apSpent: 0 },
        ],
    });
    assert.doesNotMatch(html, /No items bought yet/);
    assert.match(html, /class="build-hud"/);
    assert.match(html, new RegExp(SIGNATURE.name));
    assert.match(html, /Ability 2/);
    assert.match(html, /Ability 3/);
    assert.match(html, /1 AP/);
    const abilityLis = html.match(/<section class="build-abilities">[\s\S]*?<ul>([\s\S]*?)<\/ul>/)[1];
    assert.equal((abilityLis.match(/<li\b/g) || []).length, 4); // pad to 4
    assert.equal((abilityLis.match(/build-popover-locked/g) || []).length, 2); // locked ab + empty pad
    assert.equal((abilityLis.match(/build-pips/g) || []).length, 2);
    const mainBlock = html.match(/<ul class="build-hud-items">([\s\S]*?)<\/ul>/)[1];
    assert.equal((mainBlock.match(/<li\b/g) || []).length, 12);
    assert.equal((mainBlock.match(/is-empty/g) || []).length, 12);
});

/** Parse the 12 main-grid `<li>` tiles in DOM (row-major) order. */
function mainTiles(html) {
    const main = html.includes('build-hud-items')
        ? (html.match(/<ul class="build-hud-items">([\s\S]*?)<\/ul>/)?.[1] ?? '')
        : html;
    return [...main.matchAll(/<li\b([^>]*)>/g)].map((m) => {
        const attrs = m[1];
        const cls = attrs.match(/class="([^"]*)"/)?.[1] ?? '';
        const title = attrs.match(/title="([^"]*)"/)?.[1] ?? null;
        const locked = cls.includes('is-locked');
        const empty = cls.includes('is-empty');
        return {
            locked,
            empty: empty && !locked,
            filled: !empty && !locked,
            title,
        };
    });
}

/** Count locked flex tiles in the 6×2 main HUD grid. */
function lockedFlexInMain(html) {
    const tiles = mainTiles(html);
    const locked = tiles.filter((t) => t.locked).length;
    const aria = (html.match(/aria-label="Locked flex slot"/g) || []).length;
    assert.equal(locked, aria, 'title and aria-label counts must match');
    return locked;
}

/** Plain empty recesses in the main grid (unlocked, not hatched-locked). */
function plainEmptyInMain(html) {
    return mainTiles(html).filter((t) => t.empty).length;
}

/** Indices of locked cells in the 6×2 main grid. */
function lockedCellIndices(html) {
    return mainTiles(html)
        .map((t, i) => (t.locked ? i : -1))
        .filter((i) => i >= 0);
}

function syntheticBuild(overrides = {}) {
    return {
        hasData: true,
        totalItems: 2,
        items: { weapon: [], vitality: [], spirit: [], other: [] },
        orderedItems: [
            { id: WEAPON.id, name: WEAPON.name, slot: 'weapon', tier: 2, cost: 1600, active: false, holiday: false },
            { id: SPIRIT.id, name: SPIRIT.name, slot: 'spirit', tier: 2, cost: 1600, active: false, holiday: false },
        ],
        mainItems: [
            { id: WEAPON.id, name: WEAPON.name, slot: 'weapon', tier: 2, cost: 1600, active: false, holiday: false },
            { id: SPIRIT.id, name: SPIRIT.name, slot: 'spirit', tier: 2, cost: 1600, active: false, holiday: false },
        ],
        holidayItems: [],
        activeItems: [],
        maxActiveSlots: 4,
        isHolidayEvent: false,
        unlockedFlexSlots: 3,
        unlockedMainSlots: 12,
        abilities: [{ id: SIGNATURE.id, name: SIGNATURE.name, unlocked: true, tier: 0, apSpent: 0 }],
        totalApSpent: 0,
        ...overrides,
    };
}

test('flex layout constants: FLEX_SLOT_ORDER / MAIN_SLOT_ORDER match in-game 6×2', () => {
    assert.deepEqual([...FLEX_SLOT_ORDER], [10, 5, 11]);
    assert.deepEqual([...MAIN_SLOT_ORDER], [0, 1, 2, 3, 4, 6, 7, 8, 9, 10, 5, 11]);
    assert.deepEqual([...lockedFlexCells(0)].sort((a, b) => a - b), [5, 10, 11]);
    assert.deepEqual([...lockedFlexCells(1)].sort((a, b) => a - b), [5, 11]);
    assert.deepEqual([...lockedFlexCells(2)].sort((a, b) => a - b), [11]);
    assert.deepEqual([...lockedFlexCells(3)], []);
});

test('hudMainTilesHtml: 0 flex unlocked → locked cells {5,10,11}', () => {
    const html = `<ul class="build-hud-items">${hudMainTilesHtml([
        { id: WEAPON.id, name: WEAPON.name, slot: 'weapon' },
        { id: SPIRIT.id, name: SPIRIT.name, slot: 'spirit' },
    ], 0)}</ul>`;
    assert.equal((html.match(/<li\b/g) || []).length, 12);
    assert.deepEqual(lockedCellIndices(html), [5, 10, 11]);
    assert.equal(lockedFlexInMain(html), 3);
    assert.equal(plainEmptyInMain(html), 7);
    // Purchase order fills MAIN_SLOT_ORDER: items land in cells 0 and 1
    const tiles = mainTiles(html);
    assert.equal(tiles[0].title, WEAPON.name);
    assert.equal(tiles[1].title, SPIRIT.name);
    assert.equal(tiles[2].empty, true);
    assert.match(html, /class="build-tile is-empty is-locked"/);
});

test('hudMainTilesHtml: legacy unlockedMainSlots 9 → same locked set as flex 0', () => {
    const viaFlex = lockedCellIndices(`<ul class="build-hud-items">${hudMainTilesHtml([], 0)}</ul>`);
    const viaMain = lockedCellIndices(`<ul class="build-hud-items">${hudMainTilesHtml([], 9)}</ul>`);
    assert.deepEqual(viaFlex, [5, 10, 11]);
    assert.deepEqual(viaMain, [5, 10, 11]);
});

test('buildBodyHtml: 0 / 1 / 2 / 3 flex unlocked → exact locked cells {5,10,11} / {5,11} / {11} / {}', () => {
    const zero = buildBodyHtml(syntheticBuild({ unlockedFlexSlots: 0, unlockedMainSlots: 9 }));
    assert.deepEqual(lockedCellIndices(zero), [5, 10, 11]);
    assert.equal(lockedFlexInMain(zero), 3);
    assert.equal(plainEmptyInMain(zero), 7);
    assert.match(zero, /title="Locked flex slot"/);
    assert.match(zero, /aria-label="Locked flex slot"/);

    const one = buildBodyHtml(syntheticBuild({ unlockedFlexSlots: 1, unlockedMainSlots: 10 }));
    assert.deepEqual(lockedCellIndices(one), [5, 11]);
    assert.equal(lockedFlexInMain(one), 2);
    assert.equal(plainEmptyInMain(one), 8);

    const two = buildBodyHtml(syntheticBuild({ unlockedFlexSlots: 2, unlockedMainSlots: 11 }));
    assert.deepEqual(lockedCellIndices(two), [11]);
    assert.equal(lockedFlexInMain(two), 1);
    assert.equal(plainEmptyInMain(two), 9);

    const three = buildBodyHtml(syntheticBuild({ unlockedFlexSlots: 3, unlockedMainSlots: 12 }));
    assert.deepEqual(lockedCellIndices(three), []);
    assert.equal(lockedFlexInMain(three), 0);
    assert.equal(plainEmptyInMain(three), 10);
});

test('hudMainTilesHtml: MAIN_SLOT_ORDER fill — first 9 fixed; flex fills 10→5→11 without moving base', () => {
    const items = Array.from({ length: 12 }, (_, i) => ({
        id: 1000 + i,
        name: `Item ${i}`,
        slot: 'weapon',
    }));

    // 0 flex: only first 9 items; cells 5/10/11 locked; no item in locked cells
    const zero = mainTiles(`<ul class="build-hud-items">${hudMainTilesHtml(items, 0)}</ul>`);
    assert.deepEqual(lockedCellIndices(`<ul class="build-hud-items">${hudMainTilesHtml(items, 0)}</ul>`), [5, 10, 11]);
    for (let k = 0; k < 9; k++) {
        assert.equal(zero[MAIN_SLOT_ORDER[k]].title, `Item ${k}`);
    }
    assert.equal(zero[5].locked, true);
    assert.equal(zero[10].locked, true);
    assert.equal(zero[11].locked, true);

    // 1 flex: 10th item → cell 10; base 0–9 unchanged
    const one = mainTiles(`<ul class="build-hud-items">${hudMainTilesHtml(items, 1)}</ul>`);
    for (let k = 0; k < 9; k++) {
        assert.equal(one[MAIN_SLOT_ORDER[k]].title, `Item ${k}`, `base cell ${MAIN_SLOT_ORDER[k]} moved`);
    }
    assert.equal(one[10].title, 'Item 9');
    assert.equal(one[5].locked, true);
    assert.equal(one[11].locked, true);

    // 2 flex: 11th item → cell 5
    const two = mainTiles(`<ul class="build-hud-items">${hudMainTilesHtml(items, 2)}</ul>`);
    for (let k = 0; k < 9; k++) {
        assert.equal(two[MAIN_SLOT_ORDER[k]].title, `Item ${k}`);
    }
    assert.equal(two[10].title, 'Item 9');
    assert.equal(two[5].title, 'Item 10');
    assert.equal(two[11].locked, true);

    // 3 flex: 12th item → cell 11; nothing locked
    const three = mainTiles(`<ul class="build-hud-items">${hudMainTilesHtml(items, 3)}</ul>`);
    for (let k = 0; k < 12; k++) {
        assert.equal(three[MAIN_SLOT_ORDER[k]].title, `Item ${k}`);
    }
    assert.equal(three.filter((t) => t.locked).length, 0);
});

test('buildBodyHtml: omitted unlockedMainSlots defaults to 12 (legacy / synthetic)', () => {
    const html = buildBodyHtml(syntheticBuild({
        unlockedFlexSlots: undefined,
        unlockedMainSlots: undefined,
    }));
    assert.deepEqual(lockedCellIndices(html), []);
    assert.equal(lockedFlexInMain(html), 0);
    assert.equal(plainEmptyInMain(html), 10);
});

test('ui.buildHover fetches/caches objectives + game_events and soft-fails to null', async (t) => {
    const items = [row({
        type: 'item_changed', changeName: 'added', itemType: 'upgrade',
        item: WEAPON.id, name: WEAPON.name, slot: 'weapon',
    })];
    const objectives = [
        walkerState({ entity: 9, clock: 10, m_iTeamNum: 3, m_iHealth: 8000 }),
        walkerState({ entity: 9, clock: 120, m_bDestroyed: true, m_lifeState: 2, m_iHealth: 0 }),
    ];

    /** Minimal DOM so buildHover can mount its popover node. */
    function el() {
        const node = {
            className: '',
            hidden: false,
            style: {},
            children: [],
            parent: null,
            attributes: new Map(),
            setAttribute(k, v) { this.attributes.set(k, v); },
            removeAttribute(k) {
                if (k === 'style') this.style = {};
                this.attributes.delete(k);
            },
            appendChild(child) {
                child.parent = this;
                this.children.push(child);
                return child;
            },
            remove() {
                if (!this.parent) return;
                this.parent.children = this.parent.children.filter((c) => c !== this);
                this.parent = null;
            },
            replaceChildren() { this.children = []; this.innerHTML = ''; },
            querySelectorAll() { return []; },
            getBoundingClientRect() {
                return { width: 200, height: 100, left: 0, top: 0, right: 200, bottom: 100 };
            },
        };
        Object.defineProperty(node, 'innerHTML', {
            get() { return this._html || ''; },
            set(v) { this._html = String(v); },
        });
        return node;
    }

    const prevDoc = globalThis.document;
    const prevLoc = globalThis.location;
    const body = el();
    globalThis.document = {
        createElement: () => el(),
        body,
        documentElement: { clientWidth: 1280, clientHeight: 800 },
    };
    globalThis.location = { search: '' };
    t.after(() => {
        if (prevDoc === undefined) delete globalThis.document;
        else globalThis.document = prevDoc;
        if (prevLoc === undefined) delete globalThis.location;
        else globalThis.location = prevLoc;
    });

    const calls = [];
    const hover = buildHover({
        match: { id: 'flex-demo', folder: 'flex-demo', saved: '1' },
        players: new Map([[1, { name: 'Test', hero: 1, team: 2 }]]),
        on() {},
        async historyAll(item) {
            calls.push(item);
            if (item === 'items') return items;
            if (item === 'objectives') return objectives;
            if (item === 'game_events') {
                return [flexEvent({ clock: 120, data: { teamNumber: 2, flexslotUnlocked: 1 } })];
            }
            throw new Error(`unexpected ${item}`);
        },
    });
    t.after(() => hover.destroy());

    await hover.ready();
    assert.deepEqual([...calls].sort(), ['game_events', 'items', 'objectives']);
    calls.length = 0;
    await hover.ready(); // cache hit
    assert.deepEqual(calls, []);

    hover.show(1, { clock: 60 }); // 0 Walkers destroyed at clock 60 → locked flex tiles
    const earlyHtml = body.children[0].innerHTML;
    assert.match(earlyHtml, /Locked flex slot/);
    assert.equal(lockedFlexInMain(earlyHtml), 3);

    hover.show(1, { clock: 120 }); // 1 enemy Walker destroyed → unlock cell 10
    const midHtml = body.children[0].innerHTML;
    assert.deepEqual(lockedCellIndices(midHtml), [5, 11]);

    hover.destroy();

    // Soft-fail: objectives + game_events reject → null (buildAt defaults to 3 flex / 12 main).
    const failCalls = [];
    const hoverFail = buildHover({
        match: { id: 'no-events', folder: 'no-events', saved: '1' },
        players: new Map([[1, { name: 'Solo', hero: 1, team: 2 }]]),
        on() {},
        async historyAll(item) {
            failCalls.push(item);
            if (item === 'items') return items;
            if (item === 'objectives') throw new Error('objectives missing');
            if (item === 'game_events') throw new Error('stream missing');
            throw new Error(`unexpected ${item}`);
        },
    });
    t.after(() => hoverFail.destroy());
    await hoverFail.ready();
    assert.deepEqual([...failCalls].sort(), ['game_events', 'items', 'objectives']);
    hoverFail.show(1, { clock: null });
    assert.doesNotMatch(body.children[0].innerHTML, /Locked flex slot/);
});

test('ui.buildHover: hide then show same player/clock reopens the popover', async (t) => {
    function el() {
        const node = {
            className: '',
            hidden: false,
            style: {},
            children: [],
            parent: null,
            attributes: new Map(),
            setAttribute(k, v) { this.attributes.set(k, v); },
            removeAttribute(k) {
                if (k === 'style') this.style = {};
                this.attributes.delete(k);
            },
            appendChild(child) {
                child.parent = this;
                this.children.push(child);
                return child;
            },
            remove() {
                if (!this.parent) return;
                this.parent.children = this.parent.children.filter((c) => c !== this);
                this.parent = null;
            },
            replaceChildren() { this.children = []; this.innerHTML = ''; },
            querySelectorAll() { return []; },
            getBoundingClientRect() {
                return { width: 200, height: 100, left: 0, top: 0, right: 200, bottom: 100 };
            },
        };
        Object.defineProperty(node, 'innerHTML', {
            get() { return this._html || ''; },
            set(v) { this._html = String(v); },
        });
        return node;
    }

    const prevDoc = globalThis.document;
    const prevLoc = globalThis.location;
    const body = el();
    globalThis.document = {
        createElement: () => el(),
        body,
        documentElement: { clientWidth: 1280, clientHeight: 800 },
    };
    globalThis.location = { search: '' };
    t.after(() => {
        if (prevDoc === undefined) delete globalThis.document;
        else globalThis.document = prevDoc;
        if (prevLoc === undefined) delete globalThis.location;
        else globalThis.location = prevLoc;
    });

    const hover = buildHover({
        match: { id: 'hide-show', folder: 'hide-show', saved: '1' },
        players: new Map([[1, { name: 'Alpha', hero: 1, team: 2 }]]),
        on() {},
        async historyAll(item) {
            if (item === 'items') return [];
            if (item === 'objectives') return [];
            if (item === 'game_events') return [];
            throw new Error(`unexpected ${item}`);
        },
    });
    t.after(() => hover.destroy());
    await hover.ready();

    hover.show(1, { clock: 528 });
    const pop = body.children[0];
    assert.equal(pop.hidden, false);
    assert.match(pop.innerHTML, /Build at 8:48|Alpha/i);

    // Mark leave hides, then detail-bar actor show must reopen (same player + clock).
    hover.hide();
    assert.equal(pop.hidden, true);

    hover.show(1, { clock: 528 });
    assert.equal(pop.hidden, false);
    assert.match(pop.innerHTML, /Build at 8:48|Alpha/i);
});
