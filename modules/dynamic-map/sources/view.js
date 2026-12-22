// @ts-check
// Shows the map at a moment: the last keyframe the server saved at or before it, then the records after the
// keyframe's tick up to the moment. Live, it then applies new records and draws movement evenly between them (motion.js).
import { ui } from '/sdk/module.js';
import { apply, emptyState, ITEMS, restore, settle } from './map-state.js';
import { Motion, Playhead } from './motion.js';
import { createRenderer } from './render.js';

/** Items that only move things: the rest of the map does not need redrawing for them. */
const MOVERS = new Set(['positions', 'urn', 'troopers', 'trooper_map_0', 'trooper_map_1', 'trooper_map_2', 'trooper_map_3', 'trooper_map_4']);

export const LAYERS = ['showPatron', 'showWeakenedPatron', 'showShrines', 'showZiplines', 'showWalkers', 'showGuardians', 'showBaseGuardians',
    'showShops', 'showCamps', 'showSinners', 'showBuffs', 'showSecretShops', 'showMidBoss', 'showRejuvenator', 'showRift', 'showTroopers',
    'showRiftTroopers', 'showUrn', 'showRemMinions', 'showAllies', 'showEnemies', 'showDestroyed'];

const PAGE = 2000;   // history() returns at most this many records

/** Records of one item between two clocks, paging backwards when there are more than one request returns. */
async function range(m, item, from, to) {
    const pages = [];
    let upper = to;
    while (true) {
        const records = await m.history(item, { from, to: upper, limit: PAGE });
        const first = records[0]?.clock;
        if (records.length < PAGE || first == null) { pages.unshift(records); break; }
        // The first second can be shared by several records, especially across a pause.
        // Read the whole boundary separately before moving to the preceding clock.
        const boundary = first === upper ? records : await m.history(item, { from: first, to: first, limit: PAGE });
        pages.unshift([...boundary, ...records.filter((record) => record.clock > first)]);
        if (from != null && first <= from) break;
        upper = first - 1e-7;
    }
    return pages.flat();
}

/**
 * @param {import('/sdk/module.js').ModuleClient} m
 * @param {HTMLCanvasElement} canvas
 * @param {{ layers: () => Record<string, boolean>, perspective: () => number | null, onMoment?: (clock: number | null, live: boolean) => void }} options
 */
export function createMapView(m, canvas, options) {
    let frame = 0;
    const schedule = () => { frame ||= requestAnimationFrame(() => { frame = 0; draw(); }); };
    /** Redraw everything, including the parts that rarely change. */
    const requestDraw = () => { changed = true; schedule(); };
    const renderer = createRenderer(canvas, requestDraw);
    let state = emptyState();
    /** null: follow the match live; a number: hold that moment. */
    let target = null;
    let loading = 0;
    let pending = null;
    let changed = true;
    let announced = '';
    let looksAhead = false;
    const playhead = new Playhead();
    const motion = new Motion();

    function players() {
        const roster = Object.keys(state.roster).length ? Object.values(state.roster) : m.players.all();
        return roster.map((p) => ({ ...p, icon: ui.heroIcon(p.hero) }));
    }

    function draw() {
        const tick = playhead.at(performance.now());
        const live = target == null;
        const clock = live ? m.match?.displayClock ?? state.clock : state.clock;
        const shown = live && Number.isFinite(tick) ? motion.place(state, tick) : state;
        renderer.draw(shown, { layers: options.layers(), perspective: options.perspective(), players: players(), clock, changed });
        const moment = `${clock == null ? null : Math.floor(clock)}/${live}`;
        if (changed || moment !== announced) { announced = moment; options.onMoment?.(clock ?? null, live); }
        changed = false;
        if (live && playhead.running) schedule();
    }

    async function load() {
        const token = ++loading;
        const buffered = pending = [];
        const end = m.match?.displayClock;
        const moment = target == null || end == null ? undefined : Math.min(target, end);
        try {
            if (!m.match) {
                state = emptyState();
                motion.reset();
                requestDraw();
                return;
            }
            const [keyframe] = await m.history(`${m.id}.keyframe`, { to: moment, limit: 1 });
            if (token !== loading) return;
            const from = keyframe?.clock ?? undefined;
            const lists = await Promise.all(ITEMS.map((item) => range(m, item, from, moment)));
            if (token !== loading) return;
            const next = restore(keyframe?.state, m.state?.zipGeo);
            const after = keyframe?.tick ?? -1;
            const lastTick = new Map(ITEMS.map((item, index) => [item, lists[index].at(-1)?.tick ?? after]));
            const records = lists.flatMap((list, index) => list.filter((record) => record.tick > after).map((record) => [ITEMS[index], record]));
            if (target == null) records.push(...buffered.filter(([item, record]) => record.tick > lastTick.get(item)));
            records.sort((a, b) => a[1].tick - b[1].tick);
            for (const [item, record] of records) apply(next, item, record);
            if (moment != null) next.clock = moment;
            settle(next);
            state = next;
            motion.reset(state);
            requestDraw();
        } finally {
            if (token === loading) pending = null;
        }
    }

    for (const item of ITEMS) {
        m.on(item, (record) => {
            if (target != null) return;
            if (pending) pending.push([item, record]);
            else {
                motion.record(item, record);
                if (apply(state, item, record) && !MOVERS.has(item)) changed = true;
                schedule();
            }
        });
    }
    m.on('$state', () => { state.zipGeo = { ...(m.state?.zipGeo ?? {}), ...state.zipGeo }; requestDraw(); });
    const arrive = (ahead) => playhead.arrive(m.match?.tick, m.match?.speed ?? 1, performance.now(), ahead);
    m.on('$match', () => {
        if (!looksAhead) arrive();
        if (target != null) return;
        settle(state);
        requestDraw();
    });
    m.on('$ahead', ({ tick, records }) => {
        looksAhead = true;
        for (const { item, record } of records) motion.record(item, record);
        arrive(tick);
        schedule();
    });
    m.on('$settings', requestDraw);
    m.on('$reset', () => { state = emptyState(); motion.reset(); playhead.reset(); load().catch(console.error); });

    return {
        draw: requestDraw,
        /** Follow the match live. */
        live() { target = null; return load(); },
        /** Show the moment `clock` (match seconds). */
        at(clock) { target = clock; return load(); },
    };
}
