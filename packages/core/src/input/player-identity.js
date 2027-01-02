// Parse producer-entered player identifiers for "From player" import.
// Accepts: account ID, SteamID64, /profiles/<id64>, /id/<vanity>, or a display name.
import {
    STEAM_ID64_OFFSET,
    accountIdToSteamId64,
    steamId64ToAccountId,
} from './deadlock-api.js';

const ACCOUNT_ID = /^\d{1,12}$/;
const STEAM_ID64 = /^7656119\d{10}$/;

/**
 * @typedef {{ kind: 'account', accountId: string }
 *   | { kind: 'steam64', accountId: string, steamId64: string }
 *   | { kind: 'vanity', vanity: string }
 *   | { kind: 'name', name: string }} PlayerQuery
 */

/** Strip surrounding whitespace and a trailing slash from path-like input. */
function tidy(value) {
    return String(value ?? '').trim().replace(/\/+$/, '');
}

/**
 * Classify one producer input into a structured query.
 * URLs may be full https://steamcommunity.com/... or bare /profiles/ /id/ paths.
 * @returns {PlayerQuery | { kind: 'empty' } | { kind: 'invalid', message: string }}
 */
export function parsePlayerQuery(raw) {
    const text = tidy(raw);
    if (!text) return { kind: 'empty' };

    if (ACCOUNT_ID.test(text)) {
        return { kind: 'account', accountId: text.replace(/^0+(?=\d)/, '') || '0' };
    }

    if (STEAM_ID64.test(text)) {
        try {
            return { kind: 'steam64', accountId: steamId64ToAccountId(text), steamId64: text };
        } catch {
            return { kind: 'invalid', message: 'That SteamID64 is not a player account.' };
        }
    }

    // SteamID64 pasted with extra digits / whitespace already trimmed — reject near-misses.
    if (/^\d{13,}$/.test(text)) {
        return { kind: 'invalid', message: 'That number is not an account ID or SteamID64.' };
    }

    let urlText = text;
    if (!/^https?:\/\//i.test(urlText) && /^steamcommunity\.com\//i.test(urlText)) {
        urlText = `https://${urlText}`;
    }

    try {
        const url = new URL(urlText);
        if (/steamcommunity\.com$/i.test(url.hostname)) {
            const parts = url.pathname.split('/').filter(Boolean);
            if (parts[0] === 'profiles' && parts[1]) {
                const id64 = parts[1].replace(/\/+$/, '');
                if (STEAM_ID64.test(id64)) {
                    return { kind: 'steam64', accountId: steamId64ToAccountId(id64), steamId64: id64 };
                }
                if (ACCOUNT_ID.test(id64)) {
                    // Rare: someone pastes /profiles/<account_id>
                    return { kind: 'account', accountId: id64 };
                }
                return { kind: 'invalid', message: 'That Steam profile URL has no SteamID64.' };
            }
            if (parts[0] === 'id' && parts[1]) {
                return { kind: 'vanity', vanity: decodeURIComponent(parts[1]) };
            }
        }
    } catch {
        // Not a URL — fall through to vanity path or name.
    }

    const pathOnly = text.match(/^\/?(profiles|id)\/([^/?#]+)/i);
    if (pathOnly) {
        if (pathOnly[1].toLowerCase() === 'profiles') {
            const id64 = pathOnly[2];
            if (STEAM_ID64.test(id64)) {
                return { kind: 'steam64', accountId: steamId64ToAccountId(id64), steamId64: id64 };
            }
            return { kind: 'invalid', message: 'That Steam profile URL has no SteamID64.' };
        }
        return { kind: 'vanity', vanity: decodeURIComponent(pathOnly[2]) };
    }

    // A single path segment that looks like a vanity (no spaces) typed as /id/foo without host.
    if (/^id\/[\w-]+$/i.test(text)) {
        return { kind: 'vanity', vanity: text.slice(3) };
    }

    return { kind: 'name', name: text };
}

export { accountIdToSteamId64, steamId64ToAccountId, STEAM_ID64_OFFSET };
