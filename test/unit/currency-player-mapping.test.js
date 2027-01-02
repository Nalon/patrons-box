import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CURRENCY_SOURCE_DEATH_LOSS, CURRENCY_SOURCE_SOUL_BAG } from '../../packages/core/src/config.js';
import { Engine, StandardExtractor } from '@patrons-box/core';
import { slotPlayer } from '../../packages/core/src/extract/items.js';
import { SoulBagDetector } from '../../packages/core/src/extract/soul-bags.js';

test('slotPlayer maps any non-negative player slot to its controller, including >= 12', () => {
    assert.equal(slotPlayer(0), 1);
    assert.equal(slotPlayer(11), 12);
    assert.equal(slotPlayer(12), 13, 'controller 13 when a lower slot is vacant');
    assert.equal(slotPlayer(15), 16);
    assert.equal(slotPlayer(-1), null);
    assert.equal(slotPlayer(null), null);
    assert.equal(slotPlayer(1.5), null);
    assert.equal(slotPlayer(undefined), null);
});

test('currency rows map userid >= 12 to the controller when a lower slot is vacant', () => {
    const records = [];
    const extractor = new StandardExtractor(new Engine(), (item, event) => records.push({ item, event }));

    // Gap at controller 7 (userid 6 unused): a real player sits on controller 13 (userid 12).
    extractor.onMessage({
        type: { code: 'k_EUserMsg_CurrencyChanged' },
        data: {
            userid: 12,
            currencyType: 0,
            currencySource: 6,
            delta: 1,
            newValue: 100,
            entindexVictim: 16777215,
            victimPos: null,
        },
    });
    extractor.onMessage({
        type: { code: 'k_EUserMsg_CurrencyChanged' },
        data: {
            userid: 12,
            currencyType: 0,
            currencySource: CURRENCY_SOURCE_SOUL_BAG,
            delta: 40,
            newValue: 140,
            entindexVictim: 16777215,
            victimPos: { x: 0, y: 0, z: 0 },
        },
    });
    extractor.onMessage({
        type: { code: 'k_EUserMsg_CurrencyChanged' },
        data: {
            userid: -1,
            currencyType: 0,
            currencySource: 6,
            delta: 1,
            newValue: 1,
            entindexVictim: 16777215,
            victimPos: null,
        },
    });
    extractor.onMessage({
        type: { code: 'k_EUserMsg_CurrencyChanged' },
        data: {
            userid: 3,
            currencyType: 0,
            currencySource: 6,
            delta: 2,
            newValue: 50,
            entindexVictim: 16777215,
            victimPos: null,
        },
    });

    const currency = records.filter((row) => row.item === 'currency').map((row) => row.event);
    assert.equal(currency.length, 4);
    assert.equal(currency[0].player, 13);
    assert.equal(currency[0].amount, 1);
    assert.equal(currency[1].player, 13);
    assert.equal(currency[1].source, CURRENCY_SOURCE_SOUL_BAG);
    assert.equal(currency[1].amount, 40);
    assert.equal(currency[2].player, null, 'unmapped userid stays null');
    assert.equal(currency[3].player, 4, 'ordinary slots are unchanged');
});

test('soul-bag death-loss CurrencyChanged maps userid >= 12 through slotPlayer', () => {
    const detector = new SoulBagDetector();
    const ctx = { tick: 500 };
    detector.onMessage({
        type: { code: 'k_EUserMsg_CurrencyChanged' },
        data: {
            userid: 12,
            currencyType: 0,
            currencySource: CURRENCY_SOURCE_DEATH_LOSS,
            delta: -250,
            newValue: 0,
        },
    }, ctx);
    detector.onMessage({
        type: { code: 'k_EUserMsg_CurrencyChanged' },
        data: {
            userid: -1,
            currencyType: 0,
            currencySource: CURRENCY_SOURCE_DEATH_LOSS,
            delta: -10,
            newValue: 0,
        },
    }, ctx);

    assert.deepEqual(detector.deathLoss, [{ tick: 500, ctrl: 13, delta: -250 }]);
});

test('item purchases map purchaserPlayerSlot / userid >= 12 through slotPlayer', () => {
    const records = [];
    const extractor = new StandardExtractor(new Engine(), (item, event) => records.push({ item, event }));
    extractor.onMessage({
        type: { code: 'k_EUserMsg_ItemPurchaseNotification' },
        data: { userid: 12, abilityId: 123, sell: false, quickbuy: false },
    });
    extractor.onMessage({
        type: { code: 'k_EUserMsg_AbilitiesChanged' },
        data: { purchaserPlayerSlot: 12, abilityId: 456, change: 0 },
    });

    const items = records.filter((row) => row.item === 'items').map((row) => row.event);
    assert.equal(items[0].type, 'item_purchased');
    assert.equal(items[0].player, 13);
    assert.equal(items[1].type, 'item_changed');
    assert.equal(items[1].player, 13);
});
