// @ts-check
/**
 * Multi-match report helpers for inspection pages with `"matches": "many"`.
 *
 * Selection order: `client.matches` (URL / producer selection order). Newest-first only applies
 * when the caller reorders folders before calling `loadMatchReports`.
 *
 * Player matching: Steam `accountId` when present; otherwise a normalized non-placeholder name.
 * Two players from the same match never share a row. Placeholder names like "Player 4" do not
 * merge across matches.
 */

/**
 * @param {unknown} name
 * @returns {string | null} lowercased trimmed name, or null when empty / a "Player N" placeholder
 */
export function normalizePlayerName(name) {
    const trimmed = String(name ?? '').trim();
    if (!trimmed || /^Player \d+$/i.test(trimmed)) return null;
    return trimmed.toLowerCase();
}

/**
 * One row per player across matches.
 * @param {{ folder: string, players: Array<{ player?: number, name?: string, accountId?: string | null, [key: string]: any }> }[]} matches
 * @returns {{ name: string, account: string | null, in: Map<string, any> }[]}
 */
export function mergePlayers(matches) {
    /** @type {{ name: string, account: string | null, names: Set<string>, in: Map<string, any> }[]} */
    const rows = [];
    for (const { folder, players } of matches) {
        for (const player of players) {
            const account = player.accountId != null && player.accountId !== '' ? String(player.accountId) : null;
            const display = String(player.name ?? '').trim() || `Player ${player.player}`;
            const normalized = normalizePlayerName(player.name);
            const free = rows.filter((row) => !row.in.has(folder));
            let row = account && free.find((other) => other.account === account)
                || normalized && free.find((other) => other.names.has(normalized) && !(account && other.account));
            if (!row) rows.push(row = { name: display, account, names: new Set(), in: new Map() });
            row.account ??= account;
            if (normalized) row.names.add(normalized);
            // Keep the first real display name; still remember later aliases for name fallback.
            if (/^Player \d+$/i.test(row.name) && !/^Player \d+$/i.test(display)) row.name = display;
            row.in.set(folder, player);
        }
    }
    return rows;
}

/**
 * Sum numeric fields across objects. Missing / non-finite values count as 0.
 * @param {Array<Record<string, any> | null | undefined>} items
 * @param {string[]} keys
 */
export function sumFields(items, keys) {
    const out = Object.fromEntries(keys.map((key) => [key, 0]));
    for (const item of items) {
        if (!item) continue;
        for (const key of keys) {
            const value = Number(item[key]);
            out[key] += Number.isFinite(value) ? value : 0;
        }
    }
    return out;
}

/**
 * Percentage from summed totals. Returns null when the whole is not positive.
 * Never average per-match percentages — call this on the summed part and whole.
 * @param {number} part
 * @param {number} whole
 * @param {number} [digits=0]
 */
export function rateFromTotals(part, whole, digits = 0) {
    if (!(whole > 0) || !Number.isFinite(part) || !Number.isFinite(whole)) return null;
    const pct = (part / whole) * 100;
    if (digits <= 0) return Math.round(pct);
    const factor = 10 ** digits;
    return Math.round(pct * factor) / factor;
}

/**
 * Readable match label: id · teams · date or tags.
 * @param {{ id?: string | number, folder?: string, teamNames?: Record<string, string>, tags?: string[], startedAt?: number | null, meta?: { matchClock?: number, startedAt?: number | null, tags?: string[] } } | null | undefined} summary
 * @param {string} [folder]
 */
export function labelMatch(summary, folder = '') {
    const id = summary?.id ?? folder ?? 'match';
    const teams = summary?.teamNames;
    const vs = teams?.[2] && teams?.[3] ? `${teams[2]} vs ${teams[3]}` : null;
    const tags = Array.isArray(summary?.meta?.tags) ? summary.meta.tags : Array.isArray(summary?.tags) ? summary.tags : [];
    const tag = tags.filter(Boolean).slice(0, 2).join(', ') || null;
    const started = summary?.meta?.startedAt ?? summary?.startedAt ?? null;
    const date = started != null && Number.isFinite(Number(started))
        ? new Date(Number(started)).toISOString().slice(0, 10)
        : null;
    return [String(id), vs, date || tag].filter(Boolean).join(' · ');
}

/**
 * Load each selected match in selection order with per-match soft-fail.
 *
 * @template T
 * @param {{ matches: readonly string[], matchSummary: (id: string, options?: object) => Promise<any>, stateFor: (id: string, options?: object) => Promise<T | null> }} client
 * @param {{
 *   load?: (folder: string) => Promise<{ summary?: any, state?: T | null, [key: string]: any }>,
 *   isOk?: (loaded: { folder: string, summary: any, state: T | null, [key: string]: any }) => boolean,
 *   missing?: (folder: string, summary: any, error: Error | null) => string,
 *   forceRefresh?: boolean,
 * }} [options]
 */
export async function loadMatchReports(client, options = {}) {
    const folders = [...(client.matches ?? [])];
    const forceRefresh = options.forceRefresh === true;
    const load = options.load ?? (async (folder) => {
        const [summary, state] = await Promise.all([
            client.matchSummary(folder, forceRefresh ? { forceRefresh: true } : undefined),
            client.stateFor(folder, forceRefresh ? { forceRefresh: true } : undefined),
        ]);
        return { summary, state };
    });
    const isOk = options.isOk ?? ((loaded) => loaded.state != null);
    /** @type {Array<{ folder: string, ok: boolean, summary: any, state: T | null, label: string, note: string | null, [key: string]: any }>} */
    const matches = [];
    for (const folder of folders) {
        try {
            const loaded = await load(folder);
            const summary = loaded.summary ?? null;
            const state = loaded.state ?? null;
            const row = { folder, summary, state, label: labelMatch(summary, folder), ...loaded };
            if (!isOk(row)) {
                matches.push({
                    ...row,
                    ok: false,
                    state: null,
                    note: options.missing?.(folder, summary, null)
                        ?? `Match ${summary?.id ?? folder} excluded: no data`,
                });
            } else {
                matches.push({ ...row, ok: true, note: null });
            }
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            matches.push({
                folder,
                ok: false,
                summary: null,
                state: null,
                label: String(folder),
                note: options.missing?.(folder, null, err)
                    ?? `Match ${folder} excluded: ${err.message || 'unavailable'}`,
            });
        }
    }
    return {
        folders,
        matches,
        included: matches.filter((row) => row.ok),
        excluded: matches.filter((row) => !row.ok),
    };
}

/**
 * Thin client scoped to one stored match so `ui.buildHover` can use `historyAll` / roster.
 * @param {{ historyForAll: (id: string, item: string, options?: object) => Promise<any>, on?: Function }} client
 * @param {string} folder
 * @param {{ id?: string | number, teamNames?: Record<string, string>, meta?: { matchClock?: number }, roster?: any[], matchClock?: number } | null | undefined} summary
 */
export function matchScopedClient(client, folder, summary) {
    const roster = summary?.roster ?? [];
    return {
        match: {
            id: summary?.id ?? folder,
            folder,
            displayClock: summary?.meta?.matchClock ?? summary?.matchClock ?? null,
            teamNames: summary?.teamNames ?? {},
        },
        players: {
            get: (id) => roster.find((player) => player.player === Number(id)),
            all: () => [...roster],
            team: (team) => roster.filter((player) => player.team === Number(team)),
        },
        historyAll: (item, options) => client.historyForAll(folder, item, options),
        on: () => () => {},
    };
}
