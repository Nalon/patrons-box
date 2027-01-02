import type { RosterPlayer } from '@/lib/players';

export type ThemeName = 'hidden-king' | 'archmother';

export type SourceTransform = {
  x: number;
  y: number;
  width: number;
  height: number;
  scale?: number;
  opacity?: number;
};

export type NativeSize = { width: number; height: number };

export type ModuleSource = {
  id: string;
  title: string;
  page?: string;
  size: [number, number];
  options?: Array<{
    key: string;
    label: string;
    hint?: string;
    group?: string;
    type?: string;
    values?: Array<[string, string]>;
    default?: string | number | boolean | null;
  }>;
  presets?: Array<[string, string]>;
};

export type ModuleInspection = {
  title: string;
  path: string;
  enabled?: boolean;
  /** How many matches the report can show at once: one, or one or more (`matches=`). */
  matches?: 'single' | 'many';
};

export type CatalogModule = {
  id: string;
  name: string;
  version: string;
  /** GitHub username, without `@`. */
  author: string;
  /** Where the module is hosted: `https://github.com/<owner>/<repo>`, optionally down to its folder. */
  github: string;
  description: string;
  kind: string;
  purpose: 'broadcast' | 'analytics' | 'both';
  sources: ModuleSource[];
  control?: boolean;
  inspections?: ModuleInspection[];
  settings?: Array<{
    key: string;
    label: string;
    type: string;
    hint?: string;
    group?: string;
  }>;
  exports?: Array<{ id: string; title: string }>;
  inputs?: string[];
  values?: Record<string, unknown>;
};

/** Every installed module, turned on or not. One whose `module.json` is invalid has no manifest fields. */
export type ManagerModule = {
  id: string;
  name: string;
  version?: string;
  author?: string;
  github?: string;
  description?: string;
  kind?: string;
  purpose: 'broadcast' | 'analytics' | 'both';
  enabled: boolean;
  sources: Array<{ id: string; title: string; size: [number, number] }>;
  control?: boolean;
  requests?: number;
  comms?: unknown;
  commsApproved?: boolean;
  backfill?: {
    state: string;
    done?: number;
    total?: number;
    failures?: string[];
  } | null;
};

/** Recording coverage on stored broadcast/archive rows (omitted for live, demos, replacedFrom). */
export type MatchCoverage = {
  partial: boolean;
  reasons: Array<'late-start' | 'gaps' | 'ended-early'>;
  recordedFromClock: number | null;
  recordedToClock: number | null;
  gapCount: number;
};

export type MatchRow = {
  id: string;
  folder: string;
  kind?: string;
  state?: string;
  live?: boolean;
  teamNames?: { 2?: string; 3?: string };
  matchClock?: number | null;
  tags?: string[];
  series?: string | null;
  opponent?: string | null;
  notes?: string | null;
  recording?: string | null;
  updatedAt?: number;
  startedAt?: number;
  /** Set when a recorded broadcast was replaced with Valve's full replay. */
  replacedFrom?: 'broadcast' | string;
  /** ISO time of that replacement. */
  replacedAt?: string;
  /** Present on stored broadcast/archive matches that are not live and not already replaced. */
  coverage?: MatchCoverage;
};

/** WebSocket `replace-progress` payload for POST /api/matches/<folder>/replace-with-replay. */
export type ReplaceProgress = {
  folder: string;
  matchId: string;
  stage: 'lookup' | 'download' | 'ready' | 'waiting' | 'extracting' | 'done' | 'error';
  received?: number;
  total?: number | null;
  status?: number;
  error?: string;
};

export type ReplaceWithReplayResult = {
  ok: true;
  folder: string;
  matchId: string;
  kind: 'demo';
  replacedFrom: 'broadcast';
  replacedAt: string;
  archivedManualCorrections: boolean;
  matchClock: number;
  players: number;
};

export type MatchSearchIndexRow = {
  folder: string;
  players: string[];
  heroes: Array<number | string>;
};

/** FIFO finished-match import, or a projected replace-with-replay job (`kind: 'replace'`). */
export type ImportQueueItem = {
  /** Present on finished-match FIFO rows; omitted on `kind: 'replace'`. */
  batchId?: string;
  matchId: string;
  mode: string;
  status: string;
  error?: string | null;
  enqueuedAt?: number;
  updatedAt?: number;
  /** From-player attribution; Retry must pass this back. */
  player?: { accountId: string; personaName: string } | null;
  /** Skip download; only write the import tag/notes on an existing library match. */
  attributionOnly?: boolean;
  /** Replace-with-replay projection from `importQueueStatus()`; omitted on FIFO imports. */
  kind?: 'replace';
  folder?: string;
  stage?: 'lookup' | 'download' | 'ready' | 'waiting' | 'extracting' | 'done' | 'error';
  received?: number | null;
  total?: number | null;
};

export type SessionSync = {
  mode?: string;
  offsetSeconds?: number;
  speed?: number;
  displayTick?: number;
  displayClock?: number;
  paused?: boolean;
  latestTick?: number;
  leadSeconds?: number;
  queued?: number;
};

export type SessionInfo = {
  id?: string;
  kind?: string;
  url?: string;
  dir?: string;
  status?: {
    state?: string;
    id?: string;
    at?: number;
    reason?: string;
    fragment?: string | number;
  };
  sync?: SessionSync;
  teamNames?: { 2?: string; 3?: string };
};

/** Opt-in deletion of stored matches older than `days`. Off until the producer turns it on. */
export type AutoPurgeSettings = {
  enabled: boolean;
  /** Whole number of days from 1 to 3650. */
  days: number;
};

/** Result of the last auto-purge pass since the app started; null until one has run. */
export type LastAutoPurge = {
  at: string;
  deletedCount: number;
  skippedCount: number;
  errors: Array<{ folder: string; error: string }>;
};

/** Dry-run of what auto-purge would delete for a given day count. */
export type PurgePreview = {
  days: number;
  count: number;
  folders: string[];
  skippedCount: number;
};

export type AppSettings = {
  broadcast?: string;
  broadcastSources?: string[];
  /** /broadcast shows nothing while its layers stay set up. */
  broadcastBlank?: boolean;
  teamNames?: { 2?: string; 3?: string };
  sourceOptions?: Record<string, Record<string, Record<string, string>>>;
  sourcePositions?: Record<string, SourceTransform>;
  modules?: Record<string, Record<string, unknown>>;
  inspectionsOff?: Record<string, string[]>;
  followConsole?: boolean;
  /** Opt-in auto-purge of stored matches older than `days`. Defaults to off / 7. */
  autoPurge?: AutoPurgeSettings;
};

export type Snapshot = {
  settings: AppSettings;
  program: string;
  programs: string[];
  sourceSizes?: Record<string, NativeSize>;
  session: SessionInfo | null;
  /** Last auto-purge pass since the app started; null until one has run. */
  lastAutoPurge?: LastAutoPurge | null;
  observer?: {
    log?: string | null;
    lastUrl?: string | null;
    anchored?: boolean;
    stopped?: boolean;
    following?: boolean;
    /** Why Following turned itself off: see lib/observer.ts. */
    problem?: string | null;
    /** Following is on, but console.log hasn't been written since then. */
    quietSince?: number | null;
    /** The app can open a file dialog. */
    canBrowse?: boolean;
    /** Deadlock location the producer chose; null: Steam's usual folders. */
    path?: string | null;
    /** Set with --log when the app was started. */
    fixedPath?: string | null;
  };
  /** Players of the match graphics show (pinned past match, else live): fills player pickers. */
  roster?: RosterPlayer[];
  history: {
    matches: MatchRow[];
    live: string | null;
    overlay: string | null;
    importQueue?: ImportQueueItem[];
  };
  teamNamesCarried?: boolean;
  fetching?: {
    matchId?: string;
    mode?: string;
    stage?: string;
    received?: number;
    total?: number;
    error?: string;
  } | null;
  importQueue?: ImportQueueItem[];
};

export type ModulesCatalog = {
  modules: CatalogModule[];
  errors: Array<{ id: string; error: string }>;
  health: Array<{ id: string; disabled?: boolean; messages?: string[]; slow?: number }>;
};
