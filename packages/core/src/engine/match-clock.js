// The game's own match clock, pauses included: the time the in-game HUD shows.
//
// CCitadelGameRulesProxy replicates an anchor whenever the clock starts or stops:
//   m_nMatchClockUpdateTick       server tick of the anchor
//   m_flMatchClockAtLastUpdate    match clock (s) at that tick
//   m_bGamePaused                 the clock is held while paused
// clock(tick) = anchor.seconds, plus (tick - anchor.tick) / 64 while running. Before the first usable anchor
// it falls back to tick / 64 - m_flGameStartTime (the elapsed time, which keeps counting through pauses).
//
// Every anchor seen is kept, so an event detected late, a rewind or a past match converts with the anchor in
// force at its own tick. Saved with the match (meta.json "matchClock") so past matches convert the same way.
import { TICK_RATE } from '../config.js';

export class MatchClock {
    constructor({ gameStart = null, anchors = [] } = {}) {
        this.gameStart = gameStart;
        this.anchors = anchors.map(({ tick, seconds, paused }) => ({ tick, seconds, paused: !!paused }));
    }

    static from(saved) {
        return new MatchClock(saved ?? {});
    }

    toJSON() {
        return { gameStart: this.gameStart, anchors: this.anchors };
    }

    get known() {
        return !!this.gameStart || this.anchors.length > 0;
    }

    /** Record the game rules' anchor fields as of `latestTick`. Returns true when the clock changed. */
    update({ tick, seconds, paused }, latestTick = Infinity) {
        if (!Number.isInteger(tick) || tick <= 0 || tick > latestTick || !Number.isFinite(seconds)) return false;
        paused = paused === true;
        const previous = this.anchors.at(-1);
        if (previous?.tick === tick) {
            if (previous.seconds === seconds && previous.paused === paused) return false;
            Object.assign(previous, { seconds, paused });
            return true;
        }
        if (previous && tick < previous.tick) return false;
        this.anchors.push({ tick, seconds, paused });
        return true;
    }

    _anchorAt(tick) {
        return this.anchors.findLast((anchor) => anchor.tick <= tick) ?? null;
    }

    /** Match clock (s) at a server tick; null while neither the start time nor an anchor is known. */
    clockOf(tick) {
        if (tick == null || !Number.isFinite(tick)) return null;
        const anchor = this._anchorAt(tick);
        if (anchor) return anchor.seconds + (anchor.paused ? 0 : (tick - anchor.tick) / TICK_RATE);
        return this.gameStart ? tick / TICK_RATE - this.gameStart : null;
    }

    /** Whether the clock is held (paused) at this tick. */
    pausedAt(tick) {
        return !!this._anchorAt(tick)?.paused;
    }

    /**
     * The first tick whose clock is at least `seconds` (strict: greater than it), or null if no tick reaches it
     * (unknown clock, or the clock is held below it). Ticks before the first anchor use the start-time fallback.
     */
    firstTick(seconds, { strict = false } = {}) {
        if (!Number.isFinite(seconds)) return null;
        const reached = (clock) => (strict ? clock > seconds : clock >= seconds);
        const linear = (tick0, clock0) => {
            const exact = tick0 + (seconds - clock0) * TICK_RATE;
            return strict ? Math.floor(exact) + 1 : Math.ceil(exact - 1e-9);
        };
        const first = this.anchors[0];
        if (this.gameStart) {
            const tick = linear(0, -this.gameStart);
            if (!first || tick < first.tick) return tick;
        }
        for (let i = 0; i < this.anchors.length; i++) {
            const anchor = this.anchors[i];
            const end = this.anchors[i + 1]?.tick ?? Infinity;
            if (anchor.paused) {
                if (reached(anchor.seconds)) return anchor.tick;
                continue;
            }
            const tick = Math.max(anchor.tick, linear(anchor.tick, anchor.seconds));
            if (tick < end) return tick;
        }
        return null;
    }

    /** The last tick whose clock is at most `seconds`, or null when none is (or the clock is unknown). */
    lastTick(seconds) {
        const after = this.firstTick(seconds, { strict: true });
        if (after !== null) return after - 1;
        return this.known ? Infinity : null;
    }

    /**
     * The tick at which the HUD showed `seconds` (the producer typed it while the picture showed it).
     * nearTick = the tick the picture is at now: if the clock is paused there at that same second, it stays.
     * Times past a held clock extrapolate from latestTick at 64 ticks per second.
     */
    tickAt(seconds, nearTick = null, latestTick = null) {
        if (!this.known) return null;
        if (nearTick != null && this.pausedAt(nearTick) && Math.floor(this.clockOf(nearTick)) === Math.floor(seconds)) return nearTick;
        const tick = this.firstTick(seconds);
        if (tick !== null) return tick;
        const from = latestTick ?? nearTick;
        return from == null ? null : from + (seconds - this.clockOf(from)) * TICK_RATE;
    }
}
