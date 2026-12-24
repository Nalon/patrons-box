// @ts-check
// Shows the map at a moment: the last keyframe the server saved at or before it, then the records after the
// keyframe's tick up to the moment. Live, it then applies new records and draws movement evenly between them (motion.js).
// Played back (the Map replay report), a Player hands it the records of the recording as their moment comes (playback.js).
import { ui } from '/sdk/module.js';
import { apply, emptyState, ITEMS, restore, settle } from './map-state.js';
import { Motion, Playhead } from './motion.js';
import { Player } from './playback.js';
import { createRenderer } from './render.js';

/** Items that only move things: the rest of the map does not need redrawing for them. */
const MOVERS = new Set(['positions', 'urn', 'troopers', 'trooper_map_0', 'trooper_map_1', 'trooper_map_2', 'trooper_map_3', 'trooper_map_4']);

export const LAYERS = ['showPatron', 'showWeakenedPatron', 'showShrines', 'showZiplines', 'showWalkers', 'showGuardians', 'showBaseGuardians',
    'showShops', 'showCamps', 'showSinners', 'showBuffs', 'showSecretShops', 'showMidBoss', 'showRejuvenator', 'showRift', 'showTroopers',
    'showRiftTroopers', 'showUrn', 'showRemMinions', 'showAllies', 'showEnemies', 'showDestroyed'];

/** Match states in which more of the match is still to come. */
const GROWING = new Set(['starting', 'waiting', 'streaming', 'replaying']);
const LONGEST_FRAME = 0.25;   // seconds; a tab that was hidden goes on where it was
const CAUGHT_UP = 1.5;        // match seconds behind a growing match that count as its latest moment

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
 * @param {{ layers: () => Record<string, boolean>, perspective: () => number | null, onMoment?: (clock: number | null, live: boolean) => void,
 *   onPlayback?: (playing: boolean, error?: any) => void }} options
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
    // Playback of the recording. The segment ends at the latest moment when `to` is null.
    let playing = false;
    let speed = 1;
    let frameAt = 0;
    let segment = { from: 0, to: /** @type {number | null} */ (null), loop: false };
    /** The map at the start of the segment, so a loop restarts without reading. @type {{ clock: number, state: ReturnType<typeof emptyState> } | null} */
    let loopStart = null;
    /** The tick the held map was played up to; null when it shows a loaded moment. @type {number | null} */
    let heldTick = null;
    const end = () => m.match?.displayClock ?? 0;
    const player = new Player(async (from, to) => {
        const lists = await Promise.all(ITEMS.map((item) => range(m, item, from, to)));
        return lists.flatMap((list, index) => list.filter((record) => record.clock > from).map((record) => /** @type {[string, any]} */ ([ITEMS[index], record])))
            .sort((a, b) => a[1].tick - b[1].tick);
    }, end, (error) => stop(error));

    function players() {
        const roster = Object.keys(state.roster).length ? Object.values(state.roster) : m.players.all();
        return roster.map((p) => ({ ...p, icon: ui.heroIcon(p.hero) }));
    }

    /** Stop playing and hold the moment shown. */
    function stop(error) {
        if (!playing && !error) return;
        playing = false;
        options.onPlayback?.(false, error);
        requestDraw();
    }

    /** Hold `clock`, from the kept start of the segment when it is that moment. Playback goes on from there. */
    function jump(clock) {
        target = clock;
        if (loopStart?.clock !== clock) return load();
        loading++;
        pending = null;
        hold(structuredClone(loopStart.state), clock);
        return Promise.resolve();
    }

    /** Show a loaded state as the held moment. */
    function hold(next, clock) {
        state = next;
        motion.reset(state);
        heldTick = null;
        if (clock != null) {
            player.start(clock, state.tick);
            if (clock === segment.from) loopStart = { clock, state: structuredClone(state) };
        }
        requestDraw();
    }

    /** Play one frame. */
    function step(now) {
        const seconds = Math.min((now - frameAt) / 1000, LONGEST_FRAME) * speed;
        frameAt = now;
        if (pending) return; // the moment to play from is still loading
        const { early, due, stopped, waiting } = player.advance(seconds, segment.to ?? Infinity);
        for (const [item, record] of early) motion.record(item, record);
        for (const [item, record] of due) if (apply(state, item, record) && !MOVERS.has(item)) changed = true;
        state.clock = target = player.clock;
        heldTick = player.tick;
        settle(state);
        const growing = GROWING.has(m.match?.state ?? '');
        const atEnd = waiting && end() - player.clock < (growing ? CAUGHT_UP : 0.05);
        if (!stopped && !atEnd) return;
        if (segment.loop && player.clock > segment.from) jump(segment.from).catch(stop);
        else if (atEnd && growing) live().catch(stop);
        else stop();
    }

    /** Follow the match live. */
    function live() {
        target = null;
        if (playing) { playing = false; options.onPlayback?.(false); }
        return load();
    }

    function draw() {
        if (playing) step(performance.now());
        const tick = playhead.at(performance.now());
        const following = target == null;
        const clock = following ? m.match?.displayClock ?? state.clock : state.clock;
        const shown = following ? (Number.isFinite(tick) ? motion.place(state, tick) : state) : heldTick != null ? motion.place(state, heldTick) : state;
        renderer.draw(shown, { layers: options.layers(), perspective: options.perspective(), players: players(), clock, changed });
        const moment = `${clock == null ? null : Math.floor(clock)}/${following}`;
        if (changed || moment !== announced) { announced = moment; options.onMoment?.(clock ?? null, following); }
        changed = false;
        if (playing || following && playhead.running) schedule();
    }

    async function load() {
        const token = ++loading;
        const buffered = pending = [];
        const latest = m.match?.displayClock;
        const moment = target == null || latest == null ? undefined : Math.min(target, latest);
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
            hold(next, moment);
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
        arrive(tick);
        if (target != null) return; // these belong to the live moment, not to the one held or played
        for (const { item, record } of records) motion.record(item, record);
        schedule();
    });
    m.on('$settings', requestDraw);
    m.on('$reset', () => { state = emptyState(); motion.reset(); playhead.reset(); player.forget(); loopStart = null; heldTick = null; load().catch(console.error); });

    return {
        draw: requestDraw,
        live,
        /** Show the moment `clock` (match seconds). While playing, go on from there. */
        at: jump,
        /** The first moment the recording covers: later than 0 when the app joined the match in progress. */
        async start() {
            const joined = (await m.history('match', { limit: PAGE })).find(({ type, clock }) => type === 'match' && clock != null);
            const first = joined ?? (await m.history(`${m.id}.keyframe`, { limit: PAGE })).find(({ clock }) => clock != null);
            return Math.max(0, first?.clock ?? 0);
        },
        /** Whether more of the match is still to come. */
        get growing() { return GROWING.has(m.match?.state ?? ''); },
        /** Play on from the moment shown, or from the start of the segment when that moment is outside it or at the end. */
        async play() {
            if (playing || !m.match) return;
            const { from, to } = segment;
            const clock = target ?? end();
            playing = true;
            frameAt = performance.now();
            options.onPlayback?.(true);
            if (target == null || clock < from || clock >= Math.min(to ?? Infinity, end() - 0.05)) await jump(from);
            requestDraw();
        },
        /** Hold the moment shown. */
        async pause() {
            if (target == null) await jump(m.match?.displayClock ?? 0);
            else stop();
        },
        /** Playback speed: 1 is match time. */
        speed(value) { speed = value; },
        /** What to play, in match seconds, and whether to repeat it. */
        segment(from, to, loop) {
            if (from !== segment.from) loopStart = null;
            segment = { from, to, loop };
            player.home = from;
        },
    };
}
