// @ts-check
import { parseAccountId } from '/sdk/steam-id.js';

/**
 * Pick one account's tallies from Logic state using the configured SteamID64 / account id.
 * @param {any} state
 * @param {unknown} setting
 */
export function selectAccount(state, setting) {
    const accountId = parseAccountId(setting);
    const streams = state?.streams ?? {};

    if (!state?.accounts) {
        return {
            row: null,
            key: null,
            accountId,
            note: accountId ? `No tallies for account ${accountId}` : 'No tallies',
            unavailable: Object.fromEntries(Object.keys(streams).map((k) => [k, true])),
        };
    }

    if (accountId) {
        const key = `a:${accountId}`;
        const row = state.accounts[key] ?? null;
        return {
            row,
            key,
            accountId,
            note: row ? null : `Account ${accountId} was not in this match`,
            unavailable: streamFlags(row, streams),
        };
    }

    return {
        row: null,
        key: null,
        accountId: null,
        note: 'Set a SteamID64 or account id in the module settings',
        unavailable: streamFlags(null, streams),
    };
}

/**
 * @param {any} row
 * @param {Record<string, boolean>} streams
 */
function streamFlags(row, streams) {
    /** @type {Record<string, boolean>} */
    const out = {};
    for (const [name, ok] of Object.entries(streams)) out[name] = !(row?.available?.[name] || ok);
    return out;
}

/**
 * @param {boolean} missing
 * @param {number|null|undefined} value
 */
export function statOrUnavailable(missing, value) {
    if (missing) return 'unavailable';
    if (value == null) return 0;
    return value;
}

export { parseAccountId };
