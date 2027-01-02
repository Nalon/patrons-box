import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    DeadlockApi,
    accountIdToSteamId64,
    parseRetryAfter,
    resolveSteamVanity,
    steamId64ToAccountId,
} from '@patrons-box/core';

test('account ID ↔ SteamID64 uses BigInt and the Valve offset', () => {
    assert.equal(accountIdToSteamId64(299718291), '76561198259984019');
    assert.equal(steamId64ToAccountId('76561198259984019'), '299718291');
    assert.equal(accountIdToSteamId64(0), '76561197960265728');
    assert.equal(steamId64ToAccountId(76561197960265728n), '0');
    assert.throws(() => steamId64ToAccountId('1'), /below the account ID range/);
});

test('parseRetryAfter reads delta-seconds and HTTP-date', () => {
    assert.equal(parseRetryAfter('2'), 2000);
    assert.equal(parseRetryAfter('0'), 0);
    assert.equal(parseRetryAfter(null), null);
    const now = Date.parse('Wed, 21 Oct 2015 07:28:00 GMT');
    assert.equal(parseRetryAfter('Wed, 21 Oct 2015 07:28:05 GMT', now), 5000);
});

test('DeadlockApi retries 429/503/504 and honors Retry-After', async () => {
    const waits = [];
    const statuses = [429, 503, 200];
    let attempt = 0;
    const api = new DeadlockApi({
        sleep: async (ms) => { waits.push(ms); },
        fetch: async () => {
            const status = statuses[attempt++] ?? 200;
            return new Response(status === 200 ? JSON.stringify([{ ok: true }]) : '', {
                status,
                headers: status === 429 ? { 'retry-after': '1' } : status === 503 ? { 'retry-after': '0' } : {},
            });
        },
    });
    const body = await api.requestJson('/v1/players/steam-search', { query: { search_query: 'x' } });
    assert.deepEqual(body, [{ ok: true }]);
    assert.deepEqual(waits, [1000, 0]);
    assert.equal(attempt, 3);
});

test('matchSalts always sends disable_steam=true for preview/download lookups', async () => {
    const urls = [];
    const api = new DeadlockApi({
        fetch: async (url) => {
            urls.push(String(url));
            return Response.json({ match_id: 1, demo_url: 'http://replay1.valve.net/1422450/1_2.dem.bz2' });
        },
    });
    const salts = await api.matchSalts(151783842);
    assert.equal(salts.demo_url, 'http://replay1.valve.net/1422450/1_2.dem.bz2');
    assert.match(urls[0], /\/v1\/matches\/151783842\/salts/);
    assert.match(urls[0], /disable_steam=true/);
});

test('resolveSteamVanity reads steamID64 and unknown vanity XML errors', async () => {
    const ok = await resolveSteamVanity('ItsARaccoon', {
        fetch: async () => new Response('<?xml version="1.0"?><profile><steamID64>76561198259984019</steamID64></profile>'),
    });
    assert.deepEqual(ok, { steamId64: '76561198259984019' });

    const missing = await resolveSteamVanity('nope', {
        fetch: async () => new Response('<?xml version="1.0"?><response><error><![CDATA[The specified profile could not be found.]]></error></response>'),
    });
    assert.equal(missing.error.includes('vanity'), true);
});
