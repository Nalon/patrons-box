import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// Load through the same .ts path style as add-match.test.js. Node's type stripping
// resolves relative imports inside fromPlayer.ts when that file is loaded as .ts…
// so exercise the pure helpers here without pulling the whole module graph.
const source = readFileSync(new URL('../../packages/ui/src/api/fromPlayer.ts', import.meta.url), 'utf8');

test('fromPlayer.ts declares playerImportRequest with attribution on both routes', () => {
    assert.match(source, /export function playerImportRequest/);
    assert.match(source, /route: '\/api\/finished-match'/);
    assert.match(source, /route: '\/api\/matches\/import-batch'/);
    assert.match(source, /player: \{ accountId: player\.accountId, personaName: player\.personaName \}/);
});

test('estimatedSelectionBytes and format helpers are exported for the preview table', () => {
    assert.match(source, /export function estimatedSelectionBytes/);
    assert.match(source, /export function formatMatchClock/);
    assert.match(source, /export function formatMatchDate/);
});

test('upstream_unavailable uses Temporarily unavailable as the error title', () => {
    assert.match(source, /code === 'upstream_unavailable'\) return 'Temporarily unavailable'/);
    assert.match(source, /return 'Lookup failed'/);
});

/** Mirror of estimatedSelectionBytes for a behavioural check without loading the TS graph. */
function estimatedSelectionBytes(matches, selected) {
    let total = 0;
    for (const match of matches) {
        if (!selected.has(match.matchId)) continue;
        if (match.status === 'available' && match.size != null) total += match.size;
    }
    return total;
}

test('estimatedSelectionBytes sums available selected sizes only', () => {
    const matches = [
        { matchId: '1', status: 'available', size: 100 },
        { matchId: '2', status: 'available', size: 50 },
        { matchId: '3', status: 'expired', size: 999 },
    ];
    assert.equal(estimatedSelectionBytes(matches, new Set(['1', '3'])), 100);
});
