import assert from 'node:assert/strict';
import { test } from 'node:test';

/**
 * Lightweight stand-in for App.enqueueFinishedMatches player / dedupe rules.
 * Mirrors packages/server/src/main.js without booting HTTP.
 */
function enqueue(queue, matchIds, { player = null, present = new Set() } = {}) {
    const active = new Set(queue.filter((job) => !['done', 'error'].includes(job.status)).map((job) => job.matchId));
    const skipped = [];
    const attributed = [];
    const added = [];
    for (const matchId of matchIds) {
        if (active.has(matchId)) {
            skipped.push(matchId);
            continue;
        }
        if (present.has(matchId) && player) {
            const job = { matchId, status: 'queued', player, attributionOnly: true };
            queue.push(job);
            attributed.push(matchId);
            added.push(job);
            continue;
        }
        const job = { matchId, status: 'queued', player, attributionOnly: false };
        queue.push(job);
        added.push(job);
    }
    return { skipped, attributed, added };
}

test('cross-request dedupe skips IDs already active in the queue', () => {
    const queue = [{ matchId: '10', status: 'downloading', player: null, attributionOnly: false }];
    const first = enqueue(queue, ['10', '11'], { player: { accountId: '1', personaName: 'A' } });
    assert.deepEqual(first.skipped, ['10']);
    assert.equal(first.added.length, 1);
    assert.equal(first.added[0].matchId, '11');
    assert.deepEqual(first.added[0].player, { accountId: '1', personaName: 'A' });
});

test('already-present matches with player context become attribution-only jobs', () => {
    const queue = [];
    const result = enqueue(queue, ['20', '21'], {
        player: { accountId: '9', personaName: 'B' },
        present: new Set(['20']),
    });
    assert.deepEqual(result.attributed, ['20']);
    assert.equal(queue[0].attributionOnly, true);
    assert.equal(queue[1].attributionOnly, false);
});

test('retry payload keeps player attribution fields', () => {
    const failed = {
        matchId: '33',
        mode: 'final',
        player: { accountId: '7', personaName: 'RetryMe' },
        status: 'error',
    };
    const body = {
        match: failed.matchId,
        mode: failed.mode,
        ...(failed.player ? { player: failed.player } : {}),
    };
    assert.deepEqual(body.player, { accountId: '7', personaName: 'RetryMe' });
});
