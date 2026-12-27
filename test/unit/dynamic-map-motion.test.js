import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyState } from '../../modules/dynamic-map/sources/map-state.js';
import { averaged, between, Motion, Playhead } from '../../modules/dynamic-map/sources/motion.js';

const sample = (tick, x, y = 0, on = true) => ({ tick, x, y, on });

/** Draw at 60 fps for `seconds` while data arrives as `arrivals(now in ms)` says. Returns ticks moved per frame. */
function play(seconds, arrivals, speed = 1) {
    const head = new Playhead();
    const steps = [], lags = [];
    let previous = null, newest = 0, next = 0;
    for (let now = 0; now < seconds * 1000; now += 1000 / 60) {
        while (next <= now) { newest = arrivals(next); head.arrive(newest, speed, next); next += 250; }
        const tick = head.at(now);
        assert.ok(tick <= newest);
        if (previous != null && now > 12_000) { steps.push(tick - previous); lags.push(newest - tick); }
        previous = tick;
    }
    return { steps, lag: Math.max(...lags) / 64 };
}

test('playback runs evenly whether data comes steadily or in 3-second fragments', () => {
    const frame = 64 / 60;
    const even = ({ steps }) => steps.every((step) => step > 0.85 * frame && step < 1.15 * frame);
    const synced = play(40, (now) => Math.floor(now * 0.064) + 1000);
    assert.ok(even(synced));
    assert.ok(synced.lag < 0.9, `lag ${synced.lag}`);
    const fragments = play(40, (now) => Math.floor(now / 3000) * 192 + 1000);
    assert.ok(even(fragments));
    assert.ok(fragments.lag < 4, `lag ${fragments.lag}`);
    const fast = play(40, (now) => Math.floor(now * 0.256) + 1000, 4);
    assert.ok(fast.steps.every((step) => step > 0.85 * 4 * frame && step < 1.15 * 4 * frame));
});

test('playback jumps with the match, never runs backwards by itself, and stops at the end', () => {
    const head = new Playhead();
    for (let now = 0; now <= 2000; now += 250) { head.arrive(1000 + now * 0.064, 1, now); head.at(now); }
    head.arrive(50_000, 1, 2250); // caught up with a match in progress
    assert.ok(head.at(2260) > 49_900);
    head.arrive(2000, 1, 2500); // the producer synced to an earlier moment
    assert.ok(head.at(2510) <= 2000);
    assert.equal(head.at(60_000), 2000);
    assert.equal(head.running, false);
    head.arrive(9000, 1e6, 61_000); // reading a replay to the end is not animated
    assert.equal(head.at(61_000), Infinity);
});

test('heroes move in a straight line between samples, and teleports are not drawn as a slide', () => {
    assert.deepEqual(between([sample(0, 0), sample(16, 160)], 4), { x: 40, y: 0, z: null });
    assert.equal(between([sample(0, 0), sample(16, 9000)], 15).x, 0);
    // Standing still during a pause, then moving: the move starts just before the next sample.
    assert.equal(between([sample(0, 0), sample(640, 160)], 600).x, 0);
    assert.equal(between([sample(0, 0), sample(16, 160)], 99).x, 160);
});

test('trooper dots walk evenly over the grid, and a reused slot does not slide across the map', () => {
    const steps = Array.from({ length: 12 }, (_, i) => sample(i * 8, Math.ceil(i / 2), Math.floor(i / 2)));
    let previous = averaged(steps, 20);
    for (let tick = 21; tick < 70; tick++) {
        const at = averaged(steps, tick);
        assert.ok(Math.hypot(at.x - previous.x, at.y - previous.y) < 0.2);
        previous = at;
    }
    const reused = [sample(0, 10), sample(20, 200)];
    assert.equal(averaged(reused, 19).x, 10);
    assert.equal(averaged(reused, 21).x, 200);
});

test('trooper records that carry only a change keep the other axis', () => {
    const motion = new Motion();
    const state = { ...emptyState(), tick: 100, fow: { 7: [50, 60, 5] } };
    motion.reset(state);
    motion.record('trooper_map_0', { tick: 108, data: { 'm_vecFOWEntities.0007.m_nPosX': 51 } });
    const [x, y, flags] = motion.place(state, 108).fow[7];
    assert.ok(x > 50 && x < 51);
    assert.equal(y, 60);
    assert.equal(flags, 5);
});

test('with data in hand, the map shows the very moment the match is at', () => {
    const head = new Playhead();
    let worst = 0;
    for (let now = 0, next = 0; now < 20_000; now += 1000 / 60) {
        const truth = 1000 + now * 0.064;
        if (now >= next) { head.arrive(truth, 1, now, truth + 48); next += 265; }
        const tick = head.at(now);
        if (now > 3000) worst = Math.max(worst, Math.abs(tick - truth));
    }
    assert.ok(worst < 3, `off by ${worst} ticks`);
});

test('records seen ahead of time change nothing when they arrive again', () => {
    const motion = new Motion();
    motion.reset({ ...emptyState(), tick: 100, fow: { 7: [50, 60, 5] } });
    const step = (tick, x) => ({ tick, data: { 'm_vecFOWEntities.0007.m_nPosX': x } });
    for (const record of [step(108, 51), step(116, 52), step(108, 51)]) motion.record('trooper_map_0', record);
    assert.deepEqual(motion.tracks.fow[7].map(({ x }) => x), [50, 51, 52]);
});
