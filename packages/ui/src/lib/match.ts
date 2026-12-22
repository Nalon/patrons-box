/** Producer-facing names for stored match fields. Kept free of runtime imports so `node --test` can load it. */

type MatchLike = { live?: boolean; state?: string };
type SessionLike = { kind?: string; status?: { state?: string } } | null | undefined;

const STATES: Record<string, string> = {
  starting: 'Starting',
  waiting: 'Waiting for data',
  streaming: 'Streaming',
  replaying: 'Reading replay',
  finished: 'Ready',
  ended: 'Ended',
  closed: 'Saved',
  error: 'Error',
  downloaded: 'Downloaded only',
};

const KINDS: Record<string, string> = { broadcast: 'Live broadcast', archive: 'Broadcast recording', demo: 'Replay' };

const RUNNING = new Set(['starting', 'waiting', 'streaming', 'replaying']);

/** True while a match is still being read, so closing it leaves a partial recording. */
export function isRunning(state: string | undefined): boolean {
  return RUNNING.has(state ?? 'starting');
}

/** A stored match that says it is still streaming was cut off (app closed or crashed), not live. */
export function stateLabel({ live, state }: MatchLike): string {
  if (!state) return 'Saved';
  if (!live && RUNNING.has(state)) return 'Interrupted';
  return STATES[state] ?? state;
}

export function kindLabel(kind: string | undefined): string {
  return KINDS[kind ?? ''] ?? 'Recording';
}

/** Only a broadcast that is still running is "live"; a loaded replay is not. */
export function isLiveBroadcast(session: SessionLike): boolean {
  return session?.kind === 'broadcast' && isRunning(session.status?.state);
}

export function teamsLabel(names: { 2?: string; 3?: string } | undefined): string {
  return `${names?.[2] ?? 'Hidden King'} vs ${names?.[3] ?? 'Archmother'}`;
}

export function matchDate(value: number | string | undefined): string {
  const time = Number(value);
  if (!Number.isFinite(time) || time <= 0) return '';
  return new Date(time).toLocaleDateString(undefined, { dateStyle: 'medium' });
}
