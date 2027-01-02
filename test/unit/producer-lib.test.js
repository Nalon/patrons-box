import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clockText, recordedClockRange } from '../../packages/ui/src/lib/clock.ts';
import { coverageReasonLabels, coverageReasonText } from '../../packages/ui/src/lib/coverage.ts';
import { isLiveBroadcast, isRunning, stateLabel, teamsLabel } from '../../packages/ui/src/lib/match.ts';
import { playerChoices } from '../../packages/ui/src/lib/players.ts';
import { byGroup, optionField, presetValues, sameValues } from '../../packages/ui/src/lib/sourceOptions.ts';

test('a number option stays typeable when its only listed value labels the default', () => {
    assert.deepEqual(optionField({ key: 'life', type: 'number', values: [['', '7 seconds']] }), { control: 'number', placeholder: '7 seconds' });
    assert.equal(optionField({ key: 'n', type: 'number', values: [['1', 'One'], ['2', 'Two']] }).control, 'select');
});

test('choice options always offer a way back to the default', () => {
    assert.deepEqual(optionField({ key: 'on', type: 'boolean' }).choices, [['', 'Default'], ['1', 'On'], ['0', 'Off']]);
    assert.deepEqual(optionField({ key: 'team', values: [['', 'Both'], ['2', 'Amber']] }).choices, [['', 'Both'], ['2', 'Amber']]);
});

test('player pickers list the match players by name and team', () => {
    const roster = [{ player: 7, name: 'Zed', team: 3 }, { player: 2, name: 'Ann', team: 2 }, { player: 4, name: '', team: 2 }];
    assert.deepEqual(playerChoices(roster, { 3: 'Copper' }), [[2, 'Ann · Amber'], [4, 'Player 4 · Amber'], [7, 'Zed · Copper']]);
    assert.deepEqual(playerChoices([], {}).slice(0, 2), [[1, 'Player 1'], [2, 'Player 2']]);
    assert.equal(playerChoices(undefined).length, 12);
    assert.deepEqual(playerChoices(roster, {}, 11).at(-1), [11, 'Player 11 (not in this match)']);
    assert.deepEqual(optionField({ key: 'player', type: 'player', values: [['', 'From settings']] }, [[2, 'Ann · Amber']]).choices,
        [['', 'From settings'], ['2', 'Ann · Amber']]);
});

test('player pickers include roster slots above 12', () => {
    const roster = [
        { player: 13, name: 'Damage.-13', team: 3, hero: 1 },
        { player: 2, name: 'Ann', team: 2 },
        { player: 14, name: 'Extra', team: 2 },
        { player: 0, name: 'Ignored' },
    ];
    const choices = playerChoices(roster, { 3: 'Archmother' });
    assert.deepEqual(choices, [
        [2, 'Ann · Amber'],
        [14, 'Extra · Amber'],
        [13, 'Damage.-13 · Archmother'],
    ]);
    assert.ok(choices.some(([slot]) => slot === 13));
    assert.ok(choices.some(([slot]) => slot === 14));
    assert.ok(!choices.some(([slot]) => slot === 0));
    assert.equal(playerChoices(undefined).length, 12);
});

test('options and settings are listed by group, ungrouped first', () => {
    const groups = byGroup([{ key: 'a', group: 'Look' }, { key: 'b' }, { key: 'c', group: 'Data' }, { key: 'd', group: 'Look' }]);
    assert.deepEqual(groups.map(({ group, items }) => [group, items.map((item) => item.key)]), [[null, ['b']], ['Look', ['a', 'd']], ['Data', ['c']]]);
    assert.deepEqual(byGroup([{ key: 'a' }]).map(({ group }) => group), [null]);
});

test('presets keep only declared options, and blank values equal defaults', () => {
    assert.deepEqual(presetValues([{ key: 'bags' }, { key: 'fit' }], '?bags=2&other=1'), { bags: '2' });
    assert.ok(sameValues({ bags: '2', fit: '' }, { bags: '2' }));
    assert.ok(!sameValues({ bags: '2' }, { bags: '1' }));
});

test('match labels separate live, replayed and interrupted matches', () => {
    assert.ok(isRunning('waiting'));
    assert.ok(!isRunning('ended'));
    assert.equal(stateLabel({ live: true, state: 'streaming' }), 'Streaming');
    assert.equal(stateLabel({ live: false, state: 'streaming' }), 'Interrupted');
    assert.ok(isLiveBroadcast({ kind: 'broadcast', status: { state: 'streaming' } }));
    assert.ok(!isLiveBroadcast({ kind: 'demo', status: { state: 'replaying' } }));
    assert.ok(!isLiveBroadcast(null));
    assert.equal(teamsLabel({ 2: 'Copper' }), 'Copper vs Archmother');
});

test('partial coverage reasons and recorded clock ranges', () => {
    assert.deepEqual(coverageReasonLabels({ reasons: ['late-start', 'gaps', 'ended-early'], gapCount: 2 }), [
        'Joined late', '2 gaps', 'Ended early',
    ]);
    assert.equal(coverageReasonLabels({ reasons: ['gaps'], gapCount: 1 })[0], '1 gap');
    assert.equal(coverageReasonText({ reasons: ['late-start'], gapCount: 0 }), 'Joined late');
    assert.equal(clockText(724), '12:04');
    assert.equal(recordedClockRange(724, 2058), '12:04–34:18');
    assert.equal(recordedClockRange(724, null), 'from 12:04');
    assert.equal(recordedClockRange(null, 100), '');
});
