// @ts-check
/**
 * Pure helpers for the Map Replay Match Timeline.
 * Derives a chronological kill + objective event list from extract streams.
 * Soft-fails when streams are missing (older extracts without `kills`, empty CDN slices).
 *
 * Browser-safe ESM with no `/sdk` imports so Node unit tests can load this file directly.
 */

export const TEAM_AMBER = 2;
export const TEAM_SAPPHIRE = 3;

/** @typedef {'kill' | 'objective'} TimelineKind */
/** @typedef {'all' | 'kill' | 'objective'} TimelineCategory */

/**
 * Structured player ref on a timeline row (killer / victim / urn carrier).
 * `name` never empty: roster name → hero name → `Player <id>`.
 * @typedef {{
 *   id: number,
 *   name: string,
 *   heroId: number | string | null,
 *   heroName: string | null,
 *   team: number | null,
 * }} TimelineParticipant
 */

/**
 * @typedef {{
 *   id: string,
 *   clock: number,
 *   tick: number,
 *   kind: TimelineKind,
 *   title: string,
 *   summary: string,
 *   playerIds: number[],
 *   team: number | null,
 *   subtype: string,
 *   actor: TimelineParticipant | null,
 *   target: TimelineParticipant | null,
 *   ability: string | null,
 *   action: string,
 *   souls: number | null,
 *   killer?: number | null,
 *   victim?: number | null,
 *   assisters?: number[],
 *   victimTeam?: number | null,
 *   killerAbility?: string | null,
 *   objectiveLabel?: string | null,
 *   entityClass?: string | null,
 *   ownerTeam?: number | null,
 *   entity?: number | null,
 *   carrier?: number | null,
 *   carrierTeam?: number | null,
 *   urnType?: string | null,
 *   source?: string | null,
 * }} TimelineEvent
 */

/** Entity class → in-game objective label. */
export const OBJECTIVE_LABELS = Object.freeze({
    CNPC_TrooperBoss: 'Guardian',
    CNPC_Boss_Tier2: 'Walker',
    CNPC_BarrackBoss: 'Base Guardian',
    CCitadel_Destroyable_Building: 'Shrine',
    CNPC_Boss_Tier3: 'Patron',
    CNPC_Boss_Tier3Core: 'Patron',
    CNPC_MidBoss: 'Mid Boss',
});

/** @type {ReadonlySet<string>} */
export const STRUCTURE_CLASSES = new Set(Object.keys(OBJECTIVE_LABELS).filter((name) => name !== 'CNPC_MidBoss'));

export const MID_BOSS_CLASS = 'CNPC_MidBoss';

/**
 * Fallback label when `BossKilled` has only a numeric `entityKilledClass`
 * (no verified class-id table in-repo; see `packages/sdk/build.js`).
 */
export const GENERIC_OBJECTIVE_LABEL = 'Objective';

/** Soft dedupe window (seconds) for BossKilled ↔ objective_state at the same moment. */
export const OBJECTIVE_DEDUP_SECONDS = 1;

/** Urn lifecycle rows on the `objectives` stream. */
export const URN_TYPES = Object.freeze({
    urn_spawn: 'Urn spawn',
    urn_pickup: 'Urn pickup',
    urn_drop: 'Urn drop',
    urn_steal: 'Urn steal',
    urn_deliver: 'Urn deliver',
    urn_expire: 'Urn expire',
});

/** Low 14 bits of a Source 2 handle → entity index (same as core extractors). */
export function handleToEntityIndex(handle) {
    const n = asInt(handle);
    if (n == null || n < 0) return null;
    return n & 0x3fff;
}

/** @param {string|null|undefined} className */
export function labelFromClassName(className) {
    if (!className) return null;
    return OBJECTIVE_LABELS[className] ?? null;
}

/** Specific structure / Mid Boss labels beat the generic fallback. */
export function isSpecificObjectiveLabel(label) {
    return !!label && label !== GENERIC_OBJECTIVE_LABEL;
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

/**
 * Player slot → controller (CurrencyChanged / player_death convention).
 * Mirrors core `slotPlayer`: any integer slot ≥ 0 maps to controller slot + 1 (no fixed max).
 * Rejects Source's uint16 "none" sentinel (65535), same class of non-slot as −1.
 * @param {unknown} slotOrController
 * @returns {number | null}
 */
export function slotToPlayer(slotOrController) {
    const n = asInt(slotOrController);
    if (n == null || n < 0 || n === 65535) return null;
    return n + 1;
}

/** @param {number | null | undefined} team */
export function opposingTeam(team) {
    if (team === TEAM_AMBER) return TEAM_SAPPHIRE;
    if (team === TEAM_SAPPHIRE) return TEAM_AMBER;
    return null;
}

/**
 * @param {Iterable<object>|null|undefined} players
 * @param {Iterable<object>|null|undefined} [rosterSeed]
 * @returns {{
 *   names: Map<number, string>,
 *   heroes: Map<number, string|number>,
 *   teams: Map<number, number>,
 * }}
 */
export function buildPlayerIndex(players, rosterSeed = null) {
    /** @type {Map<number, string>} */
    const names = new Map();
    /** @type {Map<number, string|number>} */
    const heroes = new Map();
    /** @type {Map<number, number>} */
    const teams = new Map();

    const apply = (/** @type {object|null|undefined} */ row) => {
        if (!row) return;
        const id = asInt(row.player);
        if (id == null || id < 1) return;
        if (typeof row.name === 'string' && row.name) names.set(id, row.name);
        if (row.hero != null && row.hero !== '') heroes.set(id, /** @type {any} */ (row.hero));
        const team = asInt(row.team);
        if (team === TEAM_AMBER || team === TEAM_SAPPHIRE) teams.set(id, team);
    };

    if (rosterSeed) for (const row of rosterSeed) apply(row);
    if (players) {
        const list = Array.isArray(players) ? players : [...players];
        for (const row of list) apply(row);
    }
    return { names, heroes, teams };
}

/**
 * Prefer hero label, then player name, then Player N (summary / killfeed style).
 * @param {number | null | undefined} playerId
 * @param {ReturnType<typeof buildPlayerIndex>} index
 * @param {{ heroName?: (hero: unknown) => string|null|undefined }} [opts]
 */
export function displayName(playerId, index, opts = {}) {
    const id = asInt(playerId);
    if (id == null) return 'Unknown';
    const hero = index.heroes.get(id);
    if (hero != null && opts.heroName) {
        const label = opts.heroName(hero);
        if (label) return label;
    }
    if (typeof hero === 'string' && hero && !/^\d+$/.test(hero)) return hero;
    const name = index.names.get(id);
    if (name) return name;
    return `Player ${id}`;
}

/**
 * Resolve a readable hero label for a roster hero id / class name.
 * @param {unknown} hero
 * @param {{ heroName?: (hero: unknown) => string|null|undefined }} [opts]
 * @returns {string | null}
 */
export function resolveHeroName(hero, opts = {}) {
    if (hero == null || hero === '') return null;
    if (opts.heroName) {
        const label = opts.heroName(hero);
        if (label) return label;
    }
    if (typeof hero === 'string' && hero && !/^\d+$/.test(hero)) return hero;
    return null;
}

/**
 * Player-facing name for actor/target columns: roster name → hero → `Player N`.
 * Never returns empty / `"undefined"`.
 * @param {number | null | undefined} playerId
 * @param {ReturnType<typeof buildPlayerIndex>} index
 * @param {{ heroName?: (hero: unknown) => string|null|undefined }} [opts]
 */
export function participantName(playerId, index, opts = {}) {
    const id = asInt(playerId);
    if (id == null) return 'Unknown';
    const name = index.names.get(id);
    if (name) return name;
    const heroLabel = resolveHeroName(index.heroes.get(id), opts);
    if (heroLabel) return heroLabel;
    return `Player ${id}`;
}

/**
 * Structured actor / target / carrier for a timeline row.
 * @param {number | null | undefined} playerId
 * @param {ReturnType<typeof buildPlayerIndex>} index
 * @param {{ heroName?: (hero: unknown) => string|null|undefined, team?: number|null }} [opts]
 * @returns {TimelineParticipant | null}
 */
export function playerParticipant(playerId, index, opts = {}) {
    const id = asInt(playerId);
    if (id == null || id < 1) return null;
    const hero = index.heroes.has(id) ? (index.heroes.get(id) ?? null) : null;
    const teamRaw = opts.team != null ? asInt(opts.team) : (index.teams.get(id) ?? null);
    const team = teamRaw === TEAM_AMBER || teamRaw === TEAM_SAPPHIRE ? teamRaw : null;
    return {
        id,
        name: participantName(id, index, opts),
        heroId: hero ?? null,
        heroName: resolveHeroName(hero, opts),
        team,
    };
}

/**
 * Compact uppercase-ready badge label for the Event column.
 * @param {Pick<TimelineEvent, 'kind' | 'subtype' | 'objectiveLabel' | 'title' | 'urnType'>} event
 */
export function timelineBadge(event) {
    if (!event) return 'Objective';
    if (event.kind === 'kill') return 'Kill';
    const subtype = event.subtype || '';
    if (event.urnType || subtype.startsWith('urn_') || event.objectiveLabel === 'Soul Urn') return 'Soul Urn';
    const label = event.objectiveLabel || event.title || '';
    if (label === 'Walker') return 'Walker';
    if (label === 'Mid Boss') return 'Mid Boss';
    if (label === 'Shrine') return 'Shrine';
    if (label === 'Guardian' || label === 'Base Guardian' || label === 'Patron') return label;
    return label || 'Objective';
}

/**
 * @param {Iterable<object>|null|undefined} records
 * @returns {object[]}
 */
export function sortByClock(records) {
    if (records == null) return [];
    const list = Array.isArray(records) ? records.slice() : [...records];
    return list.sort((a, b) => {
        const ac = asNumber(a?.clock);
        const bc = asNumber(b?.clock);
        const aOk = ac != null;
        const bOk = bc != null;
        if (aOk && bOk && ac !== bc) return /** @type {number} */ (ac) - /** @type {number} */ (bc);
        if (aOk !== bOk) return aOk ? -1 : 1;
        return (asNumber(a?.tick) ?? 0) - (asNumber(b?.tick) ?? 0);
    });
}

/**
 * String class name from a BossKilled / objective_state row.
 * Numeric `entityKilledClass` alone is not mapped (no verified class-id table in-repo).
 * @param {Record<string, unknown>} row
 * @param {Map<number, { className: string, team: number | null, destroyed: boolean }>|null} [entities]
 * @returns {string | null}
 */
export function objectiveClassName(row, entities = null) {
    if (typeof row.name === 'string' && (STRUCTURE_CLASSES.has(row.name) || row.name === MID_BOSS_CLASS)) {
        return row.name;
    }
    if (row.name === 'BossKilled') {
        const data = /** @type {Record<string, unknown>} */ (row.data ?? {});
        for (const key of ['entityKilledClassName', 'entityKilledClass', 'entityDamagedClassName']) {
            const cls = data[key];
            if (typeof cls === 'string' && cls) return cls;
        }
        // Correlate with a tracked objective_state entity (raw index or handle low bits).
        if (entities) {
            const raw = asInt(data.entityKilled ?? row.entity);
            for (const key of [raw, handleToEntityIndex(raw)].filter((v) => v != null)) {
                const known = entities.get(/** @type {number} */ (key));
                if (known?.className && (STRUCTURE_CLASSES.has(known.className) || known.className === MID_BOSS_CLASS)) {
                    return known.className;
                }
            }
        }
        return null;
    }
    return typeof row.name === 'string' ? row.name : null;
}

/**
 * Resolve display label for a BossKilled row. Never returns null — falls back to
 * {@link GENERIC_OBJECTIVE_LABEL} when class is unknown (numeric-only entityKilledClass).
 * @param {Record<string, unknown>} row
 * @param {Map<number, { className: string, team: number | null, destroyed: boolean }>|null} [entities]
 */
export function resolveBossKilledLabel(row, entities = null) {
    const className = objectiveClassName(row, entities);
    return labelFromClassName(className) ?? GENERIC_OBJECTIVE_LABEL;
}

/** @param {Record<string, unknown>} row */
function isDestroyed(row) {
    return row.m_bDestroyed === true || row.m_lifeState === 2;
}

/**
 * Kill events from the `kills` stream.
 * @param {Iterable<object>|null|undefined} kills
 * @param {ReturnType<typeof buildPlayerIndex>} index
 * @param {{ heroName?: (hero: unknown) => string|null|undefined }} [opts]
 * @returns {TimelineEvent[]}
 */
export function killEventsFromKills(kills, index, opts = {}) {
    /** @type {TimelineEvent[]} */
    const out = [];
    if (kills == null) return out;
    for (const row of sortByClock(kills)) {
        if (!row || (row.type && row.type !== 'kill')) continue;
        const clock = asNumber(row.clock);
        if (clock == null) continue;
        const victim = asInt(row.victim);
        if (victim == null) continue;
        const killer = row.killer == null ? null : asInt(row.killer);
        const assisters = Array.isArray(row.assisters)
            ? row.assisters.map((id) => asInt(id)).filter((id) => id != null && id !== killer)
            : [];
        const victimTeam = asInt(row.victimTeam) ?? index.teams.get(victim) ?? null;
        let team = killer != null ? (index.teams.get(killer) ?? null) : null;
        if (team == null) team = opposingTeam(victimTeam);
        const killerLabel = killer != null ? displayName(killer, index, opts) : 'Environment';
        const victimLabel = displayName(victim, index, opts);
        const ability = typeof row.killerAbility === 'string' && row.killerAbility ? row.killerAbility : null;
        const souls = asNumber(row.souls);
        const parts = [`${killerLabel} killed ${victimLabel}`];
        if (ability) parts.push(`with ${ability}`);
        if (souls != null) parts.push(`· ${Math.round(souls)} souls`);
        /** @type {number[]} */
        const playerIds = [];
        if (killer != null) playerIds.push(killer);
        playerIds.push(victim);
        for (const id of assisters) if (id != null && !playerIds.includes(id)) playerIds.push(id);

        out.push({
            id: `kill:${asNumber(row.tick) ?? 0}:${victim}:${killer ?? 'x'}`,
            clock,
            tick: asNumber(row.tick) ?? 0,
            kind: 'kill',
            title: 'Kill',
            summary: parts.join(' '),
            playerIds,
            team,
            subtype: 'kill',
            actor: killer != null ? playerParticipant(killer, index, opts) : null,
            target: playerParticipant(victim, index, { ...opts, team: victimTeam }),
            ability,
            action: 'Kill',
            killer,
            victim,
            assisters: /** @type {number[]} */ (assisters),
            victimTeam,
            killerAbility: ability,
            souls,
            source: 'kills',
        });
    }
    return out;
}

/**
 * Fallback kills from `game_events` `player_death` when the `kills` stream is absent.
 * Slots are ≥ 0 (`research/game-schema/game_events.txt`); mapped with `slotToPlayer` (no fixed max).
 * @param {Iterable<object>|null|undefined} gameEvents
 * @param {ReturnType<typeof buildPlayerIndex>} index
 * @param {{ heroName?: (hero: unknown) => string|null|undefined }} [opts]
 * @returns {TimelineEvent[]}
 */
export function killEventsFromGameEvents(gameEvents, index, opts = {}) {
    /** @type {TimelineEvent[]} */
    const out = [];
    if (gameEvents == null) return out;
    for (const row of sortByClock(gameEvents)) {
        if (!row || row.name !== 'player_death') continue;
        const clock = asNumber(row.clock);
        if (clock == null) continue;
        const data = /** @type {Record<string, unknown>} */ (row.data ?? {});
        const victim = slotToPlayer(data.userid);
        if (victim == null) continue;
        let killer = slotToPlayer(data.attacker);
        if (killer === victim) killer = null;
        /** @type {number[]} */
        const assisters = [];
        for (const key of [
            'assister1controller', 'assister2controller', 'assister3controller',
            'assister4controller', 'assister5controller',
        ]) {
            const id = slotToPlayer(data[key]);
            if (id != null && id !== killer && id !== victim && !assisters.includes(id)) assisters.push(id);
        }
        const victimTeam = index.teams.get(victim) ?? null;
        let team = killer != null ? (index.teams.get(killer) ?? null) : null;
        if (team == null) team = opposingTeam(victimTeam);
        const killerLabel = killer != null ? displayName(killer, index, opts) : 'Environment';
        const victimLabel = displayName(victim, index, opts);
        /** @type {number[]} */
        const playerIds = [];
        if (killer != null) playerIds.push(killer);
        playerIds.push(victim);
        for (const id of assisters) if (!playerIds.includes(id)) playerIds.push(id);

        const souls = asNumber(data.bounty) ?? asNumber(data.dropped_gold);
        out.push({
            id: `death:${asNumber(row.tick) ?? 0}:${victim}:${killer ?? 'x'}`,
            clock,
            tick: asNumber(row.tick) ?? 0,
            kind: 'kill',
            title: 'Kill',
            summary: `${killerLabel} killed ${victimLabel}`,
            playerIds,
            team,
            subtype: 'player_death',
            actor: killer != null ? playerParticipant(killer, index, opts) : null,
            target: playerParticipant(victim, index, { ...opts, team: victimTeam }),
            ability: null,
            action: 'Kill',
            killer,
            victim,
            assisters,
            victimTeam,
            killerAbility: null,
            souls,
            source: 'game_events',
        });
    }
    return out;
}

/**
 * Soft key for collapsing BossKilled + objective_state at the same clock/team.
 * @param {number} clock
 * @param {number|null|undefined} ownerTeam
 */
function softDestroyKey(clock, ownerTeam) {
    const bucket = Math.floor((Number(clock) || 0) / OBJECTIVE_DEDUP_SECONDS);
    return `soft:${bucket}:${ownerTeam ?? 'x'}`;
}

/**
 * Objective / Mid Boss / Urn milestones from the `objectives` stream.
 * Prefers `BossKilled`; falls back to first `objective_state` destruction per entity.
 * Real extracts often emit `BossKilled` with numeric `data.entityKilledClass` and no
 * `entityKilledClassName` — those rows are labeled via `objective_state` correlation
 * when possible, otherwise {@link GENERIC_OBJECTIVE_LABEL} (never silently dropped).
 * @param {Iterable<object>|null|undefined} objectives
 * @param {ReturnType<typeof buildPlayerIndex>} index
 * @param {{ heroName?: (hero: unknown) => string|null|undefined }} [opts]
 * @returns {TimelineEvent[]}
 */
export function objectiveEventsFromObjectives(objectives, index, opts = {}) {
    /** @type {TimelineEvent[]} */
    const out = [];
    if (objectives == null) return out;

    const sorted = sortByClock(objectives);

    /** @type {Map<number, { className: string, team: number | null, destroyed: boolean }>} */
    const entities = new Map();
    /** Hard entity / BossKilled keys → already emitted. */
    const seenDestroy = new Set();
    /**
     * Soft clock+ownerTeam → index in `out` so a specific label can replace a generic
     * one (or a later generic can be skipped) when BossKilled and objective_state coincide.
     * @type {Map<string, number>}
     */
    const softDestroyed = new Map();
    const seenUrn = new Set();
    const seenSpawn = new Set();

    // Index every objective_state entity first so BossKilled can resolve by handle / index.
    for (const row of sorted) {
        if (!row || row.type !== 'objective_state') continue;
        const className = String(row.name ?? '');
        if (!(STRUCTURE_CLASSES.has(className) || className === MID_BOSS_CLASS)) continue;
        const entity = asInt(row.entity);
        if (entity == null) continue;
        const team = asInt(row.m_iTeamNum);
        const prev = entities.get(entity);
        entities.set(entity, {
            className,
            team: team ?? prev?.team ?? null,
            destroyed: false,
        });
    }

    /**
     * Soft-collapse only generic ↔ specific at the same clock/ownerTeam.
     * Two distinct specific objectives in the same second stay as separate rows.
     * @param {TimelineEvent} event
     * @param {string} hardKey
     * @param {number|null|undefined} ownerForSoft
     * @returns {boolean}
     */
    const pushDestroy = (event, hardKey, ownerForSoft) => {
        if (seenDestroy.has(hardKey)) return false;
        seenDestroy.add(hardKey);
        const soft = softDestroyKey(event.clock, ownerForSoft);
        const existingIdx = softDestroyed.get(soft);
        if (existingIdx != null) {
            const prev = out[existingIdx];
            const prevSpecific = isSpecificObjectiveLabel(prev?.objectiveLabel);
            const nextSpecific = isSpecificObjectiveLabel(event.objectiveLabel);
            if (prevSpecific && !nextSpecific) {
                // Keep Shrine / Guardian / …; drop generic Objective.
                return false;
            }
            if (!prevSpecific && nextSpecific) {
                // Upgrade generic Objective → specific label in place.
                out[existingIdx] = event;
                softDestroyed.set(soft, existingIdx);
                return true;
            }
            if (!prevSpecific && !nextSpecific) {
                // Duplicate generic at the same clock/team.
                return false;
            }
            // Both specific: distinct objectives in the same second — keep both.
        }
        softDestroyed.set(soft, out.length);
        out.push(event);
        return true;
    };

    for (const row of sorted) {
        if (!row) continue;
        const clock = asNumber(row.clock);
        if (clock == null) continue;
        const tick = asNumber(row.tick) ?? 0;
        const type = typeof row.type === 'string' ? row.type : '';

        // Soul Urn lifecycle.
        if (URN_TYPES[type]) {
            const carrier = row.carrier == null ? null : asInt(row.carrier);
            const carrierTeam = asInt(row.carrierTeam);
            const urnKey = `${type}:${tick}:${carrier ?? ''}:${Math.floor(clock)}`;
            if (seenUrn.has(urnKey)) continue;
            seenUrn.add(urnKey);
            const label = URN_TYPES[type];
            const carrierLabel = carrier != null ? displayName(carrier, index, opts) : null;
            let summary = label;
            if (carrierLabel && (type === 'urn_pickup' || type === 'urn_steal' || type === 'urn_deliver' || type === 'urn_drop' || type === 'urn_expire')) {
                summary = `${label} · ${carrierLabel}`;
            }
            if (type === 'urn_drop' && row.carrierDied === true) summary += ' (carrier died)';
            const value = asNumber(row.currencyValue);
            if (value != null) summary += ` · ${Math.round(value)} souls`;
            /** @type {number[]} */
            const playerIds = [];
            if (carrier != null) playerIds.push(carrier);
            const prev = row.previousCarrier == null ? null : asInt(row.previousCarrier);
            if (prev != null && !playerIds.includes(prev)) playerIds.push(prev);
            const team = carrierTeam === TEAM_AMBER || carrierTeam === TEAM_SAPPHIRE ? carrierTeam : null;

            out.push({
                id: `urn:${urnKey}`,
                clock,
                tick,
                kind: 'objective',
                title: label,
                summary,
                playerIds,
                team,
                subtype: type,
                actor: carrier != null
                    ? playerParticipant(carrier, index, { ...opts, team })
                    : null,
                target: null,
                ability: null,
                action: label,
                souls: value,
                carrier,
                carrierTeam: team,
                urnType: type,
                objectiveLabel: 'Soul Urn',
                source: type,
            });
            continue;
        }

        if (type === 'objective_state') {
            const className = String(row.name ?? '');
            const entity = asInt(row.entity);
            const team = asInt(row.m_iTeamNum);
            const destroyed = isDestroyed(row);
            if (entity != null && (STRUCTURE_CLASSES.has(className) || className === MID_BOSS_CLASS)) {
                const prev = entities.get(entity);
                entities.set(entity, {
                    className,
                    team: team ?? prev?.team ?? null,
                    destroyed: destroyed || prev?.destroyed === true,
                });
            }

            if (!destroyed) continue;
            if (!STRUCTURE_CLASSES.has(className) && className !== MID_BOSS_CLASS) continue;
            const destroyKey = entity != null ? `e:${entity}` : `c:${className}:${Math.floor(clock)}`;
            const owner = team ?? (entity != null ? entities.get(entity)?.team ?? null : null);
            const label = labelFromClassName(className) ?? className;
            const taking = className === MID_BOSS_CLASS ? owner : opposingTeam(owner);
            pushDestroy({
                id: `obj-state:${destroyKey}:${tick}`,
                clock,
                tick,
                kind: 'objective',
                title: label,
                summary: `${label} destroyed`,
                playerIds: [],
                team: taking === TEAM_AMBER || taking === TEAM_SAPPHIRE ? taking : null,
                subtype: 'objective_state',
                actor: null,
                target: null,
                ability: null,
                action: `${label} destroyed`,
                souls: null,
                objectiveLabel: label,
                entityClass: className,
                ownerTeam: owner === TEAM_AMBER || owner === TEAM_SAPPHIRE ? owner : null,
                entity,
                source: 'objective_state',
            }, destroyKey, owner);
            continue;
        }

        if (type !== 'objective' && type !== '') continue;
        const name = String(row.name ?? '');
        const data = /** @type {Record<string, unknown>} */ (row.data ?? {});

        if (name === 'MidBossSpawned') {
            const spawnKey = `midspawn:${tick}:${Math.floor(clock)}`;
            if (seenSpawn.has(spawnKey)) continue;
            seenSpawn.add(spawnKey);
            out.push({
                id: `mid-spawn:${spawnKey}`,
                clock,
                tick,
                kind: 'objective',
                title: 'Mid Boss',
                summary: 'Mid Boss spawned',
                playerIds: [],
                team: null,
                subtype: 'MidBossSpawned',
                actor: null,
                target: null,
                ability: null,
                action: 'Mid Boss spawned',
                souls: null,
                objectiveLabel: 'Mid Boss',
                entityClass: MID_BOSS_CLASS,
                source: 'MidBossSpawned',
            });
            continue;
        }

        if (name === 'BossKilled') {
            const className = objectiveClassName(row, entities);
            const label = resolveBossKilledLabel(row, entities);
            const entityRaw = asInt(data.entityKilled ?? row.entity);
            const entityIndex = handleToEntityIndex(entityRaw);
            // Prefer the tracked objective_state entity index when the handle maps onto one.
            let destroyKey;
            let entity = entityRaw;
            if (entityIndex != null && entities.has(entityIndex)) {
                destroyKey = `e:${entityIndex}`;
                entity = entityIndex;
                entities.get(entityIndex).destroyed = true;
            } else if (entityRaw != null && entities.has(entityRaw)) {
                destroyKey = `e:${entityRaw}`;
                entities.get(entityRaw).destroyed = true;
            } else if (entityRaw != null) {
                destroyKey = `e:${entityRaw}`;
            } else {
                destroyKey = `boss:${label}:${Math.floor(clock)}`;
            }

            let owner = asInt(data.objectiveTeam ?? data.entityKilledTeam);
            if (owner == null && entity != null) owner = entities.get(entity)?.team ?? null;
            if (owner == null && entityIndex != null) owner = entities.get(entityIndex)?.team ?? null;
            const killing = asInt(data.killingTeam ?? data.killerTeam);
            const isMid = className === MID_BOSS_CLASS || label === 'Mid Boss';
            const teamRaw = isMid
                ? (killing ?? (owner === TEAM_AMBER || owner === TEAM_SAPPHIRE ? owner : null))
                : (opposingTeam(owner) ?? killing);

            pushDestroy({
                id: `boss:${destroyKey}:${tick}`,
                clock,
                tick,
                kind: 'objective',
                title: label,
                summary: `${label} destroyed`,
                playerIds: [],
                team: teamRaw === TEAM_AMBER || teamRaw === TEAM_SAPPHIRE ? teamRaw : null,
                subtype: 'BossKilled',
                actor: null,
                target: null,
                ability: null,
                action: `${label} destroyed`,
                souls: null,
                objectiveLabel: label,
                entityClass: className,
                ownerTeam: owner === TEAM_AMBER || owner === TEAM_SAPPHIRE ? owner : null,
                entity,
                source: 'BossKilled',
            }, destroyKey, owner);
        }
    }

    return out;
}

/**
 * Build the full chronological Match Timeline.
 * Uses `kills` when present (even if empty array); falls back to `game_events` only when `kills` is null/undefined.
 *
 * @param {{
 *   kills?: Iterable<object>|null,
 *   objectives?: Iterable<object>|null,
 *   gameEvents?: Iterable<object>|null,
 *   players?: Iterable<object>|null,
 *   roster?: Iterable<object>|null,
 *   heroName?: (hero: unknown) => string|null|undefined,
 * }} streams
 * @returns {TimelineEvent[]}
 */
export function buildMatchTimeline(streams = {}) {
    const index = buildPlayerIndex(streams.players ?? null, streams.roster ?? null);
    const opts = { heroName: streams.heroName };

    /** @type {TimelineEvent[]} */
    let kills;
    if (streams.kills == null) {
        kills = killEventsFromGameEvents(streams.gameEvents ?? null, index, opts);
    } else {
        kills = killEventsFromKills(streams.kills, index, opts);
    }
    const objectives = objectiveEventsFromObjectives(streams.objectives ?? null, index, opts);

    const merged = [...kills, ...objectives];
    merged.sort((a, b) => a.clock - b.clock || a.tick - b.tick || a.id.localeCompare(b.id));

    // Soft dedupe identical id collisions (BossKilled vs objective_state already keyed).
    const seen = new Set();
    /** @type {TimelineEvent[]} */
    const out = [];
    for (const event of merged) {
        if (seen.has(event.id)) continue;
        seen.add(event.id);
        out.push(event);
    }
    return out;
}

/**
 * @param {TimelineEvent[]} events
 * @param {{ category?: TimelineCategory|null, selectedPlayerId?: number|null }} [filter]
 * @returns {TimelineEvent[]}
 */
export function filterTimelineEvents(events, filter = {}) {
    const category = filter.category ?? 'all';
    const playerId = filter.selectedPlayerId == null ? null : asInt(filter.selectedPlayerId);
    return (events ?? []).filter((event) => {
        if (category === 'kill' && event.kind !== 'kill') return false;
        if (category === 'objective' && event.kind !== 'objective') return false;
        if (playerId != null) {
            if (!Array.isArray(event.playerIds) || !event.playerIds.includes(playerId)) return false;
        }
        return true;
    });
}

/**
 * Latest event at or before `clock` (null when none).
 *
 * Integer clocks (scrubber / floored `view.at` seeks) include fractional events in that
 * same displayed second — e.g. seek `585` highlights `585.265625`, not the prior row.
 * Fractional clocks keep exact `event.clock <= clock` ordering (two events in one second).
 *
 * @param {TimelineEvent[]} events  already filtered / chronological
 * @param {number|null|undefined} clock
 * @returns {TimelineEvent | null}
 */
export function activeTimelineEvent(events, clock) {
    if (!events?.length) return null;
    const at = asNumber(clock);
    if (at == null) return events[events.length - 1] ?? null;
    // Integer scrubber second N → match any event with floor(clock) === N (clock < N+1).
    const inclusiveSecond = Number.isInteger(at);
    let best = null;
    for (const event of events) {
        const eventClock = asNumber(event.clock);
        if (eventClock == null) continue;
        const inWindow = inclusiveSecond ? eventClock < at + 1 : eventClock <= at;
        if (inWindow) best = event;
        else break;
    }
    return best;
}
