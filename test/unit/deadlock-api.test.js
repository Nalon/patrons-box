import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    DeadlockApi,
    INTERACTIVE_MAX_BACKOFF_MS,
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
    assert.equal(missing.code, 'vanity_not_found');
});

test('resolveSteamVanity maps Steam 429 to status 429 with retryAfterSeconds', async () => {
    await assert.rejects(
        () => resolveSteamVanity('super-', {
            fetch: async () => new Response('rate limited', {
                status: 429,
                headers: { 'retry-after': '45' },
            }),
        }),
        (error) => error.status === 429
            && error.code === 'rate_limited'
            && error.retryAfterSeconds === 45
            && !/answered HTTP 429/i.test(error.message),
    );
});

test('interactive requests fail fast when Retry-After exceeds the backoff cap', async () => {
    const waits = [];
    let calls = 0;
    const api = new DeadlockApi({
        maxBackoffMs: INTERACTIVE_MAX_BACKOFF_MS,
        sleep: async (ms) => { waits.push(ms); },
        fetch: async () => {
            calls += 1;
            return new Response('', { status: 429, headers: { 'retry-after': '60' } });
        },
    });
    await assert.rejects(
        () => api.steamSearch('anyone'),
        (error) => error.status === 429
            && error.code === 'rate_limited'
            && error.retryAfterSeconds === 60,
    );
    assert.equal(calls, 1, 'does not retry after a Retry-After longer than the cap');
    assert.deepEqual(waits, [], 'does not sleep when failing fast');
});

test('interactive requests cap total backoff around 10 s then fail fast', async () => {
    const waits = [];
    let calls = 0;
    const api = new DeadlockApi({
        maxBackoffMs: 1_000,
        maxAttempts: 5,
        sleep: async (ms) => { waits.push(ms); },
        fetch: async () => {
            calls += 1;
            return new Response('', { status: 429, headers: { 'retry-after': '1' } });
        },
    });
    await assert.rejects(
        () => api.request('/v1/players/steam-search'),
        (error) => error.status === 429 && error.code === 'rate_limited',
    );
    assert.ok(waits.length >= 1);
    assert.ok(waits.reduce((a, b) => a + b, 0) <= 1_000);
    assert.ok(calls >= 2);
});

test('background matchSalts may wait longer than the interactive cap', async () => {
    const waits = [];
    let calls = 0;
    const api = new DeadlockApi({
        sleep: async (ms) => { waits.push(ms); },
        fetch: async () => {
            calls += 1;
            if (calls === 1) return new Response('', { status: 429, headers: { 'retry-after': '15' } });
            return Response.json({ match_id: 1, demo_url: 'http://replay1.valve.net/x.dem.bz2' });
        },
    });
    const salts = await api.matchSalts(1, { interactive: false });
    assert.equal(salts.match_id, 1);
    assert.deepEqual(waits, [15_000]);
});

test('exhausted 503 retries are upstream_unavailable, not rate_limited', async () => {
    const api = new DeadlockApi({
        maxAttempts: 2,
        maxBackoffMs: 60_000,
        sleep: async () => {},
        fetch: async () => new Response('', { status: 503 }),
    });
    await assert.rejects(
        () => api.request('/v1/matches/1/salts'),
        (error) => error.status === 502
            && error.code === 'upstream_unavailable'
            && /HTTP 503/.test(error.message),
    );
});
