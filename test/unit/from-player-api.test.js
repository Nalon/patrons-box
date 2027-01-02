import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    estimatedSelectionBytes,
    formatMatchClock,
    playerImportRequest,
} from '../../packages/ui/src/api/fromPlayer.ts';

test('playerImportRequest carries player attribution on finished-match and import-batch', () => {
    assert.deepEqual(playerImportRequest(['9'], { accountId: '1', personaName: 'A' }), {
        route: '/api/finished-match',
        body: { match: '9', mode: 'final', player: { accountId: '1', personaName: 'A' } },
    });
    assert.deepEqual(playerImportRequest(['9', '10'], { accountId: '1', personaName: 'A' }, 'final'), {
        route: '/api/matches/import-batch',
        body: {
            matches: ['9', '10'],
            mode: 'final',
            player: { accountId: '1', personaName: 'A' },
        },
    });
});

test('estimatedSelectionBytes sums available selected sizes only', () => {
    const matches = [
        { matchId: '1', status: 'available', size: 100 },
        { matchId: '2', status: 'available', size: 50 },
        { matchId: '3', status: 'expired', size: 999 },
    ];
    assert.equal(estimatedSelectionBytes(matches, new Set(['1', '3'])), 100);
    assert.equal(formatMatchClock(125), '2:05');
});
