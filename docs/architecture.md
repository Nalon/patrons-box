# Module system: design

Design for broadcast modules: packages that anyone can write, share and import, each bringing its own OBS browser sources and built on match data the tool extracts. Written 2026-12-19. Section 12 tracks the build order. The repository layout from step 0 is in place.

**Goals:**
1. **Anyone can create a module.** A person or a coding agent can go from an idea to a working module without reading the tool's source.
2. **Easy to share and import.** A module is one folder or one `.zip`. Importing it is one action, and its browser sources appear ready to use.
3. **Modules can use anything the stream or replay offers**, through data the tool extracts and documents, the same on the live CDN stream and on replays.
4. **Importing someone else's module is safe by default**, and clear about the risk when it isn't.

**The decisions this design rests on** (agreed 2026-12-19, from the measurements in section 3.1):
- **The tool does all parsing and extraction. Modules never decode game data**; they only read what the tool extracted.
- **Every match's recording is kept** (Valve replay or recorded CDN fragments). It is the complete, lossless copy, so anything can be extracted again later.
- **The tool always extracts a standard set** (~20–25 MB a match) that covers most module ideas. **Modules request anything beyond it** in their manifest; the tool extracts it going forward and back-fills stored matches from their recordings.
- **The data documentation is generated from the extractor itself**, from a reference replay and CDN recording, so it stays accurate as the data grows and the game changes.

---

## 1. Two kinds of module

| Kind | What it contains | Can do | Trust needed to import |
|---|---|---|---|
| **Sources** (the default) | Manifest + browser pages (HTML/JS/CSS/images) | Show graphics from extracted data; keep settings | Low: its code only runs in browser sources and the control page, and only receives the data it declared |
| **Logic** | The above + a server script | Compute things once on the server from extracted data (tallies, records, streaks), save them with the match, rebuild them for past matches | **Trusted code**: it runs inside the tool |

Neither kind touches the game data decoder. A module that needs something the standard set lacks asks for it (section 3.3) instead of decoding it.

**Rule of thumb for authors:** start with a Sources module. Add a server script only when the graphic can't compute what it needs in the browser, or when results must be saved with the match.

## 2. What a module looks like

```
kill-list/                        one folder = one module (zip it to share)
  module.json                     manifest (required)
  README.md                       what it does, screenshots (recommended)
  sources/
    feed.html                     a browser source page
    feed.js
    feed.css
  control/panel.html              optional: a control panel, shown under Modules
  control/inspection.html         optional: a match report, a tab on each match in Matches
  server/index.js                 optional (Logic): server script
  assets/…                        images, fonts
  test/expect.json                optional: expected results on the test matches
```

Rules that keep modules portable:
- **No install step and no npm dependencies.** Anything a module uses is inside its folder (vendored libraries are fine). Importing is just copying files.
- **Only relative paths.** A module never refers to files outside its folder, except the SDK (`/sdk/…`).
- **ES modules everywhere**, both browser and server.

### 2.1 The manifest: `module.json`

```json
{
  "$schema": "/schema/module.schema.json",
  "id": "kill-list",
  "name": "Kill list",
  "version": "1.0.0",
  "author": "your-github-username",
  "github": "https://github.com/you/kill-list",
  "description": "Kill pop-ups with hero icons and the souls the kill was worth.",
  "license": "MIT",
  "api": "^1.0.0",
  "kind": "sources",

  "data": {
    "use": ["players", "kills"],
    "request": [],
    "inputs": ["cdn", "replay"]
  },

  "sources": [
    {
      "id": "feed",
      "title": "Kill list",
      "page": "sources/feed.html",
      "size": [480, 600],
      "options": [
        { "key": "team", "label": "Team", "values": [["", "Both teams"], ["2", "Team 2 only"], ["3", "Team 3 only"]] },
        { "key": "life", "label": "Pop-up seconds", "type": "number", "values": [["", "6 seconds"]] }
      ],
      "presets": [["", "Both teams"], ["?team=2", "Team 2 kills only"]]
    }
  ],

  "settings": [
    { "key": "showSouls", "label": "Show souls for each kill", "type": "boolean", "default": true }
  ],

  "control": "control/panel.html",
  "server": null,
  "permissions": []
}
```

| Field | Meaning |
|---|---|
| `id` | Unique, lower-case, `a-z0-9-`. Used in URLs and folders |
| `author`, `github` | Required: the author's GitHub username and the GitHub URL where the module is hosted |
| `description` | Required: what the module does, in 10 to 250 characters |
| `version` | Semver. Importing a newer version upgrades |
| `api` | Which module API versions it works with (semver range). The tool refuses modules it can't serve |
| `kind` | `sources` or `logic` (section 1) |
| `data.use` | Which data items it reads: standard ones (section 3.2), other modules' items, or its own requests. It only receives these |
| `data.request` | Extra data beyond the standard set (section 3.3) |
| `data.inputs` | Which inputs it works on. **Must be both `cdn` and `replay`** unless it uses data only one input has; the tool then shows a warning (the project rule) |
| `sources[]` | Its browser sources: page, suggested OBS size, URL options and ready-made presets |
| `settings[]` | Producer settings. **Modules** draws them automatically (boolean, number, text, team, player, clock), optionally grouped with a `hint` under each |
| `control` | Optional custom control panel page, shown in a frame on the module's page under **Modules** |
| `server` | Path to the server script (Logic only) |
| `permissions` | Extra access (section 7) |

A JSON Schema for the manifest (`/schema/module.schema.json`) lets editors and agents validate it as they write.

The loader reads the repository's `modules/` directory at startup and watches it while the app runs. Each folder supplies a `module.json` whose ID matches the folder name. A malformed manifest or a Logic entry that fails to load appears in the producer's Modules list. The bundled modules use the same loader.

## 3. Data: recording, standard set, requests

### 3.1 How big "everything" is (measured)

Extracting everything from a full 32-minute match (replay 151783842; observed sizes in [packages/server](../packages/server/src/modules/observed_extract_sizes.json) and [research](../research/observations/observed_extract_sizes.json), [extract_all.mjs](../research/scripts/extract_all.mjs)) as compressed JSON lines:

| | Size |
|---|---|
| **Everything** | ~310 MB compressed, 2.2 GB uncompressed; 65 million entity field changes, 1.24 million messages, 1.48 million player inputs |
| The recording itself | Replay 219 MB; CDN fragments 284 MB (157091040) |
| Everything minus animation pose and camera shake | ~224 MB |
| **Data with game meaning** (scoreboard, rules and teams, abilities and items, damage, currency, game messages, string tables) | **~18 MB** |

The bulk is motion and animation: hero pawns 113 MB (36% animation pose, ~19% aim/camera angles, ~25% positions), lane troopers 65 MB, player inputs 56 MB, effects and sounds 22 MB, other NPCs and entities 34 MB. Extracting everything took 53–69 s a match, about 30× faster than real time. Both inputs came out about the same size.

Hence: keep the recording (it already is "everything"), always extract the small, meaningful part, and extract the heavy parts only when a module asks.

### 3.2 The standard set (API v1)

Always extracted, for every match, live and from replays. Every event has `type`, `tick` (64 per second) and `clock` (match seconds as the in-game HUD shows them, held during pauses; core `MatchClock`). Players are referred to by **controller index** (any integer ≥ 1; slot from 0 up + 1, no fixed max; usually 1–12); `players` gives names, teams and heroes.

| Item | Contents | Rate | Built from (catalog section) |
|---|---|---|---|
| `match` | Match ID, input (`cdn` / `replay` / `archive`), team names, game start, state (`live` / `finished`), game phase, pauses, winner at game over | Rare | Game rules, `GameOver` (sec. 2) |
| `players` | Roster (name, team, hero) and **all controller stats on every change**: souls, net worth, kills, deaths, assists, last hits, denies, level, alive, health, respawn time, hero damage, healing, objective damage, ultimate cooldown | On change (~4 MB a match) | Controllers (sec. 4) |
| `kills` | Victim, killer, assisters, souls for the kill (final blow / assists / team share), everyone's net worth just before, killer ability, first blood, victim streak, respawn duration | Per kill | `HeroKilled`, `CurrencyChanged` (sec. 9, 14); `m_flRespawnTime` / `m_iKillStreak` on controllers |
| `currency` | Every soul gain and loss: player, amount, source (kill, assist, orbs, bag, spending…; unidentified sources as numbers), new value | ~30k a match | `CurrencyChanged` (sec. 14) |
| `damage` | Every hit: attacker, victim (player number, or unit type), amount, before reductions, crit, category (bullet / spirit / …), ability, victim health after, position | ~60k a match | `Damage` (sec. 9a) |
| `items` | Purchases and sells, ability points, ability and item cooldowns and charges | Per change | `ItemPurchaseNotification`, `AbilitiesChanged`, ability entities (sec. 6, 9) |
| `abilities_used` | Big abilities (`ImportantAbilityUsed`), stuns/silences (`AbilityNotify`) | Per use | sec. 9 |
| `objectives` | Boss and building kills and damage, Mid Boss spawn and kill, Rejuvenator, objective health on change, Soul Urn lifecycle (`urn_spawn` / `urn_pickup` / `urn_drop` / `urn_steal` / `urn_deliver` / `urn_expire`) | Per event | `BossKilled`, `BossDamaged`, `MidBossSpawned`, `RejuvStatus`, boss entities, `CCitadelItemPickupIdol` / `CCitadel_Ability_GoldenIdol` / return triggers (sec. 8–9) |
| `positions` | All 12 heroes' world and minimap position, 4 times a second | 4/s | Hero pawns (sec. 5), calibrated (catalog sec. 13) |
| `modifiers` | Buffs and debuffs on heroes (start, end, source) | Per change | `ActiveModifiers` string table (sec. 11) |
| `soul_bags` | Bag drop, claim (picker, stolen/recovered), expiry; derived by the tool (today's detector) | Per bag | sec. 7, 14 |
| `game_events` | Every other game message with game meaning (kill streaks, respawns, flex slots, announcements…), as decoded | Rare | sec. 9–10 |

Measured standard-set size: ~18 MB a match of decoded game data plus positions; ~20–25 MB stored.

Not in the standard set (request it, section 3.3): every-tick motion, animation, aim angles, player inputs, troopers and creeps, effects and sounds, the observer camera, chat and pings (`comms`, needs a permission, section 7).

Data formats are versioned with the API: adding a field is a minor version; renaming or removing one is a major version.

### 3.3 Requesting more data

A module names extra data in `data.request`, choosing from the generated data reference (section 4). Each request becomes a data item the module can `use`.

```json
"request": [
  { "as": "aim",        "entity": "CCitadelPlayerPawn", "fields": ["m_angEyeAngles"], "rate": "8/s" },
  { "as": "troopers",   "entity": "CNPC_Trooper", "fields": ["position", "m_iHealth", "m_lifeState", "m_iTeamNum", "m_iLane"], "rate": "2/s", "where": { "m_lifeState": 0 } },
  { "as": "inputs",     "group": "player_inputs" },
  { "as": "chase",      "message": "citadeltv_chase_hero" }
]
```

| Kind | Selects | Notes |
|---|---|---|
| `entity` | Fields of an entity class, at a rate (`change`, or `N/s` sampled), optionally filtered | Field names as in the reference. `position` = the decoded world position. An index range (`m_vecFOWEntities.0000..0039.m_nPosX`) stands for each field in it |
| `message` | A user message or game event by name | Decoded gameplay fields. Transport and voice payloads are unavailable. Personal fields are stripped. |
| `group` | A ready-made heavy group: `player_inputs`, `hero_motion` (every-tick position and angles), `effects`, `troopers`, `creeps`, `observer` | Sizes shown in the reference |

How the tool handles requests:
- **Ranges are written out when the manifest is read** (`request-reference.js`), before fields are checked against the reference. A request's hash comes from the full names, so a range and the same fields listed by hand share one extracted stream. The limit of 128 fields per request applies to the full names.
- **Cost is shown before installing**, from the reference's measured sizes, e.g. "player inputs: ~55 MB per match, extracted for every match while installed".
- **The tool extracts the union** of the standard set and every installed module's requests, in one pass, live and when reading replays. Identical requests from different modules are extracted once.
- **Back-fill:** after approval during install, update or a separate prepare action, a worker reads retained recordings and builds the missing requests. It verifies backups of the affected files before replacing them. The module's sources show "preparing past matches" during the job.
- **Uninstalling** stops future extraction of data no other module requests. Already extracted data is kept until the user clears it.
- **Input-specific data:** a request for something only one input carries (e.g. `citadeltv_chase_hero`, CDN only) is marked in the reference, and the module gets the "not on replays" warning. The install review also shows when a selector was absent from a reference recording. Extraction still checks that input on other matches.

### 3.4 Per-match storage

```
data/<match>/
  recording/               the lossless copy: CDN fragments, or a link to data/_replays/<id>.dem.compressed
  extract/
    index.json             what was extracted: items, standardItems, requests, gaps, tool version, game build, time
    standard/<item>.jsonl.zst
    requested/<request-hash>.jsonl.zst
    requested/<request-hash>.seek.json
  events.jsonl             generic detected-event journal (not owned by any module)
  modules/<id>/            a Logic module's state, emitted events and producer corrections
  meta.json                match info
```

- **Recordings policy.** Keep all recordings until the producer deletes the match (section 15). The other exception is a broadcast the producer replaces with its full replay (below). A CDN session archives the fragments it receives, including available backfill. Fragments that expired before the session started are unavailable. Each fragment is written to a temporary file and renamed, so an archived fragment is always complete. Requests time out after 10 seconds; the session then reports `waiting`, keeps retrying, and skips a fragment only when the CDN no longer has it (status `gap`). Reading an archive with missing fragments goes on at the next archived full fragment. `extract/index.json` lists what was missing as `gaps: [{ from, to }]`: `from` is the first missing fragment and `to` the one reading went on at (`null` if nothing after the gap could be read); fragments are 3 seconds each. `[]` means the archive had no gaps. Replays have no `gaps` entry, and neither do broadcasts extracted by an older version. `status` is `complete` either way: everything the archive holds was read.
- **Partial recording coverage.** `packages/server/src/match-coverage.js` attaches a cached `coverage` object on stored match rows (`storedMatches` / WS `matches` / `GET /api/matches`) and on `GET /api/matches/:folder` (`getMatch`). It applies only to non-live `kind: 'broadcast' | 'archive'` matches without `meta.replacedFrom`. Live sessions, `.dem` replays, and matches upgraded by replace-with-replay omit `coverage`. Shape: `{ partial, reasons, recordedFromClock, recordedToClock, gapCount }` where `reasons` is a subset of `'late-start' | 'gaps' | 'ended-early'`, `partial === reasons.length > 0`, `recordedToClock` is `meta.matchClock ?? null`, and `recordedFromClock` is the earliest non-null event clock (head-read of `events.jsonl`, else a standard extract stream). `'gaps'` uses `extract/index.json` `gaps` when the key exists, otherwise `archiveGaps()` on `recording/fragments/`. `'late-start'` is when the earliest archived fragment is well after `recording/last_sync.json` `signup_fragment` (default baseline fragment `1`), or when fragments are absent and `recordedFromClock > 60`. `'ended-early'` is `meta.state` in `closed` / `error` / non-live `streaming` / `waiting` / `starting`, or extract `status` `partial` / leftover `recording` — never `ended` alone. The cache is keyed by `meta.json`, `extract/index.json`, fragments dir, `events.jsonl`, and `last_sync.json` mtimes, and is cleared by `invalidateMatchList`, `invalidateCaches`, match deletion, and the replace-with-replay swap.
- **Replacing a broadcast with its replay.** `packages/server/src/replace-with-replay.js` turns a recorded broadcast into Valve's full replay of the same match, in the same folder (`POST /api/matches/<folder>/replace-with-replay`, section 15).
  - **Staging.** The replay is read into `data/_replace-<folder>-<random>/`, which match lists ignore, by the import worker (section 6). Two renames then swap the folders: the old one becomes `_replace-<folder>-<random>.previous` and is deleted. A failure before the swap leaves the match as it was. After a crash, the next start deletes what was left, and puts a `.previous` folder back if its match folder is missing.
  - **Kept.** `startedAt`, `endedAt`, team names, annotations and any other field of `meta.json`, read again right before the swap; files in the match folder the app does not know.
  - **From the replay.** `id`, `matchId`, `kind: 'demo'`, `state`, `matchClock`, `gameStart`, `clockAnchors`, `players`, `extract/`, `events.jsonl`, `modules/<id>/`, and `recording/replay.json`, which points to `data/_replays/<matchId>.dem.compressed`. `replacedFrom: 'broadcast'` and `replacedAt` (ISO time) record the replacement. After the swap, `coverage` is omitted (the match is no longer a partial broadcast).
  - **Gone.** `recording/fragments/`. While it exists, `findRecording` reads the broadcast rather than the replay.
  - **Corrections.** Each `manual.jsonl` becomes `manual.before-replace.jsonl`, which nothing reads: corrections apply at ticks of the broadcast.
  - **Import queue projection.** Replace jobs stay out of the regular `importQueue` FIFO (so download/read ordering and `POST /api/import-remove` never touch them). Active and recently finished jobs are tracked on `app.replaceJobs` and projected into `importQueueStatus()` (WS `import-queue`, WS `matches`, `hello`, `GET /api/matches/import-queue`) as `{ kind: 'replace', folder, matchId, mode: 'replace', status, stage, received, total, error, enqueuedAt, updatedAt }`. Stage → status: `lookup` / `download` / `ready` → `downloading`; `waiting` → `waiting`; `extracting` → `extracting`; `done` / `error` unchanged. Finished jobs are retained ~10 minutes like regular imports. Existing `replace-progress` events are unchanged for `ReplaceWithReplayDialog`.
- **Re-extraction backups.** The `npm run reextract` script copies each match's `extract/` and `meta.json` to `data/_reextract-backup/run-*/<folder>/` before core touches it, and puts back whichever is missing when a match fails or the run is interrupted (`packages/cli/lib/reextract-backup.mjs`). A process killed in the middle of the `extract/` swap leaves the old folder as `.extract-previous-*`; the next `reextractMatch` on that match restores it, or deletes it when the new extract is complete.
- **Selective standard streams.** Extraction can write a subset of `standard/` (CLI `--use`, or the union of installed modules' `data.use`). `data.use: ["*"]` means every standard stream. `extract/index.json` records `standardItems: [...]` for the streams that were written; helpers `getExtractedStandardItems` / `findMissingStandardItems` detect gaps when module demands grow.
- **Re-extraction.** `npm run reextract` and core `reextractMatch(dataDir, folder, opts)` rebuild standard extracts from retained recordings into a staging directory, then atomically swap `extract/`. Provenance and operator annotations on `meta.json` (`tags`, `series`, `opponent`, `notes`) are preserved, including changes saved while it runs. Replay parsing can run in a `worker_threads` Worker (`--worker` / `useWorker: true`) so the HTTP/WS loop stays responsive. Requested files contain indexed Zstandard frames for clock-bounded reads. A replay's file header supplies the game build when available. A missing build is recorded as `null`.

## 4. Documenting the data: the generated reference

Accuracy comes from generating the reference from the extractor, not writing it by hand.

**`npm run data:reference`** reads a reference replay and a reference CDN recording (kept with the tool, refreshed after game patches) and writes:
- [The generated data reference](data-reference.md) for people and agents, and **`/api/data`** for the full JSON catalogue.
- For **every standard item**: every field with type, meaning (hand-written, kept in the extractor next to the code that produces it), a real example, how often it's present, rate per match, size per match, and whether it was seen on CDN, replay or both.
- For **everything requestable**: every entity class and field, message and game event, with type, change rate, size per match, an example value, inputs it appeared on, and a meaning where known (else "unidentified").
- **A diff against the previous reference**, so after a game patch it's clear what was added, removed or changed.

[The data catalog](data-catalog.md) stays as the human guide (sources, the focus index, explanations of tricky data) and links to the generated reference for exact field lists.

**Rules for adding data to the standard set:** it must be measured on both a replay and a CDN recording; it gets a hand-written meaning; the reference is regenerated in the same change.

## 5. Browser side: the module SDK

Every source and control page loads one script:

```html
<script type="module">
  import { connect, ui } from '/sdk/module.js';

  const m = await connect();                     // the module and page are known from the URL
  ui.theme(); ui.fit();                          // shared look: dark/light theme, fit to the OBS source size

  m.on('kills', (k) => {                          // live, and replayed in step with the clock for past matches
    const killer = m.players.get(k.killer);
    show(`${killer.name} killed ${m.players.get(k.victim).name}`, ui.heroIcon(killer.hero));
  });
  m.on('players', () => redraw(m.players.all())); // the latest stats for each player
</script>
```

| SDK | What it gives |
|---|---|
| `connect()` | Opens the live connection for this module, with only its declared data |
| `m.match` | Match info and the current match clock |
| `m.players` | Roster and latest stats: `get(n)`, `all()`, `team(2)` |
| `m.on(item, fn)` / `m.history(item, {from, to})` | New records / earlier ones. When a past match is pinned, history is that match's |
| `m.historyAll(item, {from, to})` | Every earlier record, past the 2,000 one `history` call returns |
| `m.state` | The module's server state (Logic), kept up to date. Typed by `connect<State>()` |
| `m.settings` | Producer settings, updated live |
| `m.options` | This source's URL options, parsed and defaulted from the manifest. With `?options=saved` the server redirects to the options saved in Studio, and the SDK reloads the page when they change |
| `m.command(name, data)` | Calls a server command (Logic), e.g. a correction from the control panel |
| `ui.*` | Shared look and helpers: hero / item icon URLs (`heroIcon`, `itemIcon`), soul icon, hero, item and team names, `buildAt` (player shop + ability upgrades from the `items` stream), team colours, number and clock formatting (`27.5k`, `16:55`), theme, fit-to-size, safe HTML escaping |
| `m.demo` | `true` with `&demo=1`: the SDK serves the module's sample data or a built-in sample match, so graphics can be designed without a game |

The current SDK polls a per-page endpoint for live snapshots and events. Each page gets a scoped token and runs with an opaque origin. The policy admits its SDK and module assets, hero icons, and its own feed. `m.history(item, { from, to, limit })` returns records in match order within the requested clock range. The default limit is 250 and the maximum is 2,000. `m.historyAll` walks the same endpoint page by page (`paged=1`, oldest first). Its cursors carry the item and the timeline (`context`) they were counted in, so one from before a rewind or match switch gets a 409 and the SDK starts over. Use `m.on('$reset', …)` when a pin, match switch or rewind changes the timeline, and `m.on('$state', …)`, `m.on('$settings', …)` and `m.on('$match', …)` to redraw when those values change. On reports and control pages the SDK shows a loading indicator while reads are pending; broadcast sources never show one.

## 6. Server side (Logic)

```js
// server/index.js
export default function setup(mod) {
  const best = new Map(); // player -> longest kill streak

  mod.on('kills', (k) => {                      // extracted data, in match order
    // ... update state ...
    mod.emit('streak', { player: k.killer, length: 5 }, k.tick); // saved with the match
    mod.setState({ best: Object.fromEntries(best) });            // sent to the module's pages
  });

  mod.reset(() => best.clear());                // called before rebuilding from stored data
  mod.command('clear', () => { best.clear(); mod.setState({ best: {} }); });
}
```

- **State is rebuilt from stored data**, so past matches and re-extraction work: the tool replays the module's data items through `setup` again.
- **Module events are data items too:** other modules can `use` them as `"<module-id>.<item>"`.
- **Errors are contained:** each call is wrapped; a module that keeps throwing is switched off for that match, and **Modules** says so. Slow modules are reported.
- **Active match in the main process, stored matches in workers.** The active match runs through every enabled module in the app's own process. Stored matches (reports, a pinned overlay, exports, multi-match reads) are replayed in up to three worker threads (`packages/server/src/modules/stored-pool.js`), so a slow module can't hold up Studio or the live graphics. A module's reads always go to the same worker. A worker that answers nothing for 120 seconds is replaced, and the pages waiting on it get an error and retry.
- **Finished matches are imported in their own worker.** A `final` import runs in one worker thread (`match-import.js` starts `import-worker.js`), beside the active match and without touching `App.session`. The worker runs the same `Session` class with every enabled Logic module, so `extract/`, `meta.json`, `events.jsonl` and `modules/<id>/` come out the same as when the match is opened. Changes to the installed modules and team names reach it while it reads.
- **One writer per match folder.** Until the import is done, `App.importing` holds its folder, and the match list reports it as `downloaded`, so nothing opens a report on it, pins it, re-extracts it or prepares past-match data in it. An import of the active or pinned match fails with a reason. Opening a match that is being imported stops the worker first. A broadcast being replaced with its replay stays usable: `App.replacing` holds its folder, a worker writes only to the staging folder, and the swap is refused if the match was opened, pinned, imported, re-extracted or being deleted meanwhile. Replays for replacements are read one at a time, but can be read beside an import. While a match is being deleted, `App.deletions` holds its folder and it counts as gone, and the deletion takes its turn in the same `App.sessionChange` queue as opening and closing matches; a match being replaced can't be deleted until that finishes. `Session.stop()` and `MatchImport.stop()` resolve once nothing reads the recording or writes to the folder anymore: parser, `bzip2`, CDN requests and write streams included.
- **Only what a page needs is replayed.** A stored match runs through the module that was opened, plus any modules whose events it reads. Each worker caches the result per match and module, so editing one module doesn't discard the others.
- **State can be lazy.** `mod.setState(() => state)` builds the state when it is next read (a page poll, a save or an export), not on every call.

Logic callbacks run synchronously to preserve match order. A module can register `mod.export(name, handler)` and advertise the export in its manifest. `mod.command(name, handler, validate)` can normalize or reject producer input before the command is journaled at the display tick. Valid commands replay with the match. The host saves `state.json`, `manual.jsonl` and `module-events.json` under the match's `modules/<id>/`. The producer sees slow calls and disabled Logic modules. A callback that never returns can still block the host process while its match is active (for a stored match, only its worker), so Logic code must be trusted.

## 7. Permissions and trust

| Permission | Allows | Enforced how |
|---|---|---|
| (none) | Declared data, own settings, own files | The tool only sends declared data to the module's pages |
| `comms` | Chat and ping data | Tool-enforced. Each reviewed package checksum needs separate organizer approval before extraction or delivery. |
| `network` | Browser pages loading from other websites (e.g. a stats API) | Pages are served with a Content Security Policy that blocks other sites unless granted |
| `logic` | Running a server script | **Not enforceable.** Server code can do anything the tool can (read files, use the network). The install dialog says so plainly, like installing any program |

Importing someone else's module:
1. The tool reads `module.json` and **shows** name, author, GitHub URL, description, version, kind, data used and requested (with the extra size per match), permissions, the browser sources it adds, and a checksum of the package.
2. For `logic` modules, a clear warning: "This module runs code on this computer. Only import modules from people you trust."
3. Only after confirmation is the module copied into `modules/<id>/`, switched on, and back-fill started. `modules.lock.json` records each installed module's version and checksum, so a setup can be reproduced on another PC.

## 8. Browser sources from modules

When a module is imported, its sources join the tool's source list automatically:
- **Address:** `http://127.0.0.1:8787/m/<module>/<source>?<options>`, e.g. `/m/kill-list/feed?team=2`.
- **Studio:** each enabled module's sources appear in the Sources list; selecting one shows its suggested OBS size, editable options and presets. Page options are saved by module and source.
- **`/broadcast`:** **Send to Program** and **Go live** in Studio set the program output, with each source's saved options. The page layers the routes in `settings.broadcastSources[]`, last one in front (kept in sync with `settings.broadcast`) and hidden together while `settings.broadcastBlank` is on, each transformed by `settings.sourcePositions[route]` (`x`, `y`, optional `width` / `height` / `scale` / `opacity` 0–1). Each layer is a percentage box in 1920×1080 canvas space. Omitted `width`/`height` default to the module's native `size` (1920×1080 only when the source has no declared size). Studio `scale` expands the layer box so `overflow: hidden` does not clip. The iframe stays at the native size and is CSS-scaled into that box. `snapshot()` / WS `hello` include `sourceSizes` (`{ [route]: { width, height } }`) from each source's manifest `size`, defaulting to 1920×1080.
- **Preview:** shows every Program layer plus the staged source at their Preview positions, so the next composition can be arranged and reordered before **Send to Program** pushes it, with all pending Preview positions, to Program. **Sample data** loads each module's demo in the preview.
- **Removing a module** removes its sources from the list. An OBS source still pointing at it shows a small "module not installed" note instead of a blank page.

## 9. Sharing and importing

| Way | How |
|---|---|
| **Zip** | `npm run module -- pack kill-list` makes `kill-list-1.0.0.zip` |
| **Install a module** | Copy its unpacked folder into `modules/`, or use `npm run module -- add` for a reviewed package |
| **Import from a URL** | Same, with an HTTPS link to a ZIP or a public GitHub repository |
| **Update** | Import a newer version; settings are kept; new data requests are back-filled |
| **Turn off / remove** | Disable in **Modules** or remove the folder from `modules/`. Saved match data stays in place. |

A shared list of community modules (an index file in a public repository) can come later; nothing above needs it.

## 10. Creating modules with an agent

Everything below works for a person too.

1. **`npm run module -- new <id> [--kind sources|logic|analytics] [--author <GitHub username>] [--github <repo URL>]`** creates a working module from a template with a manifest, a live source (or, for analytics, a report), a README, test files, and a prompt for a coding agent.
2. **[docs/module-guide.md](module-guide.md)**: one page written for agents: module layout and how files are served, manifest, the SDK, how to find data ([data-reference.md](data-reference.md), `/api/data`), how to request more, the rules (both inputs, no dependencies, relative paths), a checklist and common errors.
3. **Machine-readable references:** `/schema/module.schema.json`, `/api/data` (every item with real examples and sizes), and the SDK's TypeScript definitions (`/sdk/module.d.ts`, with record types in `/sdk/data.d.ts` generated alongside the reference).
4. **`npm run module -- dev <id>`** reloads the module's pages and server script when files change, against a stored match played back at any speed. It rebuilds Logic state from the match so far.
5. **`npm run module -- test <id>`**, the agent's feedback loop:
   - checks the manifest against the schema, the module for missing files and outside paths, and that every `use` and `request` exists in the data reference;
   - runs the module on the newest stored **replay** and **live (CDN) recording**, skipping an input there is no match for;
   - reports errors, the events and state it produced (compared with `test/expect.json` if present), and the extra extraction size its requests cost;
   - opens every browser source headless with live and demo data and saves screenshots (in `modules/.test-output/<id>/`, outside the package), so the agent can see what it built. Page exceptions and blocked requests fail the test.
6. **`npm run module -- pack <id>`** validates again and makes the zip.

A good prompt for an agent: "Read docs/module-guide.md and docs/data-reference.md, create a module that shows X, run `module test` until it passes, and show me the screenshots." `module new` prints a fuller one.

## 11. The soul tracker as a module

| Previous implementation | Module implementation |
|---|---|
| `soul-bags.js` detector | The tool's `soul_bags` standard item (bag detection stays in the tool, so other modules can use it) |
| `kills.js`, `net-worth.js`, `roster.js` | The tool's `kills` and `players` items |
| `bag-stats.js` | The soul tracker's server script (Logic): tallies and biggest drop, from `soul_bags`, `kills`, `players` |
| Built-in table, teams and biggest-drop views | Sources in the module manifest |
| Corrections and reset on the control page | `mod.command(...)` + its control panel |
| CSV export | A module export, offered under **Modules** and in a match's **More** menu |
| `check-math.mjs` | The module's ledger test, available through `npm run check-math` |
| Clock label setting | Manifest `settings` |

Use `/broadcast` for the global output or a dedicated `/m/soul-tracker/<source>` URL. The operator guide lists the addresses for updating OBS scenes.

## 12. Build order

Each step keeps the tool working and is tested on a replay and a CDN recording.

0. **Repository layout** (section 16, implemented): workspaces, project tooling and file moves. The default data directory is `data/`, with the original files and formats preserved.
1. **Per-match storage layout** (section 3.4, implemented).
2. **The standard extractor** writes `extract/standard/` and feeds the existing soul tracker. `npm run reextract` rebuilds matches from their recordings.
3. **The generated data reference** uses a recent replay and CDN recording (today replay 157835743 and broadcast 158116092; `--replay <match ID>` and `--archive <folder>` choose others). `npm run data:reference` writes the [reference](data-reference.md), the snapshot served at `/api/data` and `packages/sdk/data.d.ts`. The SDK types keep every type seen by earlier references too, so changing the reference matches never narrows them.
4. **Module loader and browser SDK** are implemented.
5. **Logic scripts and per-module storage** are implemented. The soul tracker lives in `modules/soul-tracker/`, and previous overlay URLs redirect to the module's sources.
6. **Data requests** (section 3.3): selectors, union extraction, cost shown at install, and approved back-fill.
7. **Import, export and the permissions dialog**, plus `modules.lock.json` with the reviewed SHA-256 checksum.
8. **Authoring tools** (implemented): `module new/dev/test/pack`, [the module guide](module-guide.md), TypeScript definitions.
9. **Fill out the standard set** (implemented): `items` with the item name table from deadlock-api's list, and `positions` calibrated against the server's hit positions and Valve's death positions. `currency`, `damage`, `objectives` and `modifiers` came with step 2.

## 13. Open questions

- **Storage format:** compressed JSON lines (measured above, simple) or a binary/columnar format (smaller and faster for heavy requests)? JSON lines is enough for the standard set.
- **A community index:** who hosts it, and should listed modules be reviewed?
- **Several modules on one OBS source:** `/broadcast` layers every route in `settings.broadcastSources[]` (synced with `settings.broadcast`). Per-route `sourcePositions` can offset, resize, and scale each iframe against its native `sourceSizes` entry.
- **Item and ability names** (decided 2026-12-19): the table comes from deadlock-api's public item list (`npm run data:items`), checked against the game's hash. It depends on deadlock-api updating after patches; the game files remain a fallback. Hero names come from the same service (`npm run data:heroes`). Both commands also write `packages/sdk/name-table.js`, which `ui.heroName` and `ui.itemName` read in the browser.
- **TypeScript** (decided 2026-12-19): plain JS templates with type definitions (`/sdk/module.d.ts`) and a `jsconfig.json` for editor checking. No build step.

## 14. Producer SPA serving (`/app` and shell routes)

The HTTP server keeps API, module, SDK, static, broadcast, hero, and SSE handlers ahead of the producer shell. After those:

| Route | Behaviour |
|---|---|
| `GET /app/*` | Static files from `packages/server/public/app/` (override with `startServer(app, port, { appDir })`). Path traversal is rejected. `/app/assets/*` gets `cache-control: public, max-age=31536000, immutable`; other `/app/*` files get `no-cache`. |
| `GET /`, `/control`, `/studio`, `/matches`, `/matches/*`, `/modules`, `/modules/*`, `/analytics` (old links; the SPA redirects to `/matches`) | SPA shell: serve `appDir/index.html` with `200`, `cache-control: no-cache`, and the strict static CSP. When the UI build is missing, return `503` with a plain-text hint to run `npm run build`. |

Unknown non-SPA paths (for example `/unknown`, `/api/unknown`, `/app/missing.js`, `/app/../control.html`) return `404`. Query strings such as `/control?match=<folder>` are preserved by the browser; routing uses the pathname only.

## 15. Match intake endpoints (Add Match)

The producer's **Add match** dialog has three modes. Each one that opens a match ends in the same `App.startSession(...)` queue, so a new match always closes the previous one cleanly. Match IDs read for their final stats don't open one: a worker reads them (section 6). All are local-only `POST`s (the same `fromApp` origin check as other `/api/*` writes).

| Mode | Endpoint | Server code |
|---|---|---|
| Match IDs | `POST /api/finished-match`, `POST /api/matches/import-batch` | FIFO import queue in `main.js` (`enqueueFinishedMatches`): `final` → `MatchImport` (worker), `follow` → `App.startSession` once no match is running, `download` → nothing more |
| Manual CDN stream | `POST /api/connect` | `connect-input.js` → `App.command('connect')` → `Session({ kind: 'broadcast' })` |
| Local replay file | `POST /api/replay-upload` | `replay-upload.js` (+ `multipart.js`) → `App.openUploadedReplay` → `Session({ kind: 'demo', uploaded: true })` |

A stored broadcast can also be replaced with its replay; see `POST /api/matches/<folder>/replace-with-replay` below.

**`POST /api/connect`** takes JSON `{ url | input, cdn?, matchId?, backfill? }` (`url` wins over `input`). `parseConnectRequest` rejects non-objects, empty input, and any scheme other than `http:` / `https:` (for the input and for `cdn`) before calling core `parseBroadcastInput(input, cdn ?? --cdn)`. Parse errors become `400 { error }`. `matchId` must be the numeric prefix of the `matchId_key`. It is stored as `meta.matchId`. `backfill` is passed to the session only when it is a boolean (otherwise the `--backfill` default applies). The session receives the resolved URL, so a custom `cdn` is kept in `meta.url` for **Reconnect**. Reply: `{ ok: true, session: { id, kind: 'broadcast', url, matchId } }`.

**`POST /api/replay-upload`** accepts two bodies:

- `application/octet-stream` with `?name=` (or `X-Filename`) and `?mode=`.
- `multipart/form-data`, read by a small streaming parser (`multipart.js`, no dependency). The file part is `file`, `replay`, or the first part with a filename, and a `mode` field may come before or after it. Part bodies go chunk by chunk to the destination, so memory use stays flat.

Rules, in order:

- Content type and `mode` are checked first (`final` by default, otherwise `final` | `follow`).
- The file name is sanitized: last path component only, `[A-Za-z0-9._ -]`, no leading dots, a lowercase replay extension (`.dem`, `.dem.bz2`, `.dem.zst`, `.dem.compressed`). Anything else is `400`.
- A declared `Content-Length` above 4 GB is `413` before any byte is read.
- A concurrent upload is `409` (`app.uploadingReplay`).
- Bytes are counted while they are written to `data/_upload-<random>/<id>_<nonce>.dem` (opened with `wx`, so it never overwrites). Passing 4 GB aborts with `413` whether or not `Content-Length` was sent. Fewer than 8 bytes is `400`.
- `demoFormat` must recognize the magic bytes (`400` otherwise).
- `openUploadedReplay` moves the file into the match's `recording/`, clears that folder's caches, and broadcasts `matches` to control clients.
- The temporary directory is removed in every outcome.
- When a request is rejected before its body was read, the server drains the rest for a grace period before closing the socket, so clients see the JSON error instead of a connection reset.

Reply: `{ ok: true, match: { id, folder, filename, mode, size } }`.

**`POST /api/matches/<folder>/replace-with-replay`** takes no body and answers when the replay has taken the broadcast's place (`replace-with-replay.js`). That can take minutes, and it goes on if the page is closed.

Reply: `200 { ok: true, folder, matchId, kind: 'demo', replacedFrom: 'broadcast', replacedAt, archivedManualCorrections, matchClock, players }`. `matchId` is a string, `replacedAt` an ISO time, `matchClock` seconds and `players` a count. `archivedManualCorrections` says whether producer corrections were set aside.

Every failure is `{ error }`, with a sentence for the producer, and leaves the match as it was:

| Status | When |
|---|---|
| `400` | Invalid folder name, not a recorded broadcast (already a replay), or a folder name without a numeric match ID |
| `403` | Not sent from the local producer page |
| `404` | No such match folder, or no replay: unknown to the Deadlock API, or no longer on Valve's server |
| `409` | Open in Studio, pinned to the graphics, being imported (this match ID), re-extracted, prepared for a module, already being replaced or being deleted, or its files are in use. Checked at the start and again before the swap |
| `429` | The Deadlock API is rate limiting replay lookups |
| `500` | The replay can't be read or has no match data, or the files can't be written |
| `502` | The Deadlock API or Valve's server can't be reached, answers with an error, or the download fails |
| `503` | The app is closing |

Control pages get `replace-progress` over the WebSocket: `{ folder, matchId, stage, ... }`. `stage` is `lookup`, `download` (with `received` and `total` bytes; `total` can be `null`), `ready` (the replay is on disk, with the same two fields), `waiting` (another replacement is being read), `extracting`, then `done` or `error` (with `status` and `error`). A request refused at the start sends none. `matches` follows every run that started, before `done` or `error`. The same run is also projected into `import-queue` as a `kind: 'replace'` row (see Partial recording coverage / Import queue projection above); byte ticks are throttled on that projection only.

### Deleting a match

**`DELETE /api/matches/<folder>`** (same origin check) calls `deleteMatch(app, folder)` in `packages/server/src/match-deletion.js`. Anything else that removes matches must call that function too, so there is one set of rules for what may be removed.

1. **Check.** `assertSafeMatchId`, then: something is stored (a real folder in the data folder, or `_replays/<id>.dem.compressed` for `<id>-demo`), its real path is inside the data folder, it isn't downloading, it isn't being re-extracted through the app, and it isn't being replaced with its replay. A refusal changes nothing.
2. **Tear down.** Waiting imports of the match leave the queue and the overlay is unpinned. Then, in turn with other session changes, the active session is closed and an import reading the match is stopped.
3. **Remove.** The folder goes first, then its `_replays` file: the one with its own ID (`<id>-demo`) and the one `recording/replay.json` names. A file that another match folder refers to in either way, or that an import has yet to read, stays. Each removal is retried for a moment and then checked. If the folder can't be removed completely, its `meta.json` is put back, so it stays listed and can be deleted again.
4. **Tell.** The match list and analytics caches are invalidated and `matches` is broadcast to control clients, after a failure too. Closing or unpinning also sends `hello` to every client.

Two requests for the same folder share one deletion. Reply: `{ ok: true, deleted: "<folder>", deletedCachedReplay: boolean }`, or `{ error }`:

| Status | When |
|---|---|
| `400` | The folder name is invalid (path separators, `..`, a leading `_`, …) |
| `403` | The request doesn't come from the local producer page |
| `404` | Nothing is stored under that name; links don't count |
| `409` | It is downloading, being re-extracted or being replaced with its replay, or its replay is really outside the data folder (`_replays` is a link) |
| `500` | The disk refused. The message names the path and the error code |

### Auto-purge of old matches

**Off by default.** `settings.autoPurge` is `{ enabled: false, days: 7 }` when missing or invalid in `settings.json`. `POST /api/settings` with `{ autoPurge: { enabled?, days? } }` validates and saves it (`enabled` must be a boolean; `days` a whole number from 1 to 3650). Invalid values reply `400 { error }` and change nothing. The control snapshot includes `settings.autoPurge` and `lastAutoPurge` (`null` until a pass runs, then `{ at, deletedCount, skippedCount, errors: [{ folder, error }] }`).

`packages/server/src/auto-purge.js` runs a pass when `enabled` is true: once shortly after startup, every hour (timer `.unref()`'d and cleared on shutdown), and when settings turn it on or lower `days`. Passes never overlap. Eligibility uses `meta.startedAt` for stored folders and the `_replays` file mtime for download-only rows; a missing or unparseable date is skipped. Matches that are active in Studio, pinned, downloading, queued, being imported (`MatchImport`), re-extracting, being replaced with a replay (`App.replacing`), or already being deleted are skipped. Each eligible folder is removed with `deleteMatch` (section above); a failure is recorded in `errors` and the pass continues. Control clients get an `auto-purge` event with the same payload as `lastAutoPurge`, and `matches` updates from each deletion as usual.

**`GET /api/matches/purge-preview?days=N`** uses the same eligibility rules and replies `{ days, count, folders, skippedCount }` without deleting anything. Bad `days` are `400 { error }`.

## 16. Repository layout

Patron’s Box separates parsing, extraction and shared storage from the HTTP server and CLI. The server hosts match sessions, the module loader and producer pages. The browser SDK and the bundled modules live alongside those packages.

```
<repo>/
  README.md                  what the project is, quick start, links into docs/
  CONTRIBUTING.md            dev setup, making modules, pull requests, project rules, how to test
  CHANGELOG.md               notable changes per version
  ROADMAP.md                 ideas worth exploring next (no dates)
  LICENSE  NOTICE            Apache License 2.0, credit and third-party material
  package.json               npm workspaces; root scripts: start, test, lint, data:reference, module, reextract
  package-lock.json
  .editorconfig  .gitattributes  .gitignore  .nvmrc  eslint.config.js
  patches/                   patch-package patches (deadem's protocol schema and the engine fixes), applied on install at the root

  packages/
    core/                    parsing, extraction, storage. No HTTP, no UI
      src/
        input/               cdn.js (live + recorded broadcast), replay.js (fetch + open), observer-log.js
        engine/              engine.js, match-clock.js (the pause-aware HUD clock), scheduler.js (clock sync and release, one per match for every module)
        extract/             detectors (roster, kills, soul bags, urn, items, positions), the standard extractor, requests.js and re-extraction
        storage/             match store, recordings, extract index
        reference/           the data reference generator
        index.js             public API used by server and cli
    server/                  the running app: HTTP + WebSocket, /api, module loader, /broadcast, producer SPA
      src/                   main.js, http.js, session.js and the module runtime
      public/                /broadcast, inspection-shell, shared static assets; built SPA under public/app/ (gitignored)
    sdk/                     browser module SDK served at /sdk: module.js, ui.js, tokens.css, report.css, fonts and type definitions
    ui/                      producer React SPA (`@patrons-box/ui`); Vite build output under server/public/app/
    cli/                     reextract.mjs, data-reference.mjs, item-names.mjs, hero-names.mjs, proto-coverage.mjs and module.mjs
      templates/             module templates (sources, logic, analytics)
      lib/                   module test, dev and headless screenshot helpers

  modules/                   bundled and locally installed modules
    soul-tracker/            Logic: bag tallies, sources, producer controls, report, ledger test
    dynamic-map/             Logic: Midtown minimap rebuilt from game state
    parry-tracker/           Logic: parry tallies, amplification and Rebuttal damage

  docs/
    architecture.md          this design (was MODULES_DESIGN.md)
    data-catalog.md          was BROADCAST_DATA_CATALOG.md
    data-reference.md        generated (section 4; was "MODULE_DATA.md")
    module-guide.md          for module authors and agents
    operator-guide.md        running the tool on a broadcast
    broadcast-stream.md      how Valve's broadcast works

  research/
    scripts/                 scripts that reproduce the measurements and schema dumps
    observations/            was schema/observed_*.json
    game-schema/             was schema/entity_classes.*, game_events.*, user_messages.txt

  test/                      all tests (node:test): unit/ and integration/
    fixtures/                small .dem files plus `match-library/`, two small match extracts; full reference matches stay fetched, not committed
    integration/             end-to-end runs on a replay and a CDN recording (check-math becomes a test here)

  data/                      runtime data (gitignored): matches, recordings, replays cache, hero icons (`_hero-icons/`), item/ability icons (`_item-icons/`), settings
```

Conventions:
- **File names in kebab-case** (`soul-bags.js`), classes in PascalCase, one responsibility per file. Existing public asset URLs keep their original filenames.
- **Dependencies point one way.** `cli` and `server` use `core`. CLI tools that rebuild matches use the server's session and module registry. Modules use the SDK and the module API the server passes in.
- **Line endings:** `.gitattributes` sets `* text=auto eol=lf`. Keep line-ending normalization in its own commit, with no other changes.
- **Formatting and lint:** `.editorconfig` (4 spaces, LF, UTF-8) and ESLint with the recommended rules. No mass reformatting of existing code; new and touched code follows the rules.
- **Tests:** Node's built-in `node:test`. `npm test` runs unit tests and the integration runs on the small fixtures; the integration run on a full replay and CDN recording is `npm run test:full` (needs the cached matches).
- **Runtime data** lives in `data/` at the repository root and is configurable with `--data`. Back up and get approval before moving user data. Folder names that start with `_` are reserved for support files.
- **Docs links:** every moved document's links are updated in the same commit, and the old root file names are not kept.
- **Package names** use the `@patrons-box` scope.
