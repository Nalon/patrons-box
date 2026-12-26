// Reads Valve's live broadcast (docs/broadcast-stream.md, section 4.1) and archives every fragment as it arrives.
//  - Waits patiently while the CDN says "Broadcast has not started yet".
//  - Resumes from the archive after a restart (re-parses cached fragments, then continues live).
//  - Backfill (default on): starts from the oldest fragment still on the CDN (~6.5 min window), so a late
//    start still gets up to 6.5 minutes of earlier play. Expired fragments are skipped, not the whole backfill.
//  - Never gives up on a live broadcast: every request has a deadline, and while the CDN fails, stalls or lacks a
//    fragment, it reports 'waiting', keeps asking, and skips the fragment once the CDN has moved past it.
//  - Detects the end of the match (no new fragments, rising rcvage) and finishes the stream.
//  - Offline mode replays an archive with no network access, going on at the next keyframe after a gap.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { BroadcastAgent, BroadcastFragmentType, BroadcastGateway, Logger } from 'deadem';

// Backfill starts this many fragments (3 s each) after the oldest one on the CDN, which is about to expire.
const BACKFILL_MARGIN = 3;
// Fragments this close to the live one are nowhere near expiring, so a skip among them needs no margin.
const NEAR_LIVE = 20;
// A whole request, body included. Node's own limit is about 5 minutes, most of what the CDN keeps.
const REQUEST_TIMEOUT_MS = 10_000;
const POLL_MS = 1000;
// Fragments come every 3 s. Without a new one for this long, the CDN has stalled.
const STALL_MS = 10_000;
// The match is over when nothing new came for this long and the CDN's own newest data is this old.
const ENDED_MS = 45_000;
const ENDED_RCVAGE_S = 30;
// How often an unchanged 'waiting' status is repeated.
const WAITING_REPEAT_MS = 10_000;

const T = BroadcastFragmentType;

class HttpError extends Error {
    constructor(status, message) { super(message); this.status = status; }
}

/** Fragment numbers of one type in an archive folder, in order. */
function archived(dir, type) {
    const suffix = `_${type.endpoint}.bin`;
    return readdirSync(dir).filter((f) => f.endsWith(suffix)).map((f) => Number(f.slice(0, -suffix.length))).sort((a, b) => a - b);
}

/**
 * The gaps a replay of an archive folder meets: `from` is the first missing fragment, `to` the one it goes on at, or
 * null when no keyframe follows, so the rest can't be read.
 * @returns {{ from: number, to: number | null }[]}
 */
export function archiveGaps(dir) {
    const fulls = archived(dir, T.FULL);
    const deltas = new Set(archived(dir, T.DELTA));
    const last = Math.max(...deltas);
    const gaps = [];
    for (let n = fulls[0]; n !== null && n <= last;) {
        if (deltas.has(n)) { n += 1; continue; }
        const to = fulls.find((full) => full > n) ?? null;
        gaps.push({ from: n, to });
        n = to;
    }
    return gaps;
}

/** Writes a file in one step, so a crash or a full disk never leaves a partial one under its final name. */
async function writeAtomic(file, data) {
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
        await writeFile(temp, data, { flush: true });
        await rename(temp, file);
    } catch (e) {
        await rm(temp, { force: true });
        throw e;
    }
}

export class ArchivingGateway extends BroadcastGateway {
    /** @param {{ scheme: string, base: string, dir: string, offline?: boolean, timeoutMs?: number }} options */
    constructor({ scheme, base, dir, offline = false, timeoutMs = REQUEST_TIMEOUT_MS }) {
        super(base);
        this.scheme = scheme;
        this.base = base;
        this.dir = dir;
        this.offline = offline;
        this.timeoutMs = timeoutMs;
        this.closing = new AbortController();
        mkdirSync(dir, { recursive: true });
    }

    /** Gives up on every request still under way. A fragment that already arrived is still written. */
    close() { this.closing.abort(); }

    file(type, n) { return path.join(this.dir, `${n}_${type.endpoint}.bin`); }

    cached(type) { return archived(this.dir, type); }

    /** The first archived full fragment after `n`: where a replay can pick up again after a gap. */
    nextKeyframe(n) { return this.cached(T.FULL).find((full) => full > n) ?? null; }

    /** Requests `<match>/<route>` and reads the reply with `read`, all within the deadline. */
    async request(match, route, read, method = 'GET') {
        try {
            const res = await fetch(`${this.scheme}://${this.base}/${match}/${route}`, { method, signal: AbortSignal.any([AbortSignal.timeout(this.timeoutMs), this.closing.signal]) });
            return await read(res);
        } catch (e) {
            if (e.name === 'TimeoutError') throw new Error(`no answer from the CDN within ${this.timeoutMs / 1000} s for ${route}`, { cause: e });
            throw e;
        }
    }

    async getFragment(match, type, n) {
        const f = this.file(type, n);
        if (existsSync(f)) return new Uint8Array(readFileSync(f));
        const route = `${n}/${type.endpoint}`;
        if (this.offline) throw new HttpError(404, `not in archive: ${route}`);
        const buf = await this.request(match, route, async (res) => {
            if (!res.ok) throw new HttpError(res.status, `HTTP ${res.status} for ${route}`);
            return new Uint8Array(await res.arrayBuffer());
        });
        await writeAtomic(f, buf);
        return buf;
    }

    /** Whether the CDN has a fragment, archived or not. A server error says nothing either way, so it throws. */
    async exists(match, type, n) {
        const route = `${n}/${type.endpoint}`;
        return this.request(match, route, (res) => {
            if (res.status >= 500) throw new HttpError(res.status, `HTTP ${res.status} for ${route}`);
            return res.ok;
        }, 'HEAD');
    }

    async getSync(match) {
        if (this.offline) {
            const deltas = this.cached(T.DELTA), starts = this.cached(T.START);
            return { fragment: deltas.at(-1) ?? 0, signup_fragment: starts[0] ?? 0, rcvage: 0, offline: true };
        }
        const sync = await this.request(match, 'sync', async (res) => {
            if (res.ok) return res.json();
            let msg = `HTTP ${res.status}`;
            try { msg = (await res.json()).message ?? msg; } catch { /* not JSON */ }
            throw new HttpError(res.status, msg);
        });
        writeFileSync(path.join(this.dir, 'last_sync.json'), JSON.stringify(sync));
        return sync;
    }
}

export class LiveBroadcastAgent extends BroadcastAgent {
    /**
     * @param {ArchivingGateway} gateway
     * @param {string} id  matchId_key
     * @param {{ backfill?: boolean, onStatus?: (s: object) => void, pollMs?: number }} options
     */
    constructor(gateway, id, { backfill = false, onStatus = () => {}, pollMs = POLL_MS } = {}) {
        super(gateway, id, Logger.NOOP);
        this.backfill = backfill;
        this.onStatus = onStatus;
        this.pollMs = pollMs;
        this.stopRequested = false;
        this._stopping = new AbortController();
        /** Resolves once the agent has ended and writes nothing to the archive anymore. */
        this.done = Promise.resolve();
        this._reported = { state: null, reason: null, at: 0 };
    }

    status(state, extra = {}) {
        if (this.stopRequested) return;
        this._reported = { state, reason: extra.reason ?? null, at: Date.now() };
        this.onStatus({ state, id: this._match, ...extra });
    }

    /** Reports 'waiting' when it starts, when the reason changes, and now and then while it lasts. */
    _waiting(reason, extra) {
        const last = this._reported;
        if (last.state === 'waiting' && last.reason === reason && Date.now() - last.at < WAITING_REPEAT_MS) return;
        this.status('waiting', { reason, ...extra });
    }

    stop() {
        this.stopRequested = true;
        this._stopping.abort();
        this._gateway.close();
        if (!this._finished && this._started) super.stop();
        this._pause.resolve(); // a paused parser won't ask for more
    }

    /** Waits, but no longer than until `stop()`. */
    _wait(ms) { return delay(ms, undefined, { signal: this._stopping.signal }).catch(() => {}); }

    /** Repeats a step until it succeeds; null once stopped. An archive won't change, so there an error is final. */
    async _persist(step) {
        for (let attempt = 0; !this.stopRequested; attempt++) {
            try {
                return await step();
            } catch (e) {
                if (this._gateway.offline) throw e;
                this._waiting(e.message, { attempt });
                await this._wait(Math.min(10, 2 + attempt * 0.5) * this.pollMs);
            }
        }
        return null;
    }

    async _chooseStart(sync) {
        const g = this._gateway;
        const fulls = g.cached(T.FULL);
        if (fulls.length) return { fragment: fulls[0], reason: 'resume from archive' };
        if (g.offline) throw new Error('archive has no full fragment');
        if (this.backfill) {
            const oldest = await this._oldest(0, sync.fragment);
            // If the CDN has started deleting (oldest is past the broadcast's first fragments), start a few
            // fragments in: the oldest one is about to go. Otherwise start at the very beginning.
            const trimmed = oldest > (sync.signup_fragment ?? 0) + 1;
            const fragment = Math.min(sync.fragment, Math.max(1, trimmed ? oldest + BACKFILL_MARGIN : oldest));
            return { fragment, reason: `backfill: from fragment ${fragment} (oldest on the CDN ${oldest}, live ${sync.fragment})` };
        }
        return { fragment: Math.max(1, sync.fragment - 4), reason: 'live edge' };
    }

    /** Oldest delta fragment still on the CDN in (lo, hi]; hi must exist. Binary search. */
    async _oldest(lo, hi) {
        while (hi - lo > 1) {
            const mid = (lo + hi) >> 1;
            if (await this._gateway.exists(this._match, T.DELTA, mid)) hi = mid; else lo = mid;
        }
        return hi;
    }

    async _send2(buf) {
        await this._pause.promise;
        if (!this._finished) this._send(buf);
    }

    start() {
        if (this._started) throw new Error('already started');
        this._started = true;
        this.done = this._run().catch((e) => {
            this.status('error', { reason: e.message });
            if (!this._finished) super.stop();
        });
    }

    /** Where to go on after `current`, which is gone: the first later fragment with a keyframe, archived or on the CDN. */
    async _nextAvailable(current, sync) {
        const oldest = await this._oldest(current, sync.fragment);
        const margin = sync.fragment - oldest > NEAR_LIVE ? BACKFILL_MARGIN : 0;
        return Math.min(sync.fragment, oldest + margin, this._gateway.nextKeyframe(current) ?? Infinity);
    }

    async _run() {
        const g = this._gateway;
        const begin = await this._persist(async () => {
            const sync = await g.getSync(this._match);
            const start = await this._chooseStart(sync);
            return { sync, start, data: await g.getFragment(this._match, T.START, sync.signup_fragment) };
        });
        if (!begin) return;
        const { start } = begin;
        let { sync } = begin;
        this.status('connecting', { fragment: start.fragment, reason: start.reason, liveFragment: sync.fragment });
        await this._send2(begin.data);

        let current = start.fragment;
        let needsKeyframe = true; // deltas only make sense after a full fragment: at the start, and after a gap
        let failures = 0;
        let lastNewAt = Date.now();
        while (!this.stopRequested) {
            let error = null;
            if (needsKeyframe || current <= sync.fragment) {
                let data;
                const type = needsKeyframe ? T.FULL : T.DELTA;
                try { data = await g.getFragment(this._match, type, current); } catch (e) { error = e; }
                if (data) {
                    failures = 0;
                    await this._send2(data);
                    lastNewAt = Date.now(); // after sending, which waits while the parser is paused
                    if (type === T.FULL) { needsKeyframe = false; continue; }
                    current += 1;
                    if (this._reported.state !== 'streaming' || Date.now() - this._reported.at > 3000) {
                        this.status('streaming', { fragment: current - 1, liveFragment: sync.fragment, rtdelay: sync.rtdelay });
                    }
                    continue;
                }
                failures += 1;
            }
            if (g.offline) {
                if (!error) break; // archive exhausted
                if (error.status !== 404) throw error; // there, but unreadable
                const to = g.nextKeyframe(current);
                this.status('gap', { from: current, to, reason: 'fragments missing from the archive' });
                if (to === null) break; // the rest can't be read without a keyframe
                current = to;
                needsKeyframe = true;
                continue;
            }

            // Caught up, or the fragment can't be had right now. The CDN's newest state tells which, and what to do.
            if (!error) await this._wait(this.pollMs);
            try {
                sync = await g.getSync(this._match);
                const position = { fragment: current, liveFragment: sync.fragment };
                const stale = Date.now() - lastNewAt;
                const over = stale > ENDED_MS && sync.rcvage > ENDED_RCVAGE_S;
                const missing = error?.status === 404;
                const caughtUp = current > sync.fragment;
                // The newest fragments may still be on their way, unless the match is over.
                if (missing && current < sync.fragment - (over ? 0 : 2)) {
                    const to = await this._nextAvailable(current, sync);
                    this.status('gap', { from: current, to, reason: 'fragments expired on the CDN' });
                    current = to;
                    needsKeyframe = true;
                    failures = 0;
                    continue;
                }
                if (over && (caughtUp || missing)) { this.status('ended', { fragment: current - 1, rcvage: sync.rcvage }); break; }
                // A fragment can be announced just before it can be read, so one 404 is not a stall yet.
                if (error && !(missing && failures === 1)) this._waiting(error.message, position);
                else if (caughtUp && stale > STALL_MS) this._waiting('no new fragments on the CDN', position);
            } catch (e) {
                this._waiting(e.message, { fragment: current });
            }
            if (error) await this._wait(this.pollMs);
        }
        if (!this._finished) { this._send(null); this._finished = true; }
    }
}
