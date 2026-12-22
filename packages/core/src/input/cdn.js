// Reads Valve's live broadcast (docs/broadcast-stream.md, section 4.1) and archives every fragment as it arrives.
//  - Waits patiently while the CDN says "Broadcast has not started yet".
//  - Resumes from the archive after a restart (re-parses cached fragments, then continues live).
//  - Backfill (default on): starts from the oldest fragment still on the CDN (~6.5 min window), so a late
//    start still gets up to 6.5 minutes of earlier play. Expired fragments are skipped, not the whole backfill.
//  - Detects the end of the match (no new fragments, rising rcvage) and finishes the stream.
//  - Offline mode replays an archive with no network access.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { BroadcastAgent, BroadcastFragmentType, BroadcastGateway, Logger } from 'deadem';

// Backfill starts this many fragments (3 s each) after the oldest one on the CDN, which is about to expire.
const BACKFILL_MARGIN = 3;

const T = BroadcastFragmentType;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

class HttpError extends Error {
    constructor(status, message) { super(message); this.status = status; }
}

export class ArchivingGateway extends BroadcastGateway {
    constructor({ scheme, base, dir, offline = false }) {
        super(base);
        this.scheme = scheme;
        this.base = base;
        this.dir = dir;
        this.offline = offline;
        mkdirSync(dir, { recursive: true });
    }

    file(type, n) { return path.join(this.dir, `${n}_${type.endpoint}.bin`); }

    cached(type) {
        const suffix = `_${type.endpoint}.bin`;
        return readdirSync(this.dir).filter((f) => f.endsWith(suffix)).map((f) => Number(f.slice(0, -suffix.length))).sort((a, b) => a - b);
    }

    async getFragment(match, type, n) {
        const f = this.file(type, n);
        if (existsSync(f)) return new Uint8Array(readFileSync(f));
        if (this.offline) throw new HttpError(404, `not in archive: ${n}/${type.endpoint}`);
        const res = await fetch(`${this.scheme}://${this.base}/${match}/${n}/${type.endpoint}`);
        if (!res.ok) throw new HttpError(res.status, `HTTP ${res.status} for ${n}/${type.endpoint}`);
        const buf = new Uint8Array(await res.arrayBuffer());
        writeFileSync(f, buf);
        return buf;
    }

    async exists(match, type, n) {
        if (existsSync(this.file(type, n))) return true;
        const res = await fetch(`${this.scheme}://${this.base}/${match}/${n}/${type.endpoint}`, { method: 'HEAD' });
        return res.ok;
    }

    async getSync(match) {
        if (this.offline) {
            const deltas = this.cached(T.DELTA), starts = this.cached(T.START);
            return { fragment: deltas.at(-1) ?? 0, signup_fragment: starts[0] ?? 0, rcvage: 0, offline: true };
        }
        const res = await fetch(`${this.scheme}://${this.base}/${match}/sync`);
        if (!res.ok) {
            let msg = `HTTP ${res.status}`;
            try { msg = (await res.json()).message ?? msg; } catch { /* not JSON */ }
            throw new HttpError(res.status, msg);
        }
        const sync = await res.json();
        writeFileSync(path.join(this.dir, 'last_sync.json'), JSON.stringify(sync));
        return sync;
    }
}

export class LiveBroadcastAgent extends BroadcastAgent {
    /**
     * @param {ArchivingGateway} gateway
     * @param {string} id  matchId_key
     * @param {{ backfill?: boolean, onStatus?: (s: object) => void }} options
     */
    constructor(gateway, id, { backfill = false, onStatus = () => {} } = {}) {
        super(gateway, id, Logger.NOOP);
        this.backfill = backfill;
        this.onStatus = onStatus;
        this.stopRequested = false;
    }

    status(state, extra = {}) { this.onStatus({ state, id: this._match, ...extra }); }

    stop() {
        this.stopRequested = true;
        if (!this._finished && this._started) super.stop();
    }

    async _syncUntilLive() {
        for (let attempt = 0; !this.stopRequested; attempt++) {
            try {
                return await this._gateway.getSync(this._match);
            } catch (e) {
                this.status('waiting', { reason: e.message, attempt });
                await wait(Math.min(10000, 2000 + attempt * 500));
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
        this._run().catch((e) => {
            this.status('error', { reason: e.message });
            if (!this._finished) super.stop();
        });
    }

    async _run() {
        const g = this._gateway;
        let sync = await this._syncUntilLive();
        if (!sync) return;
        const start = await this._chooseStart(sync);
        this.status('connecting', { fragment: start.fragment, reason: start.reason, liveFragment: sync.fragment });

        await this._send2(await this._getFragment(T.START, sync.signup_fragment));
        let current = start.fragment;
        await this._send2(await this._getFragment(T.FULL, current));

        let lastNewAt = Date.now();
        let lastStatusAt = 0;
        while (!this.stopRequested) {
            if (current > sync.fragment) {
                if (g.offline) break; // archive exhausted
                await wait(1000);
                try { sync = await g.getSync(this._match); } catch (e) { this.status('waiting', { reason: e.message }); continue; }
                const stale = Date.now() - lastNewAt;
                if (stale > 45000 && sync.rcvage > 30) { this.status('ended', { fragment: current - 1, rcvage: sync.rcvage }); break; }
                continue;
            }
            let delta;
            try {
                delta = await g.getFragment(this._match, T.DELTA, current);
            } catch (e) {
                if (e.status === 404 && current < sync.fragment - 2 && !g.offline) {
                    // Fragment has aged out of the CDN window (e.g. while catching up from a backfill): skip
                    // only what is gone, to the oldest fragment still there (plus a margin), with a new keyframe.
                    try { sync = await g.getSync(this._match); } catch { /* keep the last sync */ }
                    const oldest = await this._oldest(current, sync.fragment);
                    const jump = Math.min(sync.fragment, Math.max(current + 1, oldest + BACKFILL_MARGIN));
                    this.status('gap', { from: current, to: jump, reason: 'fragments expired on the CDN' });
                    current = jump;
                    await this._send2(await this._getFragment(T.FULL, current));
                    continue;
                }
                if (g.offline) break;
                await wait(1000);
                continue;
            }
            lastNewAt = Date.now();
            await this._send2(delta);
            current += 1;
            if (Date.now() - lastStatusAt > 3000) {
                lastStatusAt = Date.now();
                this.status('streaming', { fragment: current - 1, liveFragment: sync.fragment, rtdelay: sync.rtdelay });
            }
        }
        if (!this._finished) { this._send(null); this._finished = true; }
    }
}
