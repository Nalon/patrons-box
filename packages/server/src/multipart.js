// Minimal streaming multipart/form-data reader (RFC 7578). Part bodies are handed to the caller chunk by
// chunk as they arrive, so a multi-gigabyte file part never sits in memory.

const MAX_HEADER_BYTES = 16 * 1024;
const MAX_PARTS = 32;

const malformed = (message = 'Malformed multipart upload') => Object.assign(new Error(message), { status: 400 });

/** The boundary from a `multipart/form-data; boundary=...` content type, or null. */
export function multipartBoundary(contentType) {
    const match = /^\s*multipart\/form-data\s*;(.*)$/i.exec(contentType ?? '');
    if (!match) return null;
    const param = /(?:^|;)\s*boundary\s*=\s*(?:"([^"]+)"|([^\s;]+))/i.exec(match[1]);
    const boundary = param?.[1] ?? param?.[2];
    return boundary && boundary.length <= 70 ? boundary : null;
}

// Only `\"` is unescaped: browsers send Windows paths with literal backslashes, which must survive so the
// caller can strip the directory part.
function unquote(value) {
    return value.replace(/\\"/g, '"');
}

/** Parse a part's raw header block into `{ name, filename, contentType }`. */
export function partHeaders(block) {
    const headers = {};
    for (const line of block.split('\r\n')) {
        const colon = line.indexOf(':');
        if (colon > 0) headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
    }
    const disposition = headers['content-disposition'] ?? '';
    if (!/^form-data\b/i.test(disposition)) throw malformed('Multipart part is missing Content-Disposition: form-data');
    const param = (key) => {
        const re = new RegExp(`(?:^|;)\\s*${key}\\s*=\\s*(?:"((?:[^"\\\\]|\\\\.)*)"|([^;]*))`, 'i');
        const found = re.exec(disposition);
        return found ? (found[1] !== undefined ? unquote(found[1]) : found[2].trim()) : undefined;
    };
    let filename = param('filename');
    const extended = param('filename\\*');
    if (extended) {
        const encoded = /^[\w-]+'[^']*'(.*)$/.exec(extended)?.[1];
        if (encoded) { try { filename = decodeURIComponent(encoded); } catch { /* keep the plain filename */ } }
    }
    return { name: param('name') ?? '', filename, contentType: headers['content-type'] ?? null };
}

/**
 * Read a multipart body. `onPart(part)` is awaited for each part and may return a handler
 * `{ write(chunk): Promise|void, end(): Promise|void }`; parts without a handler are discarded.
 * @param {AsyncIterable<Buffer>} stream
 * @param {string} boundary
 * @param {(part: { name: string, filename?: string, contentType: string | null }) => Promise<any> | any} onPart
 */
export async function readMultipart(stream, boundary, onPart) {
    const delimiter = Buffer.from(`\r\n--${boundary}`);
    // A leading CRLF lets the first boundary match the same delimiter as every later one.
    let buffer = Buffer.from('\r\n');
    let state = 'preamble';
    let handler = null;
    let parts = 0;

    const emit = async (chunk) => { if (handler && chunk.length) await handler.write(chunk); };

    const step = async () => {
        for (;;) {
            if (state === 'preamble') {
                const at = buffer.indexOf(delimiter);
                if (at < 0) { buffer = buffer.subarray(Math.max(0, buffer.length - delimiter.length + 1)); return; }
                buffer = buffer.subarray(at + delimiter.length);
                state = 'boundary';
            } else if (state === 'boundary') {
                if (buffer.length < 2) return;
                if (buffer[0] === 0x2d && buffer[1] === 0x2d) { state = 'done'; return; }
                const eol = buffer.indexOf('\r\n');
                if (eol < 0) {
                    if (buffer.length > 256) throw malformed();
                    return;
                }
                if (buffer.subarray(0, eol).toString('latin1').trim() !== '') throw malformed();
                buffer = buffer.subarray(eol + 2);
                state = 'headers';
            } else if (state === 'headers') {
                const end = buffer.indexOf('\r\n\r\n');
                if (end < 0) {
                    if (buffer.length > MAX_HEADER_BYTES) throw malformed('Multipart part headers are too large');
                    return;
                }
                if (++parts > MAX_PARTS) throw malformed('Too many multipart parts');
                const part = partHeaders(buffer.subarray(0, end).toString('utf8'));
                buffer = buffer.subarray(end + 4);
                handler = (await onPart(part)) ?? null;
                state = 'body';
            } else if (state === 'body') {
                const at = buffer.indexOf(delimiter);
                if (at < 0) {
                    const safe = buffer.length - delimiter.length + 1;
                    if (safe > 0) {
                        await emit(buffer.subarray(0, safe));
                        buffer = buffer.subarray(safe);
                    }
                    return;
                }
                await emit(buffer.subarray(0, at));
                await handler?.end();
                handler = null;
                buffer = buffer.subarray(at + delimiter.length);
                state = 'boundary';
            } else {
                return;
            }
        }
    };

    for await (const chunk of stream) {
        if (state === 'done') continue;
        buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
        await step();
    }
    if (state !== 'done') throw malformed('The multipart upload ended early');
}
