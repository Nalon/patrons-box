// Types for the Patron's Box module SDK, served at /sdk/module.d.ts.
// Browser pages:   import { connect, ui } from '/sdk/module.js';
// Logic scripts:   export default function setup(mod) { ... }   with   /** @param {import('/sdk/module.js').LogicApi} mod */
// Data record types (KillsRecord, ItemsRecord, PositionsRecord, ...) are generated from the data reference in ./data.d.ts.
import type { GameEventsRecord, ItemsRecord, ObjectivesRecord, PlayerSnapshot, StandardItems } from './data.js';

export type * from './data.js';

/** A record of any data item: a standard item, a module event ("<module>.<event>") or one of the module's requests. */
export interface AnyRecord {
    /** Record kind within the item. */
    type: string;
    /** Server tick, 64 per second. */
    tick: number;
    /** Match clock in seconds; null before the game start is known. */
    clock: number | null;
    [field: string]: unknown;
}

/** A record of a data request (`data.request` in module.json), named by its `as`. */
export interface RequestRecord extends AnyRecord {
    type: 'entity_change' | 'entity_sample' | 'entity_removed' | 'message' | 'game_event' | 'player_input';
    /** Entity class or message name. */
    name?: string;
    /** Entity index (entity requests). */
    entity?: number;
    /** The selected fields (entity requests: `position` is `[x, y, z]` in world units) or the message's fields. */
    data?: Record<string, unknown>;
    /** Player number (player_inputs group). */
    player?: number;
}

/** The match a page is showing. */
export interface MatchInfo {
    /** Match ID. */
    id: string | number;
    /** The match clock the producer's picture shows, in seconds (live), or the last clock (past matches). */
    displayClock: number | null;
    /** The tick shown (live matches). */
    tick?: number | null;
    /** How fast the match plays: 1 is real time (live matches). */
    speed?: number;
    /** Session state, e.g. 'replaying', 'streaming', 'finished'. */
    state?: string;
    /** Which input the data came from. */
    input?: 'cdn' | 'replay';
    /** Operator team names by team number (2 = Hidden King side, 3 = Archmother side). */
    teamNames: Record<string, string>;
    /** True when the producer pinned a past match. */
    pinned?: boolean;
}

/** A source page's option values from its URL, defaulted from the manifest. Numbers, booleans and player slots (`type: "player"`, 1-12) are parsed when the option declares `type`. */
export type Options = Record<string, string | number | boolean>;

/** Producer settings (manifest `settings`), as currently saved. */
export type Settings = Record<string, string | number | boolean | null>;

type Unsubscribe = () => boolean;
type ItemName<T> = Extract<keyof T, string>;

/**
 * What `connect()` returns. `State` is the shape of a Logic module's state, for `m.state` and `m.stateFor()`; without it
 * they are `unknown`. A TypeScript page calls `connect<State>()`; a JavaScript page names it on the variable, with
 * `@type {import('/sdk/module.js').ModuleClient<import('../server/index.js').State>}` above `const m = await connect();`.
 */
export interface ModuleClient<State = unknown> {
    /** This module's ID, e.g. for its own events: `${m.id}.big_purchase`. */
    readonly id: string;
    /** This page's source ID (`control` for the control panel). */
    readonly source: string;
    /** The match being shown; null until a match is known, or when `match` is not in `data.use`. */
    readonly match: MatchInfo | null;
    readonly settings: Settings;
    /** The module's server state (Logic modules); null for Sources modules. */
    readonly state: State | null;
    /** A message when the module cannot show this match (e.g. it does not support the input). */
    readonly error: string | null;
    /** A transient notice, e.g. "Preparing past matches". */
    readonly notice: string | null;
    /** True with ?demo=1: data comes from the module's demo file (manifest `demo`), nothing updates live. */
    readonly demo: boolean;
    readonly options: Options;
    /**
     * Reports only: the folders of the matches the producer selected, for `matchSummary`, `historyFor` and `stateFor`.
     * Empty when none is selected, and on every other page. With one match, `m.match`, `m.state`, `m.players` and
     * `m.history` show it. With several, which only a report with `"matches": "many"` gets, `m.match` is null.
     * Changing the selection reloads the page.
     */
    readonly matches: readonly string[];
    /** Roster and latest statistics. Requires `players` in `data.use`. */
    readonly players: {
        get(player: number | string): PlayerSnapshot | undefined;
        all(): PlayerSnapshot[];
        team(team: 2 | 3 | number | string): PlayerSnapshot[];
    };

    /** New records of a standard item, in match order, live and while a past match plays. Returns a function that unsubscribes. */
    on<K extends ItemName<StandardItems>>(item: K, fn: (record: StandardItems[K]) => void): Unsubscribe;
    /** The timeline changed (match switched, past match pinned, rewind): redraw from `history()`. */
    on(item: '$reset', fn: (client: ModuleClient<State>) => void): Unsubscribe;
    on(item: '$state', fn: (state: State | null) => void): Unsubscribe;
    on(item: '$settings' | '$match' | '$error' | '$notice', fn: (value: any) => void): Unsubscribe;
    /** The tool stopped or started answering. */
    on(item: '$online' | '$offline', fn: () => void): Unsubscribe;
    /**
     * The next moments of the active match (up to 0.75 s after `m.match.displayClock`), sent with every update, to
     * draw smooth movement between samples. Never show them early: the same records arrive again as normal events
     * when their moment comes. `tick` is how far they reach; at the newest data that is the moment shown itself.
     */
    on(item: '$ahead', fn: (ahead: { tick: number; records: Array<{ item: string; record: any }> }) => void): Unsubscribe;
    /** Module events ("<module>.<event>") and requested data (the request's `as`). */
    on(item: string, fn: (record: AnyRecord & RequestRecord) => void): Unsubscribe;

    /**
     * Earlier records of a declared item, oldest first, up to the shown moment. `from`/`to` are match-clock seconds.
     * `limit` keeps the latest N (default 250, at most 2000). Use `historyAll` for every record.
     */
    history<K extends ItemName<StandardItems>>(item: K, range?: { from?: number; to?: number; limit?: number }): Promise<StandardItems[K][]>;
    history(item: string, range?: { from?: number; to?: number; limit?: number }): Promise<Array<AnyRecord & RequestRecord>>;

    /**
     * Every record `history` can reach, oldest first, read page by page: nothing is left out however many there are.
     * Rejects, rather than return part of them, when the match keeps changing or `maxPages` is not enough.
     */
    historyAll<K extends ItemName<StandardItems>>(item: K, options?: HistoryAllOptions): Promise<StandardItems[K][]>;
    historyAll(item: string, options?: HistoryAllOptions): Promise<Array<AnyRecord & RequestRecord>>;

    /**
     * One page of `history`, counted from the first record instead of the latest: the counterpart of `historyFor`
     * for the match shown. A cursor stops working (status 409) once the timeline changes (`$reset`).
     */
    historyPage<K extends ItemName<StandardItems>>(item: K, range?: HistoryForRange): Promise<HistoryPage<StandardItems[K]>>;
    historyPage(item: string, range?: HistoryForRange): Promise<HistoryPage<AnyRecord & RequestRecord>>;

    /**
     * Read-only multi-match APIs for **reports only** (a module's `inspection` pages, not OBS broadcast sources).
     * They read stored matches and never touch the live broadcast session. Scope is this module's
     * declared `data.use` / `data.request` items. Annotation / player filters use
     * `@patrons-box/core` `filterStoredMatches` (`tags` / `series` / `opponent`, and `player`
     * by account id or name). `team` filters roster / team names locally.
     * Matches that lack a filtered field are omitted.
     */
    listMatches(filter?: LibraryMatchFilter & { forceRefresh?: boolean }, options?: { forceRefresh?: boolean }): Promise<LibraryMatch[]>;

    /** Core `meta` + roster for one stored match folder / id. Pass `{ forceRefresh: true }` to bypass caches. */
    matchSummary(id: string, options?: { forceRefresh?: boolean }): Promise<MatchSummary>;

    /**
     * Cursor-paged records of a declared item for another stored match, oldest first within `from`/`to`
     * (match-clock seconds). `limit` defaults to 250 and caps at 2000 per page — pass the returned
     * `nextCursor` to continue past that page. `truncated` is true when more records remain.
     * `forceRefresh: true` bypasses stream caches (`?refresh=1`).
     */
    historyFor<K extends ItemName<StandardItems>>(id: string, item: K, range?: HistoryForRange): Promise<HistoryPage<StandardItems[K]>>;
    historyFor(id: string, item: string, range?: HistoryForRange): Promise<HistoryPage<AnyRecord & RequestRecord>>;

    /**
     * Every record of a declared item for another stored match, oldest first: `historyFor` without the paging.
     * Rejects, rather than return part of them, when `maxPages` is not enough.
     */
    historyForAll<K extends ItemName<StandardItems>>(id: string, item: K, options?: HistoryAllOptions): Promise<StandardItems[K][]>;
    historyForAll(id: string, item: string, options?: HistoryAllOptions): Promise<Array<AnyRecord & RequestRecord>>;

    /**
     * This Logic module's saved state for another stored match (`modules/<this module id>/state.json`).
     * Returns `null` when absent, or when this is not a Logic module. Never reads another module's state.
     * `forceRefresh: true` replays the match through the module's script instead (`?refresh=1`), for a state saved
     * before the match was extracted again or the script changed. That takes longer and leaves the saved state as it is.
     */
    stateFor(id: string, options?: { forceRefresh?: boolean }): Promise<State | null>;

    /** Run a server command (Logic `mod.command`). Only the control panel page may call it. */
    command(name: string, data?: unknown): Promise<{ ok: true }>;
    /** Stop updating. */
    close(): void;
}

/** Recording-coverage metadata (same shape `/api/matches` attaches on partial broadcasts). */
export interface MatchCoverage {
    partial: boolean;
    reasons: string[];
    recordedFromClock?: number | null;
    recordedToClock?: number | null;
    gapCount?: number;
    [field: string]: unknown;
}

/** One stored match from `listMatches` (newest first). Optional annotation fields appear only when set. */
export interface LibraryMatch {
    id: string | number;
    folder: string;
    state?: string | null;
    kind?: string | null;
    teamNames: Record<string, string>;
    startedAt?: number | null;
    matchClock?: number | null;
    /** Same coverage object as `/api/matches` when the recording is partial / late-join. */
    coverage?: MatchCoverage;
    /** Winning team number when known (2 or 3). */
    winningTeam?: number | null;
    tags?: string[];
    series?: string;
    opponent?: string;
    notes?: string;
}

/** Result of `matchSummary(id)`. */
export interface MatchSummary {
    id: string | number;
    folder: string;
    meta: {
        id?: string | number;
        kind?: string | null;
        state?: string | null;
        startedAt?: number | null;
        matchClock?: number | null;
        gameStart?: number | null;
        teamNames?: Record<string, string>;
        tags?: string[];
        series?: string;
        opponent?: string;
        [field: string]: unknown;
    };
    teamNames: Record<string, string>;
    roster: PlayerSnapshot[];
}

export interface LibraryMatchFilter {
    tags?: string[];
    series?: string;
    opponent?: string;
    /** Account id, player name, or controller slot. */
    player?: string;
    team?: string;
}

export interface HistoryForRange {
    from?: number;
    to?: number;
    /** `nextCursor` of the previous page. */
    cursor?: string;
    /** Page size (default 250, at most 2000). */
    limit?: number;
    /**
     * Bypass analytics stream / summary caches (`?refresh=1`). For the match shown (`historyPage`, `historyAll`) this
     * works in reports of a stored match, and reads the whole match again: `$reset` follows, so never ask for it there.
     */
    forceRefresh?: boolean;
}

export interface HistoryAllOptions {
    /** Match-clock seconds, both included. */
    from?: number;
    to?: number;
    /** Start after this `nextCursor` of an earlier page instead of at the first record. */
    after?: string;
    /** Records per request (default and at most 2000). It does not limit how many are returned. */
    limit?: number;
    /** As for the page calls. Only the first request bypasses the caches. */
    forceRefresh?: boolean;
    /** Give up (reject) when more pages than this are needed (default 1000, two million records). */
    maxPages?: number;
}

/** One page from `historyFor` or `historyPage`. Walk with `nextCursor` until it is null. */
export interface HistoryPage<T = AnyRecord> {
    records: T[];
    /** Pass as `range.cursor` to fetch the next page; `null` when this is the last page. */
    nextCursor: string | null;
    /** True when more records exist beyond this page (same condition as `nextCursor != null`). */
    truncated: boolean;
    /** Index of the first record of this page within the filtered set. Not given for a request of the match shown. */
    offset?: number;
    /** Total filtered records for this match/item/range. Not given for a request of the match shown. */
    total?: number;
}

/** Connect this page to its module's data. The module and page come from the page's address. */
export function connect<State = unknown>(): Promise<ModuleClient<State>>;

/** One shop item in a reconstructed player build (`ui.buildAt`). */
export interface BuildItem {
    /** Item id (CUtlStringToken hash). */
    id: number;
    /** English name, internal className, or `ui.itemName(id)` fallback. */
    name: string;
    /** Shop category: weapon / vitality / spirit, or `other` when unknown. */
    slot: 'weapon' | 'vitality' | 'spirit' | 'other';
    /** Shop tier (1–4), or null when unknown. */
    tier: number | null;
    /** Listed soul cost, or null when unknown. */
    cost: number | null;
    /**
     * True for active/activatable shop items (`SHOP_META.active` / fixture `record.active`).
     * Passive items are `false`. Used to split the in-game 6×2 main grid from the 2×2 actives.
     */
    active: boolean;
    /**
     * True for Broker Christmas / holiday-event gifts (`SHOP_META.holiday`, festive className,
     * fixture `record.holiday`, or synthetic non-weapon/vitality/spirit slots).
     * Regular shop items with weapon/vitality/spirit catalog meta are never holiday.
     */
    holiday: boolean;
}

/** One hero ability in a reconstructed player build (`ui.buildAt`). */
export interface BuildAbility {
    /** Ability id (CUtlStringToken hash). */
    id: number;
    /** English name, internal className, or `ui.itemName(id)` fallback. */
    name: string;
    /**
     * False when `m_nUpgradeInfo` bits 16–19 are `0` (locked / not yet learned).
     * True for unlocked T0 (`bits === 1`) and every purchased tier.
     */
    unlocked: boolean;
    /** Ability upgrade tiers bought with ability points: 0 = locked or unlocked T0, 1–3 = T1/T2/T3. */
    tier: 0 | 1 | 2 | 3;
    /** AP spent for this tier (`0→0`, `1→1`, `2→3`, `3→8`); `0` while locked. */
    apSpent: number;
}

/** Optional 4th argument to `ui.buildAt` for team flex-slot unlocks + hero ability catalog. */
export interface BuildAtOptions {
    /**
     * `m.history('objectives')` / `historyAll('objectives')` rows. Preferred source for
     * flex unlocks: count distinct enemy `CNPC_Boss_Tier2` Walkers destroyed (plus
     * `BossKilled` without double-counting). Pass `[]` when the stream is present but
     * empty; omit / `null` to fall back to `gameEvents`.
     */
    objectives?: Iterable<AnyRecord | ObjectivesRecord> | null;
    /**
     * `m.history('game_events')` / `historyAll('game_events')` rows. Fallback when
     * `objectives` is omitted/`null`. Pass `[]` when the stream is present but empty;
     * omit / `null` (with no objectives) to skip flex tracking (defaults to 3 unlocked).
     */
    gameEvents?: Iterable<AnyRecord | GameEventsRecord> | null;
    /**
     * Player team number (`2` / `3`). Enemy Walkers are the other team; also filters
     * fallback `FlexSlotUnlocked` messages.
     */
    team?: number | null;
    /**
     * Hero id (`m_nHeroID`). When the `items` stream has not yet emitted signature /
     * ultimate `ability_added` rows, fill the 4-slot ability bar from the static
     * `signature1`…`signature4` catalog (`HERO_BUILD_ABILITIES`). Extract rows win on
     * matching ability ids.
     */
    hero?: number | string | null;
}

/** Result of `ui.buildAt(records, player, clock?, options?)`. */
export interface PlayerBuild {
    items: {
        weapon: BuildItem[];
        vitality: BuildItem[];
        spirit: BuildItem[];
        other: BuildItem[];
    };
    /**
     * Every owned shop item in exact purchase order (Map insertion order), including
     * holiday/Broker gifts. Never capped — inventories over 12 stay complete.
     */
    orderedItems: BuildItem[];
    /** Regular shop items only (`holiday === false`), in purchase order. */
    mainItems: BuildItem[];
    /** Broker Christmas / holiday gifts only (`holiday === true`), in purchase order. */
    holidayItems: BuildItem[];
    /** `orderedItems` filtered to `active === true`, still in purchase order. */
    activeItems: BuildItem[];
    /**
     * Active-item HUD capacity for this match: `5` during a holiday/Broker event,
     * otherwise `4`.
     */
    maxActiveSlots: 4 | 5;
    /**
     * True when any row in `records` (any player) references a holiday/Broker item.
     * Drives `maxActiveSlots` even if the queried player owns none.
     */
    isHolidayEvent: boolean;
    /**
     * Team flex slots unlocked (`0..3`). Prefer enemy Walker destroys in
     * `options.objectives` (1 per `CNPC_Boss_Tier2`); else `FlexSlotUnlocked` in
     * `options.gameEvents`. Always takes a late-join floor from `mainItems.length`.
     * Defaults to `3` when neither stream (or `team`) is provided.
     */
    unlockedFlexSlots: number;
    /**
     * Main inventory capacity: `9 + unlockedFlexSlots` (`9..12`). Slots above this are locked.
     */
    unlockedMainSlots: number;
    totalItems: number;
    abilities: BuildAbility[];
    totalApSpent: number;
    /** False when `records` is null/undefined/empty (e.g. selective extract without `items`). */
    hasData: boolean;
}

/** Anchor for `ui.buildHover().show` — a DOM element, a rect, or a client point. */
export type BuildHoverAnchor =
    | Element
    | { left: number; top: number; right?: number; bottom?: number; width?: number; height?: number }
    | { clientX: number; clientY: number };

/** Controller returned by `ui.buildHover(client)` for report / inspection pages. */
export interface BuildHover {
    /** Prefetch and cache `historyAll('items'|'objectives'|'game_events')` for the current match. */
    ready(): Promise<void>;
    /**
     * Show the popover for `player`. `clock == null` → Final build; otherwise Build at MM:SS.
     * `anchor` is used only for viewport-clamped placement (CSSOM left/top — no inline HTML styles).
     */
    show(player: number | string, options?: { clock?: number | null; anchor?: BuildHoverAnchor }): void;
    /** Hide immediately (pointer left the trigger). */
    hide(): void;
    /**
     * Event-delegate hover on `root` for elements matching `selector` (default `[data-player]`).
     * Player id is read from `data-player` or `data-player-id`. Optional `data-clock` or
     * `options.clock` selects a point-in-time build. Returns an unbind function.
     */
    bind(
        root: ParentNode,
        options?: {
            selector?: string;
            clock?: number | null | ((el: HTMLElement) => number | null | undefined);
        },
    ): () => void;
    /** Remove the popover node and drop the items cache. */
    destroy(): void;
}

/** Shared look and formatting helpers. */
export namespace ui {
    /** Escape text for innerHTML. */
    function escape(value: unknown): string;
    /** 27500 → "27,500". */
    function number(value: number): string;
    /** 27500 → "27.5k"; under 1000 as `number`. */
    function compactNumber(value: number): string;
    /** 1015 → "16:55"; negative → "Pre-game"; null → "--:--". */
    function clock(seconds: number | null | undefined): string;
    /** URL of a hero's portrait (from `hero` in players), or '' if unknown. */
    function heroIcon(hero: number | null | undefined): string;
    /** URL of an official item / ability icon (`GET /item/<id>`), or '' if unknown. */
    function itemIcon(id: number | string | null | undefined): string;
    /**
     * A hero's English name, from the game's own hero list. Takes the hero ID (`hero` in players), the internal class name
     * or a short name: `heroName(1)`, `heroName('hero_inferno')` and `heroName('infernus')` are all "Infernus".
     * A hero the list doesn't have yet reads "Hero 999" or "New Guy" (`hero_new_guy`). No hero (null, '' or 0) is ''.
     * Escape it before putting it into innerHTML ("Mo & Krill").
     */
    function heroName(hero: number | string | null | undefined): string;
    /**
     * An item's or ability's English name, from the same table as the names in `items`, `damage` and `kills`. Takes the ID
     * (`item` in items, `abilityId` in damage), the internal class name or a short name: `itemName(3261353684)`,
     * `itemName('upgrade_cooldown_reduction')` and `itemName('superior-cooldown')` are all "Superior Cooldown".
     * Unknown ones read "Item 123" or "New Gadget" (`upgrade_new_gadget`). Nothing (null, '' or 0) is ''.
     * Escape it before putting it into innerHTML.
     */
    function itemName(item: number | string | null | undefined): string;
    /**
     * Reconstruct a player's shop items + ability upgrades from `items` history at an optional match clock.
     * Pass `m.history('items')` / `m.historyAll('items')` rows. `clock == null` → end-of-match; otherwise keep
     * rows with `record.clock == null` or `record.clock <= clock`. Shop ownership uses `item_changed` and
     * late-join CDN `ability_*` rows with `itemType === 'upgrade'` (not `item_purchased` / `item_sold`).
     * Optional `options.objectives` (preferred) or `options.gameEvents` + `options.team`
     * drive `unlockedFlexSlots` / `unlockedMainSlots` (9 base + up to 3 flex from enemy
     * Walkers); omit them to default to all 3 flex slots unlocked.
     */
    function buildAt(
        records: Iterable<ItemsRecord | AnyRecord> | null | undefined,
        player: number | string,
        clock?: number | null,
        options?: BuildAtOptions,
    ): PlayerBuild;
    /**
     * Hit-test drawn alive hero portraits in canvas image space (Map Replay).
     * Returns the closest player whose circle contains `(x, y)`, or null.
     */
    function hitTestHero(
        hits: Iterable<{ player: number; x: number; y: number; r: number }>,
        x: number,
        y: number,
    ): number | null;
    /**
     * Shared player-build hover popover for inspection / report pages (not OBS sources).
     * Caches `client.historyAll('items'|'objectives'|'game_events')` once per match.
     * Use `bind` for DOM triggers with `data-player` (optional `data-clock`), or `show` /
     * `hide` for canvas / coordinate hovers.
     */
    function buildHover(client: ModuleClient): BuildHover;
    /** URL of the soul icon. */
    function soulIcon(): string;
    /** The team's colour: 2 amber, 3 blue. */
    function teamColor(team: number | string | null | undefined): string;
    /** The operator's team name, or the side name (Hidden King / Archmother). */
    function teamName(team: number | string, match?: MatchInfo | null): string;
    /** Adds the class `theme-<name>` to <body> (from ?theme= by default). */
    function theme(value?: string | number | boolean | null): void;
    /**
     * Keeps "Stats as of 22:05" up to date in an element. Required on every browser source. Hidden with ?clock=0 and while
     * no match clock is known. `at` gives another moment than the match clock; call the returned function when it changes.
     * `label` replaces "Stats as of", e.g. "Map as of".
     */
    function statsAsOf(client: ModuleClient, element: HTMLElement, options?: { at?: () => number | null | undefined, label?: string }): () => void;
    /** Scales an element down to fit the OBS source size (?fit=0 turns it off). Returns a function that stops. */
    function fit(element?: Element): () => void;
}

/** One loaded match from `loadMatchReports` (selection order). */
export interface LoadedMatchReport<State = unknown> {
    folder: string;
    ok: boolean;
    summary: MatchSummary | null;
    state: State | null;
    label: string;
    note: string | null;
    [key: string]: unknown;
}

/** Result of `loadMatchReports`. */
export interface MultiMatchReportBundle<State = unknown> {
    folders: string[];
    matches: Array<LoadedMatchReport<State>>;
    included: Array<LoadedMatchReport<State>>;
    excluded: Array<LoadedMatchReport<State>>;
}

/**
 * Multi-match report helpers for `"matches": "many"` inspection pages.
 * Player matching: Steam `accountId` when present; otherwise a normalized non-placeholder name.
 * Ordering follows `client.matches` (producer selection / URL order).
 */
/** Merged player row from `mergePlayers` (portrait hero + multi-hero extras). */
export interface MergedPlayerRow {
    name: string;
    account: string | null;
    in: Map<string, any>;
    /** Most-played hero across appearances; ties → most recent in selection order. */
    hero: number | null;
    /** Distinct heroes ranked by the same rule (most-played first). */
    heroes: number[];
    /** `heroes.length - 1` when more than one hero was played; else 0. */
    extraHeroCount: number;
    team: number | null;
    player: number | null;
}

export declare const multiMatch: {
    normalizePlayerName(name: unknown): string | null;
    mergePlayers(matches: Array<{ folder: string; players: any[] }>): MergedPlayerRow[];
    pickMergedHero(appearances: Iterable<[string, any]>): Pick<MergedPlayerRow, 'hero' | 'heroes' | 'extraHeroCount' | 'team' | 'player'>;
    sumFields(items: Array<Record<string, any> | null | undefined>, keys: string[]): Record<string, number>;
    rateFromTotals(part: number, whole: number, digits?: number): number | null;
    labelMatch(summary: Partial<MatchSummary> | null | undefined, folder?: string): string;
    loadMatchReports<State = unknown>(
        client: Pick<ModuleClient<State>, 'matches' | 'matchSummary' | 'stateFor'>,
        options?: {
            load?: (folder: string) => Promise<{ summary?: MatchSummary; state?: State | null; [key: string]: unknown }>;
            isOk?: (loaded: { folder: string; summary: any; state: State | null; [key: string]: unknown }) => boolean;
            missing?: (folder: string, summary: any, error: Error | null) => string;
            forceRefresh?: boolean;
        },
    ): Promise<MultiMatchReportBundle<State>>;
    matchScopedClient(
        client: Pick<ModuleClient, 'historyForAll'> & { on?: ModuleClient['on'] },
        folder: string,
        summary: Partial<MatchSummary> | null | undefined,
    ): {
        match: { id: string | number; folder: string; displayClock: number | null; teamNames: Record<string, string> };
        players: ModuleClient['players'];
        historyAll: ModuleClient['historyAll'];
        on: () => () => void;
    };
};

export declare function normalizePlayerName(name: unknown): string | null;
export declare function mergePlayers(matches: Array<{ folder: string; players: any[] }>): MergedPlayerRow[];
export declare function pickMergedHero(appearances: Iterable<[string, any]>): Pick<MergedPlayerRow, 'hero' | 'heroes' | 'extraHeroCount' | 'team' | 'player'>;
export declare function sumFields(items: Array<Record<string, any> | null | undefined>, keys: string[]): Record<string, number>;
export declare function rateFromTotals(part: number, whole: number, digits?: number): number | null;
export declare function labelMatch(summary: Partial<MatchSummary> | null | undefined, folder?: string): string;
export declare function loadMatchReports<State = unknown>(
    client: Pick<ModuleClient<State>, 'matches' | 'matchSummary' | 'stateFor'>,
    options?: {
        load?: (folder: string) => Promise<{ summary?: MatchSummary; state?: State | null; [key: string]: unknown }>;
        isOk?: (loaded: { folder: string; summary: any; state: State | null; [key: string]: unknown }) => boolean;
        missing?: (folder: string, summary: any, error: Error | null) => string;
        forceRefresh?: boolean;
    },
): Promise<MultiMatchReportBundle<State>>;
export declare function matchScopedClient(
    client: Pick<ModuleClient, 'historyForAll'> & { on?: ModuleClient['on'] },
    folder: string,
    summary: Partial<MatchSummary> | null | undefined,
): {
    match: { id: string | number; folder: string; displayClock: number | null; teamNames: Record<string, string> };
    players: ModuleClient['players'];
    historyAll: ModuleClient['historyAll'];
    on: () => () => void;
};

/** What a Logic script's `setup(mod)` receives. Callbacks must be synchronous; they run in match order. */
export interface LogicApi {
    /** Records of a declared item (standard item, module event or request), in match order. */
    on<K extends ItemName<StandardItems>>(item: K, fn: (record: StandardItems[K]) => void): void;
    on(item: string, fn: (record: AnyRecord & RequestRecord) => void): void;
    /** Save a module event with the match. Other pages and modules read it as "<module id>.<name>". `type`, `tick` and `clock` are set for you. */
    emit(name: string, data?: Record<string, unknown>, tick?: number): void;
    /**
     * Replace the state sent to the module's pages (`m.state`) and saved with the match. Must be JSON.
     * Pass a function when the state takes work to build: it runs only when the state is next read, not on every call.
     */
    setState(state: unknown | (() => unknown)): void;
    /** Called before the match is rebuilt (past matches, rewinds, reloads): clear everything here. */
    reset(fn: () => void): void;
    /**
     * After each rebuild (and once for a live session), the names of standard streams that exist for this match —
     * including empty extracts. Use this to treat present-but-empty streams as real zeros; omit a name only when
     * the stream is absent from the extract. Live sessions pass every stream the module declared in `data.use`.
     */
    extractedStreams(fn: (names: string[]) => void): void;
    /** A producer command from the control panel. `validate` may normalize or throw; valid commands are saved and replayed. */
    command(name: string, run: (data: any, event: AnyRecord) => void, validate?: (data: unknown) => unknown): void;
    /** A file the producer can download (manifest `exports`): return its text from the saved state. */
    export(name: string, run: (state: any, teamNames: Record<string, string>) => string): void;
}
