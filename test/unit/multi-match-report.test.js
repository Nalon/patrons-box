import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    labelMatch,
    loadMatchReports,
    mergePlayers,
    normalizePlayerName,
    rateFromTotals,
    sumFields,
} from '../../packages/sdk/multi-match.js';

test('normalizePlayerName drops placeholders and lowercases real names', () => {
    assert.equal(normalizePlayerName('  Ann  '), 'ann');
    assert.equal(normalizePlayerName('Player 4'), null);
    assert.equal(normalizePlayerName(''), null);
    assert.equal(normalizePlayerName(null), null);
});

test('sumFields sums totals and treats missing as zero', () => {
    assert.deepEqual(
        sumFields([{ count: 2, deaths: 1 }, { count: 10 }, null], ['count', 'deaths', 'damage']),
        { count: 12, deaths: 1, damage: 0 },
    );
});

test('rateFromTotals recomputes from summed totals (not an average of percentages)', () => {
    // Match A: 1/2 = 50%. Match B: 1/10 = 10%. Average of rates = 30%; true combined = 2/12 ≈ 17%.
    const a = { deaths: 1, parries: 2 };
    const b = { deaths: 1, parries: 10 };
    const totals = sumFields([a, b], ['deaths', 'parries']);
    assert.equal(rateFromTotals(totals.deaths, totals.parries), 17);
    const averaged = Math.round(((a.deaths / a.parries) * 100 + (b.deaths / b.parries) * 100) / 2);
    assert.equal(averaged, 30);
    assert.notEqual(rateFromTotals(totals.deaths, totals.parries), averaged);
    assert.equal(rateFromTotals(0, 0), null);
    assert.equal(rateFromTotals(1, 3, 1), 33.3);
});

test('mergePlayers joins by account id, with normalized name fallback when account is missing', () => {
    const rows = mergePlayers([
        { folder: 'a', players: [{ player: 1, name: 'Ann' }, { player: 2, name: 'Bo' }, { player: 3, name: 'Bo' }, { player: 4, name: 'Player 4' }] },
        { folder: 'b', players: [{ player: 7, name: 'Ann' }, { player: 8, name: 'Bo' }, { player: 4, name: 'Player 4' }] },
    ]);
    assert.deepEqual(rows.map((row) => [row.name, [...row.in].map(([folder, { player }]) => folder + player)]), [
        ['Ann', ['a1', 'b7']], ['Bo', ['a2', 'b8']], ['Bo', ['a3']], ['Player 4', ['a4']], ['Player 4', ['b4']],
    ]);

    const known = mergePlayers([
        { folder: 'a', players: [{ player: 1, name: 'Ann', accountId: '11' }, { player: 2, name: 'Bo', accountId: '12' }] },
        { folder: 'b', players: [{ player: 5, name: 'Renamed', accountId: '11' }, { player: 6, name: 'Bo', accountId: '99' }] },
        { folder: 'c', players: [{ player: 3, name: 'Ann' }] }, // read before IDs were saved
    ]);
    assert.deepEqual(known.map((row) => [row.name, row.account, [...row.in].map(([folder, { player }]) => folder + player)]), [
        ['Ann', '11', ['a1', 'b5', 'c3']], ['Bo', '12', ['a2']], ['Bo', '99', ['b6']],
    ]);
});

test('loadMatchReports soft-fails a missing stream and keeps selection order', async () => {
    const client = {
        matches: ['gamma', 'alpha', 'beta'],
        async matchSummary(id) {
            if (id === 'beta') throw new Error('gone');
            return { id: id.toUpperCase(), folder: id, teamNames: { 2: 'HK', 3: 'AM' }, meta: { startedAt: 1700000000000 } };
        },
        async stateFor(id) {
            if (id === 'alpha') return null;
            return { players: { 1: { count: 1 } } };
        },
    };
    const bundle = await loadMatchReports(client, {
        isOk: (row) => row.state?.players != null,
        missing: (folder, summary, error) => (
            error ? `Match ${folder} excluded: ${error.message}`
                : `Match ${summary?.id ?? folder} excluded: no parry data`
        ),
    });
    assert.deepEqual(bundle.folders, ['gamma', 'alpha', 'beta']);
    assert.deepEqual(bundle.matches.map((row) => [row.folder, row.ok]), [
        ['gamma', true], ['alpha', false], ['beta', false],
    ]);
    assert.equal(bundle.excluded[0].note, 'Match ALPHA excluded: no parry data');
    assert.equal(bundle.excluded[1].note, 'Match beta excluded: gone');
    assert.equal(bundle.included.length, 1);
    assert.match(bundle.included[0].label, /GAMMA · HK vs AM/);
});

test('loadMatchReports single-match passthrough keeps one included row', async () => {
    const client = {
        matches: ['only'],
        async matchSummary() { return { id: 'only', teamNames: { 2: 'A', 3: 'B' }, meta: {} }; },
        async stateFor() { return { ok: true }; },
    };
    const bundle = await loadMatchReports(client);
    assert.equal(bundle.matches.length, 1);
    assert.equal(bundle.included[0].folder, 'only');
    assert.equal(bundle.excluded.length, 0);
});

test('labelMatch prefers date over tags when startedAt is present', () => {
    assert.equal(
        labelMatch({ id: '42', teamNames: { 2: 'HK', 3: 'AM' }, meta: { startedAt: Date.UTC(2024, 0, 2), tags: ['scrim'] } }, '42_1'),
        '42 · HK vs AM · 2024-01-02',
    );
    assert.equal(
        labelMatch({ id: '42', teamNames: { 2: 'HK', 3: 'AM' }, tags: ['scrim', 'bo3'] }, '42_1'),
        '42 · HK vs AM · scrim, bo3',
    );
});
