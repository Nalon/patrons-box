// POST /api/replay-upload: stream a local Deadlock replay to disk and open it as the next match.
// Accepts a raw application/octet-stream body (?name=<file>&mode=final|follow, or an X-Filename header)
// or multipart/form-data (file part `file` / `replay` / first file part, optional `mode` field).
import { randomBytes } from 'node:crypto';
import { createWriteStream, mkdtempSync, rmSync } from 'node:fs';
import { once } from 'node:events';
import path from 'node:path';
import { demoFormat, demoId } from '@patrons-box/core';
import { multipartBoundary, readMultipart } from './multipart.js';

export const MAX_REPLAY_BYTES = 4 * 1024 ** 3;
export const MIN_REPLAY_BYTES = 8;
const MULTIPART_OVERHEAD = 1024 * 1024;
const MAX_FIELD_BYTES = 256;
const REPLAY_EXTENSION = /\.dem(?:\.(?:bz2|compressed|zst))?$/i;
const MODES = ['final', 'follow'];

const uploadError = (status, message) => Object.assign(new Error(message), { status });
const wrongType = () => uploadError(400, 'Choose a Deadlock replay: .dem, .dem.bz2, .dem.zst or .dem.compressed');
const tooLarge = (maxBytes) => uploadError(413, `The replay is larger than ${formatBytes(maxBytes)}`);

function formatBytes(bytes) {
    return bytes >= 1024 ** 3 ? `${+(bytes / 1024 ** 3).toFixed(2)} GB` : `${bytes} bytes`;
}

/**
 * A safe replay file name: the last path component, restricted to letters, digits, space, `.`, `_` and `-`,
 * keeping a lowercase replay extension. Null when the name is not a supported replay.
 */
export function sanitizeReplayName(raw) {
    const base = String(raw ?? '').split(/[\\/]/).pop() ?? '';
    const cleaned = [...base].filter((character) => character >= ' ' && character !== '\u007f').join('')
        .replace(/[^A-Za-z0-9._ -]/g, '-')
        .replace(/\s+/g, ' ')
        .replace(/^[\s.-]+/, '')
        .trim();
    const extension = REPLAY_EXTENSION.exec(cleaned)?.[0];
    if (!extension) return null;
    const stem = cleaned.slice(0, -extension.length).replace(/[\s.]+$/, '').slice(0, 120).trim() || 'replay';
    return `${stem}${extension.toLowerCase()}`;
}

/** `final` when omitted; otherwise must be `final` or `follow`. */
export function replayMode(value) {
    if (value == null || value === '') return 'final';
    if (!MODES.includes(value)) throw uploadError(400, "mode must be 'final' or 'follow'");
    return value;
}

function headerName(request) {
    const value = request.headers['x-filename'];
    if (typeof value !== 'string' || !value) return null;
    try { return decodeURIComponent(value); } catch { return value; }
}

function declaredLength(request) {
    const value = request.headers['content-length'];
    if (value == null) return null;
    const size = Number(value);
    if (!Number.isSafeInteger(size) || size < 0) throw uploadError(400, 'Invalid Content-Length');
    return size;
}

/** Writes one file with backpressure, failing with 413 as soon as it grows past `maxBytes`. */
class ReplaySink {
    constructor(file, maxBytes) {
        this.file = file;
        this.maxBytes = maxBytes;
        this.size = 0;
        this.error = null;
        this.stream = createWriteStream(file, { flags: 'wx' });
        this.stream.on('error', (error) => { this.error = error; });
    }

    async write(chunk) {
        if (this.error) throw this.error;
        this.size += chunk.length;
        if (this.size > this.maxBytes) throw tooLarge(this.maxBytes);
        if (!this.stream.write(chunk)) await once(this.stream, 'drain');
    }

    async end() {
        if (this.ended) return;
        this.ended = true;
        if (this.error) throw this.error;
        await new Promise((resolve, reject) => {
            this.stream.once('error', reject);
            this.stream.end(resolve);
        });
    }

    async destroy() {
        if (this.stream.closed) return;
        const closed = once(this.stream, 'close').catch(() => {});
        this.stream.destroy();
        await closed;
    }
}

/**
 * Receive one replay upload and open it with `app.openUploadedReplay(file, mode)`.
 * Errors carry an HTTP `status` (400, 409, 413). Temporary files are always removed.
 * @returns {Promise<{ id: string, folder: string, filename: string, mode: 'final' | 'follow', size: number }>}
 */
export async function receiveReplay(app, request, url, { maxBytes = MAX_REPLAY_BYTES } = {}) {
    const contentType = String(request.headers['content-type'] ?? '');
    const type = contentType.split(';')[0].trim().toLowerCase();
    const multipart = type === 'multipart/form-data';
    if (type !== 'application/octet-stream' && !multipart) throw uploadError(400, 'Send the replay as application/octet-stream or multipart/form-data');
    const boundary = multipart ? multipartBoundary(contentType) : null;
    if (multipart && !boundary) throw uploadError(400, 'The multipart upload has no boundary');

    const queryMode = url.searchParams.get('mode');
    let mode = replayMode(queryMode);
    const fallbackName = url.searchParams.get('name') || headerName(request);
    let filename = null;
    const length = declaredLength(request);
    if (multipart) {
        if (length !== null && length > maxBytes + MULTIPART_OVERHEAD) throw tooLarge(maxBytes);
    } else {
        filename = sanitizeReplayName(fallbackName);
        if (!filename) throw wrongType();
        if (length !== null && length > maxBytes) throw tooLarge(maxBytes);
        if (length !== null && length < MIN_REPLAY_BYTES) throw uploadError(400, `The replay is smaller than ${MIN_REPLAY_BYTES} bytes`);
    }
    if (app.uploadingReplay) throw uploadError(409, 'Another local replay is uploading');

    app.uploadingReplay = true;
    let directory = null;
    let sink = null;
    try {
        directory = mkdtempSync(path.join(app.args.data, '_upload-'));
        const nonce = BigInt(`0x${randomBytes(8).toString('hex')}`);
        const open = (name) => {
            filename = name;
            const id = demoId(name).replace(/[^a-zA-Z0-9 -]/g, '-').trim().slice(0, 100).trim() || 'replay';
            sink = new ReplaySink(path.join(directory, `${id}_${nonce}.dem`), maxBytes);
            return sink;
        };

        if (multipart) {
            let formMode = null;
            await readMultipart(request.iterator({ destroyOnReturn: false }), boundary, (part) => {
                const isFile = part.filename !== undefined || part.name === 'file' || part.name === 'replay';
                if (isFile) {
                    if (sink) return null;
                    const name = sanitizeReplayName(part.filename || fallbackName);
                    if (!name) throw wrongType();
                    return open(name);
                }
                if (part.name !== 'mode') return null;
                const chunks = [];
                let size = 0;
                return {
                    write(chunk) {
                        size += chunk.length;
                        if (size > MAX_FIELD_BYTES) throw uploadError(400, 'The mode field is too long');
                        chunks.push(chunk);
                    },
                    end() { formMode = Buffer.concat(chunks).toString('utf8').trim(); },
                };
            });
            if (!sink) throw uploadError(400, 'No replay file in the upload: send it in a "file" field');
            if (formMode !== null) mode = replayMode(formMode);
        } else {
            open(filename);
            for await (const chunk of request.iterator({ destroyOnReturn: false })) await sink.write(chunk);
        }
        await sink.end();

        if (sink.size < MIN_REPLAY_BYTES) throw uploadError(400, `The replay is smaller than ${MIN_REPLAY_BYTES} bytes`);
        try { demoFormat(sink.file); } catch { throw uploadError(400, 'Not a Deadlock replay (.dem) file, or the file is corrupt'); }

        const session = await app.openUploadedReplay(sink.file, mode);
        const id = session?.id ?? demoId(sink.file);
        return {
            id,
            folder: session?.dir ? path.basename(session.dir) : `${id}-demo`,
            filename,
            mode,
            size: sink.size,
        };
    } catch (error) {
        await sink?.destroy();
        throw error;
    } finally {
        app.uploadingReplay = false;
        if (directory) rmSync(directory, { recursive: true, force: true });
    }
}

/**
 * Prepare an error reply for an upload whose body was not fully read. Closing the socket while the client
 * is still sending would reset the connection before it reads the reply, so the rest of the body is
 * discarded for a grace period and the socket is only destroyed if the client keeps sending after that.
 */
export function closeAfterReply(request, response, graceMs = 5000) {
    if (request.complete) return;
    response.once('finish', () => {
        const timer = setTimeout(() => request.socket?.destroy(), graceMs);
        timer.unref();
        request.once('end', () => clearTimeout(timer));
        request.once('close', () => clearTimeout(timer));
        request.resume();
    });
}
