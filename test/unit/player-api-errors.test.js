import assert from 'node:assert/strict';
import { test } from 'node:test';
import { playerError, playerErrorResponse } from '../../packages/server/src/player-import.js';

test('playerErrorResponse returns stable JSON and Retry-After for rate limits', () => {
    const logs = [];
    try {
        playerError(429, 'rate_limited', {
            retryAfterSeconds: 30,
            logDetail: 'Steam Community vanity lookup answered HTTP 429',
        });
    } catch (error) {
        const mapped = playerErrorResponse(error, (...args) => logs.push(args.join(' ')));
        assert.equal(mapped.status, 429);
        assert.equal(mapped.headers['retry-after'], '30');
        assert.deepEqual(mapped.body.error, {
            code: 'rate_limited',
            message: 'Steam is rate limiting profile lookups. Try again in 30 s.',
            retryAfterSeconds: 30,
        });
        assert.match(logs[0], /Steam Community vanity lookup answered HTTP 429/);
        assert.doesNotMatch(mapped.body.error.message, /answered HTTP/);
    }
});

test('playerErrorResponse maps vanity and opted-out codes without leaking upstream paths', () => {
    try {
        playerError(404, 'vanity_not_found');
    } catch (error) {
        const mapped = playerErrorResponse(error, () => {});
        assert.equal(mapped.status, 404);
        assert.equal(mapped.body.error.code, 'vanity_not_found');
        assert.match(mapped.body.error.message, /vanity URL/i);
    }
    try {
        playerError(403, 'opted_out');
    } catch (error) {
        const mapped = playerErrorResponse(error, () => {});
        assert.equal(mapped.body.error.code, 'opted_out');
    }
});

test('playerErrorResponse keeps no_results distinct from not_found', () => {
    try {
        playerError(404, 'no_results', { message: 'No players matched that name.' });
    } catch (error) {
        const mapped = playerErrorResponse(error, () => {});
        assert.equal(mapped.status, 404);
        assert.equal(mapped.body.error.code, 'no_results');
        assert.equal(mapped.body.error.message, 'No players matched that name.');
    }
});
