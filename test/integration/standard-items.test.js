import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stringToken } from '@patrons-box/core/string-token';
import { itemInfo, itemName } from '../../packages/core/src/extract/items.js';
import { worldPosition } from '../../packages/core/src/extract/positions.js';

test('item IDs are the game hash of the internal name and resolve to English names', () => {
    assert.equal(stringToken('upgrade_clip_size'), 1548066885);
    assert.equal(stringToken('ABILITY_GOLDEN_IDOL'), 2521299219);
    assert.equal(itemName(1548066885), 'Extended Magazine');
    assert.deepEqual([itemInfo(1548066885).slot, itemInfo(1548066885).tier], ['weapon', 1]);
    assert.equal(itemName(12345), null);
});

test('hero positions use the calibrated cell conversion', () => {
    const fields = { 'CBodyComponent.m_cellX': 66, 'CBodyComponent.m_vecX': 5.5, 'CBodyComponent.m_cellY': 44, 'CBodyComponent.m_vecY': 1000, 'CBodyComponent.m_cellZ': 64, 'CBodyComponent.m_vecZ': 0 };
    const entity = { getField: (name) => fields[name] };
    assert.deepEqual(worldPosition(entity), [1029.5, -9240, 0]);
    assert.equal(worldPosition({ getField: () => undefined }), undefined);
});
