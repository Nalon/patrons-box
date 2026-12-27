// @ts-check
// Layer keys for the minimap and Map Replay Show filters. Groups match module.json settings
// (`Objectives`, `Map`, `Units`). LAYER_KEYS stays the full set used by the renderer.

/** Full filter key set — keep in sync with boolean `show*` settings in module.json. */
export const LAYER_KEYS = [
    'showPatron', 'showWeakenedPatron', 'showShrines', 'showZiplines', 'showWalkers', 'showGuardians',
    'showBaseGuardians', 'showShops', 'showCamps', 'showSinners', 'showBuffs', 'showSecretShops',
    'showMidBoss', 'showRejuvenator', 'showRift', 'showTroopers', 'showRiftTroopers', 'showUrn',
    'showRemMinions', 'showAllies', 'showEnemies', 'showDestroyed', 'showHealthBars',
];

/** @deprecated Prefer LAYER_KEYS; kept as the historical export name used by view/main/inspection. */
export const LAYERS = LAYER_KEYS;

/**
 * Official Show categories (order and membership match module.json `group` fields).
 * @type {ReadonlyArray<{ id: string, title: string, keys: ReadonlyArray<string> }>}
 */
export const LAYER_GROUPS = Object.freeze([
    Object.freeze({
        id: 'objectives',
        title: 'Objectives',
        keys: Object.freeze([
            'showPatron', 'showWeakenedPatron', 'showShrines', 'showWalkers', 'showGuardians',
            'showBaseGuardians', 'showMidBoss', 'showDestroyed',
        ]),
    }),
    Object.freeze({
        id: 'map',
        title: 'Map',
        keys: Object.freeze([
            'showZiplines', 'showShops', 'showCamps', 'showSinners', 'showBuffs', 'showSecretShops',
            'showRejuvenator', 'showRift', 'showUrn',
        ]),
    }),
    Object.freeze({
        id: 'units',
        title: 'Units',
        keys: Object.freeze([
            'showTroopers', 'showRiftTroopers', 'showRemMinions', 'showAllies', 'showEnemies', 'showHealthBars',
        ]),
    }),
]);

/**
 * Partition layer keys into the official groups. Any key present in `keys` but missing from the
 * official groups is kept in an `Other` section so nothing is silently dropped.
 * @param {ReadonlyArray<string>} [keys]
 * @returns {{ id: string, title: string, keys: string[] }[]}
 */
export function groupedLayerKeys(keys = LAYER_KEYS) {
    const allowed = new Set(keys);
    const seen = new Set();
    /** @type {{ id: string, title: string, keys: string[] }[]} */
    const groups = [];
    for (const group of LAYER_GROUPS) {
        const next = group.keys.filter((key) => allowed.has(key) && !seen.has(key));
        for (const key of next) seen.add(key);
        groups.push({ id: group.id, title: group.title, keys: next });
    }
    const extra = keys.filter((key) => !seen.has(key));
    if (extra.length) groups.push({ id: 'other', title: 'Other', keys: [...extra] });
    return groups;
}

/** True when any of `keys` is checked in `chosen`. */
export function anyLayerOn(/** @type {Record<string, boolean>} */ chosen, /** @type {ReadonlyArray<string>} */ keys) {
    return keys.some((key) => chosen[key]);
}

/** Button label for a Hide all / Show all control given whether any layer in scope is on. */
export function toggleAllLabel(/** @type {boolean} */ anyOn) {
    return anyOn ? 'Hide all' : 'Show all';
}

/**
 * Accessible name for a Hide all / Show all control.
 * @param {boolean} anyOn
 * @param {string} [scope]  e.g. `Objectives`; omit for the master (all layers) control.
 */
export function toggleAllAriaLabel(anyOn, scope) {
    const action = anyOn ? 'Hide all' : 'Show all';
    return scope ? `${action} ${scope}` : `${action} layers`;
}

/**
 * Set every key in `keys` to `value` on `chosen` (mutates and returns it).
 * @param {Record<string, boolean>} chosen
 * @param {ReadonlyArray<string>} keys
 * @param {boolean} value
 */
export function setLayers(chosen, keys, value) {
    for (const key of keys) chosen[key] = value;
    return chosen;
}

/**
 * Decide the next checked state for a Hide all / Show all click: hide when any are on, else show all.
 * @param {Record<string, boolean>} chosen
 * @param {ReadonlyArray<string>} keys
 */
export function toggleLayers(chosen, keys) {
    return setLayers(chosen, keys, !anyLayerOn(chosen, keys));
}
