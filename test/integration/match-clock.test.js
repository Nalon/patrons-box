import assert from 'node:assert/strict';
import test from 'node:test';
import { MatchClock } from '@patrons-box/core';

// Anchors as replicated in reference replay 151783842: countdown from -30, a 14 s pause at 22:52.
const replay = () => new MatchClock({
    gameStart: 67.578125,
    anchors: [
        { tick: 2404, seconds: -30, paused: false },
        { tick: 92146, seconds: 1372.203125, paused: true },
        { tick: 93042, seconds: 1372.203125, paused: false },
    ],
});

test('match clock holds during a pause and resumes from the anchor', () => {
    const clock = replay();
    assert.equal(clock.clockOf(2404 + 30 * 64), 0);
    assert.equal(clock.clockOf(92146 + 640), 1372.203125);
    assert.equal(clock.clockOf(93042 + 64), 1373.203125);
    assert.ok(clock.pausedAt(92500));
    assert.ok(!clock.pausedAt(93100));
    // Before any anchor: time since the game start.
    assert.equal(clock.clockOf(64 * 20), 20 - 67.578125);
});

test('clock to tick across a pause', () => {
    const clock = replay();
    assert.equal(clock.firstTick(0), 4324);
    assert.equal(clock.firstTick(1372.203125), 92145); // the tick before the pause already shows it
    assert.equal(clock.firstTick(1373.203125), 93042 + 64); // after the pause, not 14 s early
    assert.equal(clock.lastTick(1372.203125), 93042); // a range ending at the held time keeps the whole pause
    assert.equal(clock.firstTick(1372.203125, { strict: true }), 93043);
});

test('manual sync: typed HUD time to a tick', () => {
    const clock = replay();
    assert.equal(clock.tickAt(600), 2404 + 630 * 64);
    // Picture paused at 22:52: typing 22:52 keeps the current tick instead of jumping to the pause start.
    assert.equal(clock.tickAt(1372, 92800, 100000), 92800);
    assert.equal(clock.tickAt(1400, 92800, 100000), 93042 + Math.ceil((1400 - 1372.203125) * 64));
    assert.equal(new MatchClock().tickAt(10), null);
});

test('anchors are kept in order and updated in place', () => {
    const clock = new MatchClock({ gameStart: 50 });
    assert.ok(clock.update({ tick: 100, seconds: -30, paused: false }, 200));
    assert.ok(!clock.update({ tick: 100, seconds: -30, paused: false }, 200));
    assert.ok(!clock.update({ tick: 300, seconds: 1, paused: false }, 200)); // not reached yet
    assert.ok(!clock.update({ tick: 0, seconds: 0, paused: false }, 200));
    assert.ok(clock.update({ tick: 100, seconds: -29, paused: true }, 200));
    assert.deepEqual(clock.anchors, [{ tick: 100, seconds: -29, paused: true }]);
    assert.deepEqual(MatchClock.from(JSON.parse(JSON.stringify(clock))).anchors, clock.anchors);
});
