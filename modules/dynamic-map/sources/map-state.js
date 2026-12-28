// @ts-check
// The dynamic map's game state, shared by the server script (which saves keyframes) and the pages (which replay
// the records between a keyframe and the moment shown). Every update sets absolute values, so applying a record
// twice is harmless.

/** Minimap bounds in world units (m_vMinimapMins/Maxs on dl_midtown). The base texture covers exactly these. */
export const BOUNDS = 10752;
/** Where the 1024 px minimap texture sits in assets/midtown_base.png (1037 x 1147). */
export const IMAGE = { width: 1037, height: 1147, x: 8, y: 61, size: 1024 };

/** Request aliases (module.json data.request) and what each holds. */
export const OBJECTIVES = { guardians: 'guardian', base_guardians: 'base_guardian', walkers: 'walker', patrons: 'patron', shrines: 'shrine', mid_boss: 'mid_boss' };

/** Every item the state is built from, in module.json data.use. */
export const ITEMS = [...Object.keys(OBJECTIVES), 'zip_nodes', 'trooper_map_0', 'trooper_map_1', 'trooper_map_2', 'trooper_map_3', 'trooper_map_4', 'troopers', 'camps', 'sinners', 'shops', 'buff_spawners', 'buffs',
    'urn', 'urn_dropoffs', 'rift', 'rift_zone', 'rejuvenator', 'positions', 'players'];

/** Pickup subclass IDs (the game's hash of the misc.vdata entry name) of the bridge buffs. */
export const BUFF_TYPES = { 201785745: 'gun', 828222066: 'survival', 15572055: 'casting', 754654000: 'movement', 3344911888: 'souls' };

/** Neutral camp tier by subclass (npc_units.vdata names: *_weak, *_normal, *_strong). */
const CAMP_TIER = {
    125225046: 1, 1259212280: 1, 377425891: 1, 1139944661: 1, 1204392529: 1, 3271896948: 1,
    2433738403: 2, 4175730378: 2, 1747206880: 2, 3994354271: 2, 717338593: 2, 2442593306: 2, 1278321830: 2, 1189619243: 2, 1405297679: 2,
    1599666197: 3, 970727396: 3, 2260829023: 3, 1835651478: 3, 4074314617: 3, 1273838468: 3, 3721762011: 3,
};
const campTier = (sub, maxHealth) => CAMP_TIER[sub] ?? (maxHealth >= 1000 ? 3 : maxHealth >= 300 ? 2 : 1);

/** Trooper model scales set by the Unstable Rift capture buff (modifier_koth_trooper_buff, 1st to 4th capture). */
const RIFT_SCALES = [1.57, 1.6, 1.63, 1.66];
/**
 * What a trooper's model scale says about it: 'rift' (rift capture buff), 'rem' (one of Rem's Lil Helpers is
 * riding it: the infest modifier grows it from 1.0 or 1.1 towards 1.141 or 1.255), or null (an ordinary trooper;
 * 1.1 is the late-game size).
 */
export function trooperKind(scale) {
    if (typeof scale !== 'number') return null;
    if (RIFT_SCALES.some((value) => Math.abs(scale - value) < 0.006)) return 'rift';
    if (Math.abs(scale - 1) < 0.004 || Math.abs(scale - 1.1) < 0.004) return null;
    return scale > 1 && scale < 1.4 ? 'rem' : null;
}
/** Sampled troopers older than this (match seconds) are gone. */
export const TROOPER_SAMPLE_TTL = 2.5;

const round = (value) => Math.round(value);
const handle = (value) => (typeof value === 'number' && value !== 16777215 && value > 0 ? value & 0x3fff : null);

export function emptyState() {
    return {
        clock: null, tick: 0,
        obj: {}, zip: {}, fow: {}, neu: {}, sin: {}, shop: {}, bsp: {}, buff: {}, urn: {}, drop: {}, rift: {}, cash: {}, rej: {}, tr: {},
        hero: {}, alive: {}, roster: {},
        /** Static zip line geometry: node -> { x, y, l: lane, c: connected nodes }. Kept out of keyframes. */
        zipGeo: {},
    };
}

/** @param {ReturnType<typeof emptyState>} state */
export function snapshot(state) {
    const rest = { ...state };
    delete rest.zipGeo;
    return JSON.parse(JSON.stringify(rest));
}

/** A keyframe's state plus the static zip line geometry. */
export function restore(keyframe, zipGeo) {
    return { ...emptyState(), ...JSON.parse(JSON.stringify(keyframe ?? {})), zipGeo: { ...(zipGeo ?? {}) } };
}

/**
 * The zip line stretches to draw: [node, node] ID pairs, each once. Only connections both nodes list count. In
 * some matches the game fills the unused connection of all six line ends with one unrelated node near a base;
 * drawn, those are straight lines across the whole map.
 * @param {ReturnType<typeof emptyState>['zipGeo']} zipGeo
 */
export function zipLinks(zipGeo) {
    const links = [];
    for (const [key, node] of Object.entries(zipGeo ?? {})) {
        const id = Number(key);
        for (const other of new Set(node.c ?? [])) {
            if (other > id && zipGeo[other]?.c?.includes(id)) links.push([id, other]);
        }
    }
    return links;
}

/** The trooper slots one minimap record changes, as [slot, 0 for x | 1 for y | 2 for flags, value]. */
export function fowChanges(data) {
    const changes = [];
    for (const [name, value] of Object.entries(data ?? {})) {
        const match = /^m_vecFOWEntities\.(\d{4})\.m_n(PosX|PosY|Flags)$/.exec(name);
        if (match) changes.push([Number(match[1]), match[2] === 'PosX' ? 0 : match[2] === 'PosY' ? 1 : 2, value]);
    }
    return changes;
}

function place(target, data) {
    const position = data.position;
    if (Array.isArray(position)) { target.x = round(position[0]); target.y = round(position[1]); }
}

function entityUpdate(collection, record, build) {
    if (record.type === 'entity_removed') { delete collection[record.entity]; return null; }
    const row = collection[record.entity] ??= {};
    place(row, record.data ?? {});
    build?.(row, record.data ?? {});
    return row;
}

const set = (row, key, data, field) => { if (data[field] !== undefined) row[key] = data[field]; };

/**
 * Apply one record of a declared item. Returns true when it changed something drawn.
 * @param {ReturnType<typeof emptyState>} state
 * @param {string} item
 * @param {any} record
 */
export function apply(state, item, record) {
    if (record.tick != null && record.tick > state.tick) state.tick = record.tick;
    if (record.clock != null) state.clock = record.clock;
    const kind = OBJECTIVES[item];
    if (kind) {
        if (record.type === 'entity_removed') {
            // Destroyed objectives leave a marker where they stood.
            const row = state.obj[record.entity];
            if (row) { row.dead = true; row.hp = 0; }
            return true;
        }
        if (state.obj[record.entity]?.k !== kind) state.obj[record.entity] = { k: kind };
        const row = state.obj[record.entity];
        const data = record.data ?? {};
        place(row, data);
        set(row, 't', data, 'm_iTeamNum'); set(row, 'l', data, 'm_iLane'); set(row, 'hp', data, 'm_iHealth'); set(row, 'mhp', data, 'm_iMaxHealth');
        set(row, 'ph', data, 'm_ePhase'); set(row, 'as', data, 'm_eAliveState');
        if (data.m_lifeState !== undefined) row.dead = data.m_lifeState !== 0;
        if (data.m_bDestroyed !== undefined) row.dead = data.m_bDestroyed === true;
        if (kind === 'mid_boss' && data.m_lifeState === 0) row.dead = false;
        return true;
    }
    switch (item) {
        case 'zip_nodes': {
            if (record.type === 'entity_removed') { delete state.zip[record.entity]; delete state.zipGeo[record.entity]; return true; }
            const data = record.data ?? {};
            const geo = state.zipGeo[record.entity] ??= { c: [] };
            place(geo, data);
            if (data.m_iPrimaryLane !== undefined) geo.l = data.m_iPrimaryLane;
            for (const [slot, field] of [[0, 'm_vecConnections.0000'], [1, 'm_vecConnections.0001']]) {
                if (data[field] !== undefined) geo.c[slot] = handle(data[field]);
            }
            if (data.m_iTeamNum !== undefined) state.zip[record.entity] = data.m_iTeamNum;
            return true;
        }
        case 'trooper_map_0': case 'trooper_map_1': case 'trooper_map_2': case 'trooper_map_3': case 'trooper_map_4': {
            for (const [slot, field, value] of fowChanges(record.data)) (state.fow[slot] ??= [0, 0, 0])[field] = value;
            return true;
        }
        case 'troopers': {
            const data = record.data ?? {};
            if (record.type === 'entity_removed' || data.m_lifeState !== undefined && data.m_lifeState !== 0) { delete state.tr[record.entity]; return true; }
            const special = trooperKind(data['CBodyComponent.m_flScale']);
            if (!special) {
                const wasSpecial = Object.hasOwn(state.tr, record.entity);
                delete state.tr[record.entity];
                return wasSpecial;
            }
            const row = state.tr[record.entity] ??= {};
            place(row, data);
            row.k = special; row.s = record.clock;
            set(row, 't', data, 'm_iTeamNum');
            return true;
        }
        case 'camps':
            entityUpdate(state.neu, record, (row, data) => {
                if (data.m_lifeState !== undefined) row.dead = data.m_lifeState !== 0;
                if (data.m_nSubclassID !== undefined || data.m_iMaxHealth !== undefined) row.tier = row.tier ?? campTier(data.m_nSubclassID, data.m_iMaxHealth ?? 0);
                if (data.m_nSubclassID !== undefined) row.tier = campTier(data.m_nSubclassID, data.m_iMaxHealth ?? 0);
                if (row.sx === undefined && row.x !== undefined) { row.sx = row.x; row.sy = row.y; } // spawn point: the camp's place
            });
            return true;
        case 'sinners':
            entityUpdate(state.sin, record, (row, data) => {
                if (data.m_lifeState !== undefined) row.dead = data.m_lifeState !== 0;
                set(row, 'v', data, 'm_iVaultState');
            });
            return true;
        case 'shops':
            entityUpdate(state.shop, record, (row, data) => { set(row, 't', data, 'm_iTeamNum'); set(row, 'open', data, 'm_bIsShopOpen'); });
            return true;
        case 'buff_spawners':
            entityUpdate(state.bsp, record, (row, data) => { set(row, 'on', data, 'm_bPowerupActive'); set(row, 'next', data, 'm_tNextDropTime'); });
            return true;
        case 'buffs':
            entityUpdate(state.buff, record, (row, data) => {
                set(row, 'sub', data, 'm_nSubclassID'); set(row, 'act', data, 'm_bActive'); set(row, 'int', data, 'm_bInteractive');
            });
            return true;
        case 'urn':
            entityUpdate(state.urn, record, (row, data) => set(row, 't', data, 'm_iTeamNum'));
            return true;
        case 'urn_dropoffs':
            entityUpdate(state.drop, record, (row, data) => { set(row, 't', data, 'm_iTeamNum'); set(row, 'off', data, 'm_bDisabled'); });
            return true;
        case 'rift':
            entityUpdate(state.rift, record);
            return true;
        case 'rift_zone':
            entityUpdate(state.cash, record, (row, data) => {
                set(row, 't', data, 'm_iTeamNum'); set(row, 'off', data, 'm_bDisabled'); set(row, 'en', data, 'm_nEnableState');
            });
            return true;
        case 'rejuvenator':
            entityUpdate(state.rej, record, (row, data) => set(row, 'picked', data, 'm_bPickedUp'));
            return true;
        case 'positions':
            for (const hero of record.heroes ?? []) {
                // Preserve z when finite; older extracts / keyframes may omit it (null).
                state.hero[hero.player] = {
                    x: round(hero.x),
                    y: round(hero.y),
                    z: Number.isFinite(hero.z) ? round(hero.z) : null,
                };
            }
            return true;
        case 'players': {
            if (record.player == null) return false;
            const health = record.m_iHealth;
            const maxHealth = record.m_iHealthMax;
            const hasHealth = Number.isFinite(health);
            const hasMax = Number.isFinite(maxHealth);
            if (record.type === 'player' || hasHealth || hasMax) {
                const row = state.roster[record.player] ??= { player: record.player };
                if (record.type === 'player') {
                    set(row, 'team', record, 'team'); set(row, 'hero', record, 'hero');
                }
                // Change-only deltas: keep the last known value when a record omits health fields.
                if (hasHealth) row.health = health;
                if (hasMax) row.maxHealth = maxHealth;
            }
            if (record.m_bAlive !== undefined) state.alive[record.player] = record.m_bAlive;
            return record.type === 'player' || record.m_bAlive !== undefined || hasHealth || hasMax;
        }
        default:
            return false;
    }
}

/** Remove what is no longer present at the state's clock (troopers that stopped being sampled). */
export function settle(state) {
    for (const [entity, row] of Object.entries(state.tr)) {
        if (state.clock != null && row.s != null && state.clock - row.s > TROOPER_SAMPLE_TTL) delete state.tr[entity];
    }
}
