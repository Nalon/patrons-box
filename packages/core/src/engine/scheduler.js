// Clock sync (docs/broadcast-stream.md, section 4.2b) and release scheduling.
//
// The engine detects events as soon as it parses them; the observer's client may show that moment
// seconds later (or earlier). The scheduler holds every event and releases it when the observer's
// picture reaches its tick:
//
//   targetTick(now) = anchorTick + (now - anchorAt) * 64 * speed + offsetTicks
//
// Anchor sources:  "auto"   (observer console.log "Stream State ... -> Delta Frames" line)
//                  "manual" (producer typed the HUD clock; used when there's no auto anchor)
//                  "replay" (demo/archive playback at a chosen speed)
//                  none     (follow the newest parsed data; a live broadcast is paced, see Pacer)
// offsetTicks is the producer's nudge / manual correction on top of the anchor.
import { EventEmitter, once } from 'node:events';
import { TICK_RATE } from '../config.js';

/** Ticks after the moment shown that a page can ask for, to draw smooth movement up to it (`$ahead` in the SDK). */
export const AHEAD_TICKS = 48;

const PACE = {
    window: 30_000,               // ms one late arrival keeps the release point back
    margin: AHEAD_TICKS + 8,      // ticks kept in hand
    lag: 8 * TICK_RATE,           // never further behind the newest data than this
    skip: 3 * TICK_RATE,          // jump instead of catching up slowly from further behind
};

/**
 * Release point for a live broadcast without clock sync. The CDN delivers 3-second fragments; released as they
 * arrive, every clock and graphic would jump 3 seconds at a time. The pacer moves on at 64 ticks a second, just
 * far enough behind the newest data (about 4 to 5 seconds) not to run out.
 */
export class Pacer {
    constructor() { this.newest = null; this.seenAt = 0; this.tick = null; this.last = 0; this.limits = []; }

    at(newest, now) {
        const rate = TICK_RATE / 1000;
        if (newest !== this.newest) {
            // Just before this arrival there was only data up to the previous tick.
            if (this.newest !== null) {
                if (newest - this.newest - (now - this.seenAt) * rate > PACE.lag) this.limits = []; // catching up
                else this.limits.push({ at: now, base: this.newest - now * rate });
            }
            this.newest = newest;
            this.seenAt = now;
        }
        while (this.limits.length && now - this.limits[0].at > PACE.window) this.limits.shift();
        const edge = this.newest - this.seenAt * rate;
        const base = Math.max(edge - PACE.lag, this.limits.reduce((low, limit) => Math.min(low, limit.base), edge));
        const target = now * rate + base - PACE.margin;
        if (this.tick === null || target - this.tick > PACE.skip) this.tick = Math.max(target, this.tick ?? 0);
        else {
            const step = Math.max(0, now - this.last) * rate;
            this.tick += step + Math.max(-0.1 * step, Math.min(0.1 * step, target - this.tick - step));
        }
        this.last = now;
        this.tick = Math.min(this.tick, this.newest);
        return this.tick;
    }
}

export class ClockSync {
    constructor() {
        this.mode = 'none';
        this.anchorTick = null;
        this.anchorAt = null;
        this.speed = 1;
        this.offsetTicks = 0;
        this.autoAnchor = null;
    }

    target(now = Date.now()) {
        if (this.anchorTick === null) return Infinity;
        return this.anchorTick + ((now - this.anchorAt) / 1000) * TICK_RATE * this.speed + this.offsetTicks;
    }

    setAuto({ tick, at }) {
        this.autoAnchor = { tick, at };
        this.mode = 'auto';
        this.anchorTick = tick;
        this.anchorAt = at;
        this.speed = 1;
    }

    clearAuto() {
        this.autoAnchor = null;
        if (this.mode === 'auto') { this.mode = 'none'; this.anchorTick = null; }
    }

    setReplay(tick, speed = 1) {
        this.mode = 'replay';
        this.anchorTick = tick;
        this.anchorAt = Date.now();
        this.speed = speed;
    }

    /** Producer says "the picture shows match clock `clockSeconds` right now". */
    setManual(desiredTick) {
        const now = Date.now();
        if (this.anchorTick !== null) {
            this.offsetTicks += desiredTick - this.target(now);
        } else {
            this.mode = 'manual';
            this.anchorTick = desiredTick;
            this.anchorAt = now;
            this.speed = 1;
            this.offsetTicks = 0;
        }
    }

    nudge(seconds) { this.offsetTicks += seconds * TICK_RATE; }

    describe() {
        return { mode: this.mode, offsetSeconds: +(this.offsetTicks / TICK_RATE).toFixed(2), speed: this.speed };
    }
}

export class Scheduler extends EventEmitter {
    constructor(engine, clock, { intervalMs = 100, events = engine, pace = false } = {}) {
        super();
        this.engine = engine;
        this.clock = clock;
        /** Paces a live broadcast while there is no clock sync. */
        this.pacer = pace ? new Pacer() : null;
        this.queue = [];
        this.released = [];   // every released event, in release order (consumers can rebuild from it)
        this.releasedTick = null;
        events.on('event', (e) => this.queue.push(e));
        this.timer = setInterval(() => this.flush(), intervalMs);
    }

    /** Tick the overlay is showing: the synced target, never beyond what has been parsed. */
    displayTick(now = Date.now()) {
        const latest = this.engine.tick;
        if (!latest) return null;
        const paced = this.pacer?.at(latest, now);
        if (paced != null && this.clock.anchorTick === null) return paced;
        return Math.min(this.clock.target(now), latest);
    }

    /** Item records parsed but not shown yet, up to AHEAD_TICKS after the moment shown. */
    upcoming() {
        const display = this.displayTick();
        if (display === null) return null;
        const tick = Math.min(display + AHEAD_TICKS, this.engine.tick);
        return { tick, records: this.queue.filter((e) => e.item && e.tick <= tick).map(({ item, record }) => ({ item, record })) };
    }

    flush(now = Date.now()) {
        const display = this.displayTick(now);
        if (display === null) return;
        if (this.releasedTick !== null && display < this.releasedTick) this._rewind(display);
        if (this.queue.length) {
            this.queue.sort((a, b) => a.tick - b.tick);
            let n = 0;
            while (n < this.queue.length && this.queue[n].tick <= display) n++;
            for (const e of this.queue.splice(0, n)) { this.released.push(e); this.emit('release', e); }
        }
        this.releasedTick = display;
        this.emit('advance', display);
    }

    /**
     * The release point moved backward (producer synced to an earlier clock, or the observer's client
     * re-locked earlier). Events after the new point go back in the queue, and consumers rebuild from
     * the events still released. Manual events (corrections, resets) stay where they were.
     */
    _rewind(display) {
        const keep = [], back = [];
        for (const e of this.released) (e.manual || e.tick <= display ? keep : back).push(e);
        this.released = keep;
        this.releasedTick = display;
        for (const e of back) this.queue.push(e); // not push(...back): it can hold more events than a call takes arguments
        this.emit('rewind', { to: display, returned: back.length, released: keep });
    }

    /** Resolves when everything parsed has been shown: a replay is read much faster than it plays. */
    async playedOut() {
        while (!this.stopped) {
            const display = this.displayTick();
            if (display === null || display >= this.engine.tick) return;
            await once(this, 'advance');
        }
    }

    /** Match is over (or being closed): release everything still held, so final tallies are complete. */
    releaseAll() {
        this.pacer = null; // nothing more arrives
        this.queue.sort((a, b) => a.tick - b.tick);
        for (const e of this.queue.splice(0)) { this.released.push(e); this.emit('release', e); }
        this.releasedTick = this.engine.tick;
        this.emit('advance', this.releasedTick);
    }

    /** Producer action applied now and kept across rewinds (e.g. a tally correction or reset). */
    manual(type, data = {}, persist = () => {}) {
        const tick = this.displayTick() ?? this.engine.tick;
        const e = { type, tick, clock: this.engine.clockOf(tick), manual: true, at: Date.now(), ...data };
        persist(e);
        this.released.push(e);
        this.emit('release', e);
        return e;
    }

    status() {
        const tick = this.displayTick();
        return {
            ...this.clock.describe(),
            displayTick: tick,
            displayClock: tick === null ? null : this.engine.clockOf(tick),
            paused: tick !== null && this.engine.matchClock.pausedAt(tick), // the game is paused at the shown moment
            latestTick: this.engine.tick,
            leadSeconds: tick === null ? null : +((this.engine.tick - tick) / TICK_RATE).toFixed(2),
            queued: this.queue.length,
        };
    }

    stop() { this.stopped = true; clearInterval(this.timer); }
}
