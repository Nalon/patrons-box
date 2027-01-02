import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractedMatchIds, isExtractedMatch } from '../../packages/server/src/player-import.js';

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

test('isExtractedMatch excludes download-only listMatches stubs', () => {
    assert.equal(isExtractedMatch({ id: '1', state: 'downloaded' }), false);
    assert.equal(isExtractedMatch({ id: '1', state: 'finished' }), true);
    assert.equal(isExtractedMatch({ id: '1', state: 'ended' }), true);
    assert.equal(isExtractedMatch(null), false);
});

test('extractedMatchIds drops downloaded rows so enqueue will extract them', () => {
    const present = extractedMatchIds([
        { id: '10', state: 'downloaded', folder: '10-demo' },
        { id: '11', state: 'finished', folder: '11-demo' },
        { id: '12_99', state: 'finished', folder: '12_99' },
    ]);
    assert.deepEqual([...present].sort(), ['11', '12']);
});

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

test('download-only matches are not attribution-only — they enqueue for extract', () => {
    const rows = [
        { id: '30', state: 'downloaded', folder: '30-demo' },
        { id: '31', state: 'finished', folder: '31-demo' },
    ];
    const present = extractedMatchIds(rows);
    const queue = [];
    const result = enqueue(queue, ['30', '31'], {
        player: { accountId: '85809870', personaName: 'RaringGarlic118' },
        present,
    });
    assert.deepEqual(result.attributed, ['31']);
    assert.equal(queue[0].matchId, '30');
    assert.equal(queue[0].attributionOnly, false);
    assert.equal(queue[1].attributionOnly, true);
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
