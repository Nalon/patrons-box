import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { itemLookup, nameTable } from '../../packages/cli/lib/sdk-names.mjs';
import { heroBuildAbilityIds, shopMeta } from '../../packages/sdk/item-lookup.js';
import { heroName, itemName } from '../../packages/sdk/ui.js';

const read = (file) => readFileSync(new URL(`../../packages/${file}`, import.meta.url), 'utf8');
const { heroes } = JSON.parse(read('core/src/extract/hero-names.json'));
const itemTable = JSON.parse(read('core/src/extract/item-names.json'));
const { items } = itemTable;

const NOTHING = [undefined, null, '', '   ', 0, '0', NaN, Infinity, 1.5, true, false, {}, []];

test('the SDK name table is up to date with the tables in packages/core', () => {
    assert.equal(read('sdk/name-table.js').replaceAll('\r\n', '\n'), nameTable(), 'run npm run data:heroes or npm run data:items');
});

test('the SDK item lookup is up to date and marks active + holiday shop items', () => {
    assert.equal(
        read('sdk/item-lookup.js').replaceAll('\r\n', '\n'),
        itemLookup(itemTable, { heroes }),
        'run npm run data:items / data:heroes',
    );
    // Seven: signature1…4 → Lightning Ball, Static Charge, Power Surge, Storm Cloud.
    assert.deepEqual(heroBuildAbilityIds(2), [1065103387, 1074714947, 539192269, 2061574352]);
    assert.equal(heroBuildAbilityIds(999), null);
    // Active items keep active:true in SHOP_META; passives omit the field.
    for (const name of ['Warp Stone', 'Majestic Leap', 'Cold Front', 'Echo Shard', 'Refresher', 'Cursed Relic']) {
        const row = items.find((item) => item.name === name);
        assert.ok(row, name);
        assert.equal(row.active, true, name);
        assert.equal(shopMeta(row.id)?.active, true, name);
        assert.equal(row.holiday, false, name);
        assert.equal(shopMeta(row.id)?.holiday, undefined, name);
    }
    const passive = items.find((item) => item.name === 'Leech');
    assert.ok(passive);
    assert.equal(passive.active, false);
    assert.equal(shopMeta(passive.id)?.active, undefined);

    const holiday = items.filter((item) => item.holiday);
    assert.ok(holiday.length >= 60, `expected Broker Christmas catalog, got ${holiday.length}`);
    const handWarmers = items.find((item) => item.className === 'upgrade_hand_warmers');
    assert.ok(handWarmers);
    assert.equal(handWarmers.holiday, true);
    assert.equal(handWarmers.slot, 'weapon');
    assert.equal(shopMeta(handWarmers.id)?.holiday, true);
    // Normal W/V/S shop items must never pick up holiday from slot alone.
    assert.equal(items.some((item) => item.holiday && ['Warp Stone', 'Melee Charge', 'Leech'].includes(item.name)), false);
});

test('every hero and item in the tables resolves by ID and by internal name', () => {
    for (const [lookup, rows] of [[heroName, heroes], [itemName, items]]) {
        for (const { id, className, name } of rows) {
            const shown = lookup(id);
            assert.ok(shown, className);
            if (name) assert.equal(shown, name, className);
            assert.equal(lookup(String(id)), shown, className);
            assert.equal(lookup(className), shown, className);
        }
    }
});

test('heroName takes an ID, an internal name, a slug or the name itself', () => {
    for (const value of [1, '1', 'hero_inferno', 'HERO_INFERNO', 'inferno', 'infernus', 'Infernus', ' Infernus ']) assert.equal(heroName(value), 'Infernus', String(value));
    for (const value of [18, 'hero_krill', 'krill', 'mo-krill', 'Mo & Krill']) assert.equal(heroName(value), 'Mo & Krill', String(value));
    // The released Vyper is hero_viper inside the game.
    for (const value of ['hero_viper', 'viper', 'vyper']) assert.equal(heroName(value), 'Vyper', value);
});

test('itemName takes an ID, an internal name, a slug or the name itself', () => {
    const id = 3261353684;
    for (const value of [id, String(id), id | 0, 'upgrade_cooldown_reduction', 'superior-cooldown', 'Superior Cooldown']) assert.equal(itemName(value), 'Superior Cooldown', String(value));
    assert.equal(itemName('upgrade_melee_rebuttal'), 'Rebuttal');
});

test('names the tables do not know are still readable', () => {
    assert.equal(heroName(999), 'Hero 999');
    assert.equal(heroName('hero_new_guy'), 'New Guy');
    assert.equal(heroName('new-guy'), 'New Guy');
    assert.equal(heroName('Somebody New'), 'Somebody New');
    assert.equal(itemName(42), 'Item 42');
    assert.equal(itemName('upgrade_new_gadget'), 'New Gadget');
    assert.equal(itemName('citadel_ability_new_trick'), 'New Trick');
    // Words that are properties of every object are names like any other.
    assert.equal(heroName('constructor'), 'Constructor');
});

test('nothing in gives nothing out', () => {
    for (const value of NOTHING) {
        assert.equal(heroName(value), '', `heroName(${String(value)})`);
        assert.equal(itemName(value), '', `itemName(${String(value)})`);
    }
});
