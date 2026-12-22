// Request validation for POST /api/connect (manual CDN stream). Pure, so it is unit-testable.
import { parseBroadcastInput } from '@patrons-box/core';

const badRequest = (message) => Object.assign(new Error(message), { status: 400 });
const hasScheme = (value) => /^[a-z][a-z0-9+.-]*:/i.test(value);

function httpUrl(value, label) {
    let parsed;
    try { parsed = new URL(value); } catch { throw badRequest(`${label} is not a valid URL: ${value}`); }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw badRequest(`${label} must use http:// or https:// (got ${parsed.protocol})`);
    if (!parsed.hostname) throw badRequest(`${label} has no host: ${value}`);
    return parsed;
}

/**
 * Normalize a /api/connect body: `{ url | input, cdn?, matchId?, backfill? }`.
 * @param {unknown} body parsed JSON body
 * @param {string} defaultCdn the server's --cdn base
 * @returns {{ input: string, url: string, id: string, cdn: string, matchId: string | null, backfill?: boolean }}
 */
export function parseConnectRequest(body, defaultCdn) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('Send a JSON object with a broadcast url or input');
    const rawInput = body.url ?? body.input;
    if (rawInput == null || (typeof rawInput !== 'string' && typeof rawInput !== 'number')) throw badRequest('Enter a broadcast URL or matchId_key');
    const input = String(rawInput).trim();
    if (!input) throw badRequest('Enter a broadcast URL or matchId_key');
    if (hasScheme(input)) httpUrl(input, 'Broadcast URL');

    let cdn = defaultCdn;
    if (body.cdn != null && body.cdn !== '') {
        if (typeof body.cdn !== 'string') throw badRequest('cdn must be a URL string');
        cdn = body.cdn.trim().replace(/\/+$/, '');
        httpUrl(cdn, 'CDN base URL');
    }

    let broadcast;
    try { broadcast = parseBroadcastInput(input, cdn); } catch (error) { throw badRequest(error.message); }

    let matchId = null;
    if (body.matchId != null && body.matchId !== '') {
        if (typeof body.matchId !== 'string' && typeof body.matchId !== 'number') throw badRequest('matchId must be a match ID number');
        matchId = String(body.matchId).trim();
        if (!/^\d{1,12}$/.test(matchId)) throw badRequest('matchId must be a number, e.g. 151783842');
        const streamMatch = broadcast.id.split('_')[0];
        if (matchId !== streamMatch) throw badRequest(`matchId ${matchId} does not match the broadcast ${broadcast.id}`);
    }

    return {
        input,
        url: broadcast.url,
        id: broadcast.id,
        cdn,
        matchId,
        ...(typeof body.backfill === 'boolean' ? { backfill: body.backfill } : {}),
    };
}
