import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { AHEAD_TICKS, ClockSync, Pacer, Scheduler } from '@patrons-box/core';

test('a broadcast that arrives in 3-second fragments is released evenly, with data in hand', () => {
    const pacer = new Pacer();
    let previous = null;
    for (let now = 0; now < 60_000; now += 100) {
        // Fragments land up to 0.9 s late.
        const n = Math.floor(now / 3000), late = [0, 0.4, 0.9, 0.2][n % 4] * 1000;
        const newest = 10_000 + (now % 3000 >= late ? n : n - 1) * 192;
        const tick = pacer.at(newest, now);
        if (now > 15_000) {
            assert.ok(tick - previous > 5.7 && tick - previous < 7.1, `step ${tick - previous} at ${now}`);
            assert.ok(newest - tick >= AHEAD_TICKS, `only ${newest - tick} ticks in hand`);
            assert.ok(newest - tick < 6 * 64);
        }
        previous = tick;
    }
    // Catching up with a match in progress does not take minutes.
    assert.ok(pacer.at(50_000, 60_100) > 50_000 - 4 * 64);
});

test('the end of a broadcast releases everything, without going back', (t) => {
    const engine = Object.assign(new EventEmitter(), { tick: 5000, clockOf: (tick) => tick / 64 });
    const scheduler = new Scheduler(engine, new ClockSync(), { pace: true });
    t.after(() => scheduler.stop());
    engine.emit('event', { tick: 4980, item: 'positions', record: { tick: 4980 } });
    scheduler.flush();
    assert.equal(scheduler.queue.length, 1);
    assert.deepEqual(scheduler.upcoming().records, [{ item: 'positions', record: { tick: 4980 } }]);
    let rewound = false;
    scheduler.on('rewind', () => { rewound = true; });
    scheduler.releaseAll();
    scheduler.flush();
    assert.equal(scheduler.queue.length, 0);
    assert.equal(rewound, false);
});

test('a replay that has been read keeps playing until the moment shown reaches its end', async (t) => {
    const engine = Object.assign(new EventEmitter(), { tick: 1000, clockOf: (tick) => tick / 64 });
    const clock = new ClockSync();
    const scheduler = new Scheduler(engine, clock, { intervalMs: 5 });
    t.after(() => scheduler.stop());
    clock.setReplay(900, 1);
    let done = false;
    const played = scheduler.playedOut().then(() => { done = true; });
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(done, false);
    clock.nudge(10);
    await played;
    assert.ok(scheduler.releasedTick >= 1000);
    // Closing the match ends the wait too.
    clock.nudge(-20);
    const stopped = scheduler.playedOut();
    scheduler.stop();
    scheduler.releaseAll();
    await stopped;
});
