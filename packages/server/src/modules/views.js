// What module pages see of a match: shared by the app (active match, sample data) and the stored-match workers.
import { MatchClock, requestedHistory, requestedRows } from '@patrons-box/core';
import { publicMatchId } from './world.js';

export const sampleMatch = { id: 'demo', displayClock: 1325, teamNames: { 2: 'Hidden King', 3: 'Archmother' } };
export const builtInDemo = {
    match: sampleMatch,
    players: [{ player: 1, name: 'Rook', team: 2, hero: 31 }, { player: 2, name: 'Vesper', team: 3, hero: 1 }],
    events: { kills: [{ type: 'kill', tick: 83200, clock: 1300, killer: 1, victim: 2, souls: 390 }] },
};

/** A finished match, replayed through the page's module. */
export function storedContext(worlds, page, past) {
    const world = worlds.get(past, { module: page.module.manifest.id });
    return {
        world, toTick: Infinity, clock: MatchClock.from({ gameStart: past.meta.gameStart, anchors: past.meta.clockAnchors }), name: world.context,
        match: { id: publicMatchId(past.id), displayClock: past.meta.matchClock, state: past.meta.state, input: world.input, teamNames: past.teamNames, pinned: !page.inspection },
    };
}

export function declared(registry, page, name, world) {
    const { module } = page;
    const request = module.requests.get(name);
    if (request) return !request.comms || module.commsApproved;
    const other = typeof name === 'string' && name.includes('.') ? registry.modules.get(name.split('.')[0]) : null;
    return module.manifest.data.use.includes(name) && (!(other?.commsApproved || world?.restricted.has(name)) || module.commsApproved);
}

function requestedUpdates(registry, page, context, params, reset) {
    const { world, toTick } = context;
    const events = [];
    const cursors = Object.create(null);
    let more = false;
    if (!world || !page.module.requests.size) return { events, cursors, more };
    let previous = {};
    let selected = [];
    try {
        previous = JSON.parse(params.get('requests') ?? '{}') ?? {};
        const names = JSON.parse(params.get('streams') ?? '[]');
        if (Array.isArray(names)) selected = names;
    } catch { /* malformed cursors start a fresh stream */ }
    for (const [alias, spec] of page.module.requests) {
        if (!selected.includes(alias) || !declared(registry, page, alias) || !spec.inputs.includes(world.input)) continue;
        const reader = world.requestedReader(spec.hash);
        if (!reader) continue;
        const reverse = reset || !Object.hasOwn(previous, alias);
        const cursor = reverse ? 0 : Math.max(0, Number(previous[alias]) || 0);
        let count = 0;
        for (const row of requestedRows(reader, { cursor, toTick, reverse })) {
            if (reverse) { cursors[alias] = row.sequence; break; }
            if (count++ >= 256) { more = true; break; }
            events.push({ item: alias, record: row.record });
            cursors[alias] = row.sequence;
        }
        cursors[alias] ??= cursor;
    }
    events.sort((a, b) => a.record.tick - b.record.tick);
    return { events, cursors, more };
}

/**
 * What follows the moment shown by less than a second, for pages that listen to `$ahead`. It is not marked as
 * delivered: the same records still arrive as events when their moment comes.
 */
function aheadOf(registry, page, context, params, requested) {
    const upcoming = params.get('ahead') === '1' ? context.upcoming?.() : null;
    if (!upcoming) return undefined;
    const { world } = context;
    const records = upcoming.records.filter(({ item }) => declared(registry, page, item, world));
    for (const [alias, cursor] of Object.entries(requested.cursors)) {
        // A stream that is still catching up has nothing to look ahead to.
        const reader = requested.more ? null : world.requestedReader(page.module.requests.get(alias).hash);
        if (!reader) continue;
        for (const row of requestedRows(reader, { cursor, toTick: upcoming.tick })) records.push({ item: alias, record: row.record });
    }
    return { tick: upcoming.tick, records: records.sort((a, b) => a.record.tick - b.record.tick) };
}

/** What a page shows now. `settings` and `preparing` come from the app. */
export function snapshotView(registry, page, context, params, { settings, preparing }) {
    const { module: { manifest, demo: sample = builtInDemo } } = page;
    const { world, match, demo, name } = context;
    const supported = !world || manifest.data.inputs.includes(world.input);
    const use = new Set(manifest.data.use);
    const revision = world?.revision ?? 0;
    const current = `${name ?? ''}/${revision}`;
    const cursor = Number(params.get('cursor')) || 0;
    const reset = current !== params.get('context') || cursor < (world?.trace[0]?.sequence ?? 1) - 1;
    const runtime = supported ? world?.logic.get(manifest.id) : null;
    const available = supported && !runtime?.disabled;
    const requested = available ? requestedUpdates(registry, page, context, params, reset) : { events: [], cursors: {} };
    return {
        context: current, reset, cursor: world?.sequence ?? 0,
        demo: !!demo,
        match: available && use.has('match') ? match : null,
        players: available && use.has('players') ? demo ? sample?.players ?? [] : [...(world?.players.values() ?? [])] : [],
        settings,
        state: manifest.kind === 'logic' && available ? demo ? sample?.state ?? null : runtime?.state ?? null : null,
        events: available && !reset ? [...(world?.trace ?? []).filter(({ sequence, item }) => sequence > cursor && declared(registry, page, item, world)), ...requested.events] : [],
        ahead: available && !reset && !demo ? aheadOf(registry, page, context, params, requested) : undefined,
        requests: requested.cursors,
        requestPending: requested.more === true,
        notice: preparing && !demo ? 'Preparing past matches' : null,
        error: runtime?.disabled ? 'Module disabled for this match after repeated errors.' : supported ? null : 'This module does not support the current match input.',
    };
}

/** The latest records of one item, within optional clock bounds. */
export function historyView(page, { demo, world, toTick, clock }, params) {
    const { manifest } = page.module;
    const item = params.get('item');
    if (world?.restricted.has(item) && !page.module.commsApproved) return { status: 403, body: { error: 'item is not permitted' } };
    const rows = demo ? (page.module.demo ?? builtInDemo).events?.[item] : world && manifest.data.inputs.includes(world.input) && !world.logic.get(manifest.id)?.disabled ? world.history.get(item) : [];
    const from = params.has('from') ? Number(params.get('from')) : -Infinity;
    const to = params.has('to') ? Number(params.get('to')) : Infinity;
    const limit = Math.min(2000, Math.max(1, Math.trunc(Number(params.get('limit'))) || 250));
    const requested = page.module.requests.get(item);
    if (requested && !demo) {
        const reader = requested.inputs.includes(world?.input) && !world.logic.get(manifest.id)?.disabled ? world.requestedReader(requested.hash) : null;
        const bounded = from !== -Infinity || to !== Infinity;
        // Clock bounds -> ticks through the game's own clock, so a range that spans a pause keeps its ticks.
        const known = !!clock?.known;
        const fromTick = known && from !== -Infinity ? clock.firstTick(from) ?? Infinity : -Infinity;
        const end = known && to !== Infinity ? Math.min(toTick, clock.lastTick(to) ?? -Infinity) : toTick;
        if (bounded && !known) return { status: 200, body: { records: [] } };
        return { status: 200, body: { records: Number.isNaN(from) || Number.isNaN(to) ? [] : requestedHistory(reader, { from, to, fromTick, toTick: end, limit }) } };
    }
    return { status: 200, body: { records: (rows ?? []).filter((record) => (from === -Infinity && to === Infinity) || record.clock != null && record.clock >= from && record.clock <= to).slice(-limit) } };
}
