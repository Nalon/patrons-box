// @ts-check
/**
 * Reconstruct a player's shop items + ability upgrades at any match clock from the `items` stream.
 * Pure browser-safe ESM — import from `/sdk/build.js` or via `ui.buildAt` from `/sdk/ui.js`.
 *
 * Shop ownership comes from `item_changed` (`changeName` added/removed) and late-join CDN
 * `ability_added` / `ability_removed` rows with `itemType === 'upgrade'`. Do **not** apply
 * `item_purchased` / `item_sold` (they double-count the same AbilitiesChanged edges).
 */
import { abilityKind, shopMeta } from './item-lookup.js';
import { ITEMS } from './name-table.js';

/** Ability point cost by upgrade tier (0 = unlocked, 1–3 = T1/T2/T3). */
export const AP_COST = Object.freeze({ 0: 0, 1: 1, 2: 3, 3: 8 });

const SLOT_KEYS = Object.freeze(['weapon', 'vitality', 'spirit', 'other']);

/** @type {Map<number, string>|null} */
let nameById = null;

function names() {
    if (!nameById) {
        nameById = new Map();
        for (const [id, className, name] of ITEMS) {
            nameById.set(id, name ?? className);
        }
    }
    return nameById;
}

/** @param {unknown} value */
function asNumber(value) {
    if (value == null || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}

/** @param {unknown} value */
function asInt(value) {
    const n = asNumber(value);
    return n != null && Number.isInteger(n) ? n : null;
}

/** Match ui.itemName's unsigned 32-bit id handling. */
function unsignedId(id) {
    const n = asNumber(id);
    if (n == null || n === 0) return null;
    const i = Math.trunc(n);
    return i < 0 ? i >>> 0 : i;
}

/** Fallback name aligned with `ui.itemName(id)` (empty string when unknown / invalid). */
function lookupItemName(id) {
    const key = unsignedId(id);
    if (key == null) return '';
    return names().get(key) ?? '';
}

/**
 * Clamp / normalize ability upgrade tiers to 0 | 1 | 2 | 3.
 * @param {unknown} value
 * @returns {0|1|2|3|null}
 */
export function normalizeAbilityTier(value) {
    const n = asNumber(value);
    if (n == null) return null;
    const tier = Math.trunc(n);
    if (tier <= 0) return 0;
    if (tier === 1) return 1;
    if (tier === 2) return 2;
    return 3;
}

/** @param {0|1|2|3} tier */
export function apSpentForTier(tier) {
    return AP_COST[tier] ?? 0;
}

/**
 * Innate / melee / zipline / non-AP abilities are not part of a hero build.
 * Signature + ultimate spend ability points. Unknown ids keep `itemType === 'ability'` rows
 * unless the className looks like a shared movement / melee innate.
 * @param {number|string|null|undefined} id
 * @param {{ itemType?: string|null, className?: string|null }} [hints]
 */
export function isBuildAbility(id, hints = {}) {
    const kind = abilityKind(id);
    if (kind === 'signature' || kind === 'ultimate') return true;
    if (kind != null) return false;
    const itemType = hints.itemType ?? null;
    if (itemType === 'upgrade' || itemType === 'weapon') return false;
    const className = hints.className ?? '';
    if (className && /(?:^|_)(?:zipline|zip_line|mantle|sprint|slide)(?:$|_)/i.test(className)) return false;
    if (className && /citadel_ability_(?:melee|dash|climb)|ability_melee_/i.test(className)) return false;
    if (itemType === 'ability') return true;
    return false;
}

/** @param {boolean} hasData */
function emptyBuild(hasData) {
    return {
        items: { weapon: [], vitality: [], spirit: [], other: [] },
        totalItems: 0,
        abilities: [],
        totalApSpent: 0,
        hasData: !!hasData,
    };
}

/** @param {object} record @param {number} id */
function resolveName(record, id) {
    if (typeof record.name === 'string' && record.name) return record.name;
    const fromTable = lookupItemName(id);
    if (fromTable) return fromTable;
    if (typeof record.className === 'string' && record.className) return record.className;
    return String(id);
}

/**
 * @param {object} record
 * @param {Map<string, object>} byKey
 * @param {Map<number, string>} byEntity
 */
function upsertItem(record, byKey, byEntity) {
    const id = unsignedId(record.item) ?? unsignedId(record.id);
    if (id == null) return;
    const entity = asInt(record.entity);
    const meta = shopMeta(id) ?? {};
    const slotRaw = record.slot ?? meta.slot;
    const slot = slotRaw === 'weapon' || slotRaw === 'vitality' || slotRaw === 'spirit' ? slotRaw : 'other';
    const entry = {
        id,
        name: resolveName(record, id),
        slot,
        tier: asInt(record.tier) ?? asInt(meta.tier) ?? null,
        cost: asInt(record.cost) ?? asInt(meta.cost) ?? null,
    };
    const key = entity != null ? `e:${entity}` : `i:${id}`;
    // Drop a prior row for the same entity or same item id so late-join CDN never duplicates.
    if (entity != null) {
        const prev = byEntity.get(entity);
        if (prev) byKey.delete(prev);
        byEntity.set(entity, key);
    } else {
        for (const [existingKey, existing] of byKey) {
            if (existing.id === id) {
                byKey.delete(existingKey);
                break;
            }
        }
    }
    byKey.set(key, entry);
}

/**
 * @param {object} record
 * @param {Map<string, object>} byKey
 * @param {Map<number, string>} byEntity
 */
function removeItem(record, byKey, byEntity) {
    const id = unsignedId(record.item) ?? unsignedId(record.id);
    const entity = asInt(record.entity);
    if (entity != null) {
        const key = byEntity.get(entity);
        if (key) {
            byKey.delete(key);
            byEntity.delete(entity);
            return;
        }
    }
    if (id == null) return;
    for (const [key, existing] of byKey) {
        if (existing.id === id) {
            byKey.delete(key);
            if (entity != null) byEntity.delete(entity);
            return;
        }
    }
}

/**
 * Reconstruct one player's build from `items` history.
 *
 * @param {Iterable<object>|null|undefined} records `m.history('items')` / `historyAll` rows (or null when the stream is missing).
 * @param {number|string} player Player number 1–12 (matches `record.player`).
 * @param {number|null|undefined} [clock] Match seconds. `null`/`undefined` → end-of-match; otherwise keep rows with `record.clock == null` or `record.clock <= clock`.
 * @returns {{
 *   items: { weapon: object[], vitality: object[], spirit: object[], other: object[] },
 *   totalItems: number,
 *   abilities: Array<{ id: number, name: string, tier: 0|1|2|3, apSpent: number }>,
 *   totalApSpent: number,
 *   hasData: boolean,
 * }}
 */
export function buildAt(records, player, clock) {
    if (records == null) return emptyBuild(false);
    const list = Array.isArray(records) ? records : [...records];
    if (list.length === 0) return emptyBuild(false);

    const playerId = asNumber(player);
    if (playerId == null) return emptyBuild(true);

    const at = clock == null ? null : asNumber(clock);
    const itemsByKey = new Map();
    const itemEntityKey = new Map();
    /** @type {Map<string, { id: number, name: string, tier: 0|1|2|3, entity: number|null }>} */
    const abilities = new Map();
    /** entity -> ability key */
    const abilityEntities = new Map();
    /** item id previously seen as an ability (for ability_state without itemType) */
    const knownAbilityIds = new Set();

    for (const record of list) {
        if (!record || asNumber(record.player) !== playerId) continue;
        if (at != null) {
            const rowClock = record.clock;
            if (rowClock != null && asNumber(rowClock) != null && asNumber(rowClock) > at) continue;
        }

        const type = record.type;
        const itemType = record.itemType ?? null;
        const id = unsignedId(record.item);

        if (type === 'item_changed') {
            if (itemType != null && itemType !== 'upgrade') continue;
            if (record.changeName === 'added') upsertItem(record, itemsByKey, itemEntityKey);
            else if (record.changeName === 'removed') removeItem(record, itemsByKey, itemEntityKey);
            continue;
        }

        // Late-join CDN: inventory already owned at join arrives as ability_added / ability_removed
        // with itemType === 'upgrade'. Dedup against item_changed by entity or item id.
        if ((type === 'ability_added' || type === 'ability_removed') && itemType === 'upgrade') {
            if (type === 'ability_added') upsertItem(record, itemsByKey, itemEntityKey);
            else removeItem(record, itemsByKey, itemEntityKey);
            continue;
        }

        if (type === 'ability_added') {
            if (id == null) continue;
            if (!isBuildAbility(id, { itemType, className: record.className })) continue;
            const entity = asInt(record.entity);
            const tier = normalizeAbilityTier(record.upgrades) ?? 0;
            const name = resolveName(record, id);
            const key = entity != null ? `e:${entity}` : `i:${id}`;
            if (entity != null) {
                const prev = abilityEntities.get(entity);
                if (prev) abilities.delete(prev);
                abilityEntities.set(entity, key);
            }
            abilities.set(key, { id, name, tier, entity });
            knownAbilityIds.add(id);
            continue;
        }

        if (type === 'ability_state') {
            if (id == null) continue;
            const entity = asInt(record.entity);
            let key = null;
            if (entity != null && abilityEntities.has(entity)) key = abilityEntities.get(entity);
            else if (knownAbilityIds.has(id) || isBuildAbility(id, { itemType, className: record.className })) {
                key = entity != null ? `e:${entity}` : `i:${id}`;
            }
            if (!key) continue;

            let current = abilities.get(key);
            if (!current && entity != null) current = abilities.get(`i:${id}`);
            if (!current) {
                if (!(knownAbilityIds.has(id) || isBuildAbility(id, { itemType, className: record.className }))) continue;
                const name = resolveName(record, id);
                const tier = normalizeAbilityTier(record.upgrades) ?? 0;
                const nextKey = entity != null ? `e:${entity}` : `i:${id}`;
                if (entity != null) abilityEntities.set(entity, nextKey);
                abilities.set(nextKey, { id, name, tier, entity });
                knownAbilityIds.add(id);
                continue;
            }
            const tier = normalizeAbilityTier(record.upgrades);
            const name = (typeof record.name === 'string' && record.name) || current.name;
            const nextKey = entity != null ? `e:${entity}` : key;
            if (nextKey !== key) {
                abilities.delete(key);
                if (entity != null) abilityEntities.set(entity, nextKey);
            }
            abilities.set(nextKey, {
                id: current.id,
                name,
                tier: tier ?? current.tier,
                entity: entity ?? current.entity,
            });
            knownAbilityIds.add(id);
            continue;
        }

        if (type === 'ability_removed' && itemType !== 'upgrade') {
            const entity = asInt(record.entity);
            if (entity != null) {
                const key = abilityEntities.get(entity);
                if (key) {
                    abilities.delete(key);
                    abilityEntities.delete(entity);
                    continue;
                }
            }
            if (id != null) {
                for (const [key, row] of abilities) {
                    if (row.id === id) {
                        abilities.delete(key);
                        if (row.entity != null) abilityEntities.delete(row.entity);
                        break;
                    }
                }
            }
        }
    }

    /** @type {{ weapon: object[], vitality: object[], spirit: object[], other: object[] }} */
    const grouped = { weapon: [], vitality: [], spirit: [], other: [] };
    for (const entry of itemsByKey.values()) {
        const slot = SLOT_KEYS.includes(entry.slot) ? entry.slot : 'other';
        grouped[slot].push({
            id: entry.id,
            name: entry.name,
            slot,
            tier: entry.tier,
            cost: entry.cost,
        });
    }

    const abilityList = [...abilities.values()].map((row) => {
        const tier = normalizeAbilityTier(row.tier) ?? 0;
        return {
            id: row.id,
            name: row.name,
            tier,
            apSpent: apSpentForTier(tier),
        };
    });

    const totalItems = SLOT_KEYS.reduce((sum, slot) => sum + grouped[slot].length, 0);
    const totalApSpent = abilityList.reduce((sum, row) => sum + row.apSpent, 0);

    return {
        items: grouped,
        totalItems,
        abilities: abilityList,
        totalApSpent,
        hasData: true,
    };
}
