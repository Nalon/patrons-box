import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountIdOf } from '../../packages/core/src/extract/roster.js';

test('a SteamID64 becomes the account ID as text, and a bot has none', () => {
    assert.equal(accountIdOf(76561197960265729n), '1');
    assert.equal(accountIdOf('76561197960265828'), '100');
    for (const none of [0n, 0, null, undefined, 'x', 76561197960265728n]) assert.equal(accountIdOf(none), null);
});
