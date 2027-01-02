import { loadingIndicator } from './loading.js';
import {
    labelMatch,
    loadMatchReports,
    matchScopedClient,
    mergePlayers,
    normalizePlayerName,
    pickMergedHero,
    rateFromTotals,
    sumFields,
} from './multi-match.js';
import { everyRecord } from './paging.js';
import * as helpers from './ui.js';

export const ui = helpers;

/** Multi-match report helpers (`"matches": "many"` inspection pages). */
export const multiMatch = {
    normalizePlayerName,
    mergePlayers,
    pickMergedHero,
    sumFields,
    rateFromTotals,
    labelMatch,
    loadMatchReports,
    matchScopedClient,
};

export {
    labelMatch,
    loadMatchReports,
    matchScopedClient,
    mergePlayers,
    normalizePlayerName,
    pickMergedHero,
    rateFromTotals,
    sumFields,
};

function configuration() {
    const encoded = document.querySelector('meta[name="patrons-box-module"]')?.content;
    if (!encoded) throw new Error('This page must be served as a module source or control panel');
    const bytes = Uint8Array.from(atob(encoded.replaceAll('-', '+').replaceAll('_', '/')), (char) => char.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
}

function optionsFor(definitions) {
    const parameters = new URLSearchParams(location.search);
    return Object.fromEntries(definitions.map((option) => {
        const value = parameters.get(option.key);
        const fallback = option.default ?? '';
        if (value === null || value === '') return [option.key, fallback];
        if (option.type === 'number') return [option.key, Number.isFinite(Number(value)) ? Number(value) : fallback];
        if (option.type === 'boolean') return [option.key, /^(1|true)$/.test(value)];
        if (option.type === 'player') return [option.key, /^(?:[1-9]|1[0-2])$/.test(value) ? Number(value) : fallback];
        if (option.values && !option.values.some(([allowed]) => value === allowed)) return [option.key, fallback];
        return [option.key, value];
    }));
}

export async function connect() {
    const config = configuration();
    const endpoint = (path, params = {}) => {
        const url = new URL(`/api/module/${config.token}/${path}`, location.href);
        for (const [key, value] of Object.entries(params)) if (value != null) url.searchParams.set(key, value);
        if (path === 'snapshot' && config.saved !== undefined) url.searchParams.set('saved', config.saved);
        if (config.demo) url.searchParams.set('demo', '1');
        if (config.inspection && config.match) url.searchParams.set('match', config.match);
        return url;
    };
    // Only pages the producer reads: a broadcast source must never show a spinner on air.
    const track = config.inspection || config.control
        ? loadingIndicator(config.inspection && !config.match ? 'Loading matches…' : 'Loading match data…') : (promise) => promise;
    const send = async (url, options) => {
        const response = await fetch(url, options);
        const result = await response.json();
        if (result.reload) {
            // Studio saved other options. Keep the current graphic up, and the caller waiting, until the page is replaced.
            location.reload();
            return new Promise(() => {});
        }
        if (result.unavailable) location.reload();
        if (!response.ok) throw Object.assign(new Error(result.error ?? 'Module request failed'), { status: response.status, unavailable: result.unavailable });
        return result;
    };
    const call = (path, params, body) => send(endpoint(path, params), body === undefined ? undefined : { method: 'POST', body: JSON.stringify(body) });
    const request = (path, params) => track(call(path, params));
    const historyPage = (item, { from, to, cursor, limit, forceRefresh } = {}) =>
        call('history', { item, from, to, cursor, limit, paged: '1', refresh: forceRefresh ? '1' : undefined });
    const historyFor = (id, item, { from, to, cursor, limit, forceRefresh } = {}) =>
        call('history-for', { id, item, from, to, cursor, limit, refresh: forceRefresh ? '1' : undefined });
    let snapshot = await request('snapshot');
    let stopped = false;
    let offline = false;
    let timer;
    const listeners = new Map();
    const emit = (item, value) => { for (const fn of listeners.get(item) ?? []) fn(value); };
    let note;
    function showNotice(message) {
        if (!message) { note?.remove(); note = null; return; }
        if (!note) {
            note = document.createElement('p');
            note.role = 'status';
            note.style.cssText = 'position:fixed;bottom:0;left:0;margin:0;padding:6px;color:white;background:#202020;font:14px sans-serif;z-index:2147483647';
            document.body.append(note);
        }
        note.textContent = message;
    }
    showNotice(snapshot.notice);
    const client = {
        get match() { return snapshot.match; },
        get settings() { return snapshot.settings; },
        get state() { return snapshot.state; },
        get error() { return snapshot.error; },
        get notice() { return snapshot.notice; },
        get demo() { return snapshot.demo; },
        id: config.id,
        source: config.source,
        options: optionsFor(config.options),
        /** Reports only: the folders of the selected matches. Empty on every other page. */
        matches: Object.freeze([...(config.matches ?? [])]),
        players: {
            get: (id) => snapshot.players.find(({ player }) => player === Number(id)),
            all: () => [...snapshot.players],
            team: (team) => snapshot.players.filter((player) => player.team === Number(team)),
        },
        on(item, fn) {
            const group = listeners.get(item) ?? new Set();
            group.add(fn);
            listeners.set(item, group);
            return () => {
                const removed = group.delete(fn);
                if (!group.size) listeners.delete(item);
                return removed;
            };
        },
        async history(item, { from, to, limit } = {}) { return (await request('history', { item, from, to, limit })).records; },
        /** One page of `history`, counted from the first record; pass `nextCursor` as `cursor` for the next one. */
        async historyPage(item, range) { return track(historyPage(item, range)); },
        /** Every record of `history`, however many pages that takes. Throws rather than leave some out. */
        async historyAll(item, options = {}) {
            return track(everyRecord((page) => historyPage(item, { from: options.from, to: options.to, ...page }), options));
        },
        /**
         * Stored matches, newest first. Reports (`inspection` pages) only.
         * Pass `forceRefresh` in the filter or as `listMatches(filter, { forceRefresh: true })`
         * to bypass analytics caches (`?refresh=1`).
         */
        async listMatches(filter = {}, options = {}) {
            const forceRefresh = options.forceRefresh === true || filter.forceRefresh === true;
            const params = {};
            if (filter.series != null) params.series = filter.series;
            if (filter.opponent != null) params.opponent = filter.opponent;
            if (filter.player != null) params.player = filter.player;
            if (filter.team != null) params.team = filter.team;
            if (forceRefresh) params.refresh = '1';
            const url = endpoint('matches', params);
            for (const tag of filter.tags ?? []) url.searchParams.append('tags', tag);
            return (await track(send(url))).matches;
        },
        /** Core meta + roster for one stored match. Reports only. */
        async matchSummary(id, options = {}) {
            const params = { id };
            if (options.forceRefresh) params.refresh = '1';
            return request('match-summary', params);
        },
        /**
         * Cursor-paged records for a stored match (oldest first within from/to).
         * Default limit 250, max 2000 per page; pass `nextCursor` to continue past that cap.
         * `forceRefresh: true` bypasses stream / summary caches (`?refresh=1`).
         */
        async historyFor(id, item, range) { return track(historyFor(id, item, range)); },
        /** Every record of `historyFor`, however many pages that takes. Reports only. Throws rather than leave some out. */
        async historyForAll(id, item, options = {}) {
            return track(everyRecord((page) => historyFor(id, item, { from: options.from, to: options.to, ...page }), options));
        },
        /**
         * This Logic module's saved state for another stored match, or null. Reports only.
         * `forceRefresh: true` has the module's script work it out again from the stored records (`?refresh=1`).
         */
        async stateFor(id, options = {}) {
            return (await request('state-for', { id, refresh: options.forceRefresh ? '1' : undefined })).state;
        },
        command(name, data) { return call('command', {}, { name, data }); },
        close() { stopped = true; clearTimeout(timer); showNotice(null); },
    };

    async function poll() {
        try {
            const next = await call('snapshot', {
                cursor: snapshot.cursor, context: snapshot.context, requests: JSON.stringify(snapshot.requests ?? {}),
                ahead: listeners.has('$ahead') ? '1' : undefined,
                streams: JSON.stringify([...listeners.keys()].filter((item) => !item.startsWith('$'))),
            });
            if (stopped) return;
            const previous = snapshot;
            snapshot = next;
            if (next.notice !== previous.notice) showNotice(next.notice);
            if (offline) { offline = false; emit('$online'); }
            if (next.reset) emit('$reset', client);
            for (const [name, field] of [['$state', 'state'], ['$settings', 'settings'], ['$match', 'match'], ['$error', 'error'], ['$notice', 'notice']]) {
                if (JSON.stringify(next[field]) !== JSON.stringify(previous[field])) emit(name, next[field]);
            }
            for (const { item, record } of next.events) emit(item, record);
            if (next.ahead) emit('$ahead', next.ahead);
            if (!stopped) timer = setTimeout(poll, next.requestPending ? 25 : 250);
        } catch (error) {
            if (error.unavailable) {
                document.body.replaceChildren();
                showNotice(error.message);
                stopped = true;
            }
            if (!offline) { offline = true; emit('$offline'); }
            if (!stopped) timer = setTimeout(poll, 1000);
        }
    }
    if (!snapshot.demo) timer = setTimeout(poll, 250);
    return client;
}
