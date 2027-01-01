<p align="center">
  <a href="https://github.com/Nalon"><img src="assets/author/paintbrush.png" alt="Nolan Edwards // Paintbrush on GitHub" width="120" height="120"></a>
</p>
<p align="center">
  <a href="https://www.twitch.tv/paintbrush"><img src="assets/author/twitch.svg" alt="Paintbrush on Twitch" width="40" height="40"></a>
  &nbsp;&nbsp;
  <a href="https://x.com/paintbrush"><img src="assets/author/twitter.svg" alt="Paintbrush on X (Twitter)" width="40" height="40"></a>
  &nbsp;&nbsp;
  <a href="https://www.youtube.com/@Paintbrush"><img src="assets/author/youtube.svg" alt="Paintbrush on YouTube" width="40" height="40"></a>
</p>

# Dynamic map

Dynamic map is a Patron’s Box Logic module for the Midtown base layer. The map follows the shared match clock for live CDN broadcasts and Valve replays. The **Map replay** report can play, loop and scrub through the portion of a recording that Patron’s Box captured.

## Browser source

Add `http://127.0.0.1:8787/m/dynamic-map/map` as a 600 × 664 browser source. **Map as of** in the top right corner shows the match time of the map, including a time picked with the slider or **Map time**; `?clock=0` hides it. Add `?controls=1` for a time slider and a **Live** button. Add `?background=dark` for a dark panel. In Studio these are the source's **Time slider**, **Background** and **"Map as of" clock** options. `?demo=1` (or Studio's **Sample data**) previews a populated map without a match.

In **Modules → Dynamic map**, the settings are grouped:

- **View**: **Seen from** picks a team for the map colours and the ally and enemy layers; **Any** is the spectator view (amber and blue), which uses the Hidden King side for **Allied heroes**. **Map time** holds the source at a moment of the match; **Back to latest** follows the broadcast clock again. The browser source’s interactive controls override Map time until the producer changes it again.
- **Objectives**, **Map** and **Units**: one checkbox per layer (hover one for what it covers).

**Smooth movement.** Live, heroes, troopers and the urn glide between samples. The map shows the same moment as every other source: the server sends it the next 0.75 seconds in advance (`$ahead`), so it knows where everything is going. The code is in `sources/motion.js`.

Each layer has its own switch. These cover both Patron phases, shrines, walkers, lane and base guardians, destroyed objectives, zip lines, lane shops and Curiosity shops, neutral camps, Sinner’s Sacrifices, bridge buffs, Mid Boss, Rejuvenator crystals, the Unstable Rift, troopers, Rift troopers, Rem-enhanced troopers, the urn, allies, enemies, and **Player health bars** under alive hero portraits. Objective markers fill according to their recorded health. Hero bars use the standard `players` fields `m_iHealth` / `m_iHealthMax` (no extra extract streams); toggle them from **Modules → Dynamic map** or the Map replay **Show** pills.

Open a match in **Matches** and choose the **Map replay** tab. It shows one match at a time (`"matches": "single"`). It shows the team names and the clock, the map, the perspective and layer toggles (keys that light up when shown), and a player that stays in view at the bottom. These controls change only that report. The page has the app's look and theme (`/sdk/report.css`); the map keeps the colours of the game's minimap. Hover an alive hero portrait on the map for that player's item build and ability upgrades at the exact clock the map is drawn at. The OBS browser source (`/m/dynamic-map/map`) never shows this popover.

**Match timeline (Map Replay only).** Between the playback bar and Player sheets, a traditional horizontal **video-editor Match timeline** (Broadcast Control Desk / DaVinci-style NLE: crisp 1px hairlines, recessed track well, tabular-nums ruler) shows kills and objective milestones as proportional SVG marks — **not** a scrollable list. A time ruler spans `startClock` → `endClock` with adaptive `M:SS` ticks (15 s / 30 s / 1–5 min depending on recording length, including partial captures that start mid-match). Intermediate ticks within `TIMELINE_TICK_EDGE_CLEARANCE` (7%) of either endpoint are suppressed so labels never collide with the always-shown start/end clocks (e.g. `11:30` vs `11:35` on an `8:48 → 11:35` capture). Marks, the playhead, and start/end labels share a horizontal SVG inset (`TIMELINE_PAD_X` via `clockToSvgX` / `svgXToRatio`) so edge events are never clipped against the gutter. Two labeled tracks sit under the ruler: **Objectives** (diamond/square marks for Guardians, Walkers, Shrines, Mid Boss, generic Objectives, and Soul Urn milestones — amber Hidden King / sapphire Archmother / neutral bone) and **Kills** (circle marks, team-colored by the killer). A live vertical playhead tracks the map clock; hovering a mark scales it and fills the aligned detail bar below in **Preview** mode; with no hover the bar shows the **Active** (latest at-or-before) event. The detail bar reuses the Part 1 cells — tabular Time, uppercase badge (`KILL` / `SOUL URN` / `SHRINE` / …), actor portrait + name, target/detail (`→` victim + ability or urn/objective label), and right-aligned souls (or `—`). Hovering an actor or kill-victim avatar/name in the detail bar (or a player mark that carries `data-player-id`) opens the same `ui.buildHover` build popover used on the map at that event's `data-clock`; the popover dismisses on leave and does not swallow mark click-to-jump. Timeline paint never scrolls the page (`scrollIntoView` / focus-without-`preventScroll` are not used). Category pills filter **All** / **Kills** / **Objectives** (filtered-out track mutes cleanly). Selecting a player card in Player sheets filters marks to events that involve that player (killer, victim, assister, or urn carrier) and shows a clearable `Hero ×` chip; re-clicking the card or the chip clears the filter. Clicking a mark or the ruler seeks via `view.at(clock)` so the canvas, scrubber, **Map as of**, playhead, and Player sheets snap together; a mark click pins the exact fractional event clock and `event.id` (e.g. `585.265625` / `9:45`, or same-clock Guardian over Kill) so that mark stays active even though the scrubber floors to an integer second and `activeTimelineMark` would otherwise prefer the last same-clock event. Scrubbing, Play, Latest, or keyboard seeks clear the pin. Geometry uses SVG attributes only (no inline `style=`) for CSP. Pure helpers in `sources/timeline.js` (unit-tested): event derivation with structured `actor` / `target` / `ability` / `action` / `souls`; plus `timelineTicks`, `clockToRatio` / `ratioToClock`, `timelineTrack` / `timelineMarkShape`, and `activeTimelineMark` for the horizontal layout. Manifest adds `kills` to `data.use` (soft-fail on older extracts; no re-extraction). OBS `/m/dynamic-map/map` stays untouched.

**Player sheets (Map Replay only).** Below the map and Show filters, a 2-team Player Sheet Grid mirrors Broadcast Control Desk craft: Hidden King and Archmother columns (Seen from puts that team on the left), each with selectable player rows (`data-player-id`, `.is-selected` / `aria-pressed`). At the current map clock every row shows hero portrait + name, an active health bar (`players.m_iHealth` / `m_iHealthMax`, with a crisp **DEAD** state), three tabular soul readouts (total `m_iGoldNetWorth`, unspent `m_iGold`, unsecured / haunted from `currency` type `3` — soft-fails to `—` when that stream is missing), four ability tiles with tier pips + AP and live cooldown / charge timers, and the 6×2 main + active (+ Holiday when needed) item HUD from `ui.buildAt` with the same cooldown overlays. Selection syncs with the Match timeline filter. Pure timer/souls/health math lives in `sources/player-sheet.js` (unit-tested). Manifest declares `currency` in `data.use` with no re-extraction. The OBS source stays 600×664 with no player grid.

**Zoom and pan (Map Replay only).** A compact `−` / live scale (`1×` … `4×`, also **Reset zoom**) / `+` strip sits on the map canvas. Mouse-wheel zooms toward the cursor (page scroll is suppressed); when zoomed in, click-and-drag pans with the map clamped so it never shows void; double-click or **Reset** returns to `1×` centred. Zoom/pan is applied inside the canvas 2D context (not CSS `transform`), and pointer hit-testing inverts the same transform so hero build popovers stay accurate at every zoom. When zoomed in (`zoom > 1`), alive hero portraits, rings, elevation arrows, health bars, and `heroHits` radii scale by `1 / zoom` (`markerScaleForZoom` in `sources/viewport.js`) so stacked players separate in map space while staying crisp in screen pixels; at `1×` markers match the OBS source exactly. The OBS source stays fixed at 600 × 664 with no zoom controls, no pan, and no popovers. Pure math lives in `sources/viewport.js` (unit-tested).

**Show** filters on Map Replay are the same 23 layers as **Modules → Dynamic map**, grouped as **Objectives** (8), **Map** (9) and **Units** (6). A **Hide all / Show all** control sits on the **Show** heading and on each category: it reads **Hide all** while any filter in that scope is checked, and **Show all** when every filter in that scope is off. Category toggles leave the other groups alone; the master control and every category button stay in sync when a pill or toggle is clicked.

**Map Layer** (Map Replay only): a segmented **Ground | Subway | Rat tunnels** toggle (default **Ground**). Subway and Rat tunnels dim the Midtown base and draw the matching overlay from `assets/midtown_mid_tunnels.png` / `assets/midtown_rat_tunnels.png` (same 1037×1147 canvas and (8, 61) offset as the base, from `research/interactive-map/render_tunnels.py`). Hero portraits on the active vertical layer stay at full opacity; heroes on other layers dim to ~40%. Elevation arrows sit centred on portraits: **down** when underground, **up** on highground (none on street/`base` or when `z` is unknown). The OBS source `/m/dynamic-map/map` always stays on **Ground**. Thresholds and layer rules live in `sources/elevation.js`.

- **Play** (or Space) plays the match on the map from the moment shown, at 0.5× to 16×. Pressed at the end, it starts from the beginning of the segment. The slider jumps to any moment, also while playing. Pauses in the match are skipped.
- **Segment**: drag the two handles under the slider, type **From** and **to** (`12:34`), or use **Start here** and **End here** (`[` and `]`) at the moment shown. The segment then loops; turn **Loop** off to play it once. **Whole match** clears it.
- **Latest** returns to the end of the recording, or to the current clock of a live match. While a match is still being read or broadcast, everything read so far can be played and looped; playback that catches up follows the match live again.
- When the app joined a match in progress, the player starts where the recording does (**Recorded from**).

The player (`sources/playback.js`) reads 20 seconds of records at a time, ahead of the moment shown (`m.historyAll`), and keeps the start of the segment, so a loop restarts without a pause.

## Elevation and tunnels

- `positions.heroes[].z` is stored on map-state hero rows, keyframed with the rest of the state, and linearly interpolated in `sources/motion.js` when both samples have finite `z`.
- Calibrated bands (soultest.dem, livetest_partial.dem, match 160036352 `positions`/`shops`/`sinners`, research tunnel overlays): always underground `z < 112` (secret shop `-144`, purple-pit sinners `-32`, deep tunnel interiors); depressed side-lane floors `≈ 112–180` (mode `≈ 128`) stay `base` unless they also hit a subway/rat footprint below the street ceiling; upper street / lane shops `≈ 248–376`; highground `z ≥ 640`. Tunnel membership (and down-arrows in the ambiguous 112–200 band) require `z < 200` plus an XY hit on the subway or rat overlay (PNG alpha in the browser; AABB fallback in Node tests). Overlapping footprints prefer subway when `z < 112`.

## Data and coverage

- Map Replay player sheets and the Match timeline also read `items`, `game_events`, `objectives`, `currency`, and `kills` via `historyAll` (declared in `data.use`). `currency` soft-fails to `—` for unsecured souls when the stream is missing; `kills` soft-fails to `game_events` `player_death` (or an empty timeline) on older extracts. Nothing in this feature re-extracts `trooper_map_*` or other request streams.
- Trooper positions and counts use the game’s minimap feed: 192 slots with a position and flags each. `module.json` requests them as index ranges (`m_vecFOWEntities.0000..0039.m_nPosX`), spread over `trooper_map_0` to `trooper_map_4` because a request can have 128 fields. Changing how they are split makes the app extract them again for every stored match. Rift and Rem markers pair a once-per-second NPC sample with the nearest available same-team dot. Neither input includes the NPC identity in the minimap slot, so closely packed or stale NPC samples can make those associations ambiguous.
- Rem’s markers are inferred from model scale. The core extractor currently filters `ActiveModifiers` to hero pawns, so the module cannot read the trooper’s `infest` modifier on either input.
- Zip-line segments use the teams of their connected nodes. Segments between different teams appear neutral. Neutral camp markers group nearby NPC spawn positions and infer camp tiers from the NPC subclass or maximum health. The entity extractor reports a removal when an NPC leaves the input’s visibility, so a camp can disappear while its NPCs are still alive.
- Bridge buff icons use the active pickup’s subclass at the spawner. The Curiosity shops are available on both inputs. The seasonal Broker has no verified entity mapping.
- A CDN connection that starts mid-match has no timeline before the start of the captured data. Both inputs use the same match-clock keyframes and recorded game state.

## Development

```sh
npm run module -- dev dynamic-map --replay <file.dem>
npm run module -- test dynamic-map
npm run module -- pack dynamic-map
```

The test runs your newest stored replay and live recording and saves screenshots under `modules/.test-output/dynamic-map/screenshots/`. Use `test dynamic-map --update` when intentionally changing the data requests or events.

## Author

Made by **Paintbrush** (Nolan Edwards), GitHub [@Nalon](https://github.com/Nalon). Find Paintbrush on [Twitch](https://www.twitch.tv/paintbrush), [X](https://x.com/paintbrush) and [YouTube](https://www.youtube.com/@Paintbrush).

- Manifest: `"author": "Nalon"`, `"github": "https://github.com/Nalon/patrons-box/tree/main/modules/dynamic-map"`
- Source: [github.com/Nalon/patrons-box/tree/main/modules/dynamic-map](https://github.com/Nalon/patrons-box/tree/main/modules/dynamic-map)
- Questions, bugs and ideas: open an issue on [Nalon/patrons-box](https://github.com/Nalon/patrons-box/issues).
- The images in `assets/author/` are the author's avatar and social icons, used only in this README.
