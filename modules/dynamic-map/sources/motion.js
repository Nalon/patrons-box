// @ts-check
// Smooth live movement. Updates reach the page about every 250 ms and hero positions are sampled 4 times a second,
// so the map keeps time itself between updates (Playhead) and works out where everything is between two samples
// (Motion). The next sample comes from the server's look-ahead ($ahead), so the map shows the same moment as every
// other source. Only when the match has no newer data yet does movement run slightly late. Kept free of browser and SDK imports so `node --test` can load it.
import { fowChanges } from './map-state.js';

const TICKS = 64;              // match ticks per second
const MARGIN = 24;             // ticks kept in hand, so the sample after the moment shown has arrived
const LEARN_MS = 20_000;       // how long an uneven arrival keeps the playback delayed
const MAX_LAG = 6 * TICKS;     // never play further behind the data than this
const MAX_SPEED = 16;          // faster replays (reading a match to the end) are not animated

/** The tick to show now: it moves steadily with the match, and stays far enough behind the newest data not to run out. */
export class Playhead {
    constructor() { this.reset(); }

    reset() {
        /** @type {number | null} */ this.newest = null;
        /** @type {number | null} */ this.play = null;
        this.speed = 1;
        this.seenAt = 0;
        this.last = 0;
        /** @type {number | null} */ this.tick = null;
        /** Per update, where the match itself is. @type {Array<{ at: number, base: number }>} */
        this.shown = [];
        /** Per arrival, how far the steady playback line may be ahead. @type {Array<{ at: number, base: number }>} */
        this.limits = [];
    }

    get rate() { return this.speed * TICKS / 1000; } // ticks per ms

    /** The match is at `tick` and the data reaches `ahead`. `speed` is the playback speed of a replay. */
    arrive(tick, speed, now, ahead = tick) {
        if (tick == null || !(speed > 0 && speed <= MAX_SPEED)) { this.reset(); return; }
        if (speed !== this.speed || (this.tick != null && tick < this.tick)) this.reset();
        this.speed = speed;
        const line = { at: now, base: tick - now * this.rate };
        // Updates arrive a little late, never early: the furthest recent one is right. A match that stopped stays put.
        this.shown = tick === this.tick ? [line] : [...this.shown.filter(({ at }) => now - at < 2000), line];
        this.tick = tick;
        if (ahead === this.newest) return;
        if (this.newest != null) {
            const jumped = ahead - this.newest - (now - this.seenAt) * this.rate > MAX_LAG * speed;
            if (jumped) { this.limits = []; this.play = null; } // catching up with a match in progress
            // Just before this arrival the page only had data up to `newest`.
            else this.limits.push({ at: now, base: this.newest - now * this.rate });
        }
        this.newest = ahead;
        this.seenAt = now;
        while (this.limits.length && now - this.limits[0].at > LEARN_MS) this.limits.shift();
    }

    /** The tick to show, or Infinity when everything received should show at once. */
    at(now) {
        if (this.newest == null) return Infinity;
        const edge = this.newest - this.seenAt * this.rate;
        const base = Math.max(edge - MAX_LAG * this.speed, this.limits.reduce((low, limit) => Math.min(low, limit.base), edge));
        const target = now * this.rate + Math.min(base - MARGIN, Math.max(...this.shown.map((line) => line.base)));
        if (this.play == null || Math.abs(target - this.play) > 2 * MAX_LAG * this.speed) this.play = target;
        else {
            const step = Math.max(0, now - this.last) * this.rate;
            // Drift back to the target by running at most 10% fast or slow, which the eye does not notice.
            const error = target - this.play - step;
            this.play += step + Math.max(-0.1 * step, Math.min(0.1 * step, error));
        }
        this.last = now;
        this.play = Math.min(this.play, this.newest);
        return this.play;
    }

    /** Whether time still moves: false once everything received has been shown (end of the match, or stored). */
    get running() { return this.newest != null && (this.play ?? -Infinity) < this.newest; }
}

const JUMP = 6000 / TICKS;     // world units per tick; anything faster is a teleport or a respawn
const LONGEST = 32;            // ticks a move may take; after a longer silence the hero was standing still
const HALF_WINDOW = 16;        // ticks averaged on each side for trooper dots
const CELLS = 3;               // a dot moving more cells than this at once is another trooper in the same slot

/** @typedef {{ tick: number, x: number, y: number, z?: number | null, on: boolean }} Sample */

/** Index of the last sample at or before `tick`, or -1. */
function indexAt(samples, tick) {
    let i = samples.length - 1;
    while (i >= 0 && samples[i].tick > tick) i--;
    return i;
}

/** Interpolate z only when both endpoints have a finite value; otherwise keep a's (possibly null). */
function lerpZ(a, b, part) {
    if (Number.isFinite(a.z) && Number.isFinite(b.z)) return a.z + (b.z - a.z) * part;
    if (Number.isFinite(a.z)) return a.z;
    if (Number.isFinite(b.z)) return b.z;
    return a.z ?? b.z ?? null;
}

/** Straight line between the samples around `tick`. @param {Sample[]} samples */
export function between(samples, tick) {
    const i = indexAt(samples, tick);
    const a = samples[Math.max(i, 0)], b = samples[i + 1];
    if (i < 0 || !b || !a.on || !b.on) return a;
    if (Math.hypot(b.x - a.x, b.y - a.y) > JUMP * Math.max(1, b.tick - a.tick)) return a;
    const start = Math.max(a.tick, b.tick - LONGEST);
    const part = Math.max(0, (tick - start) / (b.tick - start));
    return {
        x: a.x + (b.x - a.x) * part,
        y: a.y + (b.y - a.y) * part,
        z: lerpZ(a, b, part),
    };
}

/**
 * Average position around `tick`. The game's trooper feed is a 256 x 256 grid (4 px a step on the map) that moves
 * one axis at a time; averaging turns those steps into an even walk. @param {Sample[]} samples
 */
export function averaged(samples, tick) {
    const i = Math.max(0, indexAt(samples, tick));
    const joined = (a, b) => a.on && b.on && Math.abs(a.x - b.x) <= CELLS && Math.abs(a.y - b.y) <= CELLS;
    let first = i, last = i;
    let half = HALF_WINDOW;
    while (first > 0 && samples[first].tick > tick - half) {
        if (!joined(samples[first - 1], samples[first])) { half = Math.min(half, Math.max(0, tick - samples[first].tick)); break; }
        first--;
    }
    while (last + 1 < samples.length && samples[last + 1].tick < tick + half) {
        if (!joined(samples[last], samples[last + 1])) { half = Math.min(half, Math.max(0, samples[last + 1].tick - tick)); break; }
        last++;
    }
    if (half < 0.5) return samples[i];
    let x = 0, y = 0, total = 0;
    for (let k = first; k <= last; k++) {
        const from = k === first ? tick - half : Math.max(tick - half, samples[k].tick);
        const to = k === last ? tick + half : Math.min(tick + half, samples[k + 1].tick);
        if (to <= from) continue;
        x += samples[k].x * (to - from); y += samples[k].y * (to - from); total += to - from;
    }
    return total ? { x: x / total, y: y / total } : samples[i];
}

/** Recent positions of everything that moves: heroes, the urn and the trooper dots. */
export class Motion {
    constructor() { this.reset(); }

    /** Start again from a map state. */
    reset(state = /** @type {any} */ (null)) {
        /** @type {{ hero: Record<string, Sample[]>, urn: Record<string, Sample[]>, fow: Record<string, Sample[]> }} */
        this.tracks = { hero: {}, urn: {}, fow: {} };
        /** Newest trooper slots: records only carry what changed. @type {Record<string, number[]>} */
        this.slots = {};
        /** Last tick of each trooper item: records are seen twice, ahead of time and at their moment. @type {Record<string, number>} */
        this.seen = {};
        this.from = state?.tick ?? -1;
        if (!state) return;
        for (const group of /** @type {const} */ (['hero', 'urn'])) {
            for (const [key, row] of Object.entries(state[group])) {
                if (row.x !== undefined) this.push(group, key, state.tick, row.x, row.y, true, row.z);
            }
        }
        for (const [key, slot] of Object.entries(state.fow)) {
            this.slots[key] = [...slot];
            this.push('fow', key, state.tick, slot[0], slot[1], !!(slot[2] & 4));
        }
    }

    push(group, key, tick, x, y, on = true, z = null) {
        const samples = this.tracks[group][key] ??= [];
        const previous = samples.at(-1);
        if (previous && previous.tick > tick) return;
        const sample = { tick, x, y, z: Number.isFinite(z) ? z : z ?? null, on };
        if (previous?.tick === tick) samples[samples.length - 1] = sample;
        else samples.push(sample);
        if (samples.length > 1000) samples.splice(0, 500); // a hidden page draws nothing and so tidies nothing
    }

    record(item, record) {
        if (item === 'positions') {
            for (const hero of record.heroes ?? []) {
                this.push('hero', hero.player, record.tick, hero.x, hero.y, true, Number.isFinite(hero.z) ? hero.z : null);
            }
        } else if (item === 'urn') {
            const position = record.data?.position;
            const last = this.tracks.urn[record.entity]?.at(-1);
            if (Array.isArray(position)) this.push('urn', record.entity, record.tick, position[0], position[1]);
            else if (record.type === 'entity_removed' && last) this.push('urn', record.entity, record.tick, last.x, last.y, false);
        } else if (item.startsWith('trooper_map_')) {
            if (record.tick <= (this.seen[item] ?? this.from)) return;
            this.seen[item] = record.tick;
            const touched = new Set();
            for (const [slot, field, value] of fowChanges(record.data)) {
                (this.slots[slot] ??= [0, 0, 0])[field] = value;
                touched.add(slot);
            }
            for (const slot of touched) {
                const [x, y, flags] = this.slots[slot];
                this.push('fow', slot, record.tick, x, y, !!(flags & 4));
            }
        }
    }

    /** `state` with everything that moves placed where it is at `tick`. */
    place(state, tick) {
        const moved = { ...state, hero: { ...state.hero }, urn: { ...state.urn }, fow: { ...state.fow } };
        for (const group of /** @type {const} */ (['hero', 'urn', 'fow'])) {
            for (const [key, samples] of Object.entries(this.tracks[group])) {
                const keep = indexAt(samples, tick - 2 * HALF_WINDOW);
                if (keep > 0) samples.splice(0, keep);
                const row = state[group][key];
                if (!row) continue;
                if (group === 'fow') {
                    if (!(row[2] & 4)) continue;
                    const { x, y } = averaged(samples, tick);
                    moved.fow[key] = [x, y, row[2]];
                } else {
                    const placed = between(samples, tick);
                    const next = { ...row, x: placed.x, y: placed.y };
                    // Carry interpolated z when available; keep the last known row.z for older samples.
                    if (placed && 'z' in placed) next.z = placed.z;
                    moved[group][key] = next;
                }
            }
        }
        return moved;
    }
}
