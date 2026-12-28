// @ts-check
/**
 * Pure helpers for the Map Replay 2-team Player Sheet Grid.
 * Cooldown / charge / souls / health derivation at a match clock — no DOM.
 *
 * Cooldown fields on `items` rows are already match-clock seconds (see items extractor).
 * `players.m_flUltimateCooldown*` are raw Source 2 GameTime_t; pass them through
 * {@link gameTimeToMatchClock} (needs `gameStart`) before using as a fallback.
 *
 * Browser-safe ESM with no `/sdk` imports so Node unit tests can load this file directly.
 */

/** Unsecured / haunted souls ledger in the `currency` stream. */
export const UNSECURED_CURRENCY_TYPE = 3;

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

/**
 * Convert a Source 2 GameTime_t (server seconds) to match-clock seconds.
 * Mirrors `ItemTracker.clock()` / `MatchClock.clockOf(seconds * TICK_RATE)`.
 * @param {unknown} gameTime
 * @param {unknown} gameStart
 * @returns {number|null}
 */
export function gameTimeToMatchClock(gameTime, gameStart) {
    const t = asNumber(gameTime);
    const start = asNumber(gameStart);
    if (t == null || t <= 0 || start == null) return null;
    return +(t - start).toFixed(3);
}

/**
 * Health fraction clamped to `0..100`, plus a dead flag.
 * @param {unknown} health
 * @param {unknown} maxHealth
 * @param {{ alive?: boolean|null, lifeState?: number|null }} [life]
 * @returns {{ health: number, maxHealth: number, pct: number, dead: boolean }}
 */
export function healthBarAt(health, maxHealth, life = {}) {
    const hp = asNumber(health);
    const max = asNumber(maxHealth);
    const cur = hp == null ? 0 : hp;
    const cap = max == null ? 0 : Math.max(0, max);
    let pct = 0;
    if (cap > 0) pct = Math.max(0, Math.min(100, (cur / cap) * 100));
    else if (cur > 0) pct = 100;

    const aliveFlag = life.alive;
    const lifeState = asNumber(life.lifeState);
    const dead = cur <= 0
        || aliveFlag === false
        || (lifeState != null && lifeState !== 0);

    return {
        health: dead && cur < 0 ? 0 : cur,
        maxHealth: cap,
        pct: dead ? 0 : pct,
        dead,
    };
}

/**
 * Latest unsecured / haunted souls (`currencyType === 3`) at or before `clock`.
 * Soft-fails to `null` when the stream is missing or empty / has no type-3 rows.
 * @param {Iterable<object>|null|undefined} currencyRecords
 * @param {number|string} player
 * @param {number|null|undefined} clock
 * @returns {number|null}
 */
export function unsecuredSoulsAt(currencyRecords, player, clock) {
    if (currencyRecords == null) return null;
    const list = Array.isArray(currencyRecords) ? currencyRecords : [...currencyRecords];
    if (!list.length) return null;
    const playerId = asNumber(player);
    if (playerId == null) return null;
    const at = clock == null ? null : asNumber(clock);

    let latest = null;
    let latestClock = -Infinity;
    let latestTick = -Infinity;
    let saw = false;
    for (const row of list) {
        if (!row || asNumber(row.currencyType) !== UNSECURED_CURRENCY_TYPE) continue;
        if (asNumber(row.player) !== playerId) continue;
        if (at != null) {
            const rowClock = row.clock;
            if (rowClock != null) {
                const c = asNumber(rowClock);
                if (c != null && c > at) continue;
            }
        }
        saw = true;
        const c = row.clock == null ? -Infinity : (asNumber(row.clock) ?? -Infinity);
        const tick = asNumber(row.tick) ?? -Infinity;
        if (c > latestClock || (c === latestClock && tick >= latestTick)) {
            latestClock = c;
            latestTick = tick;
            latest = asNumber(row.newValue);
        }
    }
    return saw ? latest : null;
}

/**
 * Total / unspent / unsecured souls for one player at `clock`.
 * @param {object|null|undefined} playerStats folded `players` stats (or a live snapshot)
 * @param {Iterable<object>|null|undefined} currencyRecords
 * @param {number|string} player
 * @param {number|null|undefined} clock
 * @returns {{ total: number|null, unspent: number|null, unsecured: number|null }}
 */
export function soulsAt(playerStats, currencyRecords, player, clock) {
    const total = asNumber(playerStats?.m_iGoldNetWorth);
    const unspent = asNumber(playerStats?.m_iGold);
    const unsecured = unsecuredSoulsAt(currencyRecords, player, clock);
    return { total, unspent, unsecured };
}

/** Tabular souls readout; `null` → `null` (render as em dash). */
export function formatSouls(value) {
    const n = asNumber(value);
    if (n == null) return null;
    return Math.round(n).toLocaleString('en-US');
}

/**
 * Cooldown / charge state at `clock` from one ability_state (or ultimate fallback) row.
 *
 * `stoppedRemaining > 0` means the cooldown is paused — remaining is that value (no drift).
 * Otherwise remaining is `max(0, cooldownEnd - clock)` while `clock < cooldownEnd`.
 *
 * @param {number|null|undefined} clock
 * @param {{
 *   cooldownStart?: unknown,
 *   cooldownEnd?: unknown,
 *   stoppedRemaining?: unknown,
 *   charges?: unknown,
 *   chargeStart?: unknown,
 *   chargeEnd?: unknown,
 * }|null|undefined} state
 * @returns {{
 *   remaining: number|null,
 *   onCooldown: boolean,
 *   charges: number|null,
 *   chargeRemaining: number|null,
 *   recharging: boolean,
 *   cooldownStart: number|null,
 *   cooldownEnd: number|null,
 * }}
 */
export function cooldownAt(clock, state) {
    const at = asNumber(clock) ?? 0;
    const cooldownStart = asNumber(state?.cooldownStart);
    const cooldownEnd = asNumber(state?.cooldownEnd);
    const stopped = asNumber(state?.stoppedRemaining);
    const charges = state?.charges == null ? null : asInt(state.charges);
    const chargeStart = asNumber(state?.chargeStart);
    const chargeEnd = asNumber(state?.chargeEnd);

    let remaining = null;
    let onCooldown = false;
    if (stopped != null && stopped > 0) {
        remaining = stopped;
        onCooldown = true;
    } else if (cooldownEnd != null && at < cooldownEnd) {
        remaining = Math.max(0, cooldownEnd - at);
        onCooldown = remaining > 0;
        if (!onCooldown) remaining = null;
    }

    let chargeRemaining = null;
    let recharging = false;
    if (chargeEnd != null && at < chargeEnd) {
        chargeRemaining = Math.max(0, chargeEnd - at);
        recharging = chargeRemaining > 0;
        if (!recharging) chargeRemaining = null;
    }

    return {
        remaining,
        onCooldown,
        charges,
        chargeRemaining,
        recharging,
        cooldownStart,
        cooldownEnd,
        chargeStart,
        chargeEnd,
    };
}

/**
 * Countdown label: `12s` when `>= 10`, `1.4s` when `< 10` (one decimal).
 * @param {number|null|undefined} remaining
 * @returns {string|null}
 */
export function formatCooldown(remaining) {
    const n = asNumber(remaining);
    if (n == null || n <= 0) return null;
    if (n >= 10) return `${Math.floor(n)}s`;
    return `${n.toFixed(1)}s`;
}

/**
 * Fold `players` history into the latest stats for one player at or before `clock`.
 * @param {Iterable<object>|null|undefined} playersRecords
 * @param {number|string} player
 * @param {number|null|undefined} clock
 * @returns {object|null}
 */
export function playerStatsAt(playersRecords, player, clock) {
    if (playersRecords == null) return null;
    const list = Array.isArray(playersRecords) ? playersRecords : [...playersRecords];
    const playerId = asNumber(player);
    if (playerId == null) return null;
    const at = clock == null ? null : asNumber(clock);

    /** @type {object|null} */
    let out = null;
    for (const row of list) {
        if (!row || asNumber(row.player) !== playerId) continue;
        if (at != null) {
            const rowClock = row.clock;
            if (rowClock != null) {
                const c = asNumber(rowClock);
                if (c != null && c > at) continue;
            }
        }
        out = out ? { ...out, ...row } : { ...row };
    }
    return out;
}

/**
 * Latest per-entity cooldown / charge / upgrade snapshot from `items` history for one player.
 * Keys by entity when present, else by unsigned item id (`i:<id>`).
 * @param {Iterable<object>|null|undefined} itemsRecords
 * @param {number|string} player
 * @param {number|null|undefined} clock
 * @returns {Map<string, object>}
 */
export function itemAbilityStatesAt(itemsRecords, player, clock) {
    /** @type {Map<string, object>} */
    const byKey = new Map();
    /** entity → key */
    const entityKey = new Map();
    /** item id → last key (for lookups without entity) */
    const idKey = new Map();

    if (itemsRecords == null) return byKey;
    const list = Array.isArray(itemsRecords) ? itemsRecords : [...itemsRecords];
    const playerId = asNumber(player);
    if (playerId == null) return byKey;
    const at = clock == null ? null : asNumber(clock);

    for (const row of list) {
        if (!row || asNumber(row.player) !== playerId) continue;
        if (at != null) {
            const rowClock = row.clock;
            if (rowClock != null) {
                const c = asNumber(rowClock);
                if (c != null && c > at) continue;
            }
        }

        const type = row.type;
        const entity = asInt(row.entity);
        const id = unsignedId(row.item);

        if (type === 'ability_removed') {
            if (entity != null && entityKey.has(entity)) {
                const key = entityKey.get(entity);
                byKey.delete(key);
                entityKey.delete(entity);
            } else if (id != null && idKey.has(id)) {
                const key = idKey.get(id);
                byKey.delete(key);
                idKey.delete(id);
            }
            continue;
        }

        if (type !== 'ability_added' && type !== 'ability_state') continue;
        if (id == null && entity == null) continue;

        let key = entity != null ? `e:${entity}` : (id != null ? `i:${id}` : null);
        if (!key) continue;

        const prev = (entity != null && entityKey.has(entity))
            ? byKey.get(entityKey.get(entity))
            : (id != null && idKey.has(id) ? byKey.get(idKey.get(id)) : byKey.get(key));

        const next = {
            ...(prev || {}),
            item: id ?? prev?.item ?? null,
            entity: entity ?? prev?.entity ?? null,
            itemType: row.itemType ?? prev?.itemType ?? null,
            className: row.className ?? prev?.className ?? null,
            name: (typeof row.name === 'string' && row.name) || prev?.name || null,
        };
        for (const field of [
            'cooldownStart', 'cooldownEnd', 'stoppedRemaining',
            'charges', 'chargeStart', 'chargeEnd',
            'upgradeInfo', 'upgrades',
        ]) {
            if (row[field] !== undefined) next[field] = row[field];
        }

        if (prev && prev !== next) {
            // Drop stale key when entity remaps.
            for (const [k, v] of byKey) {
                if (v === prev) byKey.delete(k);
            }
        }
        byKey.set(key, next);
        if (entity != null) entityKey.set(entity, key);
        if (id != null) idKey.set(id, key);
    }

    return byKey;
}

/**
 * Look up the latest state row for an ability / item id (and optional entity).
 * @param {Map<string, object>} states
 * @param {number|string|null|undefined} itemId
 * @param {number|null|undefined} [entity]
 */
export function stateForItem(states, itemId, entity) {
    if (!(states instanceof Map)) return null;
    const ent = asInt(entity);
    if (ent != null) {
        const byEntity = states.get(`e:${ent}`);
        if (byEntity) return byEntity;
    }
    const id = unsignedId(itemId);
    if (id == null) return null;
    const byId = states.get(`i:${id}`);
    if (byId) return byId;
    for (const row of states.values()) {
        if (unsignedId(row.item) === id) return row;
    }
    return null;
}

/**
 * Ultimate fallback from folded player stats (GameTime → match clock when `gameStart` is known).
 * Returns `null` when there is no usable ultimate cooldown window.
 * @param {object|null|undefined} playerStats
 * @param {unknown} gameStart
 * @returns {{ cooldownStart: number|null, cooldownEnd: number|null, stoppedRemaining: number|null }|null}
 */
export function ultimateFallbackFromPlayer(playerStats, gameStart) {
    if (!playerStats) return null;
    const stopped = asNumber(playerStats.m_flUltimateStoppedCooldownRemaining);
    const start = gameTimeToMatchClock(playerStats.m_flUltimateCooldownStart, gameStart)
        ?? asNumber(playerStats.m_flUltimateCooldownStart);
    const end = gameTimeToMatchClock(playerStats.m_flUltimateCooldownEnd, gameStart)
        ?? asNumber(playerStats.m_flUltimateCooldownEnd);
    // Raw 0 / missing end means ready (or unknown).
    if ((end == null || end <= 0) && !(stopped != null && stopped > 0)) return null;
    // When gameStart is unknown, GameTime values are huge vs match clock — only accept
    // end values that already look like match-clock seconds (heuristic for fixtures / demos).
    if (asNumber(gameStart) == null && end != null && end > 10_000) return null;
    return {
        cooldownStart: start != null && start > 0 ? start : null,
        cooldownEnd: end != null && end > 0 ? end : null,
        stoppedRemaining: stopped != null && stopped > 0 ? stopped : null,
    };
}

/**
 * Resolve the live timer for one build ability at `clock`.
 * Uses `ability_state` first; for the ultimate (`ability.ultimate === true`, typically
 * the 4th hero ability), falls back to player ultimate fields when ability_state has
 * no active cooldown.
 *
 * @param {{ id: number, entity?: number|null, ultimate?: boolean }} ability
 * @param {Map<string, object>} states from {@link itemAbilityStatesAt}
 * @param {number|null|undefined} clock
 * @param {{ cooldownStart?: number|null, cooldownEnd?: number|null, stoppedRemaining?: number|null }|null} [ultimateFallback]
 */
export function abilityTimerAt(ability, states, clock, ultimateFallback = null) {
    const row = stateForItem(states, ability?.id, ability?.entity);
    const fromState = cooldownAt(clock, row);
    if (fromState.onCooldown || !ability?.ultimate || !ultimateFallback) return fromState;
    // Prefer ability_state even when ready; only fall back when it has no active CD window.
    if (row && (row.cooldownEnd != null || (asNumber(row.stoppedRemaining) ?? 0) > 0)) {
        return fromState;
    }
    return cooldownAt(clock, ultimateFallback);
}

/**
 * Resolve the live timer for one owned shop item at `clock`.
 * @param {{ id: number, entity?: number|null }} item
 * @param {Map<string, object>} states
 * @param {number|null|undefined} clock
 */
export function itemTimerAt(item, states, clock) {
    return cooldownAt(clock, stateForItem(states, item?.id, item?.entity));
}

/**
 * HUD-style team sort: originalLane descending, then player ascending.
 * @param {Iterable<object>} players
 * @returns {object[]}
 */
export function sortTeamPlayers(players) {
    const list = Array.isArray(players) ? [...players] : [...players];
    return list.sort((a, b) => {
        const la = asNumber(a.originalLane) ?? -1;
        const lb = asNumber(b.originalLane) ?? -1;
        if (lb !== la) return lb - la;
        return (asNumber(a.player) ?? 0) - (asNumber(b.player) ?? 0);
    });
}

/**
 * Column order for the 2-team grid: perspective team on the left when set.
 * @param {2|3|null|undefined} perspective
 * @returns {[2, 3] | [3, 2]}
 */
export function teamColumnOrder(perspective) {
    const p = asNumber(perspective);
    if (p === 3) return [3, 2];
    return [2, 3];
}
