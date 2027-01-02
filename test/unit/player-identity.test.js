import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parsePlayerQuery } from '@patrons-box/core';

test('parsePlayerQuery accepts account ID, SteamID64, /profiles/, /id/ vanity, and names', () => {
    assert.deepEqual(parsePlayerQuery('299718291'), { kind: 'account', accountId: '299718291' });
    assert.deepEqual(parsePlayerQuery('76561198259984019'), {
        kind: 'steam64',
        accountId: '299718291',
        steamId64: '76561198259984019',
    });
    assert.deepEqual(parsePlayerQuery('https://steamcommunity.com/profiles/76561198259984019/'), {
        kind: 'steam64',
        accountId: '299718291',
        steamId64: '76561198259984019',
    });
    assert.deepEqual(parsePlayerQuery('/profiles/76561198259984019/'), {
        kind: 'steam64',
        accountId: '299718291',
        steamId64: '76561198259984019',
    });
    assert.deepEqual(parsePlayerQuery('https://steamcommunity.com/id/ItsARaccoon/'), {
        kind: 'vanity',
        vanity: 'ItsARaccoon',
    });
    assert.deepEqual(parsePlayerQuery('/id/ItsARaccoon/'), {
        kind: 'vanity',
        vanity: 'ItsARaccoon',
    });
    assert.deepEqual(parsePlayerQuery('SuperTF'), { kind: 'name', name: 'SuperTF' });
    assert.equal(parsePlayerQuery('').kind, 'empty');
    assert.equal(parsePlayerQuery('999999999999999999999').kind, 'invalid');
});
