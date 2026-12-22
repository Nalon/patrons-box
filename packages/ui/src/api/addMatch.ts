// Add Match dialog helpers: Match ID parsing, manual CDN stream requests, and local replay uploads.
// Kept free of imports so `node --test` can load this file directly through type stripping.

export type ImportMode = 'final' | 'follow' | 'download';
export type ReplayMode = 'final' | 'follow';

export const MAX_REPLAY_BYTES = 4 * 1024 ** 3;
export const MIN_REPLAY_BYTES = 8;
export const REPLAY_EXTENSIONS = ['.dem', '.dem.bz2', '.dem.zst', '.dem.compressed'] as const;
export const REPLAY_ACCEPT = REPLAY_EXTENSIONS.join(',');
const REPLAY_NAME = /\.dem(?:\.(?:bz2|zst|compressed))?$/i;

/** Error with the HTTP status (0 for network failures) and a short headline for the dialog. */
export class AddMatchError extends Error {
  readonly status: number;
  readonly title: string;
  readonly aborted: boolean;

  constructor(title: string, message: string, status = 0, aborted = false) {
    super(message);
    this.name = 'AddMatchError';
    this.title = title;
    this.status = status;
    this.aborted = aborted;
  }
}

/* ---------- Match IDs ---------- */

const ID = /^\d{1,12}$/;
const EMBEDDED = /(?:match[_/=-]?|\/matches\/|id=)(\d{1,12})\b/i;
const LOOSE = /\b(\d{4,12})\b/;

function extractId(token: string): string | null {
  if (ID.test(token)) return token;
  const embedded = EMBEDDED.exec(token);
  if (embedded) return embedded[1];
  try {
    const url = new URL(token);
    const tail = url.pathname.split('/').filter(Boolean).pop() ?? '';
    if (ID.test(tail)) return tail;
    for (const value of url.searchParams.values()) {
      if (ID.test(value)) return value;
    }
  } catch {
    // Not a URL; fall through to the loose digit match.
  }
  const loose = LOOSE.exec(token);
  return loose ? loose[1] : null;
}

export interface ParsedMatchIds {
  ids: string[];
  invalid: string[];
  duplicateCount: number;
}

/** Comma-, semicolon-, space-, or newline-separated Match IDs; URLs that embed an ID count too. */
export function parseMatchIds(text: string): ParsedMatchIds {
  const seen = new Set<string>();
  const ids: string[] = [];
  const invalid: string[] = [];
  let duplicateCount = 0;
  for (const token of String(text ?? '').split(/[\s,;]+/).filter(Boolean)) {
    const id = extractId(token);
    if (id === null) invalid.push(token);
    else if (seen.has(id)) duplicateCount += 1;
    else {
      seen.add(id);
      ids.push(id);
    }
  }
  return { ids, invalid, duplicateCount };
}

/** Single ID → `POST /api/finished-match`; two or more → `POST /api/matches/import-batch`. */
export function matchImportRequest(ids: string[], mode: ImportMode): { route: string; body: Record<string, unknown> } {
  if (ids.length === 1) return { route: '/api/finished-match', body: { match: ids[0], mode } };
  return { route: '/api/matches/import-batch', body: { matches: ids, mode } };
}

/* ---------- Manual CDN stream ---------- */

const BROADCAST_URL = /^https?:\/\/.+\/(\d+)_\d+$/i;
const BROADCAST_SHORTHAND = /^(\d+)_\d+$/;

function normalizeStreamInput(value: string): string {
  return value.trim().replace(/\/sync\/?$/, '').replace(/\/$/, '');
}

export interface StreamInputCheck {
  ok: boolean;
  kind?: 'url' | 'shorthand';
  matchId?: string;
  error?: string;
}

/** Mirrors the server's broadcast grammar: `http(s)://…/<matchId>_<key>` or `<matchId>_<key>`. */
export function checkStreamInput(value: string): StreamInputCheck {
  const input = normalizeStreamInput(value);
  if (!input) return { ok: false, error: 'Enter a broadcast URL or matchId_key.' };
  const url = BROADCAST_URL.exec(input);
  if (url) return { ok: true, kind: 'url', matchId: url[1] };
  const shorthand = BROADCAST_SHORTHAND.exec(input);
  if (shorthand) return { ok: true, kind: 'shorthand', matchId: shorthand[1] };
  if (/^https?:\/\//i.test(input)) return { ok: false, error: 'The URL must end in /<matchId>_<key>.' };
  return { ok: false, error: 'Use a full http(s):// broadcast URL or the matchId_key shorthand.' };
}

export function checkCdnBase(value: string): string | null {
  const cdn = value.trim();
  if (!cdn) return null;
  return /^https?:\/\/[^\s/]+/i.test(cdn) ? null : 'The CDN base must start with http:// or https://.';
}

export function checkMatchIdOverride(value: string): string | null {
  const id = value.trim();
  if (!id) return null;
  return ID.test(id) ? null : 'The Match ID override must be 1–12 digits.';
}

export interface ConnectFields {
  url: string;
  cdn: string;
  matchId: string;
  backfill: boolean;
}

export interface ConnectBody {
  url: string;
  cdn?: string;
  matchId?: string;
  backfill: boolean;
}

/** Request body for `POST /api/connect`; blank optional fields are omitted. */
export function buildConnectBody(fields: ConnectFields): ConnectBody {
  const body: ConnectBody = { url: normalizeStreamInput(fields.url), backfill: fields.backfill };
  const cdn = fields.cdn.trim().replace(/\/+$/, '');
  const matchId = fields.matchId.trim();
  if (cdn) body.cdn = cdn;
  if (matchId) body.matchId = matchId;
  return body;
}

export interface StreamSession {
  id?: string;
  kind?: string;
  url?: string;
  matchId?: string | number;
}

function connectError(status: number, message: string | undefined): AddMatchError {
  if (status === 403) return new AddMatchError('Not allowed', message ?? 'Open the local producer page to start a stream.', status);
  if (status === 400) return new AddMatchError('Stream rejected', message ?? 'The server rejected that broadcast URL.', status);
  return new AddMatchError('Stream failed', message ?? `The server answered ${status}.`, status);
}

export async function connectStream(body: ConnectBody, fetchImpl: typeof fetch = fetch): Promise<StreamSession> {
  let response: Response;
  try {
    response = await fetchImpl('/api/connect', {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify(body),
      cache: 'no-store',
    });
  } catch {
    throw new AddMatchError('Network error', 'Could not reach the app server. Check that it is still running.');
  }
  const result = await response.json().catch(() => ({})) as { error?: string; session?: StreamSession };
  if (!response.ok) throw connectError(response.status, result.error);
  return result.session ?? {};
}

/* ---------- Local replay upload ---------- */

export function isReplayName(name: string): boolean {
  return REPLAY_NAME.test(name);
}

/** Client-side checks that match the server's `400` / `413` rules, so obvious mistakes fail before uploading. */
export function checkReplayFile(file: { name: string; size: number }): string | null {
  if (!isReplayName(file.name)) return 'Choose a Deadlock replay: .dem or .dem.bz2 (also .dem.zst, .dem.compressed).';
  if (file.size > MAX_REPLAY_BYTES) return 'This replay is larger than 4 GB.';
  if (file.size < MIN_REPLAY_BYTES) return 'This file is empty or too small to be a replay.';
  return null;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
}

export function replayUploadUrl(name: string, mode: ReplayMode): string {
  return `/api/replay-upload?name=${encodeURIComponent(name)}&mode=${mode}`;
}

export interface UploadedMatch {
  id?: string | number;
  folder?: string;
  filename?: string;
  mode?: string;
  size?: number;
}

export function replayUploadError(status: number, message: string | undefined): AddMatchError {
  switch (status) {
    case 400:
      return new AddMatchError('Not a valid replay', message ?? 'The server could not read that file as a Deadlock demo.', status);
    case 403:
      return new AddMatchError('Not allowed', message ?? 'Open the local producer page to upload replays.', status);
    case 409:
      return new AddMatchError('Upload already in progress', message ?? 'Another replay is uploading. Wait for it to finish, then try again.', status);
    case 413:
      return new AddMatchError('Replay too large', message ?? 'Replays must be 4 GB or smaller.', status);
    default:
      return new AddMatchError('Upload failed', message ?? `The server answered ${status}.`, status);
  }
}

export interface UploadHandlers {
  onProgress?: (loaded: number, total: number) => void;
  /** Fires once every byte is sent; the server is still ingesting until the promise settles. */
  onUploaded?: () => void;
}

export interface UploadHandle {
  promise: Promise<UploadedMatch>;
  abort: () => void;
}

/** Streams the raw file with `XMLHttpRequest` so upload progress is observable. */
export function uploadReplay(
  file: Blob & { name: string },
  mode: ReplayMode,
  handlers: UploadHandlers = {},
  createXhr: () => XMLHttpRequest = () => new XMLHttpRequest(),
): UploadHandle {
  const xhr = createXhr();
  const promise = new Promise<UploadedMatch>((resolve, reject) => {
    let uploaded = false;
    const markUploaded = () => {
      if (uploaded) return;
      uploaded = true;
      handlers.onUploaded?.();
    };
    xhr.open('POST', replayUploadUrl(file.name, mode));
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.responseType = 'text';
    xhr.upload.onprogress = (event) => {
      const total = event.lengthComputable ? event.total : file.size;
      handlers.onProgress?.(event.loaded, total);
      if (total > 0 && event.loaded >= total) markUploaded();
    };
    xhr.upload.onload = markUploaded;
    xhr.onload = () => {
      let result: { error?: string; match?: UploadedMatch };
      try {
        result = xhr.responseText ? JSON.parse(xhr.responseText) : {};
      } catch {
        result = {};
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(result.match ?? {});
      else reject(replayUploadError(xhr.status, result.error));
    };
    xhr.onerror = () => reject(new AddMatchError('Network error', 'The upload lost its connection to the app server.'));
    xhr.onabort = () => reject(new AddMatchError('Upload canceled', 'The replay upload was canceled.', 0, true));
    xhr.send(file);
  });
  return { promise, abort: () => xhr.abort() };
}
