import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import {
    LAYER_GROUPS,
    LAYER_KEYS,
    LAYERS,
    anyLayerOn,
    groupedLayerKeys,
    setLayers,
    toggleAllAriaLabel,
    toggleAllLabel,
    toggleLayers,
} from '../../modules/dynamic-map/sources/layers.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const manifest = JSON.parse(readFileSync(path.join(root, 'modules/dynamic-map/module.json'), 'utf8'));

test('LAYER_KEYS accounts for every show* boolean setting and matches LAYERS', () => {
    const showSettings = manifest.settings.filter((setting) => setting.key?.startsWith('show'));
    assert.equal(LAYER_KEYS.length, 23);
    assert.deepEqual(LAYERS, LAYER_KEYS);
    assert.deepEqual(
        [...LAYER_KEYS].sort(),
        showSettings.map((setting) => setting.key).sort(),
    );
});

test('LAYER_GROUPS match module.json groups with no duplicates and full coverage', () => {
    assert.deepEqual(LAYER_GROUPS.map((group) => group.title), ['Objectives', 'Map', 'Units']);
    assert.deepEqual(LAYER_GROUPS.map((group) => group.keys.length), [8, 9, 6]);

    const grouped = LAYER_GROUPS.flatMap((group) => group.keys);
    assert.equal(new Set(grouped).size, grouped.length, 'no duplicate keys across groups');
    assert.deepEqual([...grouped].sort(), [...LAYER_KEYS].sort());

    for (const group of LAYER_GROUPS) {
        for (const key of group.keys) {
            const setting = manifest.settings.find((entry) => entry.key === key);
            assert.ok(setting, `missing setting for ${key}`);
            assert.equal(setting.group, group.title, `${key} should be in ${group.title}`);
        }
    }

    assert.deepEqual(LAYER_GROUPS[0].keys, [
        'showPatron', 'showWeakenedPatron', 'showShrines', 'showWalkers', 'showGuardians',
        'showBaseGuardians', 'showMidBoss', 'showDestroyed',
    ]);
    assert.deepEqual(LAYER_GROUPS[1].keys, [
        'showZiplines', 'showShops', 'showCamps', 'showSinners', 'showBuffs', 'showSecretShops',
        'showRejuvenator', 'showRift', 'showUrn',
    ]);
    assert.deepEqual(LAYER_GROUPS[2].keys, [
        'showTroopers', 'showRiftTroopers', 'showRemMinions', 'showAllies', 'showEnemies', 'showHealthBars',
    ]);
});

test('groupedLayerKeys keeps official order and never drops unknown keys', () => {
    const groups = groupedLayerKeys(LAYER_KEYS);
    assert.deepEqual(groups.map((group) => group.id), ['objectives', 'map', 'units']);
    assert.deepEqual(groups.flatMap((group) => group.keys).sort(), [...LAYER_KEYS].sort());

    const withExtra = groupedLayerKeys([...LAYER_KEYS, 'showFutureThing']);
    assert.equal(withExtra.at(-1)?.id, 'other');
    assert.deepEqual(withExtra.at(-1)?.keys, ['showFutureThing']);
    assert.ok(withExtra.slice(0, 3).every((group) => !group.keys.includes('showFutureThing')));
});

test('global and per-category Hide all / Show all state logic stays in sync', () => {
    /** @type {Record<string, boolean>} */
    const chosen = Object.fromEntries(LAYER_KEYS.map((key) => [key, true]));
    assert.equal(anyLayerOn(chosen, LAYER_KEYS), true);
    assert.equal(toggleAllLabel(true), 'Hide all');
    assert.equal(toggleAllAriaLabel(true), 'Hide all layers');
    assert.equal(toggleAllAriaLabel(true, 'Objectives'), 'Hide all Objectives');

    toggleLayers(chosen, LAYER_KEYS);
    assert.equal(anyLayerOn(chosen, LAYER_KEYS), false);
    assert.ok(LAYER_KEYS.every((key) => chosen[key] === false));
    assert.equal(toggleAllLabel(false), 'Show all');
    assert.equal(toggleAllAriaLabel(false), 'Show all layers');
    for (const group of LAYER_GROUPS) {
        assert.equal(anyLayerOn(chosen, group.keys), false);
        assert.equal(toggleAllLabel(false), 'Show all');
        assert.equal(toggleAllAriaLabel(false, group.title), `Show all ${group.title}`);
    }

    const objectives = LAYER_GROUPS[0].keys;
    const map = LAYER_GROUPS[1].keys;
    const units = LAYER_GROUPS[2].keys;
    toggleLayers(chosen, objectives);
    assert.ok(objectives.every((key) => chosen[key] === true));
    assert.ok(map.every((key) => chosen[key] === false));
    assert.ok(units.every((key) => chosen[key] === false));
    assert.equal(anyLayerOn(chosen, LAYER_KEYS), true);
    assert.equal(toggleAllLabel(anyLayerOn(chosen, LAYER_KEYS)), 'Hide all');
    assert.equal(toggleAllLabel(anyLayerOn(chosen, objectives)), 'Hide all');
    assert.equal(toggleAllLabel(anyLayerOn(chosen, map)), 'Show all');
    assert.equal(toggleAllLabel(anyLayerOn(chosen, units)), 'Show all');

    chosen.showPatron = false;
    assert.equal(anyLayerOn(chosen, objectives), true, 'one remaining Objectives pill keeps Hide all');
    setLayers(chosen, objectives, false);
    assert.equal(anyLayerOn(chosen, objectives), false);
    assert.equal(anyLayerOn(chosen, LAYER_KEYS), false);
    assert.equal(toggleAllLabel(false), 'Show all');

    toggleLayers(chosen, LAYER_KEYS);
    assert.ok(LAYER_KEYS.every((key) => chosen[key] === true));
    assert.equal(toggleAllLabel(true), 'Hide all');
    for (const group of LAYER_GROUPS) {
        assert.equal(toggleAllLabel(anyLayerOn(chosen, group.keys)), 'Hide all');
    }
});
