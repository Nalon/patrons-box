// Finished matches: fetch Valve's replay (.dem) by match ID, and open .dem files (plain or compressed).
//
// A replay lives at http://replay<cluster>.valve.net/1422450/<matchId>_<replaySalt>.dem.bz2. The salt is
// secret; the community Deadlock API (api.deadlock-api.com) looks it up by match ID (from its database, or
// from Steam: rate limited to a few requests an hour). The file is kept compressed in <data>/_replays/ and
// unpacked while it is parsed. Despite the .bz2 name, newer replays are zstd (Node unpacks those itself);
// bzip2 needs the bzip2 program (it comes with Git for Windows). If the API has no salt for a match,
// download the replay in the game client and load that .dem file instead.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createReadStream, createWriteStream, existsSync, mkdirSync, openSync, readSync, closeSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { pipeline as pipe, Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createZstdDecompress } from 'node:zlib';

const SALTS_URL = (id) => `https://api.deadlock-api.com/v1/matches/${id}/salts`;

/** Where a match's downloaded replay is kept. */
export const replayFile = (dataDir, matchId) => path.join(dataDir, '_replays', `${matchId}.dem.compressed`);

const failed = (status, message, cause) => Object.assign(new Error(message, { cause }), { status });
/** The HTTP status this app reports for one the lookup or Valve answered. */
const failureStatus = (status) => (status === 429 ? 429 : status === 404 || status === 410 ? 404 : 502);

/** Downloads in progress, by file: two callers that want the same replay share one, so they never write the same `.part`. */
const downloads = new Map();

/**
 * Make sure the replay of a finished match is on disk; returns its path. Downloads it if needed.
 * onProgress({ stage: 'lookup' | 'download' | 'ready', received, total }).
 * Errors carry the HTTP `status` that describes them: 400 (not a match ID), 404 (no replay, or no longer available),
 * 429 (lookups are rate limited) or 502 (the lookup or the download failed).
 */
export async function fetchReplay(dataDir, matchId, onProgress = () => {}) {
    if (!/^\d{1,12}$/.test(String(matchId))) throw failed(400, 'match ID must be a number, e.g. 151783842');
    const file = replayFile(dataDir, matchId);
    if (existsSync(file)) { onProgress({ stage: 'ready', received: statSync(file).size, total: statSync(file).size }); return file; }
    const key = path.resolve(file);
    let download = downloads.get(key);
    if (download) {
        if (download.progress) onProgress(download.progress);
        download.listeners.add(onProgress);
    } else {
        download = { listeners: new Set([onProgress]), progress: null };
        downloads.set(key, download);
        const report = (progress) => {
            download.progress = progress;
            for (const listener of download.listeners) listener(progress);
        };
        download.done = downloadReplay(file, matchId, report).finally(() => downloads.delete(key));
    }
    return download.done;
}

async function downloadReplay(file, matchId, onProgress) {
    mkdirSync(path.dirname(file), { recursive: true });

    onProgress({ stage: 'lookup' });
    let r;
    try { r = await fetch(SALTS_URL(matchId), { signal: AbortSignal.timeout(60_000) }); } catch (e) { throw failed(502, `could not reach the Deadlock API to find the replay (${e.message})`, e); }
    if (r.status === 429) throw failed(429, 'the Deadlock API is rate limiting replay lookups right now (Steam allows only a few an hour): try again later, or download the replay in the game client and load the .dem file');
    if (!r.ok) throw failed(failureStatus(r.status), `no replay found for match ${matchId} (Deadlock API: HTTP ${r.status}). Download it in the game client and load the .dem file instead`);
    let salts;
    try { salts = await r.json(); } catch (e) { throw failed(502, `the Deadlock API sent an answer that can't be read (${e.message})`, e); }
    const url = salts.demo_url ?? (salts.cluster_id && salts.replay_salt ? `http://replay${salts.cluster_id}.valve.net/1422450/${matchId}_${salts.replay_salt}.dem.bz2` : null);
    if (!url) throw failed(404, `the Deadlock API knows match ${matchId} but not its replay address: download it in the game client and load the .dem file instead`);

    let res;
    try { res = await fetch(url, { signal: AbortSignal.timeout(15 * 60_000) }); } catch (e) { throw failed(502, `could not reach Valve's replay server (${e.message})`, e); }
    if (!res.ok) throw failed(failureStatus(res.status), `Valve's replay server answered HTTP ${res.status} (replays expire after a while): download it in the game client instead`);
    const total = Number(res.headers.get('content-length')) || null;
    let received = 0, last = 0;
    const part = `${file}.part`;
    const counter = new TransformCounter((n) => {
        received += n;
        if (Date.now() - last > 250) { last = Date.now(); onProgress({ stage: 'download', received, total }); }
    });
    try {
        await pipeline(Readable.fromWeb(res.body), counter, createWriteStream(part));
    } catch (e) {
        rmSync(part, { force: true });
        throw failed(502, `replay download failed (${e.message})`, e);
    }
    renameSync(part, file);
    onProgress({ stage: 'ready', received, total: received });
    return file;
}

class TransformCounter extends Transform {
    constructor(onBytes) { super(); this.onBytes = onBytes; }
    _transform(chunk, _enc, cb) { this.onBytes(chunk.length); cb(null, chunk); }
}

/** Identify the replay container before starting a parser. */
export function demoFormat(file) {
    const head = Buffer.alloc(8);
    const fd = openSync(file, 'r');
    try { readSync(fd, head, 0, 8, 0); } finally { closeSync(fd); }
    if (head.toString('latin1', 0, 6) === 'PBDEMS') return 'demo';
    if (head.readUInt32BE(0) === 0x28b52ffd) return 'zstd';
    if (head.toString('latin1', 0, 3) === 'BZh') return 'bzip2';
    throw new Error('not a Deadlock replay (.dem) file');
}

/**
 * Stream a plain, Zstandard or bzip2 replay as .dem data. Destroying the stream stops reading early.
 * Its `released` promise resolves once nothing has the file open anymore, so it can be deleted on Windows too.
 */
export function openDemo(file) {
    const format = demoFormat(file);
    if (format !== 'bzip2') {
        const source = createReadStream(file);
        const released = new Promise((resolve) => { source.once('close', resolve); });
        const demo = format === 'zstd' ? pipe(source, createZstdDecompress(), () => {}) : source;
        return Object.assign(demo, { released });
    }
    const p = spawn('bzip2', ['-dc', file], { stdio: ['ignore', 'pipe', 'pipe'] });
    p.on('error', () => p.stdout.destroy(new Error('this replay is bzip2-compressed and the bzip2 program was not found: unpack it (e.g. with 7-Zip) and load the .dem file')));
    p.stdout.once('close', () => p.kill());
    return Object.assign(p.stdout, { released: once(p, 'exit').then(() => {}, () => {}) }); // rejects when bzip2 can't be started
}

/** Match ID from a replay file name: 151783842.dem, 151783842.dem.compressed, 151783842_1818160680.dem.bz2 ... */
export const demoId = (file) => path.basename(file).replace(/(_\d+)?\.dem(\.\w+)?$/i, '');
