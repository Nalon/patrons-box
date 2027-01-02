// @ts-check
/**
 * Reconstruct a player's shop items + ability upgrades at any match clock from the `items` stream.
 * Pure browser-safe ESM — import from `/sdk/build.js` or via `ui.buildAt` from `/sdk/ui.js`.
 *
 * Shop ownership comes from `item_changed` (`changeName` added/removed) and late-join CDN
 * `ability_added` / `ability_removed` rows with `itemType === 'upgrade'` (and `ability_removed`
 * without `itemType` when the entity is a tracked shop item). Do **not** apply
 * `item_purchased` / `item_sold` (they double-count the same AbilitiesChanged edges).
 *
 * Owned shop items are keyed by unsigned item id (never duplicated by entity). Ability unlock
 * state prefers `upgradeInfo` bits 16–19 so locked vs unlocked T0 stay distinct.
 */
import { abilityKind, heroBuildAbilityIds, shopMeta } from './item-lookup.js';
import { ITEMS } from './name-table.js';

/** Ability point cost by upgrade tier (0 = unlocked/locked base, 1–3 = T1/T2/T3). */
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

/** @param {number} bits 4-bit nibble */
function popcount4(bits) {
    let count = 0;
    for (let i = 0; i < 4; i++) if (bits & (1 << i)) count++;
    return count;
}

/**
 * Derive `{ unlocked, tier }` from raw `m_nUpgradeInfo`.
 * Bits 16–19: `0` locked, `1` unlocked T0, `3` T1, `7` T2, `15` T3.
 * @param {unknown} upgradeInfo
 * @returns {{ unlocked: boolean, tier: 0|1|2|3 }|null}
 */
export function abilityProgressFromUpgradeInfo(upgradeInfo) {
    if (typeof upgradeInfo !== 'number' || !Number.isFinite(upgradeInfo) || !Number.isInteger(upgradeInfo)) {
        return null;
    }
    const bits = (upgradeInfo >>> 16) & 0xf;
    const unlocked = bits > 0;
    const tier = /** @type {0|1|2|3} */ (unlocked ? Math.min(3, Math.max(0, popcount4(bits) - 1)) : 0);
    return { unlocked, tier };
}

/**
 * Resolve unlock + tier for one ability record, carrying prior state when fields are omitted.
 * Prefers `upgradeInfo` over `upgrades` so locked vs unlocked T0 never collapse.
 * @param {object} record
 * @param {{ unlocked: boolean, tier: 0|1|2|3 }|null|undefined} previous
 * @returns {{ unlocked: boolean, tier: 0|1|2|3 }}
 */
export function resolveAbilityProgress(record, previous) {
    const fromInfo = abilityProgressFromUpgradeInfo(record.upgradeInfo);
    if (fromInfo) return fromInfo;

    const tierFromRecord = normalizeAbilityTier(record.upgrades);
    const tier = /** @type {0|1|2|3} */ (tierFromRecord ?? previous?.tier ?? 0);

    let unlocked;
    if (typeof record.unlocked === 'boolean') unlocked = record.unlocked;
    else if (tier > 0) unlocked = true;
    else if (previous && typeof previous.unlocked === 'boolean') unlocked = previous.unlocked;
    else unlocked = true;

    return { unlocked, tier };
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

/** Festive className / name hints when an extract row is not yet in SHOP_META. */
const HOLIDAY_TEXT_RE = /christmas|xmas|yule|santa|krampus|holiday|broker|winter|snow(?:man|ball|blind|boot|day|shovel|angel)?|icicle|gingerbread|peppermint|stocking|cracker|lump_of_coal|sugar_cookie|charity_kettle|advent_calendar|boxing_day|scrooge|nutcracker|north_wind|white_elephant|naughty_list|secret_santa|turtle_dove|stroke_of_midnight|hand_warmer|warm_mitten|no_peeking|wind_up_toy|jack_in_the_box|mistletoe|eggnog|sleigh|jolly|ugly_sweater|candy_cane|popgun|deep_freeze|new_years|ghost_of_christmas|long_winter|dash_away|return_to_sender|static_sweater|good_night|home_for_christmas|maids_a_milking|geese_a_laying|gift_of_the_magi|gift_exchange|star_of_wonder|wish_you_were_here|shake_the_globe|second_helpings|letter_to_santa/i;

/** @param {unknown} value */
function looksHolidayText(value) {
    return typeof value === 'string' && value.length > 0 && HOLIDAY_TEXT_RE.test(value);
}

/**
 * Whether this shop item is a Broker Christmas / holiday gift.
 * Known weapon/vitality/spirit catalog items are never holiday unless `SHOP_META.holiday`
 * (or an explicit fixture `record.holiday`) says so.
 * @param {object} record
 * @param {{ holiday?: boolean, slot?: string }|null|undefined} meta
 * @param {'weapon'|'vitality'|'spirit'|'other'} resolvedSlot
 */
export function resolveItemHoliday(record, meta, resolvedSlot) {
    if (typeof record.holiday === 'boolean') return record.holiday;
    if (meta?.holiday) return true;
    if (looksHolidayText(record.className) || looksHolidayText(record.name)) return true;
    const catalogSlot = meta?.slot;
    if (catalogSlot === 'weapon' || catalogSlot === 'vitality' || catalogSlot === 'spirit') {
        return false;
    }
    // Synthetic / unlisted non-WVS slots (e.g. extract `event` / `other` Broker slots).
    if (resolvedSlot === 'other') return true;
    const raw = record.slot;
    if (typeof raw === 'string' && raw && raw !== 'weapon' && raw !== 'vitality' && raw !== 'spirit') return true;
    return false;
}

/** @param {object|null|undefined} record */
function recordReferencesHoliday(record) {
    if (!record || typeof record !== 'object') return false;
    if (record.holiday === true) return true;
    const id = unsignedId(record.item) ?? unsignedId(record.id);
    const meta = id != null ? shopMeta(id) : null;
    if (meta?.holiday) return true;
    if (looksHolidayText(record.className) || looksHolidayText(record.name)) return true;
    const catalogSlot = meta?.slot;
    if (catalogSlot === 'weapon' || catalogSlot === 'vitality' || catalogSlot === 'spirit') return false;
    const raw = record.slot;
    if (typeof raw === 'string' && raw && raw !== 'weapon' && raw !== 'vitality' && raw !== 'spirit') return true;
    return false;
}

/**
 * Current 3-lane Deadlock inventory: 9 base universal main slots + up to 3 flex
 * slots unlocked as the team destroys enemy Walkers (1 flex per enemy `CNPC_Boss_Tier2`).
 */
export const BASE_MAIN_SLOTS = 9;
export const MAX_FLEX_SLOTS = 3;
/** Walker entity class in `objectives` `objective_state` / `BossKilled` rows. */
export const WALKER_CLASS = 'CNPC_Boss_Tier2';

/** @param {number} unlockedFlexSlots */
export function unlockedMainSlotsFor(unlockedFlexSlots) {
    const flex = Math.max(0, Math.min(MAX_FLEX_SLOTS, Math.trunc(unlockedFlexSlots) || 0));
    return BASE_MAIN_SLOTS + flex;
}

/** @param {number|string|null|undefined} team */
function enemyTeamOf(team) {
    const teamId = asNumber(team);
    if (teamId === 2) return 3;
    if (teamId === 3) return 2;
    return null;
}

/** @param {object|null|undefined} record @param {number|null|undefined} at */
function withinClock(record, at) {
    if (at == null) return true;
    const rowClock = record?.clock;
    if (rowClock == null) return true;
    const n = asNumber(rowClock);
    return n == null || n <= at;
}

/**
 * Read `CCitadelUserMsg_FlexSlotUnlocked` fields from a `game_events` row.
 * Proto / deadem decode to camelCase (`teamNumber`, `flexslotUnlocked`); snake_case
 * is accepted for fixtures.
 * @param {object} record
 * @returns {{ team: number, flexslotUnlocked: number }|null}
 */
export function readFlexSlotUnlocked(record) {
    if (!record || typeof record !== 'object') return null;
    if (record.name != null && record.name !== 'FlexSlotUnlocked') return null;
    if (record.type != null && record.type !== 'user_message') return null;
    const data = record.data && typeof record.data === 'object' ? record.data : record;
    const team = asNumber(data.teamNumber ?? data.team_number);
    const flex = asInt(data.flexslotUnlocked ?? data.flexslot_unlocked);
    if (team == null || flex == null) return null;
    return { team, flexslotUnlocked: flex };
}

/**
 * Derive unlocked flex-slot count (`0..3`) from `FlexSlotUnlocked` user messages.
 *
 * Field semantics (verified against `CCitadelUserMsg_FlexSlotUnlocked` in deadem):
 * `data.flexslotUnlocked` is the 1-based flex slot that just unlocked / cumulative
 * unlocked count (`1..3`). Taking the max across matching events yields the team's
 * unlocked flex count. If a `0` is observed, treat values as 0-based indices (`0..2`)
 * and use `max + 1`. Duplicate / replayed messages are harmless under `max`.
 *
 * Prefer {@link unlockedFlexSlotsFromObjectives} when `objectives` history is available —
 * Walker destroys are the authoritative unlock signal; `FlexSlotUnlocked` is a fallback.
 *
 * @param {Iterable<object>|null|undefined} gameEvents
 * @param {number|string|null|undefined} team
 * @param {number|null|undefined} [clock]
 * @returns {number} `0..3`
 */
export function unlockedFlexSlotsFromEvents(gameEvents, team, clock) {
    const teamId = asNumber(team);
    if (teamId == null || gameEvents == null) return 0;
    const list = Array.isArray(gameEvents) ? gameEvents : [...gameEvents];
    const at = clock == null ? null : asNumber(clock);
    /** @type {number[]} */
    const values = [];
    for (const record of list) {
        if (!withinClock(record, at)) continue;
        const parsed = readFlexSlotUnlocked(record);
        if (!parsed || parsed.team !== teamId) continue;
        values.push(parsed.flexslotUnlocked);
    }
    if (!values.length) return 0;
    const maxVal = Math.max(...values);
    const zeroBased = values.some((v) => v === 0);
    const count = zeroBased ? maxVal + 1 : maxVal;
    return Math.max(0, Math.min(MAX_FLEX_SLOTS, count));
}

/**
 * True when a Walker row is destroyed.
 *
 * Matches dynamic-map (`map-state.js`): `m_bDestroyed === true` or `m_lifeState !== 0`.
 * `m_iHealth === 0` only counts after the entity was observed with positive health, so
 * spawn / pre-init zero-health rows never false-positive.
 *
 * @param {{ m_bDestroyed?: unknown, m_lifeState?: unknown, m_iHealth?: unknown }} fields
 * @param {{ sawPositiveHealth: boolean }} state
 */
export function walkerDestroyed(fields, state) {
    if (fields?.m_bDestroyed === true) return true;
    if (fields?.m_lifeState != null && asNumber(fields.m_lifeState) !== 0) return true;
    const health = asNumber(fields?.m_iHealth);
    if (health === 0 && state?.sawPositiveHealth) return true;
    return false;
}

/** @param {unknown} value */
function isWalkerClass(value) {
    return value === WALKER_CLASS
        || (typeof value === 'string' && /Boss_Tier2/i.test(value));
}

/**
 * Count distinct enemy Walkers destroyed as of `clock` from the `objectives` stream.
 *
 * Tracks `CNPC_Boss_Tier2` `objective_state` entities with carried-forward `m_iTeamNum`
 * (later delta rows omit it), plus `BossKilled` rows without double-counting the same
 * entity. Enemy team is `3` when `team === 2`, and `2` when `team === 3`.
 *
 * @param {Iterable<object>|null|undefined} objectives
 * @param {number|string|null|undefined} team Benefiting team (`2` / `3`).
 * @param {number|null|undefined} [clock]
 * @returns {number} `0..3`
 */
export function unlockedFlexSlotsFromObjectives(objectives, team, clock) {
    const teamId = asNumber(team);
    const enemyTeam = enemyTeamOf(teamId);
    if (teamId == null || enemyTeam == null || objectives == null) return 0;
    const list = Array.isArray(objectives) ? objectives : [...objectives];
    const at = clock == null ? null : asNumber(clock);

    /**
     * @type {Map<number, {
     *   team: number|null,
     *   destroyed: boolean,
     *   sawPositiveHealth: boolean,
     *   isWalker: boolean,
     * }>}
     */
    const byEntity = new Map();
    /** @type {Set<number>} */
    const destroyedEnemy = new Set();
    let anonymousBossKills = 0;

    /** @param {number} entity */
    const ensure = (entity) => {
        let row = byEntity.get(entity);
        if (!row) {
            row = { team: null, destroyed: false, sawPositiveHealth: false, isWalker: false };
            byEntity.set(entity, row);
        }
        return row;
    };

    /** @param {number|null} entity @param {number|null} ownerTeam */
    const markDestroyedEnemy = (entity, ownerTeam) => {
        if (ownerTeam !== enemyTeam) return;
        if (entity != null) destroyedEnemy.add(entity);
        else anonymousBossKills += 1;
    };

    for (const record of list) {
        if (!record || typeof record !== 'object') continue;
        if (!withinClock(record, at)) continue;

        const name = record.name;
        const data = record.data && typeof record.data === 'object' ? record.data : null;

        if (name === 'BossKilled') {
            const payload = data ?? record;
            const entity = asInt(payload.entityKilled ?? payload.entity);
            const classHint = payload.entityKilledClassName
                ?? (typeof payload.entityKilledClass === 'string' ? payload.entityKilledClass : null);
            const prior = entity != null ? byEntity.get(entity) : null;
            const knownWalker = prior?.isWalker === true;
            const classIsWalker = isWalkerClass(classHint);
            // Numeric entityKilledClass alone cannot identify Walkers without a class-id table.
            if (!knownWalker && !classIsWalker) continue;

            if (entity != null) {
                const row = ensure(entity);
                row.isWalker = true;
                row.destroyed = true;
                const owner = asNumber(
                    payload.objectiveTeam ?? payload.m_iTeamNum ?? payload.team ?? row.team,
                );
                if (owner != null) row.team = owner;
                markDestroyedEnemy(entity, row.team);
            } else {
                const owner = asNumber(payload.objectiveTeam ?? payload.m_iTeamNum ?? payload.team);
                markDestroyedEnemy(null, owner);
            }
            continue;
        }

        // objective_state (and fixture-style objective rows) for CNPC_Boss_Tier2.
        const className = name ?? record.className;
        if (!isWalkerClass(className)) continue;
        if (record.type != null
            && record.type !== 'objective_state'
            && record.type !== 'objective'
            && record.type !== 'entity_removed') {
            continue;
        }

        const entity = asInt(record.entity);
        if (entity == null) continue;
        const row = ensure(entity);
        row.isWalker = true;
        const teamNum = asNumber(record.m_iTeamNum ?? record.team ?? data?.m_iTeamNum ?? data?.team);
        if (teamNum != null) row.team = teamNum;
        const health = asNumber(record.m_iHealth ?? data?.m_iHealth);
        if (health != null && health > 0) row.sawPositiveHealth = true;

        if (record.type === 'entity_removed') {
            row.destroyed = true;
        } else {
            const fields = {
                m_bDestroyed: record.m_bDestroyed ?? data?.m_bDestroyed,
                m_lifeState: record.m_lifeState ?? data?.m_lifeState,
                m_iHealth: health,
            };
            if (walkerDestroyed(fields, row)) row.destroyed = true;
        }
        if (row.destroyed) markDestroyedEnemy(entity, row.team);
    }

    // Re-scan map in case team was carried onto a row after it was marked destroyed.
    for (const [entity, row] of byEntity) {
        if (row.isWalker && row.destroyed && row.team === enemyTeam) destroyedEnemy.add(entity);
    }

    const count = destroyedEnemy.size + anonymousBossKills;
    return Math.max(0, Math.min(MAX_FLEX_SLOTS, count));
}

/**
 * Resolve flex unlocks for a build.
 *
 * Prefer enemy Walker destroys from `options.objectives` (plus a late-join floor from
 * owned main items). When `objectives` is omitted/`null`, fall back to
 * `FlexSlotUnlocked` in `gameEvents`. When neither stream (or `team`) is provided,
 * defaults to all `3` flex slots open.
 *
 * @param {{
 *   objectives?: Iterable<object>|null,
 *   gameEvents?: Iterable<object>|null,
 *   team?: number|null,
 * }} [options]
 * @param {number} mainItemCount
 * @param {number|null|undefined} clock
 */
export function resolveUnlockedFlexSlots(options, mainItemCount, clock) {
    const team = options?.team;
    const objectives = options?.objectives;
    const gameEvents = options?.gameEvents;
    const ownedFloor = Math.min(MAX_FLEX_SLOTS, Math.max(0, mainItemCount - BASE_MAIN_SLOTS));
    const teamId = asNumber(team);

    // When objectives is present (even `[]`), trust it — never let a bogus FlexSlotUnlocked
    // unlock the wrong team.
    if (objectives != null && teamId != null) {
        const fromObjectives = unlockedFlexSlotsFromObjectives(objectives, teamId, clock);
        return Math.min(MAX_FLEX_SLOTS, Math.max(fromObjectives, ownedFloor));
    }
    if (gameEvents != null && teamId != null) {
        const fromEvents = unlockedFlexSlotsFromEvents(gameEvents, teamId, clock);
        return Math.min(MAX_FLEX_SLOTS, Math.max(fromEvents, ownedFloor));
    }
    return MAX_FLEX_SLOTS;
}

/** @param {boolean} hasData @param {boolean} [isHolidayEvent] @param {number} [unlockedFlexSlots] */
function emptyBuild(hasData, isHolidayEvent = false, unlockedFlexSlots = MAX_FLEX_SLOTS) {
    const holiday = !!isHolidayEvent;
    const flex = Math.max(0, Math.min(MAX_FLEX_SLOTS, Math.trunc(unlockedFlexSlots) || 0));
    return {
        items: { weapon: [], vitality: [], spirit: [], other: [] },
        orderedItems: [],
        mainItems: [],
        holidayItems: [],
        activeItems: [],
        maxActiveSlots: /** @type {4|5} */ (holiday ? 5 : 4),
        isHolidayEvent: holiday,
        unlockedFlexSlots: flex,
        unlockedMainSlots: unlockedMainSlotsFor(flex),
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
 * Upsert a shop item keyed by unsigned item id. Entity is tracked separately so
 * `item_changed` (no entity) and `ability_added` (with entity) never duplicate.
 * Updating an already-owned id mutates in place so Map insertion (purchase) order
 * is preserved — never delete+reinsert or move the entry to the end.
 * @param {object} record
 * @param {Map<number, object>} ownedItems
 * @param {Map<number, number>} entityToItemId
 */
function upsertItem(record, ownedItems, entityToItemId) {
    const id = unsignedId(record.item) ?? unsignedId(record.id);
    if (id == null) return;
    const entity = asInt(record.entity);
    const meta = shopMeta(id) ?? {};
    const prev = ownedItems.get(id);
    const slotRaw = record.slot ?? prev?.slot ?? meta.slot;
    const slot = slotRaw === 'weapon' || slotRaw === 'vitality' || slotRaw === 'spirit' ? slotRaw : 'other';
    const active = typeof record.active === 'boolean'
        ? record.active
        : Boolean(prev?.active ?? meta.active);
    const holiday = resolveItemHoliday(record, meta, slot);
    const name = resolveName(record, id) || prev?.name || String(id);
    const tier = asInt(record.tier) ?? prev?.tier ?? asInt(meta.tier) ?? null;
    const cost = asInt(record.cost) ?? prev?.cost ?? asInt(meta.cost) ?? null;

    /** @type {object} */
    let entry;
    if (prev) {
        // Mutate in place — Map.set on an existing key also keeps order, but
        // avoiding reassignment makes the purchase-order contract explicit.
        prev.name = name;
        prev.slot = slot;
        prev.tier = tier;
        prev.cost = cost;
        prev.active = active;
        prev.holiday = holiday;
        entry = prev;
    } else {
        entry = { id, name, slot, tier, cost, active, holiday, entity: null };
        ownedItems.set(id, entry);
    }

    if (entity != null) {
        // If this entity previously pointed at a different id, drop that mapping.
        const previousId = entityToItemId.get(entity);
        if (previousId != null && previousId !== id) {
            const other = ownedItems.get(previousId);
            if (other && other.entity === entity) other.entity = null;
        }
        entityToItemId.set(entity, id);
        entry.entity = entity;
    }
}

/**
 * Remove a shop item by id and clear every entity mapping that pointed at it.
 * @param {number} id
 * @param {Map<number, object>} ownedItems
 * @param {Map<number, number>} entityToItemId
 */
function removeOwnedItemId(id, ownedItems, entityToItemId) {
    ownedItems.delete(id);
    for (const [entity, mappedId] of [...entityToItemId]) {
        if (mappedId === id) entityToItemId.delete(entity);
    }
}

/**
 * @param {object} record
 * @param {Map<number, object>} ownedItems
 * @param {Map<number, number>} entityToItemId
 */
function removeItem(record, ownedItems, entityToItemId) {
    const entity = asInt(record.entity);
    if (entity != null && entityToItemId.has(entity)) {
        removeShopEntity(entity, ownedItems, entityToItemId);
        return;
    }
    const id = unsignedId(record.item) ?? unsignedId(record.id);
    if (id == null) return;
    removeOwnedItemId(id, ownedItems, entityToItemId);
}

/**
 * Remove a shop item tracked under `entity`, or drop a stale entity mapping if a newer
 * entity already owns the same item id.
 * @param {number} entity
 * @param {Map<number, object>} ownedItems
 * @param {Map<number, number>} entityToItemId
 * @returns {boolean} true when the entity was a tracked shop item (handled)
 */
function removeShopEntity(entity, ownedItems, entityToItemId) {
    const itemId = entityToItemId.get(entity);
    if (itemId == null) return false;
    const owned = ownedItems.get(itemId);
    entityToItemId.delete(entity);
    if (!owned) return true;
    // Newer ability_added may have reassigned the same item id to a different entity.
    if (owned.entity != null && owned.entity !== entity) return true;
    removeOwnedItemId(itemId, ownedItems, entityToItemId);
    return true;
}

/**
 * Reconstruct one player's build from `items` history.
 *
 * @param {Iterable<object>|null|undefined} records `m.history('items')` / `historyAll` rows (or null when the stream is missing).
 * @param {number|string} player Controller index ≥ 1 (matches `record.player`; no fixed max).
 * @param {number|null|undefined} [clock] Match seconds. `null`/`undefined` → end-of-match; otherwise keep rows with `record.clock == null` or `record.clock <= clock`.
 * @param {{
 *   objectives?: Iterable<object>|null,
 *   gameEvents?: Iterable<object>|null,
 *   team?: number|null,
 *   hero?: number|string|null,
 * }} [options]
 *   Optional `objectives` / `game_events` history + player `team` for flex-slot unlocks.
 *   Prefer `objectives` (enemy `CNPC_Boss_Tier2` destroys). When `objectives` and `team`
 *   are set, `gameEvents` is ignored for unlocks. When both streams (or `team`) are
 *   omitted/`null`, `unlockedFlexSlots` defaults to `3` (all flex slots open).
 *   Optional `hero` fills the 4-slot ability bar from `HERO_BUILD_ABILITIES` when the
 *   extract has no signature/ultimate rows yet; extract rows win on matching ids.
 * @returns {{
 *   items: { weapon: object[], vitality: object[], spirit: object[], other: object[] },
 *   orderedItems: object[],
 *   mainItems: object[],
 *   holidayItems: object[],
 *   activeItems: object[],
 *   maxActiveSlots: 4|5,
 *   isHolidayEvent: boolean,
 *   unlockedFlexSlots: number,
 *   unlockedMainSlots: number,
 *   totalItems: number,
 *   abilities: Array<{ id: number, name: string, unlocked: boolean, tier: 0|1|2|3, apSpent: number }>,
 *   totalApSpent: number,
 *   hasData: boolean,
 * }}
 */
export function buildAt(records, player, clock, options) {
    if (records == null) return emptyBuild(false, false, resolveUnlockedFlexSlots(options, 0, clock));
    const list = Array.isArray(records) ? records : [...records];
    if (list.length === 0) return emptyBuild(false, false, resolveUnlockedFlexSlots(options, 0, clock));

    // Match-level: any player / any clock row that references a Broker Christmas item.
    const isHolidayEvent = list.some((record) => recordReferencesHoliday(record));

    const playerId = asNumber(player);
    if (playerId == null) {
        return emptyBuild(true, isHolidayEvent, resolveUnlockedFlexSlots(options, 0, clock));
    }

    const at = clock == null ? null : asNumber(clock);
    /** @type {Map<number, object>} */
    const ownedItems = new Map();
    /** @type {Map<number, number>} */
    const entityToItemId = new Map();
    /** @type {Map<string, { id: number, name: string, unlocked: boolean, tier: 0|1|2|3, entity: number|null }>} */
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
            if (record.changeName === 'added') upsertItem(record, ownedItems, entityToItemId);
            else if (record.changeName === 'removed') removeItem(record, ownedItems, entityToItemId);
            continue;
        }

        // Late-join / live inventory: ability_added with itemType === 'upgrade' is the entity
        // companion to item_changed. Always dedupe by item id.
        if (type === 'ability_added' && itemType === 'upgrade') {
            upsertItem(record, ownedItems, entityToItemId);
            continue;
        }

        // ability_removed for shop items often omits itemType (extractor only stores player/entity/item/name).
        // Check entity → shop mapping first before treating it as a hero ability removal.
        if (type === 'ability_removed') {
            const entity = asInt(record.entity);
            if (entity != null && removeShopEntity(entity, ownedItems, entityToItemId)) continue;
            if (itemType === 'upgrade') {
                removeItem(record, ownedItems, entityToItemId);
                continue;
            }
            // Hero ability removal below.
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
            continue;
        }

        if (type === 'ability_added') {
            if (id == null) continue;
            if (!isBuildAbility(id, { itemType, className: record.className })) continue;
            const entity = asInt(record.entity);
            const progress = resolveAbilityProgress(record, null);
            const name = resolveName(record, id);
            const key = entity != null ? `e:${entity}` : `i:${id}`;
            if (entity != null) {
                const prev = abilityEntities.get(entity);
                if (prev) abilities.delete(prev);
                abilityEntities.set(entity, key);
            }
            abilities.set(key, { id, name, unlocked: progress.unlocked, tier: progress.tier, entity });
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
                const progress = resolveAbilityProgress(record, null);
                const name = resolveName(record, id);
                const nextKey = entity != null ? `e:${entity}` : `i:${id}`;
                if (entity != null) abilityEntities.set(entity, nextKey);
                abilities.set(nextKey, { id, name, unlocked: progress.unlocked, tier: progress.tier, entity });
                knownAbilityIds.add(id);
                continue;
            }
            const progress = resolveAbilityProgress(record, current);
            const name = (typeof record.name === 'string' && record.name) || current.name;
            const nextKey = entity != null ? `e:${entity}` : key;
            if (nextKey !== key) {
                abilities.delete(key);
                if (entity != null) abilityEntities.set(entity, nextKey);
            }
            abilities.set(nextKey, {
                id: current.id,
                name,
                unlocked: progress.unlocked,
                tier: progress.tier,
                entity: entity ?? current.entity,
            });
            knownAbilityIds.add(id);
        }
    }

    /** @type {{ weapon: object[], vitality: object[], spirit: object[], other: object[] }} */
    const grouped = { weapon: [], vitality: [], spirit: [], other: [] };
    /** @type {object[]} */
    const orderedItems = [];
    for (const entry of ownedItems.values()) {
        const slot = SLOT_KEYS.includes(entry.slot) ? entry.slot : 'other';
        const item = {
            id: entry.id,
            name: entry.name,
            slot,
            tier: entry.tier,
            cost: entry.cost,
            active: Boolean(entry.active),
            holiday: Boolean(entry.holiday),
        };
        orderedItems.push(item);
        grouped[slot].push(item);
    }
    const mainItems = orderedItems.filter((item) => !item.holiday);
    const holidayItems = orderedItems.filter((item) => item.holiday);
    const activeItems = orderedItems.filter((item) => item.active);

    /** @type {Map<number, { id: number, name: string, unlocked: boolean, tier: 0|1|2|3, apSpent: number }>} */
    const fromExtract = new Map();
    for (const row of abilities.values()) {
        const tier = normalizeAbilityTier(row.tier) ?? 0;
        const unlocked = row.unlocked !== false;
        fromExtract.set(row.id, {
            id: row.id,
            name: row.name,
            unlocked,
            tier,
            apSpent: unlocked ? apSpentForTier(tier) : 0,
        });
    }

    // When the extract has not yet emitted signature/ultimate ability_added rows (CDN
    // mid-join, short demos, pre-first-unlock), fill the 4-slot bar from the static
    // hero catalog (signature1…signature4). Extract rows win on matching ids.
    const catalogIds = heroBuildAbilityIds(options?.hero);
    /** @type {Array<{ id: number, name: string, unlocked: boolean, tier: 0|1|2|3, apSpent: number }>} */
    let abilityList;
    if (catalogIds?.length) {
        abilityList = catalogIds.map((id) => {
            const existing = fromExtract.get(id);
            if (existing) return existing;
            return {
                id,
                name: names().get(id) ?? String(id),
                unlocked: false,
                tier: /** @type {0} */ (0),
                apSpent: 0,
            };
        });
    } else {
        abilityList = [...fromExtract.values()];
    }

    const totalItems = orderedItems.length;
    const totalApSpent = abilityList.reduce((sum, row) => sum + row.apSpent, 0);
    const unlockedFlexSlots = resolveUnlockedFlexSlots(options, mainItems.length, clock);
    const unlockedMainSlots = unlockedMainSlotsFor(unlockedFlexSlots);

    return {
        items: grouped,
        orderedItems,
        mainItems,
        holidayItems,
        activeItems,
        maxActiveSlots: isHolidayEvent ? 5 : 4,
        isHolidayEvent,
        unlockedFlexSlots,
        unlockedMainSlots,
        totalItems,
        abilities: abilityList,
        totalApSpent,
        hasData: true,
    };
}
