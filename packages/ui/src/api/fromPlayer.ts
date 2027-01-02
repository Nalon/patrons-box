// From player helpers: resolve, preview, import with attribution.
// Kept free of SPA imports so `node --test` can load this file through type stripping.
import { AddMatchError, formatBytes, type ImportMode } from './addMatch';

export { AddMatchError, formatBytes };

export type PlayerApiErrorBody = {
  code?: string;
  message?: string;
  retryAfterSeconds?: number;
};

export type PlayerCandidate = {
  accountId: string;
  personaName: string;
  avatarUrl: string;
  profileUrl?: string | null;
  matchesPlayedLast30d: number;
};

export type PlayerMatchPreview = {
  matchId: string;
  startTime: number | null;
  heroId: number | null;
  heroName: string;
  gameMode: number | null;
  gameModeLabel: string;
  result: string;
  durationSeconds: number | null;
  status: 'available' | 'already' | 'expired' | 'no_link' | 'rate_limited' | 'unavailable' | string;
  statusLabel: string;
  size: number | null;
};

export type PlayerResolveResult =
  | { kind: 'player'; player: PlayerCandidate; matchCount?: number }
  | { kind: 'candidates'; query: string; candidates: PlayerCandidate[] };

export type PlayerPreviewResult = {
  player: PlayerCandidate;
  importTag: string;
  matches: PlayerMatchPreview[];
  preselected: string[];
  estimatedBytes: number;
};

async function readJson(response: Response): Promise<{ error?: string | PlayerApiErrorBody } & Record<string, unknown>> {
  return await response.json().catch(() => ({})) as { error?: string | PlayerApiErrorBody } & Record<string, unknown>;
}

function errorMessage(error: string | PlayerApiErrorBody | undefined, fallback: string): string {
  if (error && typeof error === 'object' && typeof error.message === 'string' && error.message.trim()) return error.message;
  if (typeof error === 'string' && error.trim()) return error;
  return fallback;
}

function errorTitle(status: number, code: string | undefined): string {
  if (status === 429 || code === 'rate_limited') return 'Rate limited';
  if (status === 403 || code === 'opted_out') return 'Player opted out';
  if (code === 'no_results' || code === 'vanity_not_found' || status === 404) return 'Not found';
  if (status === 400 || code === 'bad_request') return 'Check the player';
  if (code === 'upstream_unavailable') return 'Temporarily unavailable';
  return 'Lookup failed';
}

function playerError(status: number, error: string | PlayerApiErrorBody | undefined, fallback: string): AddMatchError {
  const code = error && typeof error === 'object' ? error.code : undefined;
  return new AddMatchError(errorTitle(status, code), errorMessage(error, fallback), status);
}

export async function resolvePlayer(query: string, fetchImpl: typeof fetch = fetch): Promise<PlayerResolveResult> {
  let response: Response;
  try {
    response = await fetchImpl('/api/players/resolve', {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ query }),
      cache: 'no-store',
    });
  } catch {
    throw new AddMatchError('Network error', 'Could not reach the app server.');
  }
  const result = await readJson(response);
  if (!response.ok) throw playerError(response.status, result.error, 'Could not resolve that player.');
  if (result.kind === 'candidates') {
    return {
      kind: 'candidates',
      query: String(result.query ?? query),
      candidates: Array.isArray(result.candidates) ? result.candidates as PlayerCandidate[] : [],
    };
  }
  return {
    kind: 'player',
    player: result.player as PlayerCandidate,
    matchCount: typeof result.matchCount === 'number' ? result.matchCount : undefined,
  };
}

export async function previewPlayerMatches(accountId: string, fetchImpl: typeof fetch = fetch): Promise<PlayerPreviewResult> {
  let response: Response;
  try {
    response = await fetchImpl('/api/players/match-preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ accountId }),
      cache: 'no-store',
    });
  } catch {
    throw new AddMatchError('Network error', 'Could not reach the app server.');
  }
  const result = await readJson(response);
  if (!response.ok) throw playerError(response.status, result.error, 'Could not load match history.');
  return {
    player: result.player as PlayerCandidate,
    importTag: String(result.importTag ?? ''),
    matches: Array.isArray(result.matches) ? result.matches as PlayerMatchPreview[] : [],
    preselected: Array.isArray(result.preselected) ? result.preselected.map(String) : [],
    estimatedBytes: Number(result.estimatedBytes) || 0,
  };
}

export function playerImportRequest(
  ids: string[],
  player: { accountId: string; personaName: string },
  mode: ImportMode = 'final',
): { route: string; body: Record<string, unknown> } {
  const body = {
    matches: ids,
    mode,
    player: { accountId: player.accountId, personaName: player.personaName },
  };
  if (ids.length === 1) {
    return { route: '/api/finished-match', body: { match: ids[0], mode, player: body.player } };
  }
  return { route: '/api/matches/import-batch', body };
}

export function formatMatchClock(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '—';
  const total = Math.floor(seconds);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatMatchDate(startTime: number | null | undefined): string {
  if (startTime == null || !Number.isFinite(startTime)) return '—';
  // Deadlock API start_time is Unix seconds.
  const ms = startTime > 1e12 ? startTime : startTime * 1000;
  try {
    return new Date(ms).toLocaleString(undefined, {
      month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

export function estimatedSelectionBytes(matches: PlayerMatchPreview[], selected: Set<string>): number {
  let total = 0;
  for (const match of matches) {
    if (!selected.has(match.matchId)) continue;
    if (match.status === 'available' && match.size != null) total += match.size;
  }
  return total;
}

