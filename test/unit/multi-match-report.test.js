import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    labelMatch,
    loadMatchReports,
    mergePlayers,
    normalizePlayerName,
    pickMergedHero,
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

test('mergePlayers keeps hero data and picks most-played hero (ties → most recent)', () => {
    const rows = mergePlayers([
        {
            folder: 'm1',
            players: [
                { player: 1, name: 'Ann', accountId: '11', hero: 10, team: 2, count: 1 },
                { player: 2, name: 'Bo', accountId: '12', hero: 20, team: 3, count: 2 },
            ],
        },
        {
            folder: 'm2',
            players: [
                { player: 5, name: 'Ann', accountId: '11', hero: 10, team: 2, count: 3 },
                { player: 6, name: 'Bo', accountId: '12', hero: 21, team: 3, count: 4 },
            ],
        },
        {
            folder: 'm3',
            players: [
                // Ann: heroes 10,10,30 → most-played 10 (2), extra +1
                { player: 8, name: 'Ann', accountId: '11', hero: 30, team: 2, count: 5 },
                // Bo: heroes 20,21,21 → most-played 21 (2), extra +1; tie would prefer latest
                { player: 9, name: 'Bo', accountId: '12', hero: 21, team: 3, count: 6 },
            ],
        },
    ]);
    const ann = rows.find((row) => row.account === '11');
    const bo = rows.find((row) => row.account === '12');
    assert.ok(ann && bo);
    assert.equal(ann.hero, 10);
    assert.deepEqual(ann.heroes, [10, 30]);
    assert.equal(ann.extraHeroCount, 1);
    assert.equal(ann.in.get('m1').hero, 10);
    assert.equal(ann.in.get('m3').hero, 30);
    assert.equal(bo.hero, 21);
    assert.deepEqual(bo.heroes, [21, 20]);
    assert.equal(bo.extraHeroCount, 1);

    // Tie on count: equal appearances of 40 and 50 → most recent wins (50).
    const tied = pickMergedHero(new Map([
        ['a', { hero: 40, team: 2, player: 1 }],
        ['b', { hero: 50, team: 2, player: 1 }],
    ]));
    assert.equal(tied.hero, 50);
    assert.deepEqual(tied.heroes, [50, 40]);
    assert.equal(tied.extraHeroCount, 1);
});

test('combined totals equal the sum of per-match sections; rates use summed totals', () => {
    const matches = [
        { deaths: 1, parries: 2, damage: 100 },
        { deaths: 1, parries: 10, damage: 400 },
        { deaths: 0, parries: 4, damage: 50 },
    ];
    const combined = sumFields(matches, ['deaths', 'parries', 'damage']);
    assert.deepEqual(combined, {
        deaths: matches.reduce((sum, row) => sum + row.deaths, 0),
        parries: matches.reduce((sum, row) => sum + row.parries, 0),
        damage: matches.reduce((sum, row) => sum + row.damage, 0),
    });
    assert.equal(rateFromTotals(combined.deaths, combined.parries), 13); // 2/16
    const averaged = Math.round(
        matches.reduce((sum, row) => sum + (row.deaths / row.parries) * 100, 0) / matches.length,
    );
    assert.notEqual(rateFromTotals(combined.deaths, combined.parries), averaged);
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
