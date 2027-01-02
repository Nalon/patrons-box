import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSuccessfulParry, PARRIED_MODIFIER, PARRY_ABILITY } from '../../packages/sdk/parry-detect.js';

test('successful parry requires modifier_added, subclass, and caster !== parent', () => {
    assert.equal(isSuccessfulParry({
        type: 'modifier_added',
        modifierSubclass: PARRIED_MODIFIER,
        abilitySubclass: PARRY_ABILITY,
        caster: 200,
        parent: 100,
    }), true);
});

test('raising own parry is not a success', () => {
    assert.equal(isSuccessfulParry({
        type: 'modifier_added',
        modifierSubclass: PARRIED_MODIFIER,
        abilitySubclass: PARRY_ABILITY,
        caster: 100,
        parent: 100,
    }), false);
});

test('wrong type or subclass is ignored', () => {
    assert.equal(isSuccessfulParry({ type: 'modifier_removed', modifierSubclass: PARRIED_MODIFIER, caster: 1, parent: 2 }), false);
    assert.equal(isSuccessfulParry({ type: 'modifier_added', modifierSubclass: 1, abilitySubclass: PARRY_ABILITY, caster: 1, parent: 2 }), false);
    assert.equal(isSuccessfulParry(null), false);
});

test('abilitySubclass may be omitted', () => {
    assert.equal(isSuccessfulParry({
        type: 'modifier_added',
        modifierSubclass: PARRIED_MODIFIER,
        caster: 2,
        parent: 1,
    }), true);
});
