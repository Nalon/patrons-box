import assert from 'node:assert/strict';
import test from 'node:test';
import { BagStats } from '../../modules/soul-tracker/server/bag-stats.js';

const roster = (stats) => {
    for (let i = 0; i < 12; i++) stats.apply({ type: 'player', tick: 0, clock: 0, player: i + 1, name: `P${i + 1}`, team: i < 6 ? 2 : 3, hero: i + 1 });
};

test('the biggest drop carries the net worth of the dropper and the picker', () => {
    const stats = new BagStats();
    roster(stats);
    stats.apply({ type: 'bag_drop', tick: 100, clock: 10, bag: 'a', amount: 500, dropper: 4, dropperNetWorth: 9100 });
    stats.apply({ type: 'bag_claim', tick: 200, clock: 11, bag: 'a', amount: 500, dropper: 4, picker: 9, outcome: 'stolen', pickerNetWorth: 12400 });
    const { dropper, picker, outcome } = stats.snapshot().biggest.all;
    assert.deepEqual([dropper.name, dropper.netWorth, picker.name, picker.netWorth, outcome], ['P4', 9100, 'P9', 12400, 'stolen']);
});

test('only a bag that timed out counts as expired', () => {
    const stats = new BagStats();
    roster(stats);
    stats.apply({ type: 'bag_drop', tick: 100, clock: 10, bag: 'a', amount: 500, dropper: 2 });
    stats.apply({ type: 'bag_expire', tick: 100 + 64 * 30, clock: 40, bag: 'a', amount: 500, dropper: 2 });
    let team = stats.snapshot().teams[2];
    assert.deepEqual([team.expired, team.onGround, team.lost], [0, 500, 500]);
    assert.equal(stats.snapshot().biggest.all.outcome, 'unclaimed');
    stats.apply({ type: 'bag_drop', tick: 200, clock: 11, bag: 'b', amount: 300, dropper: 3 });
    stats.apply({ type: 'bag_expire', tick: 200 + 64 * 180, clock: 191, bag: 'b', amount: 300, dropper: 3 });
    team = stats.snapshot().teams[2];
    assert.deepEqual([team.expired, team.onGround, team.lost], [300, 500, 800]);
});

test('bags dropped before tracking count as dropped once they are settled', () => {
    const stats = new BagStats();
    roster(stats);
    stats.apply({ type: 'bag_claim', tick: 100, clock: 10, bag: 'a', amount: 207, dropper: 1, picker: 7, outcome: 'stolen', preexisting: true });
    stats.apply({ type: 'bag_claim', tick: 200, clock: 11, bag: 'b', amount: 300, dropper: 2, picker: 3, outcome: 'recovered', preexisting: true });
    stats.apply({ type: 'bag_expire', tick: 300, clock: 12, bag: 'c', amount: 50, dropper: 8, preexisting: true });
    const { teams } = stats.snapshot();
    assert.deepEqual([teams[2].dropped, teams[2].lost, teams[2].recovered, teams[2].net], [507, 207, 300, -207]);
    assert.deepEqual([teams[3].dropped, teams[3].lost, teams[3].stolen, teams[3].net], [50, 50, 207, 157]);
    for (const team of [2, 3]) {
        assert.equal(teams[team].net, teams[team].stolen - teams[team].lost);
        assert.equal(teams[team].droppedBags, teams[team].lostBags + teams[team].recoveredBags);
    }
});
