import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseClock, Player } from '../../modules/dynamic-map/sources/playback.js';

/** A recording with a record every half second: `tick` counts on while the clock stands still in a pause at 10. */
function recording(length, { pause = 0 } = {}) {
    const records = [];
    for (let clock = 0; clock <= length; clock += 0.5) {
        records.push({ clock, tick: 1000 + clock * 64 + (clock > 10 ? pause : 0) });
        if (clock === 10 && pause) records.push({ clock, tick: 1000 + 640 + pause / 2 });
    }
    return records;
}
const flush = () => new Promise((resolve) => { setImmediate(resolve); });

function setup(records, { end = () => records.at(-1).clock } = {}) {
    const reads = [], errors = [];
    const player = new Player(async (from, to) => {
        reads.push([from, to]);
        return records.filter(({ clock }) => clock > from && clock <= to).map((record) => ['x', record]);
    }, end, (error) => errors.push(error));
    /** Play frames of 1/60 s until it stops or `seconds` have passed. */
    const play = async (seconds, stop, speed = 1) => {
        const seen = [];
        for (let i = 0; i < seconds * 60; i++) {
            const frame = player.advance(speed / 60, stop);
            seen.push(...frame.due.map(([, { clock }]) => clock));
            if (frame.stopped) break;
            if (frame.waiting) await flush();
        }
        return seen;
    };
    return { player, reads, errors, play };
}

test('every record comes once, at its moment, across chunks', async () => {
    for (const speed of [1, 16]) {
        const { player, play } = setup(recording(70));
        player.start(5, 1320);
        assert.deepEqual(await play(80, 65, speed), recording(70).map(({ clock }) => clock).filter((clock) => clock > 5 && clock <= 65));
        assert.equal(player.clock, 65);
        assert.equal(player.tick, 1000 + 65 * 64);
    }
});

test('a pause in the match is skipped, and ticks never run backwards', async () => {
    const { player } = setup(recording(30, { pause: 6400 }));
    player.start(9, 1576);
    player.advance(0);
    await flush();
    let last = 0;
    for (let i = 0; i < 180; i++) {
        player.advance(1 / 60);
        assert.ok(player.tick >= last);
        last = player.tick;
    }
    assert.ok(Math.abs(player.clock - 12) < 0.01);
    assert.ok(Math.abs(player.tick - (1000 + 12 * 64 + 6400)) < 2);
});

test('a loop restarts without reading again, however long it is', async () => {
    const { player, reads, play } = setup(recording(1000));
    player.home = 100;
    player.start(100, 7400);
    await play(1000, 800, 16);
    const before = reads.length;
    player.start(100, 7400);
    const frame = player.advance(0.5, 800);
    assert.equal(frame.waiting, false);
    assert.deepEqual(frame.due.map(([, { clock }]) => clock), [100.5]);
    assert.ok(player.chunks.size <= 20, 'long recordings do not pile up');
    await flush();
    assert.ok(reads.length <= before + 1);
});

test('a match that still grows is read on in small steps, and nothing is missed', async () => {
    const records = recording(60);
    let end = 12;
    const { player, reads, play } = setup(records, { end: () => end });
    player.start(0, 1000);
    const seen = [];
    for (let i = 0; i < 40; i++) { seen.push(...await play(1)); end = Math.min(60, end + 1); }
    assert.deepEqual(seen, records.map(({ clock }) => clock).filter((clock) => clock > 0 && clock <= player.clock));
    assert.ok(player.clock > 38 && player.clock <= end);
    assert.ok(reads.length < 40, `${reads.length} reads`);
});

test('a failed read is reported, and forgetting drops reads still on their way', async () => {
    const errors = [];
    const player = new Player(async () => { throw new Error('gone'); }, () => 100, (error) => errors.push(error.message));
    player.advance(0);
    await flush();
    assert.deepEqual(errors, ['gone']);
    player.advance(0);
    player.forget();
    await flush();
    assert.deepEqual(errors, ['gone']);
});

test('times can be typed as minutes and seconds', () => {
    assert.deepEqual(['12:34', '90', '1:02:03', ' 0:05 '].map(parseClock), [754, 90, 3723, 5]);
    assert.deepEqual(['', 'x', '1:75', '-3', '1:2:3:4'].map(parseClock), [null, null, null, null, null]);
});
