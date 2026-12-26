# Broadcast stream notes

> [!NOTE]
> **Original design notes.** This is the hackathon handoff from the first prototype, the soul tracker, kept for how Valve's broadcast, the parser and clock sync work, and for the dead ends already ruled out. The app has moved on: the soul tracker is now one module among several, graphics are module browser sources routed through Studio rather than a single `/overlay` page, and producer controls live in Studio and Modules rather than a control page. For how the app works today, see the [operator guide](operator-guide.md) and the [architecture](architecture.md).

A Deadlock overlay for tournament broadcasts (hackathon entry). For every player it tracks the souls in soul bags they **dropped** (on death) and **picked up**, plus the net total, shown live in an OBS Browser Source.

**Status at handoff (2026-12-19):** feasibility verified end to end on public and custom (tournament-style) matches: the core event engine (broadcast reader with archive/resume/backfill, detectors, clock sync, event log) with the soul-bag overlay and producer control page as its first consumer.

Companion doc: [match data catalog](data-catalog.md) lists everything else the broadcast carries.

---

## 1. Decision

**Input: Valve's live HTTP broadcast** (the stream behind the in-game Watch tab). A local Node server reads it directly with `deadem`, detects bag drops and pickups from entity state (sec. 5), and pushes updates over a WebSocket to an HTML overlay in OBS. **No game mod, no recording, no cheats.**

Verified:
- **Public 12-player match:** all 12 players present; a 434-soul bag drop and **steal** detected (17:26 → 17:29).
- **Custom lobby (match 157003014):** a 184-soul drop at 5:46 (HUD 5:48) and a pickup by the same player at 6:24 (HUD 6:24), correctly marked **recovered**, not stolen. The detector's match clock agrees with the HUD to about 2 s.
- The broadcast runs about 21 s behind the game (`rtdelay`). The observer's client plays the same stream, so the overlay stays in step with the broadcast picture.

### 1b. Beyond the soul tracker
The same pipeline (broadcast → parser → events) reads **the whole match state for all 12 players every tick**: scoreboard, souls with their source, positions, every damage instance, purchases, objectives, ziplines, troopers and inputs (see the catalog). **Build the core as a reusable event engine with pluggable outputs**, not a single overlay. Uses noted by the user:
- **Real-time broadcast analysis:** overlays and casting aids (net-worth lead, ultimate readiness, objective tracker, tactical map, fight breakdowns, rotation alerts).
- **Competitive analysis:** scouting opponents and reviewing matches by re-parsing archived streams (farm efficiency, rotations, positioning, item timings).
- **Sponsorship offerings:** e.g. a **sponsored "AI Recap"**: an LLM turns the match event log (kills, bag steals, objectives, big ultimates, net-worth swings) into a narrated recap between games. Other ideas: sponsored "Steal of the Game", "Biggest Hit", "Play of the Game".

Implications: make the structured event log (JSONL) a first-class output; archive raw fragments; keep overlays as thin clients. ⚠ Chat and pings are in the broadcast; keep them out of public output without the organizer's approval.

---

## 2. Architecture

```
Observer PC: Deadlock client, match opened from the Watch tab
  console.log (-condebug): "Playing Broadcast (http://dist1-ord1.steamcontent.com/tv/<matchId>_<key>)"
        │  tail the log for the URL, or the producer pastes it
        ▼
Local Node server
  BroadcastAgent polls <url>/sync and fragments ──► raw fragment archive (disk)
        └► deadem Parser (DemoSource.HTTP_BROADCAST)
             └► event engine: bag detector (sec. 5), other detectors
                   ├► event log (JSONL) + match state (JSON), saved on every change
                   └► WebSocket ──► OBS Browser Source  http://127.0.0.1:<port>/overlay
```

The pattern: a log watcher that tails a file and survives truncation, a server that serves the overlay and a `/ws` WebSocket, and an overlay WebSocket client with reconnect and backoff. Write the server in **Node**, because `deadem` is a Node library.

---

## 3. Ruled out (don't redo)

| Idea | Result |
|---|---|
| Soul bags in `console.log` | **No.** A real drop and pickup produced zero related lines. A kill logs only `Base Bounty`/`Total Bounty`/`VictimValue`, with no names or bag amount. |
| HUD (Panorama) script mod | **Unlikely.** `game.gameevents` has no soul-bag or player-death event, and the "Soul Bag"/"Stolen!" HUD notice is drawn by compiled C++. |
| Console debug settings that print network messages | None exist (`find showevents`, `usermessage`, `netmsg`). |
| Deadlock's automatic server replays, live | Not live: downloadable only after the match (see sec. 4.5 for post-match use). |
| `player_death` fields `dropped_gold`, `bounty`, `victim_x/y/z` | Always 0 in client recordings. Don't rely on them. |
| Joining the **lobby** as a spectator | Direct game-server connection, not the broadcast. The observer must watch from **outside** the lobby, via the Watch tab. |
| Client recording (`record`) as the main input | Works only as a **player**. Spectators get `SV: Cheat command 'record' ignored.` without lobby cheats. A player's recording omits bags out of that player's sight. Details in sec. 4.7 (fallback only). |

---

## 4. Verified facts

### 4.1 The broadcast stream
- **URL:** `http://dist1-ord1.steamcontent.com/tv/<matchId>_<key>`. The match ID alone returns 404; the key is required.
- `GET <url>/sync` returns JSON such as `{"tick":68993,"endtick":69185,"maxtick":70529,"rtdelay":21.067,"rcvage":0.195,"fragment":317,"signup_fragment":0,"tps":64,"keyframe_interval":3,"map":"start","protocol":5}`. Other paths: `/0/start` (startup data, ~180 KB), `/<n>/full` (keyframe, ~190 KB), `/<n>/delta` (3 s of changes, ~320–370 KB). This is the same format as CS2's broadcast.
- **Parsing:** `parser.parse(new BroadcastAgent(new BroadcastGateway('dist1-ord1.steamcontent.com/tv'), '<id>').stream(), DemoSource.HTTP_BROADCAST)`. `stream()` starts at the newest fragment; `stream(true)` starts at fragment 1. It catches up, then keeps pace. Tested only with the **patched** deadem (sec. 4.6).
- **Coverage (12-player matches 157005509 and 157017965):** every player, not just the one on camera. All 12 controllers' stats update live. `CurrencyChanged`, `ItemPurchaseNotification`, damage (as attacker and victim), hero positions (every tick while moving), zipline state and `svc_UserCmds` all cover all 12 players. The observer's camera doesn't matter.
- **Starting up:** until a stream is live, `/sync` returns `404 {"message":"Broadcast has not started yet"}`. For custom lobbies **the server starts the broadcast when someone opens the match in the Watch tab**: 404/405 for about 40 s, then 200. One public match (157004294) never started; the user picked another. Treat this 404 as "waiting": retry with backoff and show the state in the UI.
- **Rolling window, not the full match:** the CDN keeps only about **6.5 minutes** of fragments (newest 209, oldest available 79). `stream(true)` therefore fails on any match older than that. To backfill, start from the oldest available fragment (binary-search `/<n>/delta`; deadem needs a small change for this).
- **Joining late:** keyframes hold the full current state, so running totals are right immediately (KDA, net worth, damage and healing, farm breakdown, team souls, objectives). **Earlier events are lost**: individual bags, the kill feed, per-hit damage, past positions. **A complete bag tally requires connecting at the start** (or within about 6.5 min, by backfilling).
- **After the match ends:** the stream freezes (`rcvage` keeps rising, no new fragments) and **is deleted within minutes**. It then returns the same "Broadcast has not started yet" 404, so the tool can't tell "not started" from "ended" by the error. Use stale `rcvage` and the known match state.
- **When requests fail** (how [cdn.js](../packages/core/src/input/cdn.js) handles it): every request, body included, has 10 s to finish (`timeoutMs`). After a failed fragment the reader asks for `/sync` again and decides from that. A 404 at most 2 fragments behind the newest may still be on its way: retry every second. A 404 further back is gone: report `gap` (`from` = first fragment missing, `to` = where reading goes on), binary-search the oldest fragment left, and continue there with its `/full`. A gap in an archive being resumed ends at the next archived `/full` if that comes first. Server errors and timeouts are never skipped, only retried, until the fragment arrives or expires into a 404. The status is `waiting` while a fragment keeps failing, while `/sync` fails, and when no new fragment has come for 10 s, and `streaming` again with the next fragment.
- **Archive writes are atomic:** a fragment is written to a `.tmp` file beside it, flushed and renamed, so a `.bin` file is always complete. A leftover `.tmp` from a crash is ignored.
- **Replaying an archive with gaps:** the reader starts at the first archived `/full` and plays deltas in order. At a missing delta it reports `gap`, goes on at the next archived `/full`, and leaves out any deltas before that, because a delta only makes sense on top of the state before it. A live recording saves a `/full` after every gap, so normally only the missing fragments are lost. With no later `/full`, the replay ends there and `to` is `null`. The same gaps go into `extract/index.json` (`archiveGaps()`).
- **Data rate:** about 7 MB/min, or 300–450 MB per match, if archived.

### 4.2 Getting the URL
The key comes from Valve's game coordinator when a client opens the match in the Watch tab. **No console command prints it** (`find broadcast` and `find hltv` checked; the `tv_broadcast*` settings are server-side).
1. **Default: tail `console.log` on the observer PC.** This needs the `-condebug` launch option. Lines: `[HostStateManager] … Playing Broadcast (http://…/tv/<id>)` once the stream plays, or `[HLTV Broadcast] … stream http://…/tv/<id>/sync (n) failed. Error 404` while it starts, which gives the URL early. The file keeps earlier sessions, so **use the latest line**. (`-condebug` doesn't write everything: `[Console]`-channel output such as `find` results is missing from the file. Use `condump` for that.)
2. **Fallback: paste by hand.** In the in-game console, filter for `Playing Broadcast` or the match ID. The tool accepts a full URL or `matchId_key`.
3. **Stretch: ask the game coordinator directly** from a spare Steam account (e.g. node `steam-user`). This needs no game client, but the formats are undocumented and fragile, and automated accounts may conflict with Valve's terms.
4. **Third party:** [deadlock-api Live Events](https://live.deadlock-api.com/docs/api) gives an events websocket per match ID (API key; not the raw URL; their docs say the data is 60–90 s behind).

### 4.2b Clock sync with the observer's client (required feature)
The tool and the observer's client read the CDN independently: deadem jumps to the newest fragment, while the client starts from its own reference (`GetStreamStartReference: Compensating for delay of 5.2 seconds`). Without syncing, the overlay can run seconds ahead of or behind the picture. **Core:** the tool buffers every event and state update by tick, and releases it when the observer's picture reaches that tick.

**Default: automatic, from `console.log`.** The client logs its playback tick on every stream-state change. The leading number is the tick:
```
03:38:49 [HLTV Broadcast] 194.48. Broadcast: Buffering stream tick 40112 fragment 0 signup fragment 0
03:38:54 [HLTV Broadcast] 199.60. GetStreamStartReference: Compensating for delay of 5.207693 seconds.
03:38:55 [HLTV Broadcast] 40310. Stream State Before Delta Frames -> Delta Frames, fragment 162
03:50:49 [HLTV Broadcast] 85995. Stream State Delta Frames -> Stop, fragment 400
```
- **Anchor** on `Stream State … -> Delta Frames` (tick T0 at time W0). Then **client tick = T0 + (now − W0) × 64**. Verified: 40310 → 85995 = 713.8 s of ticks vs. 714 s of wall clock (12 minutes, no measurable drift).
- **Timing precision:** log timestamps have whole seconds only. Tail the log with fast polling (~50 ms) and timestamp each line when it **arrives**, for sub-second W0.
- **Re-lock** on every new `Stream State` line (rejoin, re-sync, new match). `-> Stop` = the client stopped watching; pause the overlay.
- Leading numbers on other lines are not ticks (e.g. `194.48.` is a client timer, and the `Stream State Start/Stop/Sync` lines carry counters such as `4461.`). Only trust the number on `-> Full Frame`, `-> Before Delta Frames` and `-> Delta Frames` transitions.
- Unverified: whether a mid-match stall or buffering logs a new state line. If not, the prediction drifts by the stall length until the next re-lock; the manual nudge covers that.

**Fallback: manual, on the producer control page.** A "Sync" field where the producer types the HUD clock (e.g. `17:26`), plus ±0.5 s / ±1 s nudge buttons. This sets a fixed offset on top of the automatic value, or replaces it when there's no log (pasted-URL mode). Show the current offset and the sync source (auto / manual) on the control page.

`playcast "<url>"` ("Play a broadcast") exists in the client and could let several machines join one shared URL. Untested.

### 4.3 The soul bag: `CCitadel_Pickup_SoulBag`
| Field | Meaning |
|---|---|
| `m_iGoldReward` | **souls in the bag**; matched the pickup exactly every time |
| `m_bActive` | true while the bag is in the world; **true→false = claimed** (or expired) |
| `m_bInteractive` | turns true about 22 ticks after the drop, when it becomes pickable |
| `CBodyComponent.m_cellX/Y/Z` + `m_vecX/Y/Z` | position (unused so far; useful to break ties) |
| `m_hOwner`, `m_hOwnerEntity`, `m_hAssignedClaimer`, `m_hVacuumTarget` | **always empty** (16777215): the bag doesn't record who dropped or took it |

**Bags are pooled and reused.** A drop is **inactive → active** (read `m_iGoldReward` then), not "entity created". The first snapshot includes old bags; don't report those as drops.

### 4.4 Players and clock
- `CCitadelPlayerController` (all players, always present): `m_iszPlayerName`, `m_steamID`, `m_iTeamNum`, `m_nHeroID`, `m_hHeroPawn`, **`m_iGold`** (current souls), `m_iGoldNetWorth`, KDA and more (catalog sec. 4). Teams are 2 (**Amber, The Hidden King**) and 3 (**Sapphire, The Archmother**); the 2 extra controllers on team 1 are spectator slots, so skip them.
- **Match clock** = the HUD clock, from the anchors in `CCitadelGameRulesProxy`: `m_pGameRules.m_nMatchClockUpdateTick`, `m_flMatchClockAtLastUpdate` and `m_bGamePaused`. The clock holds the anchor time while paused and adds elapsed ticks / 64 while running (serverTick from `NET_TICK`). `m_flGameStartTime` (serverTick / 64 − start) only covers the time before the first anchor. Match 157218362 (two pauses, 38.5 s) was the regression case: a drop at tick 43381 shows **9:53** on the HUD, and the elapsed-time formula gave 10:31.
- **`CurrencyChanged`** (`userid` = player slot 0–11, `currencyType`, `currencySource`, `delta`, `newValue`, `victimPos`): sources seen are **36 = soul-bag pickup** (two messages, type 3 and type 0, with `victimPos` at the death spot), 11 = kill bounty, 14/24 = trooper orbs, 8 = haunted souls being secured, 6 = small +1 counters. Type 0 = souls, 3 = haunted/unsecured. About 20 more source codes are unmapped. In the broadcast this covers all players, so **source 36 is a second, direct pickup signal** for confirming the `m_iGold` matching.
- `HeroKilled` uses **pawn** entity indexes. Several other messages (`KillStreak`, `PlayerRespawned`, `ImportantAbilityUsed`, `AbilityNotify`) hold handles despite their field names. See catalog sec. 13.

### 4.5 Completed matches (unverified)
Valve publishes a server-side `.dem` replay for match history: the full match, not one player's view, and deadem parses `.dem`. The download URL needs a per-match key ("salt") that third-party services such as deadlock-api look up. Unknown: delay before it's available, access for private lobbies, and whether it contains everything the broadcast does. **Archiving the broadcast during the match stays the default.**

### 4.6 Parser: `deadem` 4.0.2 (`@deademx/engine` 4.0.2), patched
deadem crashed on **client recordings**. The root `npm install` pins deadem 4.0.2 and applies the [engine patch](../patches/@deademx+engine+4.0.2.patch) with `patch-package`. The five fixes:
1. `updateBaseline` no longer throws.
2. String-table decoding settings are remembered by table name across `ClearAllStringTables`/`CDemoStringTables` (this fixed "Baseline not found"). It uses a `globalThis` map, which is a hack: make it a proper field.
3. LEAVE of an inactive entity is ignored.
4. DELETE of an inactive entity deletes it.
5. DELETE of an unknown entity is ignored.

There's also a try/catch around string-table entry updates. Whether stock deadem handles **broadcasts** without the patch is untested. Consider sending the fixes upstream (github.com/Igor-Losev/deadem).

API notes: `parser.getDemo()`, `entity.getField(name)` (dotted paths such as `m_pGameRules.m_flGameStartTime` work), `demo.getEntitiesByClassName()`, `demo.getEntity(index)`, `demo.getEntityByHandle(h)`, `ev.operation.code`, `MessagePacketType.NET_TICK` / `GE_SOURCE1_LEGACY_GAME_EVENT(_LIST)`.

### 4.7 Fallback only: client recordings (`record <name>`)
- The file `game/citadel/<name>.dem` can be read while it's recording. It's written in 128 KB chunks (2–3 s behind), and a partial file parses cleanly.
- **`demo_flush 1` crashes the game** (null-pointer read in `engine2.dll`). It's an `archive` setting, so it persists; keep it at 0.
- **Spectators can't `record`** without the lobby's Cheats Enabled option. A **player's** recording is culled to what that player sees (troopers leave the data, so distant bags are probably missing), and `CurrencyChanged` there covers only the recording player.
- In-game `playdemo` of these files fails (backward seek → "No available full packet to sync backwards" → kicked to the hideout). deadem parses them fine.

---

## 5. Bag detection

This logic was verified on a live broadcast and is implemented in [soul-bags.js](../packages/core/src/extract/soul-bags.js).

On every packet:
1. **Soul changes:** for each controller, compare `m_iGold` with the previous value. Keep `{tick, ctrl, delta}` for about 4×WINDOW (WINDOW = 96 ticks ≈ 1.5 s).
2. **Drop:** a bag goes inactive → active. `reward = m_iGoldReward`.
3. **Dropper:** the controller with `delta === −reward` closest to the drop tick (window −8…+96). Observed +1 to +2 ticks after.
4. **Claim:** a bag goes active → inactive, or disappears while active.
5. **Picker:** the controller with `delta === +reward` closest to the claim tick (fallback: the nearest `delta > reward`). Observed +4 to +6 ticks after. Can be confirmed with `CurrencyChanged` source 36.
6. **Stolen** = picker's team ≠ dropper's team; same team = **recovered**; no match = **expired** or the picker is unknown.

| Test | Drop | Dropper | Claim | Picker |
|---|---|---|---|---|
| `test/fixtures/soultest.dem` | tick 9136, new bag, 126 | −126 @9138 | @9256 | +126 @9262 |
| `test/fixtures/livetest_partial.dem` | tick 9339, **reused** bag, 1430 (11:13) | −1430 @9340 | @9502 (11:16) | +1430 @9506, **STOLEN** |
| public broadcast | 17:26, 434 | −434 (team 3) | 17:29 | +434 (team 2), **STOLEN** |
| custom broadcast 157003014 | 5:46, 184 | −184 | 6:24 | +184, same player, recovered |

The two fixture rows run in `npm test` ([fixtures.test.js](../test/integration/fixtures.test.js)).

---

## 6. Open questions

1. **Busy fights:** several bags within ~1.5 s, or a pickup in the same tick as other income, could mismatch. Break ties with the bag position vs. each hero's position, and with `CurrencyChanged` source 36.
2. **Expired bags:** not observed. Confirm `m_bActive` goes false with no matching gain.
3. **Two bags from one death, or a bag that partly drains:** assumed not to happen; unverified.
4. ~~**Pauses** and the match clock (sec. 4.4).~~ Done: the clock follows the game's anchors.
5. **Name tables:** `m_nHeroID` → hero name and icon; item and ability hashes → names. (Teams are settled: **2 = Amber / The Hidden King, 3 = Sapphire / The Archmother**, verified from `m_pGameRules.m_hTowerAmber` → the Amber Patron entity has team 2.)
6. **World coordinates:** `cell * 128 - 16384 + offset` gave implausible values. Calibrate against `m_vMinimapMins/Maxs` before drawing positions on a map.
7. **Clock sync under stalls:** does the client log a new `Stream State` line when it buffers mid-match (sec. 4.2b)?
8. **Tournament lobbies:** can the ~21 s delay be changed? Does `/sync` need anything beyond the id for private lobbies? How long does an id stay valid?
9. **Stock deadem vs. patched** for broadcasts.
10. **Game patches** can rename classes or fields: keep them in one constants module.

---

## 7. Build plan

1. **Setup:** Node (v24 installed). Pin `deadem@4.0.2` and apply the patch via `patch-package`. One process does the input, parsing and serving.
2. **Stream input:** tail `console.log` (found through the Steam library folders) for the latest broadcast URL; also accept a pasted URL or id on the control page. Retry patiently through "not started yet". Detect the end of a match (stale `rcvage`) and switches to a new id. Start before the match begins; backfill from the oldest available fragment if late, and flag any missing period in the UI.
3. **Clock sync (sec. 4.2b):** tail the log for `Stream State` ticks, buffer output until the predicted client tick reaches each event, and offer the manual sync and nudge on the control page.
4. **Archive:** write raw fragments to disk as they arrive. On restart, re-parse from disk and continue live.
5. **Event engine:** the bag detector (sec. 5, plus the tie-break) emitting `drop` / `claim` / `expire` with `{matchClock, amount, dropper, picker, stolen}`. Append every event to a JSONL log. Leave room for other detectors (kills, objectives, purchases).
6. **Match state:** per player, track `{name, team, hero, droppedSouls, droppedBags, pickedSouls, pickedBags, stolenSouls, recoveredSouls, net}` plus team totals. Save on every change. Send a full snapshot when an overlay connects, so refreshing it in OBS loses nothing.
7. **Overlay** (OBS Browser Source, transparent background), views chosen by URL: `?view=table` (scoreboard), `?view=teams` (compact team bar), `?view=biggest` (biggest bag drop of the match), plus `/broadcast`: one source whose graphic the producer switches from the control page, `&theme=` for tournament branding. Built: full option list (`team`, `totals`, `bags=1|2` with counts in parentheses, `legend`, `clock`, `theme`, `demo`) in the [operator guide](operator-guide.md) and on the control page.
   - **"As of" clock (toggle, default on):** a live stamp such as **"Stats as of 7:01"**, showing the match clock of the data currently displayed (the synced tick, sec. 4.2b), updated live. If the overlay and the picture drift apart, viewers and the producer can see it at a glance by comparing it with the HUD clock. Toggle it per overlay with `&clock=0|1`, and globally from the control page.
8. **Producer control page:** reset the match, correct a tally by hand, hide the overlay, export CSV.
9. **Replay/demo mode:** feed an archived broadcast or a fixture `.dem` through the same pipeline at real-time speed or faster, so judges can see it without a live match.
10. **Observer setup doc:** add `-condebug` to the launch options, then open the match from the **Watch tab** (not the lobby).

---

## 8. Files

| Path | What it is |
|---|---|
| [Operator guide](operator-guide.md) | Start the application, configure OBS and open saved matches |
| [Match data catalog](data-catalog.md) | Broadcast and replay data with verified and schema-only fields |
| [Game schema](../research/game-schema) | 897 entity classes with fields, 190 game events and 60 user messages |
| [Observations](../research/observations) | Message counts, motion checks and other measurements |
| [Engine patch](../patches/@deademx+engine+4.0.2.patch) | The five deadem fixes (section 4.6) |
| `test/fixtures/soultest.dem`, `test/fixtures/livetest_partial.dem` | client recordings with a new-bag pickup and a reused-bag steal (the second file ends mid-stream on purpose) |
| `research/scripts/dump_schema.mjs` | schema plus observed message/entity counts from a `.dem` or a broadcast |

Run the script from the repository root after installing dependencies. The application lives in [packages/core](../packages/core) and [packages/server](../packages/server).

## 9. Environment
- Deadlock: `<Steam library>\steamapps\common\Deadlock\game\citadel\` (`console.log` is here, with `-condebug` in the launch options). The default Steam library is `C:\Program Files (x86)\Steam`.
- `game/citadel/addons/` holds unrelated HUD mods; this tool needs no addon.
- Node v24. Python 3 for the research scripts. Game VPK files can be read with [Source2Viewer](https://github.com/ValveResourceFormat/ValveResourceFormat).
