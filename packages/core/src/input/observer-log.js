// Tails the observer's console.log (Deadlock launched with -condebug) and reports:
//  - the latest broadcast URL ("Playing Broadcast (...)" or "[HLTV Broadcast] ... stream <url>/sync")
//  - clock-sync anchors: the tick the client is playing, from "Stream State ... -> Delta Frames" lines
//  - when the client stops watching ("-> Stop")
// See docs/broadcast-stream.md, sections 4.2 and 4.2b.
import { EventEmitter } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import path from 'node:path';

const URL_RE = /(https?:\/\/[^\s)]+\/tv\/\d+_\d+)/;
const URL_LINE_RE = /Playing Broadcast \(|\[HLTV Broadcast\].*stream https?:\/\//;
// "[HLTV Broadcast] 40310. Stream State Before Delta Frames -> Delta Frames, fragment 162"
const STATE_RE = /\[HLTV Broadcast\]\s+(\d+)\.\s+Stream State (.+?) -> (.+?), fragment (-?\d+)/;
const TICK_STATES = new Set(['Full Frame', 'Before Delta Frames', 'Delta Frames']);
const TS_RE = /^(\d\d)\/(\d\d) (\d\d):(\d\d):(\d\d)/;

export function findConsoleLog() {
    const candidates = [];
    const roots = [process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', process.env.ProgramFiles || 'C:\\Program Files'];
    for (const root of roots) {
        const steam = path.join(root, 'Steam');
        candidates.push(path.join(steam, 'steamapps', 'common', 'Deadlock', 'game', 'citadel', 'console.log'));
        const vdf = path.join(steam, 'steamapps', 'libraryfolders.vdf');
        if (existsSync(vdf)) {
            for (const m of readFileSync(vdf, 'utf8').matchAll(/"path"\s+"([^"]+)"/g)) {
                candidates.push(path.join(m[1].replace(/\\\\/g, '\\'), 'steamapps', 'common', 'Deadlock', 'game', 'citadel', 'console.log'));
            }
        }
    }
    return candidates.find((p) => existsSync(p)) ?? null;
}

function lineTime(line) {
    const m = TS_RE.exec(line);
    if (!m) return Date.now();
    const now = new Date();
    const d = new Date(now.getFullYear(), Number(m[1]) - 1, Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]));
    if (d.getTime() > now.getTime() + 86400000) d.setFullYear(now.getFullYear() - 1);
    return d.getTime();
}

export class ObserverLog extends EventEmitter {
    constructor(file, { pollMs = 50, historyBytes = 4 * 1024 * 1024 } = {}) {
        super();
        this.file = file;
        this.pollMs = pollMs;
        this.historyBytes = historyBytes;
        this.pos = 0;
        this.partial = '';
        this.timer = null;
    }

    async start() {
        // Read recent history once: latest URL and anchor so a restart picks up where the observer is.
        const { size } = await stat(this.file);
        this.pos = Math.max(0, size - this.historyBytes);
        await this._read(true);
        this.timer = setInterval(() => this._read(false).catch((e) => this.emit('error', e)), this.pollMs);
    }

    stop() { clearInterval(this.timer); }

    async _read(history) {
        const { size } = await stat(this.file);
        if (size < this.pos) { this.pos = 0; this.partial = ''; } // log was truncated (game restarted)
        if (size === this.pos) return;
        const cutHistory = history && this.pos > 0;
        const fh = await open(this.file, 'r');
        try {
            const buf = Buffer.alloc(size - this.pos);
            await fh.read(buf, 0, buf.length, this.pos);
            this.pos = size;
            const text = this.partial + buf.toString('utf8');
            const lines = text.split(/\r?\n/);
            this.partial = lines.pop();
            if (cutHistory) lines.shift();
            const arrived = Date.now();
            let lastUrl = null, lastAnchor = null, lastStop = null;
            for (const line of lines) {
                if (URL_LINE_RE.test(line)) {
                    const m = URL_RE.exec(line);
                    if (m) {
                        if (history && lastUrl?.url !== m[1]) { lastAnchor = null; lastStop = null; }
                        lastUrl = { url: m[1], at: lineTime(line) };
                    }
                }
                const s = STATE_RE.exec(line);
                if (s) {
                    const [, num, from, to, fragment] = s;
                    if (to === 'Stop') { lastStop = { at: lineTime(line) }; lastAnchor = null; }
                    else if (TICK_STATES.has(to)) {
                        // Live lines: time of arrival (sub-second). History lines: their whole-second timestamp.
                        lastAnchor = { tick: Number(num), at: history ? lineTime(line) : arrived, state: to, from, fragment: Number(fragment) };
                    }
                }
                if (!history) {
                    if (lastUrl) { this.emit('url', lastUrl); lastUrl = null; }
                    if (lastStop) { this.emit('stop', lastStop); lastStop = null; }
                    if (lastAnchor) { this.emit('anchor', lastAnchor); lastAnchor = null; }
                }
            }
            if (history) {
                // "active": the client is still playing it (anchor after the URL, no Stop since).
                if (lastUrl) this.emit('url', { ...lastUrl, history: true, active: !!lastAnchor && lastAnchor.at >= lastUrl.at });
                if (lastAnchor && (!lastStop || lastAnchor.at >= lastStop.at)) this.emit('anchor', { ...lastAnchor, history: true });
            }
        } finally {
            await fh.close();
        }
    }
}

// Accepts a full URL, "matchId_key", or a URL with a trailing /sync.
export function parseBroadcastInput(input, cdnBase) {
    const s = String(input).trim().replace(/\/sync\/?$/, '').replace(/\/$/, '');
    const m = /^(https?):\/\/(.+)\/(\d+_\d+)$/.exec(s);
    if (m) return { scheme: m[1], base: m[2], id: m[3], url: s };
    if (/^\d+_\d+$/.test(s)) {
        const b = /^(https?):\/\/(.+)$/.exec(cdnBase);
        return { scheme: b[1], base: b[2], id: s, url: `${cdnBase}/${s}` };
    }
    throw new Error(`Not a broadcast URL or matchId_key: ${input}`);
}
