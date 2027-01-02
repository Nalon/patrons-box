import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    DEFAULT_TRACKED_ACCOUNT_ID,
    DEFAULT_TRACKED_STEAM_ID64,
    parseAccountId,
    toSteamId64,
} from '../../packages/sdk/steam-id.js';

test('parses SteamID64 and account id to the same account', () => {
    assert.equal(parseAccountId(DEFAULT_TRACKED_STEAM_ID64), DEFAULT_TRACKED_ACCOUNT_ID);
    assert.equal(parseAccountId(DEFAULT_TRACKED_ACCOUNT_ID), DEFAULT_TRACKED_ACCOUNT_ID);
    assert.equal(parseAccountId(85809870), DEFAULT_TRACKED_ACCOUNT_ID);
});

test('rejects empty and non-numeric values', () => {
    assert.equal(parseAccountId(''), null);
    assert.equal(parseAccountId('abc'), null);
    assert.equal(parseAccountId(null), null);
    assert.equal(parseAccountId('-1'), null);
});

test('round-trips account id to SteamID64', () => {
    assert.equal(toSteamId64(DEFAULT_TRACKED_ACCOUNT_ID), DEFAULT_TRACKED_STEAM_ID64);
});
