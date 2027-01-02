// HTTP server: overlay + producer control page + live updates over a WebSocket (minimal built-in
// implementation, no extra dependency; works in the OBS Browser Source). WebSockets, unlike
// Server-Sent Events, don't use up the browser's 6 connections per server, so many open
// overlays/tabs don't make new pages queue. Messages are JSON {type, data}. Routes:
//   GET  /m/<module>/<source>                                       OBS Browser Source
//   GET  /broadcast                                                OBS Browser Source showing whichever overlay the producer
//                                                                  picks on the control page (settings.broadcast), switching live
//   GET  /control, /studio, /matches, /modules, /analytics         producer SPA shell (requires public/app/index.html)
//   GET  /app/*                                                    built SPA assets (Vite output under public/app/)
//   WS   /ws?role=overlay|control                                  live updates (overlays can be pinned to a past match)
//   GET  /events?role=overlay|control                              same as Server-Sent Events (legacy; not used by the pages)
//   GET  /hero/<heroId>.png                                        hero minimap icon (cached locally, see packages/core/src/storage/hero-icons.js)
//   GET  /item/<itemId>                                            item / ability icon (cached locally, see packages/core/src/storage/item-icons.js)
//   GET  /api/state, /api/events.jsonl                             live match
//   GET  /api/matches                                              match history (newest first; ?tag/tags/series/opponent/player; coverage on partial broadcasts)
//   GET  /api/matches/import-queue                                 finished-match / import-batch queue (+ projected replace-with-replay jobs)
//   GET  /api/matches/purge-preview?days=N                       what auto-purge would delete now -> {days, count, folders, skippedCount}
//   GET  /api/matches/search-index                                 roster names + hero IDs per stored match (producer search)
//   POST /api/matches/import-batch {matches, mode?, player?}       enqueue many finished match IDs (default mode: final)
//   POST /api/players/resolve {query}                              From player: name / id / SteamID64 / profile URL
//   POST /api/players/match-preview {accountId}                    From player: recent matches + replay status
//   GET  /avatar/steam/<accountId>                                 cached Steam avatar (CSP-safe, same-origin)
//   POST /api/import-remove {items: [{batchId, matchId}]} | {all}  take waiting imports off the queue
//   GET  /api/matches/<id>, /api/matches/<id>/events.jsonl
//   DELETE /api/matches/<id>                                       delete a stored match -> {ok, deleted, deletedCachedReplay}
//   POST /api/matches/<id>/annotations                             update tags / series / opponent / notes
//   POST /api/matches/<id>/reextract                               re-extract a stored match from its recording
//   POST /api/matches/<id>/replace-with-replay                     replace a recorded broadcast with Valve's full replay
//   POST /api/cache/refresh {folder?}                              invalidate analytics memory + on-disk summary caches
//   POST /api/overlay {match: <id>|null}                           pin the overlay to a past match / back to live
//   POST /api/connect {url|input, cdn?, matchId?, backfill?}     manual CDN stream -> {ok, session: {id, kind, url, matchId}}
//   POST /api/replay-upload                                        local replay: octet-stream (?name=&mode=) or multipart/form-data
//                                                                  (file|replay part, mode field) -> {ok, match: {id, folder, filename, mode, size}}
//   POST /api/sync {clock:"7:01"}  /api/nudge {seconds}
//   POST /api/observer-path {path}                                 console.log, deadlock.exe or the Deadlock folder; empty: Steam's usual folders
//   POST /api/observer-browse                                      Windows file dialog -> {path|null}
//        /api/settings {...}                                       broadcast / broadcastSources / broadcastBlank / sourcePositions / autoPurge
// Module CSV and other exports: GET /api/modules/<id>/export/<name>
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { createZstdDecompress } from 'node:zlib';
import { annotationsFromMeta, eventLogFile, filterStoredMatches, stringify } from '@patrons-box/core';
import { daysParam, purgePreview } from './auto-purge.js';
import { deleteMatch } from './match-deletion.js';
import { routeModules } from './modules/browser.js';
import { invalidateCaches } from './modules/cache.js';
import { matchSearchIndex } from './modules/library.js';
import {
    assertSafeMatchId,
    libraryFilterFromSearch,
    updateAnnotationsPayload,
} from './modules/library-api.js';
import { moduleManagement, routeManagement } from './modules/management-http.js';
import { reextractMatch } from './modules/reextract.js';
import {
    playerErrorResponse, playerFromBody, previewPlayerMatches, resolvePlayerQuery, steamAvatarBytes,
} from './player-import.js';
import { replaceWithReplay } from './replace-with-replay.js';
import { closeAfterReply, receiveReplay } from './replay-upload.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const DATA_REFERENCE = fileURLToPath(new URL('../../../docs/data-reference.json.zst', import.meta.url));
const TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.ico': 'image/x-icon',
    '.json': 'application/json; charset=utf-8',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.map': 'application/json; charset=utf-8',
};
const fromApp = (req) => !req.headers.origin || req.headers.origin === `http://${req.headers.host}`;
const attachment = (filename) => `attachment; filename*=UTF-8''${encodeURIComponent(filename).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16)}`)}`;

const STATIC_CSP = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data: https://cdn.deadlock.wiki",
    "font-src 'self'",
    "connect-src 'self' ws: wss:",
    "frame-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
].join('; ');

/** Producer SPA shell routes (query strings are preserved by the browser; pathname only here). */
export function isSpaPath(pathname) {
    return pathname === '/'
        || pathname === '/control'
        || pathname === '/studio'
        || pathname === '/analytics' // old links; the SPA sends them to /matches
        || pathname === '/matches'
        || pathname.startsWith('/matches/')
        || pathname === '/modules'
        || pathname.startsWith('/modules/');
}

/**
 * @param {import('node:http').ServerResponse} res
 * @param {string} appDir absolute path to the Vite build output
 * @param {string} pathname request pathname beginning with /app
 */
function serveAppFile(res, appDir, pathname) {
    const relative = pathname === '/app' || pathname === '/app/'
        ? 'index.html'
        : decodeURIComponent(pathname.slice('/app/'.length));
    if (!relative || relative.includes('\0')) {
        res.writeHead(404);
        return res.end('not found');
    }
    const resolved = path.resolve(appDir, relative);
    if (!resolved.startsWith(appDir + path.sep)) {
        res.writeHead(404);
        return res.end('not found');
    }
    const info = statSync(resolved, { throwIfNoEntry: false });
    if (!info?.isFile()) {
        res.writeHead(404);
        return res.end('not found');
    }
    const underAssets = relative === 'assets' || relative.startsWith(`assets${path.sep}`) || relative.startsWith('assets/');
    const headers = {
        'content-type': TYPES[path.extname(resolved)] ?? 'application/octet-stream',
        'cache-control': underAssets ? 'public, max-age=31536000, immutable' : 'no-cache',
    };
    res.writeHead(200, headers);
    res.end(readFileSync(resolved));
}

/**
 * Serve the producer SPA shell (`appDir/index.html`). Returns 503 when the UI build is missing.
 * @param {import('node:http').ServerResponse} res
 * @param {string} appDir
 */
function serveSpa(res, appDir) {
    const index = path.join(appDir, 'index.html');
    if (!existsSync(index) || !statSync(index).isFile()) {
        res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
        return res.end('Producer UI is not built. Run `npm run build` and restart the server.');
    }
    res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-cache',
        'content-security-policy': STATIC_CSP,
        'referrer-policy': 'no-referrer',
    });
    return res.end(readFileSync(index));
}

/**
 * @param {*} app
 * @param {number} port
 * @param {{ appDir?: string, replayUpload?: { maxBytes?: number } }} [options]
 */
export function startServer(app, port, options = {}) {
    const clients = new Set(); // { send(type, data), ping(), role }
    const manager = app.moduleManager = moduleManagement(app);
    const appDir = path.resolve(options.appDir ?? path.join(PUBLIC, 'app'));

    // role: 'control' | 'overlay' | 'all'
    app.broadcast = (type, data, role = 'all') => { for (const c of clients) if (role === 'all' || c.role === role) c.send(type, data); };
    app.helloAll = () => { for (const c of clients) c.send('hello', app.snapshot(c.role)); };

    const readBody = (req) => new Promise((resolve, reject) => {
        let s = '';
        let tooLarge = false;
        req.on('data', (c) => {
            if (tooLarge) return;
            s += c;
            if (s.length > 1e5) {
                tooLarge = true;
                s = '';
                reject(Object.assign(new Error('Request body is too large'), { status: 413 }));
            }
        });
        req.on('end', () => {
            if (tooLarge) return;
            try { resolve(s ? JSON.parse(s) : {}); } catch { reject(Object.assign(new Error('Request body is not valid JSON'), { status: 400 })); }
        });
        req.on('error', reject);
    });

    const json = (res, code, obj, extraHeaders = {}) => {
        const body = stringify(obj);
        res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', ...extraHeaders });
        res.end(body);
    };
    const playerJsonError = (res, error) => {
        const mapped = playerErrorResponse(error, (...args) => app.log?.(...args) ?? console.error(...args));
        return json(res, mapped.status, mapped.body, mapped.headers);
    };

    const server = http.createServer(async (req, res) => {
        const url = new URL(req.url, 'http://localhost');
        const p = url.pathname;
        try {
            // Exact precedence before SPA fallback: management APIs, modules/SDK, static, broadcast, heroes, SSE, /api/*.
            if (await routeManagement(manager, req, res, p, readBody, json, fromApp(req) && /^localhost:\d+$|^127\.0\.0\.1:\d+$/.test(req.headers.host ?? ''))) return;
            if (await routeModules(app, req, res, url, readBody, json)) return;
            if (req.method === 'GET' && p.startsWith('/static/')) return file(res, p.slice('/static/'.length));
            if (req.method === 'GET' && p === '/broadcast') return file(res, 'broadcast.html');
            const hm = /^\/hero\/(\d+)\.png$/.exec(p);
            if (req.method === 'GET' && hm) {
                const png = await app.heroIcons?.get(hm[1]);
                if (!png) { res.writeHead(404, { 'cache-control': 'no-cache' }); return res.end(); }
                res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'max-age=86400' });
                return res.end(png);
            }
            const im = /^\/item\/(\d+)$/.exec(p);
            if (req.method === 'GET' && im) {
                const icon = await app.itemIcons?.get(im[1]);
                if (!icon?.bytes) { res.writeHead(404, { 'cache-control': 'no-cache' }); return res.end(); }
                res.writeHead(200, { 'content-type': icon.contentType || 'application/octet-stream', 'cache-control': 'max-age=86400' });
                return res.end(icon.bytes);
            }
            const av = /^\/avatar\/steam\/(\d{1,12})$/.exec(p);
            if (req.method === 'GET' && av) {
                const bytes = await steamAvatarBytes(app, av[1]);
                if (!bytes) { res.writeHead(404, { 'cache-control': 'no-cache' }); return res.end(); }
                res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'max-age=86400' });
                return res.end(bytes);
            }
            if (req.method === 'GET' && p === '/events') {
                res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
                res.write('retry: 2000\n\n');
                const client = {
                    role: url.searchParams.get('role') === 'overlay' ? 'overlay' : 'control',
                    send: (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`),
                    ping: () => res.write(': ping\n\n'),
                };
                client.send('hello', app.snapshot(client.role));
                clients.add(client);
                req.on('close', () => clients.delete(client));
                return;
            }
            if (req.method === 'GET' && p === '/api/state') return json(res, 200, app.snapshot('control'));
            if (req.method === 'GET' && p === '/api/data') {
                if (!existsSync(DATA_REFERENCE)) return json(res, 503, { error: 'Run npm run data:reference to generate the match data reference' });
                res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
                await pipeline(createReadStream(DATA_REFERENCE), createZstdDecompress(), res);
                return;
            }
            if (req.method === 'GET' && p === '/api/matches/import-queue') {
                return json(res, 200, { queue: app.importQueueStatus(), fetching: app.fetching ?? null });
            }
            if (req.method === 'GET' && p === '/api/matches/purge-preview') {
                return json(res, 200, purgePreview(app, daysParam(url.searchParams.get('days'))));
            }
            if (req.method === 'GET' && p === '/api/matches') {
                const payload = app.matchesPayload();
                const filter = libraryFilterFromSearch(url.searchParams);
                const hasFilter = filter.tags || filter.series || filter.opponent || filter.player;
                const withAnnotations = payload.matches.map((row) => {
                    const dir = path.join(app.args.data, row.folder);
                    let disk = {};
                    try { disk = JSON.parse(readFileSync(path.join(dir, 'meta.json'), 'utf8')); } catch { /* optional */ }
                    const annotations = annotationsFromMeta({ ...row, ...disk });
                    return {
                        ...row,
                        ...annotations,
                        dir,
                    };
                });
                // Always surface annotation fields from disk so the library UI stays current
                // even while a folder is the active session (session.meta may lag).
                const annotatedPayload = {
                    ...payload,
                    matches: withAnnotations.map(({ dir, ...row }) => {
                        void dir;
                        return row;
                    }),
                };
                if (!hasFilter) return json(res, 200, annotatedPayload);
                const matches = filterStoredMatches(withAnnotations, filter, { dataDir: app.args.data })
                    .map(({ dir, ...row }) => {
                        void dir;
                        return row;
                    });
                return json(res, 200, { ...annotatedPayload, matches });
            }
            if (req.method === 'GET' && p === '/api/matches/search-index') {
                return json(res, 200, { matches: await matchSearchIndex(app) });
            }
            const annotationsRoute = /^\/api\/matches\/([^/]+)\/annotations$/.exec(p);
            if (annotationsRoute && (req.method === 'POST' || req.method === 'PATCH')) {
                if (!fromApp(req)) return json(res, 403, { error: 'Open the local producer page to change settings' });
                const folder = assertSafeMatchId(decodeURIComponent(annotationsRoute[1]));
                const body = await readBody(req);
                const result = updateAnnotationsPayload(app, folder, body);
                app.invalidateMatchList?.();
                invalidateCaches({ dataDir: app.args.data, folder });
                app.broadcast('matches', app.matchesPayload(), 'control');
                return json(res, 200, { ok: true, ...result });
            }
            const reextractRoute = /^\/api\/matches\/([^/]+)\/reextract$/.exec(p);
            if (reextractRoute && req.method === 'POST') {
                if (!fromApp(req)) return json(res, 403, { error: 'Open the local producer page to change settings' });
                const folder = assertSafeMatchId(decodeURIComponent(reextractRoute[1]));
                const result = await reextractMatch(app, folder);
                app.broadcast('matches', app.matchesPayload(), 'control');
                return json(res, 200, result);
            }
            const replaceRoute = /^\/api\/matches\/([^/]+)\/replace-with-replay$/.exec(p);
            if (replaceRoute && req.method === 'POST') {
                if (!fromApp(req)) return json(res, 403, { error: 'Open the local producer page to change settings' });
                const folder = assertSafeMatchId(decodeURIComponent(replaceRoute[1]));
                return json(res, 200, await replaceWithReplay(app, folder));
            }
            const mm = /^\/api\/matches\/([^/]+)(\/events\.jsonl)?$/.exec(p);
            if (req.method === 'DELETE' && mm && !mm[2]) {
                if (!fromApp(req)) return json(res, 403, { error: 'Open the local producer page to change settings' });
                return json(res, 200, await deleteMatch(app, assertSafeMatchId(decodeURIComponent(mm[1]))));
            }
            if (req.method === 'GET' && mm) {
                const id = assertSafeMatchId(decodeURIComponent(mm[1]));
                const match = app.getMatch(id);
                if (!match) return json(res, 404, { error: 'unknown match' });
                if (mm[2] === '/events.jsonl') {
                    const f = eventLogFile(match.dir);
                    if (!existsSync(f)) return json(res, 404, { error: 'no event log' });
                    res.writeHead(200, { 'content-type': 'application/x-ndjson', 'content-disposition': attachment(`events-${id}.jsonl`) });
                    return createReadStream(f).pipe(res);
                }
                const pub = { ...match };
                delete pub.dir;
                return json(res, 200, pub);
            }
            if (req.method === 'GET' && p === '/api/events.jsonl') {
                const f = app.session?.log.file;
                if (!f || !existsSync(f)) return json(res, 404, { error: 'no session' });
                res.writeHead(200, { 'content-type': 'application/x-ndjson' });
                return createReadStream(f).pipe(res);
            }
            if (req.method === 'POST' && p.startsWith('/api/')) {
                if (!fromApp(req)) return json(res, 403, { error: 'Open the local producer page to change settings' });
                if (p === '/api/replay-upload') {
                    try {
                        const match = await receiveReplay(app, req, url, options.replayUpload);
                        return json(res, 200, { ok: true, match });
                    } catch (error) {
                        closeAfterReply(req, res);
                        return json(res, error.status ?? 400, { error: error.message });
                    }
                }
                const body = await readBody(req);
                if (p === '/api/cache/refresh') {
                    const folder = body.folder != null && body.folder !== ''
                        ? assertSafeMatchId(body.folder)
                        : undefined;
                    if (folder && !app.getMatch(folder)) return json(res, 404, { error: 'unknown match' });
                    const cleared = invalidateCaches({ dataDir: app.args.data, folder });
                    app.invalidateMatchList?.();
                    return json(res, 200, { ok: true, cleared });
                }
                if (p === '/api/matches/import-batch') {
                    const mode = ['download', 'follow', 'final'].includes(body.mode) ? body.mode : 'final';
                    if (!Array.isArray(body.matches)) return json(res, 400, { error: 'matches must be an array of match IDs' });
                    try {
                        const queued = app.enqueueFinishedMatches(body.matches, mode, { player: playerFromBody(body) });
                        return json(res, 202, { ok: true, ...queued });
                    } catch (error) {
                        return json(res, error.status ?? 400, { error: error.message });
                    }
                }
                if (p === '/api/players/resolve') {
                    try {
                        const result = await resolvePlayerQuery(body.query ?? body.q ?? '');
                        return json(res, 200, { ok: true, ...result });
                    } catch (error) {
                        return playerJsonError(res, error);
                    }
                }
                if (p === '/api/players/match-preview') {
                    try {
                        const result = await previewPlayerMatches(app, body.accountId ?? body.account_id);
                        return json(res, 200, { ok: true, ...result });
                    } catch (error) {
                        return playerJsonError(res, error);
                    }
                }
                const result = await app.command(p.slice('/api/'.length), body);
                return json(res, 200, { ok: true, ...result });
            }
            if (req.method === 'GET' && (p === '/app' || p.startsWith('/app/'))) {
                return serveAppFile(res, appDir, p);
            }
            if (req.method === 'GET' && isSpaPath(p)) {
                return serveSpa(res, appDir);
            }
            // Unknown /api/* GETs and other paths: 404 JSON for API, plain for the rest.
            if (p.startsWith('/api/')) return json(res, 404, { error: 'not found' });
            res.writeHead(404);
            res.end('not found');
        } catch (e) {
            if (!res.headersSent) json(res, e.status ?? 400, { error: e.message });
            else res.destroy(e);
        }
    });

    function file(res, name) {
        const f = path.join(PUBLIC, path.normalize(name).replace(/^(\.\.[/\\])+/, ''));
        if (!f.startsWith(PUBLIC) || !existsSync(f)) { res.writeHead(404); return res.end('not found'); }
        const headers = {
            'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream',
            'cache-control': 'no-cache',
        };
        // Broadcast / inspection shells: strict CSP (external modules/styles only).
        if (name === 'broadcast.html' || name === 'inspection-shell.html') {
            headers['content-security-policy'] = STATIC_CSP;
            headers['referrer-policy'] = 'no-referrer';
        }
        res.writeHead(200, headers);
        res.end(readFileSync(f));
    }

    // ---- WebSocket (RFC 6455), server -> client text messages only --------------------------------
    server.on('upgrade', (req, socket) => {
        const url = new URL(req.url, 'http://localhost');
        const key = req.headers['sec-websocket-key'];
        if (url.pathname !== '/ws' || !key || !fromApp(req) || String(req.headers.upgrade).toLowerCase() !== 'websocket') { socket.destroy(); return; }
        const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
        socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
        socket.setNoDelay(true);
        const frame = (opcode, payload = Buffer.alloc(0)) => {
            const n = payload.length;
            const head = n < 126 ? Buffer.from([0x80 | opcode, n])
                : n < 65536 ? Buffer.from([0x80 | opcode, 126, n >> 8, n & 255])
                    : (() => { const h = Buffer.alloc(10); h[0] = 0x80 | opcode; h[1] = 127; h.writeBigUInt64BE(BigInt(n), 2); return h; })();
            if (!socket.destroyed) socket.write(Buffer.concat([head, payload]));
        };
        const client = {
            role: url.searchParams.get('role') === 'overlay' ? 'overlay' : 'control',
            send: (type, data) => frame(0x1, Buffer.from(JSON.stringify({ type, data }))),
            ping: () => frame(0x9),
        };
        // Incoming frames (masked): answer ping and close; ignore anything else.
        let buf = Buffer.alloc(0);
        socket.on('data', (chunk) => {
            buf = Buffer.concat([buf, chunk]);
            while (buf.length >= 2) {
                const opcode = buf[0] & 0x0f;
                let len = buf[1] & 0x7f, off = 2;
                if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
                else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
                const masked = buf[1] & 0x80;
                if (buf.length < off + (masked ? 4 : 0) + len) return;
                const mask = masked ? buf.subarray(off, off + 4) : null;
                off += masked ? 4 : 0;
                const payload = Buffer.from(buf.subarray(off, off + len));
                if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
                buf = buf.subarray(off + len);
                if (opcode === 0x8) { frame(0x8); socket.end(); return; }
                if (opcode === 0x9) frame(0xA, payload);
            }
        });
        const drop = () => clients.delete(client);
        socket.on('close', drop);
        socket.on('error', drop);
        clients.add(client);
        client.send('hello', app.snapshot(client.role));
    });

    // Keep-alive pings so OBS/proxies don't drop idle connections.
    // unref so integration tests that import startServer can exit after server.close().
    const keepAlive = setInterval(() => { for (const c of clients) c.ping(); }, 15000);
    keepAlive.unref();

    server.once('close', () => {
        clearInterval(keepAlive);
        manager.close();
    });
    server.listen(port, '127.0.0.1');
    return server;
}
