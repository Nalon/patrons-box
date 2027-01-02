import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    DeadlockApi,
    INTERACTIVE_DEADLINE_MS,
    accountIdToSteamId64,
    createInteractiveDeadline,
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

test('DeadlockApi retries 429/503/504 and honors Retry-After in background mode', async () => {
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
    // Background/default request may sleep through 429.
    const body = await api.requestJson('/v1/players/steam-search', {
        interactive: false,
        query: { search_query: 'x' },
    });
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

test('interactive 429 fails immediately with rate_limited and never sleeps', async () => {
    const waits = [];
    let calls = 0;
    const api = new DeadlockApi({
        sleep: async (ms) => { waits.push(ms); },
        fetch: async () => {
            calls += 1;
            return new Response('', { status: 429, headers: { 'retry-after': '2' } });
        },
    });
    await assert.rejects(
        () => api.steamSearch('anyone'),
        (error) => error.status === 429
            && error.code === 'rate_limited'
            && error.retryAfterSeconds === 2,
    );
    assert.equal(calls, 1);
    assert.deepEqual(waits, [], 'interactive mode does not sleep on 429');
});

test('interactive 429 on the second of several calls returns rate_limited with no sleep', async () => {
    const waits = [];
    const paths = [];
    const api = new DeadlockApi({
        sleep: async (ms) => { waits.push(ms); },
        fetch: async (input) => {
            const url = String(input);
            paths.push(url);
            if (url.includes('/players/steam?')) {
                return Response.json([{ account_id: 1, personaname: 'A' }]);
            }
            if (url.includes('/match-history')) {
                return new Response('', { status: 429, headers: { 'retry-after': '30' } });
            }
            throw new Error(`unexpected ${url}`);
        },
    });
    const deadline = createInteractiveDeadline();
    await api.steamProfiles([1], { deadline });
    await assert.rejects(
        () => api.playerMatchHistory('1', { deadline }),
        (error) => error.status === 429
            && error.code === 'rate_limited'
            && error.retryAfterSeconds === 30,
    );
    assert.deepEqual(waits, []);
    assert.equal(paths.length, 2);
});

test('interactive calls share one wall-clock deadline for 503/504 retries', async () => {
    const waits = [];
    let now = 1_000_000;
    const deadline = createInteractiveDeadline(1_000, () => now);
    const api = new DeadlockApi({
        maxAttempts: 5,
        sleep: async (ms) => {
            waits.push(ms);
            now += ms;
        },
        fetch: async () => new Response('', { status: 503, headers: { 'retry-after': '1' } }),
    });
    await assert.rejects(
        () => api.request('/v1/matches/1/salts', { interactive: true, deadline }),
        (error) => error.status === 502 && error.code === 'upstream_unavailable',
    );
    assert.ok(waits.length >= 1);
    assert.ok(waits.reduce((a, b) => a + b, 0) <= INTERACTIVE_DEADLINE_MS);
    assert.ok(deadline.remainingMs(now) === 0 || waits.reduce((a, b) => a + b, 0) <= 1_000);
});

test('background matchSalts may wait longer than the interactive deadline', async () => {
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
        () => api.request('/v1/matches/1/salts', { interactive: false }),
        (error) => error.status === 502
            && error.code === 'upstream_unavailable'
            && /HTTP 503/.test(error.message),
    );
});

/** Mock fetch that hangs until AbortSignal fires (real fetch respects the signal). */
function stallUntilAbort(_url, { signal } = {}) {
    return new Promise((_resolve, reject) => {
        if (signal?.aborted) {
            const error = new Error('The operation was aborted');
            error.name = 'AbortError';
            reject(error);
            return;
        }
        signal?.addEventListener('abort', () => {
            const error = new Error('The operation was aborted due to timeout');
            error.name = 'TimeoutError';
            reject(error);
        }, { once: true });
    });
}

test('hanging interactive fetch fails within the shared deadline with upstream_unavailable', async () => {
    const deadline = createInteractiveDeadline(80);
    const api = new DeadlockApi({
        // Stalled upstream — never resolves; AbortSignal from the deadline must win.
        fetch: stallUntilAbort,
    });
    const started = Date.now();
    await assert.rejects(
        () => api.steamSearch('slow-player', { deadline, timeoutMs: 30_000 }),
        (error) => error.status === 502
            && error.code === 'upstream_unavailable'
            && /slow to respond/i.test(error.message),
    );
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 2_000, `expected fail within deadline, took ${elapsed} ms`);
    assert.ok(elapsed >= 50, `expected to wait near the deadline, took ${elapsed} ms`);
});

test('exhausted interactive deadline fails before the fetch', async () => {
    let fetches = 0;
    const deadline = createInteractiveDeadline(0);
    const api = new DeadlockApi({
        fetch: async () => {
            fetches += 1;
            return Response.json([]);
        },
    });
    await assert.rejects(
        () => api.request('/v1/players/steam-search', { interactive: true, deadline, timeoutMs: 30_000 }),
        (error) => error.status === 502
            && error.code === 'upstream_unavailable'
            && /slow to respond/i.test(error.message),
    );
    assert.equal(fetches, 0, 'must not call fetch when the deadline is already exhausted');
});
