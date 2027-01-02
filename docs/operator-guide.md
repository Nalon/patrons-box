# Patron’s Box operator guide

Patron’s Box reads Valve's live Deadlock broadcast (the Watch-tab stream) and Valve replays, turns them into structured match events, and serves OBS graphics and match reports from installed modules. See the [broadcast-stream notes](broadcast-stream.md) and the [match data catalog](data-catalog.md).

**Documentation:** PR authors update operator and module docs in their change’s scope; QA gates doc completeness before merge.

## Setup

Run these commands from the repository root with Node.js 24.

```sh
npm install
npm start
```

The install applies the [deadem 4.0.2 patches](../patches/), which bring its protocol schema up to the current game (see [deadem protocol coverage](data-catalog.md#deadem-protocol-coverage)). The server defaults to port 8787 and stores matches and settings in `data/` at the repository root. Use `--data <dir>` to choose another location.

Observer PC: add `-condebug` to Deadlock's launch options, then open the match from the **Watch tab** (not by joining the lobby). Then turn on **Following** in the app (off by default): it reads the broadcast URL and the client's playback clock from `console.log` automatically.

When you turn Following on, or start the app with it on, the app looks once for `console.log`: at the location you chose, or else in Steam's default folder and the libraries listed there. Until then it doesn't look for Deadlock at all, since the game may be on another PC or not installed. If Following can't work, it turns itself off and the reason shows under the switch. Nothing keeps checking in the background, so turn it on again after fixing the cause:

- **Deadlock not found**, or the location can't be reached: select **Choose location**, then **Browse…** to pick `console.log` or `deadlock.exe` (Windows only), or enter the path of either one or of the Deadlock folder. For a game on another PC, use a shared folder such as `\\OBSERVER-PC\Deadlock`.
- **No console.log**: Deadlock is there, but it was never launched with `-condebug`. Add it to the launch options and restart the game.
- **Lost console.log**: it could not be read for five seconds while following, for example because the other PC was switched off.

You can turn Following on before starting the game. If `console.log` hasn't been written for 15 minutes, a note under the switch says so: a game that is already open was then launched without `-condebug`. **Deadlock location** changes the location at any time. It is saved in `data/settings.json` (`deadlockPath`), and `--log` overrides it.

During a match:

- **Turning Following off** keeps the match open and recording. Its clock runs on from the last sync, so if the observer then pauses or skips, sync it by hand under **Clock sync**. A match that Following opened but that has no data yet is closed.
- **Turning Following on** keeps the open match if the observer is watching it, and syncs its clock again. If they are watching a different match, the app switches to that one.
- **When the observer opens another match**, the app saves and closes the current one and opens the new one. Going back resumes the first recording, but the CDN keeps only about 6.5 minutes, so a longer absence leaves a gap.

In OBS, add `http://127.0.0.1:8787/broadcast` as a Browser Source at the size of your scene, for example 1920 × 1080. The producer UI uses a shared left rail with three pages: **Studio**, **Matches**, and **Modules**. Develop the React SPA with `npm run build` / `npm run dev:ui` (`packages/ui` → `packages/server/public/app/`). Click the top-left **logo icon** to toggle the **Archmother** (default) and **Hidden King** themes (saved in the browser) — there is no separate Theme dropdown. Click the **Patron’s Box / Deadlock Studio** title next to it to go to the Studio home (`/`) without changing the theme. The **Following / Observer** indicator at the bottom of the left rail is a switch: click it from any page to turn live match following (reading the observer’s `console.log`) on or off. A fresh install starts with Following off, and `console.log` is only read while it is on (automatic clock sync needs it too); the server saves each change to `data/settings.json` (`followConsole`) and restores it on the next start, so it stays the way you left it across restarts. Amber and Sapphire team colors and the tally colors (red, green and amber) are the same in both themes.

At the top of **Studio**, the match strip is always there, with or without a match. It shows what is **on air**, the **Active match** (the loaded live or recorded match), and the match **Pinned to overlay** (or **Not pinned** when graphics follow the active match). Pick a recorded match and select **Pin**, or select **Unpin**. **Add match** opens the import dialog without leaving Studio.

**Clear match** unloads the active match. While the match is still being read, it asks first, because clearing early means:

- Reading stops. Everything read so far is saved, and the match stays in **Matches** as a partial recording.
- Graphics lose their match data straight away, unless a stored match is pinned. Program layers stay where they are.
- **Following** turns off until you turn it on again or restart the app, so the same match isn't reopened.
- To carry on with a live broadcast, open it from **Matches** and select **Reconnect**. The CDN keeps about 6.5 minutes, so a longer break leaves a gap. For a replay, select **Read final stats** or **Follow along** to read it again.

**Studio** is laid out like a control desk:

- **Preview** and **Program** are side by side. The tally bar above each one says its state in words and color: Program is red when it is **On air** and amber when it is **Blank in OBS**; Preview is green when it **Matches Program** and amber when it is **Not on Program yet**.
- Under them are the row with **Send to Program**, **Discard Preview changes**, **Blank broadcast** and **Clear Program**, then the **Sources** bank, with one row per module.
- The inspector on the right has four tabs: **Selected source** (options, presets and the OBS URL), **Layers**, **Clock sync** and **Team names**. Unsaved entries stay when you change tabs. The position and opacity of the selected layer are under the tabs, whichever one is open.

In a window of at least 1100 × 620, only the source bank and the open tab scroll. In a smaller one the same parts stack and the page scrolls.

**Preview** shows every Program layer plus the source you stage from the source list, each at its Preview position (and with demo data when **Sample data in Preview** is on). Select any Preview layer to drag or resize it. One layer is selected at a time, on Preview or on Program, and its position is at the bottom of the inspector; click beside the layers to deselect it. A **Preview edits not on Program** tag counts pending changes. **Send to Program** makes Program match Preview: its layers, their positions and their order. To change which graphic is in front, drag a layer up or down in the **Layers** tab, which has the front layer at the top: the other layers move aside and a dashed outline marks where it will land (**Esc** cancels). On a touch screen, drag by the **⠿** handle. **▲** / **▼** move a layer one step. The new order shows in Preview and goes on air with **Send to Program**. **Remove** in that tab takes a live layer off Program right away. You can also toggle **LIVE** on several sources. The selection outline matches the graphic itself: every broadcast source fills its declared `size` edge to edge, so resizing scales the visible graphic 1:1. Drag the selected layer to move it; use the **8 resize handles** (every handle keeps the graphic's shape, **Shift** stretches it freely; **Alt** bypasses 8px snap guides). Each layer is a percentage box in 1920×1080 canvas space; the iframe stays at the module’s native size and CSS-scales into that box (same math as `/broadcast`). Typing **W** or **H** adjusts the other to match, and **Fix shape** appears under the position of a layer that is stretched. The **Opacity** slider under the position fades the whole layer, text included, from 100% (solid) down to 10%; it shows on the canvas while you move it and applies when you let go. Arrow keys nudge the selected layer by 1 px (**Shift**: 10 px). Numeric **X / Y / W / H** inputs apply on Enter or when you leave the field, and Esc drops the edit; **Reset** returns to the source's native size and default position. Select a staged source again to unstage it, or **Discard Preview changes** to match Program again. **Lock On-Air** blocks accidental Program drag/resize while Preview stays editable. Use **Sample data in Preview** to check layout without a match. **Blank broadcast** fades everything out in OBS while Program keeps its layers, positions and order; **Show broadcast** brings it back. While it is blank, the Program monitor is dimmed and its tally bar says **Blank in OBS**, and anything you send to Program stays hidden until you show the broadcast. The setting is kept when the app restarts. **Clear Program** takes every layer off Program after you confirm. Open **Import queue** in the top bar for batch download progress without blocking navigation.

`/broadcast` layers every active route in `settings.broadcastSources[]`, each transformed by `settings.sourcePositions[route]` (`x`, `y`, `width`, `height`, optional `scale` and `opacity`). The page keeps a 16:9 shape in any window: other shapes, such as a browser tab, leave empty space around it instead of stretching the layers. Each layer is positioned in 1920×1080 canvas coordinates. A source with no saved transform uses its declared native size from `module.json` (so a lower-third stays at that size instead of stretching to the full canvas). Studio `scale` grows the layer with the zoom. The iframe keeps the native size and is scaled to fit the layer and the OBS canvas resolution. `settings.broadcastBlank` hides the whole page without unloading its layers. Setting `broadcast` keeps `broadcastSources` as a single-element array (or empty when cleared); setting `broadcastSources` keeps `broadcast` synced to the first entry. Older single-source setups keep working unchanged.

To look back at a match, open **Matches** and click it: every module’s **reports** for that match appear as tabs (see [Matches and reports](#matches-and-reports)).

For dedicated OBS sources, select the source in **Studio** and copy its **Dedicated OBS URL**, copy the same URL from the module’s page under **Modules**, or use the addresses below.

| URL | Shows |
|---|---|
| `http://127.0.0.1:8787/m/soul-tracker/table` | per-player table: Picked Up, Dropped, Stolen, Recovered, Lost (every own drop, unless the own team picks it back up: to the enemy, expired or still on the ground), Net, with team total rows |
| `http://127.0.0.1:8787/m/soul-tracker/teams` | team totals: the same card and columns as the table, with one row per team |
| `http://127.0.0.1:8787/m/soul-tracker/biggest` | the biggest bag drop of the match so far: souls, who dropped it (hero icon, team colour), when, and what became of it (stolen by / recovered by; expired; or still on the ground). Beside the dropper and the picker, the bag's own net-worth swing, e.g. `(9.1k → 8.1k)`. A red "Mugged by" line shows the hero icons of everyone credited with the kill (final blow first, then assists; name on hover) and the kill's value as the in-game kill feed shows it. Flashes when a bigger drop replaces it |
| `http://127.0.0.1:8787/m/i-hate-supertf/parried` | I Hate Supertf: times the tracked player was parried this match |
| `http://127.0.0.1:8787/m/i-hate-supertf/soul-bag` | I Hate Supertf: biggest soul bag they dropped |
| `http://127.0.0.1:8787/m/i-hate-supertf/whiffs` | I Hate Supertf: whiffed ultimates |
| `http://127.0.0.1:8787/m/i-hate-supertf/death-slam` | I Hate Supertf: Hit by Death Slam (distinct landings taken) |
| `http://127.0.0.1:8787/m/i-hate-supertf/deaths` | I Hate Supertf: deaths and souls fed |

**I Hate Supertf.** Under **Modules → I Hate Supertf**, set **Tracked player** to a SteamID64 or account id (default Supertf / `76561198046075598`). The match report (`/m/i-hate-supertf/inspect`) works with one or many selected matches: combined totals first, then a full per-match section. A muted `N of M` appears under a combined figure only when that stream’s coverage is partial across the selection. Multi-match always recomputes from extracts (same StoredWorlds path as single-match inspect) and does not rewrite saved `state.json`. Missing extract streams show **unavailable** rather than zero. Partial or late-join recordings note that there is no data before the connect point. See the [module README](../modules/i-hate-supertf/README.md).

### Overlay URL options

In **Studio**, select a Soul tracker source, then use the **Selected source** tab to edit the saved options or start from a preset. Unsaved options show in Preview only. Select **Save options** to use them in the global broadcast and in dedicated OBS sources that follow Studio. **Copy** under Dedicated OBS URL gives you a URL ending in `?options=saved`: paste it into OBS once, and each **Save options** reloads that graphic with the new options straight away, on air included. Tick **Keep these options fixed in the URL** before copying for a URL that carries the options saved now and ignores later changes, for example to show the same graphic twice with different options. URLs copied before this was added are fixed too; copy the source again to make it follow Studio. From **Modules**, each source of an enabled module also has this URL, with **Copy** and **Open ↗**, and **Configure in Studio →**. Player pickers, here and under **Modules**, list the players of the match the graphics show (the live match, or the past match pinned to graphics) by name and team.

You can also add query parameters directly to a specific page, for example `/m/soul-tracker/table?bags=2&team=3`. Leaving an option out uses the page default. With `options=saved`, the options saved in Studio replace any given in the URL, and a page with `demo=1` picks up changes only when it is refreshed.

| Option | Values | Default | Views | Effect |
|---|---|---|---|---|
| `team` | `2`, `3` | both teams | table, biggest | show one team only (2 = Amber / Hidden King side, 3 = Sapphire / Archmother side); in `biggest`, that team's biggest drop |
| `totals` | `0` | shown | table | `0` hides the team total rows |
| `bags` | `1`, `2` | off | table, teams | bag count after a sum, small and dimmed in parentheses: `726 (3)` = 726 souls from 3 bags. No count after a zero. `1` = Picked Up and Dropped; `2` = also Stolen, Recovered and Lost. Net never gets one. Any other value = off |
| `ground` | `1` | hidden | table, teams | adds an **On Ground** column: the part of Lost still lying there (not picked up, not expired; could still be recovered). **Expired** only counts bags that timed out (about 3 minutes after the drop); a bag the game removes sooner, e.g. when the match ends, stays On ground (it never timed out). Each team's Dropped = Lost + Recovered, and Net = Stolen − Lost. Always shown on the control page and in the CSV |
| `swing` | `0` | shown | table, teams | **Total Soul Swing**, bottom left: the gap between the two teams' Net totals and the team it favours, e.g. "Archmother +14,117" (Archmother net +6,894, Hidden King net −7,223); "Even" when equal. `0` hides it |
| `legend` | `0` | shown | table, teams | a line under the stats, both teams together: **Unclaimed** (souls in bags still on the ground, can still be picked up) and **Expired** (souls in bags that timed out), each left out when it is 0, e.g. "Unclaimed: 826 · Expired: 314". With bag counts on, each also gets its bag count and the line ends with the key: "Unclaimed: 826 (2) · Expired: 314 (1) · (3) = 3 soul bags". `0` hides it |
| `worth` | `0` | shown | biggest | the bag's net-worth swing beside the dropper and the picker, e.g. `(9.1k → 8.1k)`: their net worth just before the drop / the pickup, then minus / plus the bag. Exact numbers when rounding would make both look the same; left out when unknown. `0` hides it (older `worth=1` URLs still show it) |
| `clock` | `0` | shown | table, teams, biggest | `0` hides the "Stats as of 7:01" stamp |
| `since` | `0` | shown | table, teams, biggest | `0` hides the "Tracking since 12:34" note, which is shown only when tracking started after 1:00 (late join) |
| `theme` | `light` | dark panels | all | colour theme; add new ones as `body.theme-<name>` in [overlay.css](../modules/soul-tracker/sources/overlay.css) |
| `fit` | `0` | on | table, teams, biggest | by default the graphic fills the Browser Source, less a few pixels at the edges for its drop shadow, scaled to its width × height (long content shrinks so nothing is cut off). Use the declared size (table 780 × 726, teams 720 × 210, biggest 480 × 270) or a multiple of it for a sharp picture. `0` shows the natural size at the top left, so set the source large enough yourself |
| `demo` | `1` | live data | all | a fixed sample match instead of live data, to try options without a game, e.g. `?bags=2&demo=1`. Not listed in Studio, which has **Sample data in Preview** for this |

Use **Studio → Team names** to name the two teams for the active match (or defaults). All modules share these names. To name teams for a saved match, open it in **Matches** and choose **More → Edit team names, tags and notes**, or select **Edit details** in the list. Names are saved in the match metadata and reused across its CDN and replay recordings.

**Modules → Soul tracker** holds the clock label (the text before the time in the stamp).

**Adding an option.** Handle it in [overlay.js](../modules/soul-tracker/sources/overlay.js), declare it in the [module manifest](../modules/soul-tracker/module.json), and document it in the table above.

The overlay table shows minimap icons beside player names. The app downloads each icon from the community Deadlock API (`api.deadlock-api.com`) the first time a hero appears and caches it in `data/_hero-icons/`. Icons are Valve's game art. The biggest-drop page uses the game's HUD soul icon. [Bundled soul icon](../packages/sdk/soul.svg)

Select **Details** on a module under **Modules** to enable or disable it, change module-level settings, show or hide its reports, open its control page, or prepare past matches. Use **Configure in Studio →** on a source to stage it in Studio with its options open. The Studio **Sources** bank shows only the source pages declared by enabled modules. Analytics-only modules (`purpose: "analytics"`, empty `sources`) are listed with the type **Reports** and “no OBS sources”: they keep report toggles, settings, control panels and exports, and do not appear in the Sources bank or OBS program pickers. In **Soul tracker**, use **Control page** for player corrections and tally resets, or select **Export CSV** to download active match tallies.

### Importing and sharing modules

1. Unpack the module and copy its folder into `modules/` with its manifest at `modules/<id>/module.json`. Use folders you trust because Logic modules run as part of the app.
2. The app discovers the module while running and turns it on. Open it under **Modules** (**Details**) to configure it, turn it off, or prepare past matches. To route a graphic to OBS, select it in **Studio** and choose **Send to Program**.
3. Move the folder out of `modules/` or delete it to remove the module. Its settings and match data stay on disk. Removing or disabling a module takes its layers off Program. Adding, enabling or editing a module while a match is loaded replays the match so far through it, so its tallies are complete.

**Disable** stops the module’s sources and requests while keeping its folder in place. The optional CLI package commands below support reviewed imports, packing and team communications approval.

```sh
npm run module -- pack <id>
npm run module -- inspect <zip-folder-or-url>
npm run module -- add <zip-folder-or-url>
npm run module -- list
npm run module -- disable <id>
npm run module -- enable <id>
npm run module -- remove <id>
npm run module -- prepare <id> --back-fill
```

Use `--yes` for explicit CLI install confirmation in scripts. `--approve-comms` records organizer approval for the reviewed checksum. Add `--back-fill` to explicitly back up and prepare retained matches during a CLI install. Close the app before running CLI back-fill on its active data directory. The local `modules.lock.json` records version, checksum and enablement. It can help reproduce the installed setup. A checksum identifies the reviewed files.

**Making a module.** Run `npm run module -- new <id>` to scaffold a Sources module in `modules/`. Add `--kind logic` for server-side tallies, or `--kind analytics` for analytics-only modules (`sources: []`, a report, no OBS sources). Then use `dev` and `test`. Every module needs a complete, non-empty `README.md`. See the [module guide](module-guide.md).

**Re-extracting stored matches.** `npm run reextract` rebuilds the standard data from the retained recordings. Reports replay their modules from it; tallies saved with the match (`modules/<id>/`) are not rewritten. Matches extracted before the `items` and `positions` standard items existed gain them this way. Use `npm run reextract -- <folder> ...` for specific matches and `--data <dir>` for another data directory. It keeps team names, times and producer corrections. Close the app using that data directory before running it.

Before it touches a match, it copies the match’s `extract/` and `meta.json` to `data/_reextract-backup/run-<random>/<folder>/` and prints that path at the end. To go back, copy them into the match folder. Nothing deletes these copies, so remove old `run-` folders when you no longer need them. A match that fails, or a run you stop with Ctrl+C, keeps its previous extract. If the process was killed in the middle of replacing one, run `npm run reextract -- <folder>` again: it puts the previous extract back first.

**Checking the numbers:** `npm run check-math -- data/<match>` (several folders allowed) replays a match's event log and checks that it all adds up: every player's Picked Up = Stolen + Recovered, one team's Stolen = the souls the other team lost to it, Lost = lost to enemy + expired + on ground, each team's Dropped = Lost + Recovered, Net = Stolen − Lost, and the saved tallies match the log. It also reports bags whose dropper could not be identified.

## Run modes

```
npm start                                         start the app (with Following on: follow the observer's console.log)
npm start -- --url <url | matchId_key>             connect directly (pasted URL)
npm start -- --url <...> --no-backfill             start at the live edge instead of backfilling (backfill is on by default:
                                                  a late start still gets the last ~6.5 min the CDN keeps)
npm start -- --match 151783842                    a finished match: download Valve's replay and read it into Matches (default)
npm start -- --match 151783842 --final            same as the default for --match (final stats; the match is not opened in Studio)
npm start -- --match 151783842 --speed 1          ...or play at real time (follow mode)
npm start -- --demo test/fixtures/livetest_partial.dem --speed 4    replay a .dem (plain or compressed; --final works too)
npm start -- --archive data/<matchId_key> --speed 4                 replay an archived broadcast
```
Other options: `--port 8787` (`0` takes any free port and prints the address), `--data ./data`, `--log <console.log>`, `--no-log`, `--cdn <base>`.

## Adding and reopening matches

**Matches → Add match** opens a dialog with three tabs: **Match IDs**, **Manual CDN Stream**, and **Local Replay File**. Use the arrow keys to move between tabs. Each tab keeps what you entered while you switch between them. Esc closes the dialog, except while a replay is uploading.

Use **Match IDs** to download one or many replays. Paste comma-, space-, or newline-separated Match IDs (URLs that embed an ID work too). The dialog previews valid IDs, skips duplicates, and blocks the import until invalid entries are fixed or removed. Pick a mode (**Read final stats**, the default, **Follow along**, or **Download only**). A single ID starts with `POST /api/finished-match` (`{ match, mode }`). Two or more queue as one batch through `POST /api/matches/import-batch` (`{ matches, mode }`). The non-blocking **Import queue** drawer (top bar) hydrates from `GET /api/matches/import-queue` and live-updates on WebSocket `import-queue` / `fetch` events, with **Retry** for failed jobs and **Clear completed**. **Remove** takes one waiting match off the queue and **Remove waiting** takes them all off (`POST /api/import-remove`); a match that is downloading or being read finishes. **Get full replay** jobs also appear in that queue as `kind: 'replace'` rows (lookup / download / waiting / extracting / done / error) without joining the finished-match FIFO, so **Remove waiting** never cancels a replacement. Matches download one after another, and each is read to its end before the next one is read. Final stats are read in the background: the active match, its team names, Following and the graphics on air stay as they are, and you can open other matches meanwhile. The match appears in **Matches** as downloaded while it is being read, and its reports open once it is done. Two matches can’t be read this way, and their import shows as failed: the one open in Studio while it is still playing, and the one pinned to the graphics. Let it play out, clear it or unpin it, then **Retry**. Opening a match while it is being imported stops the import, because Studio reads it instead. **Follow along** opens its match in Studio, so it waits (**Waiting to read**) while another match is streaming or playing, and starts when that match ends or you clear it. It plays in real time, so it takes one Match ID at a time. The queue floats over the page with its own scrollbar, so you can keep working while it's open.

- **Download and follow along** (`mode: "follow"`) plays the replay at real time, up to the end of the match (the file itself is read in under a minute). Play it in the game client and enter the HUD clock under **Studio → Clock sync** after starting, pausing or seeking to keep graphics aligned with the picture.
- **Download and read to final stats** (`mode: "final"`, the default) processes the full recording for a recap, without switching the current match. Open it from **Matches**: read its reports there, **Pin** it to show it on the graphics, or open it in Studio.
- **Download only** (`mode: "download"`) puts the replay in **Matches** without switching the current match.

On a match, **More → Re-extract data** runs `POST /api/matches/<folder>/reextract` (rebuild from the retained recording, clear that folder’s caches, reload the report). In **Matches**, **More → Refresh report data** runs `POST /api/cache/refresh`. Reports can also pass `forceRefresh` / `?refresh=1`.

**Partial recordings.** Stored broadcast and archive matches carry a `coverage` field on `GET /api/matches` and `GET /api/matches/<folder>` when the recording may be incomplete: joined late (`late-start`), missing fragments (`gaps`), or stopped early (`ended-early`, including a closed or errored capture). A clean broadcast still has `coverage` with `partial: false`. Live matches, Valve `.dem` rows, and broadcasts already replaced with their replay omit `coverage`.

In **Matches**, a partial row shows an amber **Partial** lamp with the reason (Joined late, *N* gap(s), Ended early), the recorded clock range in the **Clock** column when known (`12:04–34:18`, or `from 12:04`), and a **Get full replay** button on that row only. Opening the match shows a compact banner above the reports with the same reason and range, and the same button. Non-partial rows stay uncluttered. **More → Get full replay** remains available on every broadcast/archive match.

**Replacing a partial broadcast with the full replay.** A broadcast you joined late, or that has gaps, can be replaced with Valve's replay of the same match once Valve has published it. From a partial row, the match banner, or **More → Get full replay** (shown for `broadcast` and `archive` matches, hidden once it is a `demo`), the dialog confirms what will change, then runs `POST /api/matches/<folder>/replace-with-replay`. A live progress dialog follows lookup, download, waiting and extracting over WebSocket `replace-progress`; you can hide it and reopen **Get full replay** to re-attach. The same job is listed in the **Import queue** as a **Get full replay** (`kind: 'replace'`) entry with stage, download MB, status, and the server's error on failure (in addition to `replace-progress`). Active replace jobs count toward the top-bar Import queue badge. **Retry** on a failed replace calls the same replace endpoint (never finished-match import). Replace jobs have no **Remove** control. The match keeps its place in **Matches**, its URL, its team names, start time, tags, series, opponent and notes. Its data, reports and module tallies then come from the whole match, and `coverage` is cleared.

- The replay is downloaded (or taken from `data/_replays/`) and read in the background, so a live match and the graphics carry on. If anything fails, such as a lookup limit or an expired replay, the match stays as it was, the dialog shows the server's error, and you can try again.
- It is refused while the match is open in Studio, pinned to the graphics, being imported or being re-extracted. Clear or unpin it first.
- **The recorded broadcast is deleted** when the replay takes its place. The replay contains the whole match, but there is no way back to the recording.
- Producer corrections are not applied to the replay. They are kept in `manual.before-replace.jsonl`, next to where `manual.jsonl` was. The UI notes when that backup was made.
- A copy of the same match you imported by Match ID (`<matchId>-demo`) stays as it is.

The app looks up the replay with the Deadlock API and downloads the recording from Valve into `data/_replays/<id>.dem.compressed`. Download progress appears in **Matches**. If the lookup fails or the replay is unavailable, download it in the game client. Under **Add match → Local Replay File**, drop a `.dem` or `.dem.bz2` file on the dropzone or click it to browse (`.dem.zst` and `.dem.compressed` work too, up to 4 GB). The dialog shows the file name and size, with **Replace** and **Clear**. Choose **Read final stats** (default) or **Follow along**, then select **Upload replay**. The file streams to `POST /api/replay-upload?name=<file>&mode=<final|follow>` as `application/octet-stream`. A progress bar tracks the upload and switches to **Ingesting replay…** once every byte is sent. **Cancel upload** stops an upload in flight. When the replay is ready, **Open match** opens the new match. The dialog explains each rejection: the file isn't a Deadlock demo (`400`), another upload is already running (`409`), the file is over 4 GB (`413`), the page isn't the local producer page (`403`), or the connection dropped. The app keeps a copy with the match. The game client usually saves replays in `Steam\steamapps\common\Deadlock\game\citadel\replays\`. Older bzip2 recordings require the `bzip2` program, which comes with Git for Windows.

Local replays are sent to `POST /api/replay-upload`, which streams the file straight to disk (it is never held in memory) and opens it as the next match:

- **Formats:** `.dem`, `.dem.bz2`, `.dem.zst`, or `.dem.compressed` (any letter case). The file's first bytes must be a Deadlock demo, a Zstandard stream, or a bzip2 stream; anything else is rejected with `400`.
- **Body:** either a raw `application/octet-stream` body with `?name=<file>` (or an `X-Filename` header) or `multipart/form-data` with the file in a `file` or `replay` field (the first file part is used otherwise). Chunked uploads without `Content-Length` are fine.
- **Mode:** `?mode=` or a `mode` form field: `final` (default, read to final stats) or `follow` (real time).
- **Limits:** 8 bytes to 4 GB, enforced while the bytes arrive (`413` past 4 GB). One upload at a time: a second one gets `409 Another local replay is uploading`.
- **Names:** directories and unsafe characters are stripped from the file name before use (`../../x.dem` → `x.dem`). Temporary files under `data/_upload-*` are removed whether the upload succeeds or fails.
- **Reply:** `{ ok: true, match: { id, folder, filename, mode, size } }`, and control pages receive the updated match library.

```
curl -X POST -H 'content-type: application/octet-stream' --data-binary @151783842.dem 'http://127.0.0.1:8787/api/replay-upload?name=151783842.dem'
curl -X POST -F mode=follow -F file=@151783842.dem.bz2 http://127.0.0.1:8787/api/replay-upload
```

Use **Add match → Manual CDN Stream** with a full `http(s)://…/<matchId>_<key>` broadcast URL or the `matchId_key` shorthand. The field confirms the parsed match before you connect. **Backfill** (on by default) reads the last ~6.5 minutes the CDN keeps. Turn it off to start at the live edge. **Advanced options** hold an optional custom CDN base URL and an optional Match ID override. Blank fields are left out of the request. **Start Stream** sends `POST /api/connect` (`{ url, cdn?, matchId?, backfill }`). On success the dialog shows the session (match, kind, session ID, URL) with **Open Studio**. Rejected input (`400`), a non-local page (`403`), and network failures appear inline. Turn on **Following** in the left rail to connect automatically from the observer's Watch tab. Turning it off stops automatic match switching and clock sync; a match that already has data stays open. The app remembers your choice across restarts.

A manual CDN stream is started with `POST /api/connect` and a JSON body:

- `url` or `input` (required): a full `http://` / `https://` broadcast URL ending in `/<matchId_key>`, or a bare `matchId_key`. Other schemes (`file:`, `javascript:` …) and malformed URLs are rejected with `400`.
- `cdn` (optional): CDN base used to resolve a bare `matchId_key` instead of the server's `--cdn` (trailing slashes are removed; must be `http(s)`).
- `matchId` (optional): the public match ID. It must equal the number before `_` in the `matchId_key`, and is saved in the match's `meta.json`.
- `backfill` (optional boolean, default `true`): `false` starts at the live edge, like `--no-backfill`.

The reply is `{ ok: true, session: { id, kind: "broadcast", url, matchId } }`, where `url` is the resolved broadcast URL and `matchId` is `null` when not sent. Errors reply `400 { error }`.

### Matches and reports

A **report** is a page a module makes about one match, such as the soul report, the parry report or the map replay. Click a match in **Matches** to open it at `/matches/<folder>` (`/control?match=<folder>` links still work). It shows the teams, match ID, state and length, with one tab for each report. **Open in new tab ↗** gives the report the whole window. The button at the top right of that page changes the match: search by match ID, team, player, tag or series.

- **Pin to graphics** makes your stream graphics show this match instead of the active one; **Unpin from graphics** goes back.
- **More** holds the rest: edit team names, tags and notes; load the recording as the active match; play it in real time; reconnect to its broadcast; get the full replay for a partial broadcast; re-extract its data; download module exports such as CSV files; and, at the bottom, [delete the match](#deleting-a-match). Only what applies to the match is offered.
- A replay that is downloaded but not read yet has no reports. The page offers to read it.
- To hide a report, open the module under **Modules** and untick it under **Reports**.

**Playing a match on the map.** The Map replay report has a player at the bottom. **Play** (or Space) plays the match from the moment shown, at 0.5× to 16×; the slider jumps to any moment. To loop a part, drag the two handles under the slider, type **From** and **to**, or select **Start here** and **End here** at the moment shown. **Whole match** clears it. It works on finished matches and on a match that is still being read, up to what has been read so far. **Latest** goes back to the newest moment.

**Player builds on hover.** On the Soul, Parry and Map replay reports, hover a player portrait or name to see their item build as an in-game-style HUD: a 6×2 main item grid (9 base slots + up to 3 unlockable Flex Slots — hatched while locked, opened by team Walker kills) next to active-item slots (2×2 on a normal match, or 5 slots during a Broker Christmas / holiday event), then ability upgrades with AP spent. Holiday-event matches also show a short **Holiday** row of festive gifts between the item HUD and abilities. Slot colour on each filled square is a subtle border tint (no category headers or tier badges). Locked (not yet learned) abilities stay listed but appear dimmed with a **Locked** label instead of upgrade pips. The Soul report and the Parry **Players** table show the **final** build. In Parry's **Every parry** timeline, the build is from that parry's clock. On Map replay, hover an alive hero on the canvas for the build at the moment the map is showing. OBS browser sources never show this popover.

**Comparing matches.** If an enabled module has a report that can compare matches, each match in **Matches** gets a checkbox. Tick two or more and select **Compare**. The Soul report and the Parry report can: an **All N matches** combined section comes first (sums across the selection; rates from those totals, never an average of per-match percentages), with a compact matches table (past six matches, **+N more** / Show fewer) and a note for any match left out because its data is missing, then an **Individual matches** break and a full report for each match in the order you ticked them. Jump links in the table scroll to that match. Players are matched by Steam account ID, or by a normalized name when that ID was never saved (select **More → Re-extract data** on an old match to add it). Combined player portraits use the most-played hero across the selection (ties → most recent), with **+N** when they played more than one. Build hover works in each per-match section only. Map Replay (`dynamic-map`) is single-match and uses the first selected match. A report opened in a new tab lets you tick matches there too, if it can show several. The active match can only be shown on its own.

**Modules** lists one module per row. With **All** selected (the default), modules are grouped into **Graphics & reports**, **Graphics**, and **Reports** by what they provide (enabled above disabled within each group). **Graphics** shows every module with OBS sources; **Reports** shows every module with a report — including modules that do both. Each row shows the module's version, author, **GitHub ↗** link (opens in a new tab), description, ID, type, number of sources and reports, and state, with **Enable** or **Disable** and **Details**. Long descriptions are cut after three lines; **Details** shows them in full. Filter with **All / Graphics / Reports** and **Any status / Enabled / Disabled**.

Reports and control pages show a **Loading** spinner while they read a match, with a note when it takes more than a few seconds. A match takes longest the first time you open it in a module, and again after you restart the app, edit that module or select **Refresh report data**. Stored matches load in the background, so Studio and the on-air graphics keep working meanwhile. The spinner never appears on broadcast sources.

**Matches** lists stored recordings one per row, newest first, with the teams, match ID, date, source, state, clock and details such as tags and series; click anywhere on a row to open the match. The search bar filters as you type by match ID, folder, team names, player names, hero ID (`hero #12`), tags, series, opponent and notes; every word must match, and **×** or **Esc** clears it. The **Tag**, **Series** and **Opponent** menus narrow the list further; each appears once a stored match has something to choose. **Edit details** sets a match’s team names, tags, series, opponent and notes, saved in its `meta.json`. **Pin / Unpin** pins the graphics to that match in one click (the pinned match is highlighted, and the Studio match strip updates straight away). The live match and download-only matches can’t be pinned. **Delete** removes the match for good, after you confirm (see [Deleting a match](#deleting-a-match)). **More** also has **Refresh report data** and **Auto-purge old matches…** (see [Auto-purge of old matches](#auto-purge-of-old-matches)). **Modules** has a search bar too (name, author, description, ID, category, source and report titles) that works together with its filters.

When you switch matches or stop the app with Ctrl+C, the current match is saved after it releases events held by clock sync. On a new match, check any team names carried over from the previous game. If the sides changed, select **Swap sides**, then **Save names**. Reopening a saved match restores its team names and producer corrections.

### Deleting a match

Select **Delete** on its row in **Matches**, or open the match and choose **More → Delete match**. A dialog names the match and what will be removed, and warns you if the match is active or pinned to graphics. Select **Delete match** to go ahead. This can't be undone: the match's recording, extracted data, module results, tags and notes are deleted for good, and a recorded live broadcast can't be downloaded again. The app calls `DELETE /api/matches/<folder>`.

While the match is being deleted, the dialog shows **Deleting…** and can't be closed. If it can't be deleted, the dialog stays open with the reason, so you can fix that and select **Delete match** again, or **Cancel**. Deleting a match also unticks it for **Compare**, and deleting it from its own page takes you back to **Matches**.

- The downloaded replay in `data/_replays/` goes too, unless another stored match uses it. A replay you only downloaded can be deleted the same way.
- If the match is active, it is cleared from Studio first. If the observer is still watching that broadcast, Following turns off, as with **Clear match**; otherwise the app would start recording it again.
- If it is pinned, the graphics go back to the active match. If it is waiting in the import queue, it leaves the queue. If it is being read, reading stops and the queue shows that import as failed.
- A match that is downloading, being re-extracted or being replaced with its full replay can't be deleted until that is done.
- If Windows won't delete a file because another program has it open, the error names the file. Part of the match may be gone by then. It stays in **Matches** so you can close that program and delete it again.
- Only files inside the data folder are deleted, never replays in the Deadlock folder. Copies in `data/_request-backup/` and `data/_reextract-backup/` are kept.

### Auto-purge of old matches

Auto-purge is **off by default**. Turn it on from **Matches → More → Auto-purge old matches…**. The header shows **Auto-purge: Off** or **Auto-purge: Nd** so you can see at a glance whether it is active. When enabled, the app deletes stored matches older than the number of days you set (1–3650), including replays you only downloaded.

- Age is when the match was first opened (`startedAt` in `meta.json`), not when it was last updated. A download-only replay uses the file's modification time.
- Only Patron’s Box files in `data/` and `data/_replays/` are removed — never Deadlock’s Steam files or original uploaded `.dem`s.
- The live match, a match pinned to graphics, and one that is downloading, waiting in the import queue, being read, being re-extracted, or being replaced with its full replay are left alone. A match with no usable date is left alone too.
- The dialog shows a live dry-run of how many matches would be deleted for the day count you enter (and how many older ones are protected). A pass runs when the app starts (if enabled), about every hour, and when you enable it or lower the number of days.
- After a pass, the dialog shows when it last ran, how many were deleted or skipped, and any lock errors. If a file can't be deleted, that match is skipped and named in `lastAutoPurge.errors`; the rest still go.

### When the live broadcast stalls

If the broadcast server stops answering or falls behind, the match shows **Waiting for data** and the app keeps asking; you don't need to reconnect. It goes back to **Streaming** when data arrives. Graphics hold their last numbers meanwhile. A request that hangs is given up after 10 seconds. If a 3-second piece of the match never arrives, the app skips it once the server has moved past it: totals such as souls and KDA are right again straight away, but events from the missing seconds (a bag drop, a kill) are not recorded. **Waiting for data** also shows for a short while when a match ends, until the app can tell that it is over.

## Data written (`data/<matchId_key>/`)

- `recording/fragments/` contains the original CDN fragments as received. Replays use `recording/replay.json` to locate the cached or retained recording. Recordings are kept until you delete the match, except a broadcast you replace with its full replay.
- `extract/index.json` lists the extracted items, row counts, sizes, game build when available, tool version and extraction status. For a recorded broadcast, `gaps` lists the pieces missing from the recording (`from` is the first missing piece, `to` the one where reading went on, 3 seconds each; `to` is `null` if nothing after it could be read). An empty list means nothing is missing between the first and the last piece. Reading or re-extracting a recording with a gap covers both sides of it. Replays have no `gaps` entry.
- `extract/standard/<item>.jsonl.zst` contains the standard data and `extract/requested/` contains data requested by modules. [Generated data reference](data-reference.md)
- `modules/soul-tracker/` contains the soul tracker’s tallies and producer corrections. The match event journal lives at `events.jsonl` (not under a module folder).
- `meta.json` contains times, status, last clock, team names, team totals, and optional operator annotations (`tags`, `series`, `opponent`, `notes`). `replacedFrom` and `replacedAt` say that a broadcast was replaced with its replay, and when.

`data/_hero-icons/` holds the cached hero minimap icons and hero list. `data/_item-icons/` holds cached official shop item and ability icons (served at `/item/<id>`). The match library includes replay files from `data/_replays/` as soon as they finish downloading.

## Architecture

```
packages/core/src/input/observer-log.js             console.log follower and clock anchors
packages/core/src/input/cdn.js                      CDN reader, fragment archive and backfill
packages/core/src/engine/engine.js                  deadem parser, detector context and events
packages/core/src/engine/scheduler.js               releases events in sync with the observer's clock
packages/core/src/extract/                          roster, soul-bag and kill detectors
packages/core/src/config.js                         game class/field names and tuning constants
packages/core/src/storage/event-log.js              events.jsonl writer
packages/server/src/session.js                     connects the parser, scheduler and soul tracker
packages/sdk/bag-stats.js                          shared soul-bag tallies (BagStats)
packages/sdk/parry-detect.js                       shared successful-parry detection
packages/sdk/steam-id.js                           SteamID64 / account-id helpers
modules/soul-tracker/server/bag-stats.js             re-exports SDK BagStats
modules/i-hate-supertf/                            hate-watch report + OBS cards for one account
packages/server/src/http.js                         HTTP and WebSocket updates for the browser pages
packages/server/public/live.js                     WebSocket client shared by overlays and control
```

**Adding a feature** (e.g. an objective tracker): write a detector with `onMessage(mp, ctx)` and/or `onPacket(ctx)` that calls `ctx.emit('my_event', {...})`, register it in [create-detectors.js](../packages/core/src/extract/create-detectors.js), then add a consumer and an overlay view that read the released events. Events reach `events.jsonl` automatically.

**Every feature must work for both inputs:** live CDN broadcasts and finished-match replays (`.dem`). Test each one on a replay (`--match <id> --final`) and on a recorded CDN match (`--archive data/<matchId_key> --final`, the same code path as a live stream). If a feature can't work for one of them, flag it in its documentation and tell the producer, instead of letting it fail quietly.

## Clock sync

Clock sync is part of the platform, not of a module: one release point per match, which every installed module's graphics follow.

**The match clock is the game's own HUD clock.** It stops while the game is paused: the app rebuilds it from the clock anchors the game replicates (`m_nMatchClockUpdateTick`, `m_flMatchClockAtLastUpdate`, `m_bGamePaused`), so event times, "as of" and "Tracking since", history ranges and the time you type under **Sync** all match the HUD, before and after a pause. (Matches stored before this change keep elapsed-time clocks, which run on through pauses, until `npm run reextract`.)

**Live edge** (no sync yet): the graphics follow the newest data. A broadcast arrives in 3-second pieces, so the app plays it evenly about 4 to 5 seconds behind the newest piece (up to 9 seconds for the first minute after joining, while it catches up); every clock and graphic moves together. Use **Auto** or **Manual** to line them up with the picture.

**Auto** (while Following is on): the observer's client logs the tick it's playing (`Stream State … -> Delta Frames`); the app predicts the client's position from it (64 ticks/s) and releases events when the picture reaches them. Fallback **manual**: type the HUD clock under **Studio → Clock sync** and press **Sync**, or nudge ±0.5/1 s. The **Clock sync** readout is the clock the overlay is displaying; compare it with the HUD. A **Paused** tag under it means the game is paused at that moment (the match clock is held, as on the HUD). Syncing **forward** releases the held events at once. Syncing **backward** rebuilds the tallies from the event history up to the new time and re-queues later events, so the numbers always match the "as of" clock. Manual corrections and resets are stored as events (`tally_correction`, `tally_reset` in `events.jsonl`) and survive a rebuild.

## Status

Verified end to end on a live broadcast and on replays: observer-log following, waiting for a broadcast to start, clock anchor and stop handling, overlay and control pages, and the update stream.
