// @ts-check
// Plays a recording back at its own pace: reads the records in chunks ahead of the moment shown, hands them out when
// their moment comes, and keeps recent chunks so a loop restarts at once. Time runs on the match clock, so pauses in
// the match are skipped. Kept free of browser and SDK imports so `node --test` can load it.

const TICKS = 64;        // match ticks per second
const CHUNK = 20;        // match seconds read at once
const KEEP = 16;         // chunks kept, besides the ones a loop starts with
const LOOK = 1;          // match seconds handed out early, to draw movement towards the next sample
const SMALLEST = 2;      // match seconds worth a read while a match is still growing, unless playback is about to run out

/** @typedef {[item: string, record: any]} Entry */

export class Player {
    /**
     * @param {(from: number, to: number) => Promise<Entry[]>} read the records after `from` up to `to` (match clock), in match order
     * @param {() => number} end how far the recording reaches now (match clock)
     * @param {(error: any) => void} fail
     */
    constructor(read, end, fail) {
        this.read = read;
        this.end = end;
        this.fail = fail;
        /** The moment a loop returns to: its chunks are always kept. */
        this.home = 0;
        this.forget();
    }

    /** Drop everything read: the recording itself changed. */
    forget() {
        /** @type {Map<number, { to: number, entries: Entry[] }>} */
        this.chunks = new Map();
        /** @type {Set<number>} */
        this.reading = new Set();
        this.start(0, 0);
    }

    /** Continue from the map's state at `clock`, which has every record up to `tick`. */
    start(clock, tick) {
        this.clock = clock;
        this.tick = tick;
        this.loaded = clock;   // the queue holds every record after the start up to here
        /** @type {Entry[]} */
        this.queue = [];
        this.due = 0;          // first entry whose moment has not come
        this.early = 0;        // first entry not handed out early
    }

    /** Move `seconds` of match time forward, up to `stop`. `waiting`: the next records have not arrived. */
    advance(seconds, stop = Infinity) {
        this.fill(Math.max(CHUNK, seconds * 240)); // four seconds of playback at 60 frames per second
        const limit = Math.min(this.loaded, stop);
        const wanted = this.clock + seconds;
        this.clock = Math.max(this.clock, Math.min(wanted, limit));
        const early = this.take('early', this.clock + LOOK);
        const due = this.take('due', this.clock);
        this.tick = Math.max(this.tick, this.tickNow());
        if (this.due > 4000) {
            this.queue.splice(0, this.due - 1); // the entry before `due` still dates the moment
            this.early -= this.due - 1;
            this.due = 1;
        }
        return { early, due, stopped: this.clock >= stop, waiting: wanted > this.loaded && this.clock < stop };
    }

    /** @param {'due' | 'early'} key */
    take(key, clock) {
        const from = this[key];
        while (this[key] < this.queue.length && this.queue[this[key]][1].clock <= clock) this[key]++;
        return this.queue.slice(from, this[key]);
    }

    /** The match tick at the clock. The clock stands still in a pause while ticks go on, so it counts back from the next record. */
    tickNow() {
        const before = this.queue[this.due - 1]?.[1], after = this.queue[this.due]?.[1];
        const low = before?.tick ?? this.tick;
        if (after) return Math.min(after.tick, Math.max(low, after.tick - (after.clock - this.clock) * TICKS));
        return before ? low + (this.clock - before.clock) * TICKS : low;
    }

    fill(ahead) {
        while (this.loaded < this.clock + ahead) {
            const index = Math.floor(this.loaded / CHUNK);
            const chunk = this.chunks.get(index);
            if (!chunk || chunk.to <= this.loaded) { this.request(index); return; }
            for (const entry of chunk.entries) if (entry[1].clock > this.loaded) this.queue.push(entry);
            this.loaded = chunk.to;
            // Most recently used last.
            this.chunks.delete(index);
            this.chunks.set(index, chunk);
        }
    }

    request(index) {
        if (this.reading.has(index)) return;
        const chunk = this.chunks.get(index);
        const from = chunk?.to ?? index * CHUNK;
        const to = Math.min((index + 1) * CHUNK, this.end());
        const partial = to < (index + 1) * CHUNK;
        if (to <= from || partial && to - from < SMALLEST && this.loaded - this.clock > LOOK) return;
        const { chunks, reading } = this;
        reading.add(index);
        this.read(from, to).then((entries) => {
            if (chunks !== this.chunks) return; // forgotten meanwhile
            chunks.set(index, { to, entries: [...(chunk?.entries ?? []), ...entries] });
            const home = Math.floor(this.home / CHUNK), playing = Math.floor(this.clock / CHUNK);
            for (const old of chunks.keys()) {
                if (chunks.size <= KEEP) break;
                if (![home, home + 1, playing, index].includes(old)) chunks.delete(old);
            }
        }).catch((error) => { if (chunks === this.chunks) this.fail(error); }).finally(() => reading.delete(index));
    }
}

/** "12:34", "1:02:03" or "90" as seconds; null when it is no time. */
export function parseClock(text) {
    const parts = String(text).trim().split(':');
    if (parts.length > 3 || !parts.every((part) => /^\d{1,5}$/.test(part)) || parts.slice(1).some((part) => Number(part) > 59)) return null;
    return parts.reduce((total, part) => total * 60 + Number(part), 0);
}
