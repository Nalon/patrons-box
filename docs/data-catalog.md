# Deadlock match data catalog: live CDN broadcast and Valve replays

This lists what can be read from a Deadlock match through:
- Valve's **live HTTP broadcast** (the Watch-tab stream on `dist1-ord1.steamcontent.com/tv/<matchId>_<key>`), live or from a recorded copy of its fragments;
- a **Valve server replay** (`.dem`), downloaded by match ID after the match ends.

Both are spectator (SourceTV) recordings of the **full match state**: all 12 players, every soul, kill, item and position. We measured both on full matches and they carry the same messages and fields (section B). Only a `.dem` that a player recorded on their own computer is culled to what that player could see.

It's meant for anyone, person or coding agent, who wants to build broadcast graphics or analytics beyond the soul-bag tracker. **Start with sections A–C**: which source to use, where to look for your topic, and what this codebase already decodes for you. For how to *connect* to the live stream, see [broadcast-stream notes](broadcast-stream.md) sections 4.1 (stream behaviour, retention, coverage) and 4.2 (getting the URL). For loading replays, see [Adding and reopening matches](operator-guide.md#adding-and-reopening-matches) in the operator guide.

Generated from the Deadlock build current on **2026-12-19**, using `deadem` 4.0.2. Valve can rename or remove any of this in a patch.

**Contents:** A. Sources at a glance · B. CDN vs replay differences · C. Find what you need by focus · D. What this codebase already decodes · 1. Observed message counts · 2–8. Entities (match state, teams, players, heroes, abilities, economy, objectives) · 9–11. Messages (9a. per-hit damage), game events, other streams · 12. Tool ideas · 13. Practical notes · 14. Soul income by source · 15. Post-match metadata JSON

> **Rule for this project:** every feature must work on both the live CDN stream and replays. If something only exists in one (section B lists the known differences), flag it to the user.

---

## A. Sources at a glance

| | Live CDN broadcast | Recorded CDN broadcast | Valve replay (`.dem`) | Post-match metadata (JSON) |
|---|---|---|---|---|
| **Get it** | `/tv/<matchId>_<key>` URL from a spectated match ([broadcast-stream notes, section 4.2](broadcast-stream.md#42-getting-the-url)) | The app saves every received fragment to `data/<matchId>_<key>/recording/fragments` | Match ID → `api.deadlock-api.com/v1/matches/<id>/salts` → `http://replay<cluster>.valve.net/1422450/<id>_<salt>.dem.bz2` | `api.deadlock-api.com/v1/matches/<id>/metadata` |
| **When** | During the match, about **21 s behind** the game | Any time after | After the match ends (once Valve has uploaded it) | After the match ends |
| **Coverage** | From when you connect. The CDN keeps only the last **~6.5 minutes**, so earlier history is gone | From when recording began (e.g. 5:10–33:22 for 157091040) | **Whole match, 0:00 to the end** | Whole match, summarised |
| **Granularity** | Every tick (64/s) | Every tick | Every tick | Per event (kills, purchases) and 3-minute stat snapshots |
| **Size, read time** | Streamed | About the same as a replay | ~190–270 MB compressed; reading a full match with this app takes ~10–16 s | ~1 MB |
| **Gotchas** | Disappears minutes after the match | Only as complete as the recording | The `.bz2` file is actually **zstd**; salts lookups are rate-limited (fetching from Steam: about 2/hour per IP); replays may expire | No tick-level data; no positions over time except death positions and `match_paths` |
| **In this app** | `npm start` (watches automatically) | `npm start -- --archive data/<id_key> [--final]` | `npm start -- --match <id> [--final]`, or **Matches → Add match → Match IDs** | Not used yet |

**When to use which:**
- Live graphics during a broadcast: the live CDN stream.
- Testing and building features: a replay (`--match 151783842 --final` reads it in seconds) **and** a recorded CDN match.
- Season-wide stats across many matches: post-match metadata is the cheapest. Use replays when you need per-tick detail.

## B. CDN vs replay: measured differences

We measured a full replay (151783842, 0:00–32:40) and a recorded CDN match (157091040, 5:10–33:22) with `research/scripts/source_compare.mjs`. The raw numbers are in [research/observations/observed_replay_full.json](../research/observations/observed_replay_full.json) and [research/observations/observed_cdn_full.json](../research/observations/observed_cdn_full.json).

**The same on both (✅ verified):**
- The same user messages, at similar rates. For example, replay vs CDN: `Damage` 59,299 / 64,224; `CurrencyChanged` 33,750 / 26,933; `HeroKilled` 72 / 73; `ItemPurchaseNotification` 228 / 226; `BossKilled` 22 / 25; `RejuvStatus` 15 / 21; `MidBossSpawned` 2 / 2; `GameOver` 1 / 1; `PostMatchDetails` 1 / 1.
- All 12 controllers change their stat fields. `ItemPurchaseNotification.userid` and `AbilitiesChanged.purchaserPlayerSlot` cover controller slots from 0 on both (usually 0–11; no fixed max, e.g. 12 on match 157835743).
- Game events `player_death` and `match_clock` are present.
- At game end, both have `m_iWinningTeam`, `m_iMidbossKillCount` and `m_unMatchID` filled in, and `m_eGameState` passes through values 7, 8 and 11.

**Only in the CDN stream:**
- The `citadeltv_chase_hero` game event (282 in the CDN match, 0 in the replay). Anything built on it (director assist, auto-highlights) **won't work on replays**.
- `svc_HLTVStatus` (spectator count, relay status).

**Only in the replay:** the first minutes of the match, unless the CDN recording started at 0:00.

**Not filled in either:** `m_nAmberGold` / `m_nSapphireGold` are −1 throughout; `m_iCreepGold` never changes. Sum players' `m_iGoldNetWorth` for team souls instead.

## C. Find what you need by focus

Each row lists where the data lives and what this codebase already emits. "Sec." means a section of this document. All rows work on both CDN and replays unless the gotcha says otherwise.

| Focus | Read these | Already built here | Gotchas |
|---|---|---|---|
| **Soul economy** (net worth, income by source, lead graph) | Controller `m_iGold`, `m_iGoldNetWorth` (sec. 4); `CurrencyChanged` by source (sec. 14) | — | Team totals are −1: sum the players. Use `currencyType 0` only; type 3 duplicates some sources |
| **Kills and fights** | `HeroKilled` (victim, attacker, assisters), `KillStreak`, `player_death`; souls from `CurrencyChanged` sources 11/12/38 | `kill` event with souls (sec. D) | Kill souls arrive within ±2 ticks of the kill; match them by victim (sec. 14) |
| **Soul bags** | `CCitadel_Pickup_SoulBag` entities (sec. 7); `CurrencyChanged` source 36 (pickup) and 9 (death loss) | `bag_drop`, `bag_claim`, `bag_expire` events; per-player tallies; biggest drop (sec. D) | Bags are pooled entities. Real expiry is ~180 s; bags removed at game end are not "expired" |
| **Damage and healing** | `Damage` messages (per hit); controller `m_iHeroDamage`, `m_iHeroHealing`, `m_iObjectiveDamage`; `player_healed` | — | `Damage` is high volume (~60k a match, up to 46 in one tick): aggregate it. Field list and damage categories in sec. 9a |
| **Items and abilities** | `ItemPurchaseNotification`, `AbilitiesChanged`, `ImportantAbilityUsed`, `AbilityNotify`; ability entities (sec. 6) | — | IDs are hashes: build a hash → name table. Post-match metadata has `item_id`s with times |
| **Objectives** | `BossKilled`, `BossDamaged`, `MidBossSpawned`, `RejuvStatus`; boss entities (sec. 8); `m_iMidbossKillCount` | — | Class → in-game name mapping is unconfirmed |
| **Map and positions** | Pawn `CBodyComponent` cell + offset (sec. 5); `CCitadelTeam.m_vecFOWEntities` | — | World conversion is not calibrated yet (sec. 13) |
| **Draft** | `m_nHeroID` on controllers; `m_vecBannedHeroes` | `player` event (name, team, hero) | Replays start at 0:00, CDN recordings may start later: the draft itself is only seen if you were connected during it. Metadata has `pregame_hero_ids` and `banned_hero_ids` |
| **Timers** (respawn, Mid Boss, Rejuv, camps) | Controller `m_flRespawnTime`; game rules fields (sec. 2) | Match clock on every event (`clock`) | Most timer fields are 📄 (schema only) |
| **Match state and result** | `m_eGameState`, `m_iWinningTeam`, `GameOver`, `PostMatchDetails` | `match` event (game start); session state `finished` | — |
| **Comms** (chat, pings) | `ChatMsg`, `ChatWheel`, `MapPing`, `TeamMsg` | — | ⚠ Team comms: never show without organizer approval |
| **Director / highlights** | `citadeltv_chase_hero` (sec. 10) | — | ⚠ **CDN only**, not in replays |

## D. What this codebase already decodes

The app in [packages/server](../packages/server) reads either source with one engine. Before decoding something yourself, check whether it's here already.

The [generated data reference](data-reference.md) lists the standard items in `data/<match>/extract/standard/`, with their fields, examples and sizes. The match event journal in `events.jsonl` (generic, not module-owned) supplies tools and rebuilds. Its events have `type`, `tick` (server tick, 64/s) and `clock` (match seconds as the HUD shows them, held during pauses: sec. 2). `player`, `dropper`, `killer`, `victim`, `picker` and `assisters` are **controller indexes** (= `CurrencyChanged.userid` + 1): any integer slot from 0 up maps to controller slot + 1 with no fixed max (usually 1–12; a vacant lower slot can put a real player on 13+).

| Type | Fields | Example |
|---|---|---|
| `match` | `gameStart` (server seconds) | `{"type":"match","tick":4324,"clock":0,"gameStart":67.5625}` |
| `observer_target` | `player` (null when the spectators follow different players of one team), `team`: the player the recorded spectator camera follows. Only in matches with an in-game spectator (sec. 5) | `{"player":5,"team":3}` |
| `player` | `player`, `name`, `accountId` (Steam account ID as text, from `m_steamID`; null for a bot), `team` (2 Amber, 3 Sapphire), `hero` (hero ID), `originalLane` (starting lane group: 1, 4 or 6) | `{"player":1,"name":"…","accountId":"…","team":3,"hero":19,"originalLane":6}` |
| `kill` | `victim`, `killer`, `assisters[]`, `victimTeam`, `souls` (the kill's value as the in-game kill feed shows it: `HeroKilled.killfeed_gold`; the payout sum only when a stream has none; null if neither), `soulsKill`, `soulsAssist`, `soulsTeam` (what was actually paid: they need not add up to `souls`), `netWorth` (`{controller: m_iGoldNetWorth}` for victim, killer and assisters, just before the kill), `killerAbilityId`, `killerAbility`, `firstBlood`, `victimStreak`, `respawnDuration` (from `m_flRespawnTime` − killTick/64 when the timer appears shortly after death) | `{"victim":10,"killer":12,"assisters":[2],"souls":564,"soulsKill":388,"soulsAssist":176,"soulsTeam":0,"firstBlood":false,"victimStreak":0,"respawnDuration":8}` |
| `bag_drop` | `bag` (key), `amount`, `dropper`, `dropperNetWorth` (just before the drop) | `{"bag":"3410:267","amount":264,"dropper":10,"dropperNetWorth":2603}` |
| `bag_claim` | `bag`, `amount`, `dropper`, `picker`, `outcome` (`stolen` / `recovered` / `unknown`), `confirmed`, `preexisting`, `pickerNetWorth` (just before the pickup) | |
| `bag_expire` | `bag`, `amount`, `dropper`, `preexisting`. Fires when the bag disappears; it's a real expiry only if ≥170 s after the drop | |
| `tally_reset`, `tally_correction` | Manual corrections from the control page (`player`, `field`, `delta`) | |

**Other files per match:** `meta.json` (match ID, kind, teams' totals, players, `matchClock` (the last clock shown), `gameStart`, `clockAnchors` (the game's clock anchors, so a past match converts clock and tick the same way), state), `events.jsonl` (detected-event journal), and per-module files under `modules/<id>/` (e.g. soul-tracker's `state.json` with per-player tallies and the biggest drop).

**Partial recording coverage (API):** for stored non-live `broadcast` / `archive` matches that have not been upgraded with `replacedFrom`, match list and detail responses may include `coverage: { partial, reasons, recordedFromClock, recordedToClock, gapCount }`. `reasons` lists `'late-start'`, `'gaps'`, and/or `'ended-early'`. Live recordings, `.dem` replays, and `replacedFrom: 'broadcast'` matches omit the field. See [architecture.md](architecture.md) (Partial recording coverage).

**Live access:** the app's WebSocket and `/api/state` / `/api/events.jsonl` serve match status and the event journal; module CSV and other exports use `/api/modules/<id>/export/<name>`; see [operator guide](operator-guide.md).

**Adding your own detector:** write a class with `onMessage(mp, ctx)` and/or `onPacket(ctx)` in `packages/core/src/extract/` and call `ctx.emit(type, data, tick)`. `ctx` gives `demo` (the deadem parser), `tick`, `controllerOfPawn`, `player`, `clockOf` and `roster`. Register it in `createDetectors()` in `packages/core/src/extract/create-detectors.js`. The scheduler releases events in step with the match clock, so the same detector works live and on replays. See [kills.js](../packages/core/src/extract/kills.js) for a small example.

**Commands:**

| Task | Command (from the repository root) |
|---|---|
| Read a finished match by ID | `npm start -- --match <id> --final` |
| Read a recorded CDN match | `npm start -- --archive data/<matchId_key> --final` |
| Rebuild the extracts from retained recordings (backs up `extract/` and `meta.json` first) | `npm run reextract` |
| Check a match's tallies add up | `npm run check-math -- data/<match>` |
| Count messages, game events and currency sources in either source | `node research/scripts/source_compare.mjs demo <file> <out.json>` or `archive data/<matchId_key> <out.json>` |

## How to read this document

**Status markers:**
- **✅ Verified**: we saw this data with real values in our tests. Unless a row says otherwise, it was seen in the CDN broadcast; sec. B lists what was checked on both the CDN broadcast and a full Valve replay.
- **📄 Schema**: the field or message is defined in the game's network schema, so the game *can* send it. We haven't checked its values or that it's actually filled in a broadcast.
- **⚠**: a caveat. Read before building on it.

**Kinds of data in the stream:**
1. **Entity state.** Objects in the world (players, heroes, bosses, pickups, abilities) and their fields, updated every tick (64/s). Read the current value at any time.
2. **User messages** (`k_EUserMsg_*`, Deadlock-specific). One-off events such as a kill, a damage instance or a purchase.
3. **Game events** (`GE_Source1LegacyGameEvent`). Named events with key/value data, defined by the game's event list.
4. **String tables.** Shared lookup tables (`ActiveModifiers`: every buff and debuff; `userinfo`; `CombatLogNames`; `instancebaseline`).
5. **User commands** (`svc_UserCmds`). Each player's inputs every tick (broadcasts include them: `tv_include_usercommands true`).

**Machine-readable full lists** (search these for anything not covered below):

| File | Contents |
|---|---|
| [research/game-schema/entity_classes.txt](../research/game-schema/entity_classes.txt) / [.json](../research/game-schema/entity_classes.json) | All **897 entity classes** and every field with its type (flattened names such as `m_pGameRules.m_iMidbossKillCount`) |
| [research/game-schema/game_events.txt](../research/game-schema/game_events.txt) / [.json](../research/game-schema/game_events.json) | All **190 game events** and their keys |
| [research/game-schema/user_messages.txt](../research/game-schema/user_messages.txt) | All **60 Deadlock user and entity messages** and their fields |
| [research/scripts/dump_schema.mjs](../research/scripts/dump_schema.mjs) | Script that regenerates the above from a `.dem` or a live broadcast (re-run it after a game patch) |

---

## 1. What a broadcast actually carried (✅ observed; full-match CDN vs replay counts are in sec. B)

**Message types seen in a live custom-match broadcast** (1 player, about 75 s): `svc_PacketEntities`, `net_Tick`, `svc_UserCmds`, `UM_ParticleManager`, `GE_SosStartSoundEvent`, `k_EUserMsg_TriggerDamageFlash`, `k_EUserMsg_Damage`, `GE_FireBullets`, `svc_UpdateStringTable`, `k_EUserMsg_ParticipantStartSoundEvent`, `k_EUserMsg_CameraController`, `k_EUserMsg_CurrencyChanged`, `k_EEntityMsg_BreakablePropSpawnDebris`, `TE_EffectDispatch`, `GE_Source1LegacyGameEvent` (`citadeltv_chase_hero`), `k_EUserMsg_ImportantAbilityUsed`, `svc_HLTVStatus`, plus setup messages.

**Also seen in client replays:** `k_EUserMsg_HeroKilled`, `k_EUserMsg_KillStreak`, `k_EUserMsg_BossDamaged`, `k_EUserMsg_MidBossSpawned`, `k_EUserMsg_ChatMsg`, `k_EUserMsg_ChatEvent`, `k_EUserMsg_MapPing`, `k_EUserMsg_BulletHit`, `k_EUserMsg_MeleeHit`, `k_EUserMsg_StaminaConsumed`, and the game events `player_death`, `player_healed`, `player_team`, `game_state_changed`.

**Live public 12-player broadcast, 10-minute capture** (match 157005509, match clock about 10:30 → 20:30, 2026-12-19). 46 message types, 186 entity classes created. Counts over the 10 minutes:

| Message | Count | | Message | Count |
|---|---|---|---|---|
| `svc_UserCmds` | 462,368 | | `k_EUserMsg_ImportantAbilityUsed` | 665 |
| `UM_ParticleManager` | 170,537 | | `k_EUserMsg_AbilitiesChanged` | 113 |
| `svc_PacketEntities` / `net_Tick` | 39,361 | | `k_EUserMsg_AbilityNotify` | 99 |
| `k_EUserMsg_Damage` | 16,644 | | `k_EUserMsg_ItemPurchaseNotification` | 85 |
| `k_EUserMsg_CameraController` | 15,124 | | `k_EUserMsg_BossDamaged` | 57 |
| `k_EUserMsg_CurrencyChanged` | 10,536 | | `k_EUserMsg_KillStreak` | 48 |
| `GE_FireBullets` | 10,460 | | `k_EUserMsg_PlayerRespawned` | 35 |
| `TE_EffectDispatch` | 956 | | `k_EUserMsg_HeroKilled` | 34 |
| game event `citadeltv_chase_hero` | 103 | | game event `player_death` | 34 |
| `k_EUserMsg_MapPing` | 31 | | `k_EUserMsg_BossKilled` | 7 |
| `k_EUserMsg_TeamMsg` | 6 | | `k_EUserMsg_ChatMsg` / `ChatWheel` | 4 / 4 |
| `k_EUserMsg_FlexSlotUnlocked` | 2 | | `k_EUserMsg_HudGameAnnouncement` | 1 |

Raw counts: `research/observations/observed_broadcast_12p.json`.

**Coverage check (3-minute follow-up on the same match). Everything covers all 12 players, not only the one on camera:**
- **All 12 controllers update live.** Each changed 10–19 stat fields in 3 minutes: `m_iGold`, `m_iGoldNetWorth`, `m_iLevel`, `m_iPlayerKills`, `m_iDeaths`, `m_iPlayerAssists`, `m_iLastHits`, `m_iDenies`, `m_iKillStreak`, `m_iHeroDamage`, `m_iHeroHealing`, `m_iHealth`, `m_flUltimateCooldownStart/End`. The 2 spectator controllers (team 1) never change.
- **`CurrencyChanged`: all 12 players.** `userid` took every value from 0 to 11, plus −1. Unlike a player's own recording, the broadcast includes everyone's soul income with its source.
- **`ItemPurchaseNotification` and `AbilitiesChanged`: all 12 players** (`userid` / `purchaserPlayerSlot` controller slots from 0; usually 0–11; no fixed max, e.g. 12 on match 157835743).
- **`svc_UserCmds`: all 12 players** (`playerSlot` controller slots from 0; usually 0–11; no fixed max, e.g. 12 on match 157835743).
- **`HeroKilled`, `KillStreak`, `BossKilled`, `AbilityNotify`, `PlayerRespawned`, `ImportantAbilityUsed`:** seen for players on both teams.
- **Chat:** `ChatMsg` appeared 4 times in 10 minutes, so some chat is in the broadcast. ⚠ It's probably all-chat only (team chat would leak strategy), but that isn't confirmed.

**Motion check (2026-12-19, match 157017965, 2.5 minutes, clock about 5:30–7:54; `research/observations/motion_check_12p.json`):**
- **Hero positions update every tick for all 12 heroes** (position changed on 78–99% of ticks, i.e. whenever they move). ⚠ The conversion to world coordinates is not calibrated: `cell * 128 - 16384 + offset` put every hero in a tight cluster of large negative numbers. Relative motion is right; calibrate against `m_vMinimapMins/Maxs` before drawing a map.
- **Damage covers all 12 heroes** as attacker and as victim: 4,749 messages, of which 1,395 were hero→hero and 1,306 hero→non-hero.
- **Zipline state updates for all 12 players** (`CCitadel_Ability_ZipLine.m_eAttachState`: 217 changes, states 0–3, `m_iAttachedZipLineLane` values 1, 4, 6). ⚠ The `zipline_player_attached/detached` game events **never fired** in the broadcast; use the entity instead.
- **Trooper positions update for live troopers.** Of 138 `CNPC_Trooper` entities, **96 were dead** (`m_lifeState` 2, `m_iHealth` 1, `m_NPCState` 12): the game keeps dead troopers around and they never move, which is why an earlier 1-second sample showed only 15% moving. All live or dying ones moved, 42 of them on more than 1,000 ticks in 60 s. **Filter to `m_lifeState == 0`.** Troopers spawn every 30 s, ride the zipline down the lane, then drop off to march or fight, so standing still is normal while they fight. The plain `m_vecX/Y/Z` fields are mostly 0: use the `CBodyComponent` position.

> To repeat this on another match: `node research/scripts/dump_schema.mjs --broadcast dist1-ord1.steamcontent.com/tv <matchId_key> <outDir> 600` for the message and entity counts.

---

## 2. Match state: `CCitadelGameRulesProxy` → `m_pGameRules.*`

There's a single instance of this entity. Read it at any time.

| Data | Field(s) | Status | Broadcast uses |
|---|---|---|---|
| Match clock | `m_nMatchClockUpdateTick`, `m_flMatchClockAtLastUpdate`, `m_bGamePaused` + `NET_TICK`: the game sets an anchor (tick, clock) whenever the clock starts or stops; clock = anchor clock, plus elapsed ticks / 64 while not paused. `m_flGameStartTime` (clock = serverTick/64 − gameStart) only before the first anchor | ✅ both sources (core `MatchClock`) | Timestamp every event; the HUD time the producer syncs to |
| Pauses | `m_bGamePaused`, `m_bServerPaused`, `m_iPauseTeam`, `m_nTotalPausedTicks`, `m_nPauseStartTick`, `m_fUnpauseRawTime` | ✅ `m_bGamePaused` (holds the clock; one pause in each reference input: 14 s on replay 151783842, 11 s on CDN 157091040) / 📄 rest | "Paused by Amber" banner |
| Game phase | `m_eGameState`, `m_flGameStateStartTime/EndTime`, `m_bFreezePeriod` | ✅ `m_eGameState` (values 7, 8 and 11 seen on CDN and replay; meanings not yet mapped) / 📄 rest; `game_state_changed` ✅ | Draft/intro/in-progress/post-game scene switching |
| Match identity | `m_unMatchID`, `m_eMatchMode`, `m_eGameMode` | ✅ `m_unMatchID` (both sources) / 📄 | Auto-label the overlay, link to match history |
| Result | `m_iWinningTeam`; also `UM GameOver(winningTeam)` | ✅ (both sources) | Auto "Victory" scene |
| Team souls | `m_nAmberGold`, `m_nSapphireGold` | ⚠ **−1 throughout** on both sources: not filled in | Sum players' `m_iGoldNetWorth` instead |
| Mid Boss | `m_iMidbossKillCount`, `m_tNextMidBossSpawnTime`; `UM MidBossSpawned` ✅; `midboss_respawn_pending(spawn_time)`; `midboss_respawned` | ✅ kill count and `MidBossSpawned` (both sources) / 📄 rest | Mid Boss timer, kill count |
| Rejuvenator | `m_iAmberRejuvCount`, `m_iSapphireRejuvCount`, `m_tAmberRejuvExpireTime`, `m_tSapphireRejuvExpireTime`; `UM RejuvStatus` | ✅ `RejuvStatus` (15–21 a match, both sources) / 📄 fields | **Rejuv buff countdown** per team |
| Neutral camps | `m_vecNeutralCampTimerOrigins[]`, `m_vecNeutralCampNextSpawnTimes[]`, `m_vecNeutralCampTimerIsMidBoss[]` | ✅ (origins seen) / 📄 | Camp respawn timers on a map graphic |
| Base pressure | `m_bEnemyInAmberBase`, `m_bEnemyInSapphireBase`, `m_bEnemyPlayersIn…Base`, `m_hTowerAmber/Sapphire` | 📄 | "Base under attack" alert |
| Draft | `m_vecBannedHeroes`, `m_hCurrentHeroDrafterRebels/Combine`; `UM BannedHeroes`; `hero_draft_order_changed` | 📄 | **Draft/ban overlay** |
| Spectators | `m_unSpectatorCount`, `m_unExpectedPlayerCount` | 📄 | Viewer count |
| Play of the Game | `m_pPlayOfTheGame.m_vecTriggers[] (time, type, target slot)`, `m_vecParticipants` | 📄 | **Auto highlight markers** for replays |
| Minimap bounds | `m_vMinimapMins`, `m_vMinimapMaxs` | 📄 | Convert world positions to minimap pixels |
| Other modes | `m_vecTeamKothStates`, `m_nKothScoringTeam`, `m_eStreetBrawlState`, `m_iRound`, `m_iTeamAmberScore/SapphireScore`; `UM StreetBrawlScoring` | 📄 | Scoreboards for alternative game modes |

## 3. Teams: `CCitadelTeam` (one per team, plus spectator/unassigned)

| Data | Field(s) | Status | Uses |
|---|---|---|---|
| Team number, name, score | `m_iTeamNum`, `m_szTeamname`, `m_iScore` | 📄 | Team header |
| Members | `m_aPlayers[]` (controllers), `m_aPawns[]` (heroes) | 📄 | Roster |
| Objectives standing | `m_nBossesAlive`, `m_nBossesMax`, `m_nBaseGuardianLanesCleared`, `m_flBaseObjectiveHealth` | 📄 | **Objective tracker** ("Walkers 2/3") |
| Flex slots | `m_nFlexSlotsUnlocked`; `UM FlexSlotUnlocked(teamNumber, flexslotUnlocked)` | 📄 | "Flex slot unlocked" pop-up |
| **Minimap feed** | `m_vecFOWEntities[]`: `m_nPositionX/Y` (0–255), `m_nEntIndex`, `m_nTeam`, `m_eClass`, `m_iLane`, `m_bVisibleOnMap`, `m_nHealthPercent`, `m_bBackdoorProtectionActive`, `m_strCSSClass` | 📄 | **A ready-made minimap**: every unit's position and health % per team, already reduced for the minimap |

## 4. Players: `CCitadelPlayerController` (one per player, always present)

Available for **every player**, not just the one being watched. This is the scoreboard data.

| Data | Field(s) | Status | Uses |
|---|---|---|---|
| Identity | `m_iszPlayerName`, `m_steamID`, `m_unEconAccountID`, `m_iTeamNum`, `m_unLobbyPlayerSlot`, `m_nHeroDraftPosition` | ✅ | Player cards |
| Hero | `m_nHeroID` (numeric, needs a hero-ID → name table), `m_nPreGameHeroID`, `m_hHeroPawn` (handle to the hero entity) | ✅ | Hero portraits |
| Rank | `m_nCurrentRank`, `m_unPackedRank` | 📄 | Rank badges |
| Lane | `m_nAssignedLane`, `m_nOriginalLaneAssignment` | ✅ `m_nOriginalLaneAssignment` (6, 6, 4, 4, 1, 1 per team on both sources; `players.originalLane`) / 📄 `m_nAssignedLane` (already 0 for everyone mid-match) | Lane matchups graphic; **the order of the six HUD portraits**: a team sorted by it, then by controller index: highest lane first with Sapphire on the left (all 12 portraits matched in match 157185145), lowest first with Amber on the left (all 12 matched in match 157327872) |
| **Souls** | `m_iGold` (unspent), `m_iGoldNetWorth`, `m_iAPNetWorth` (ability points) | ✅ | Net-worth bars, lead graph, **soul bag tracker** |
| Farm breakdown | `m_iCreepGold`, `m_iCreepGoldSoloBonus`, `m_iCreepGoldKill`, `m_iCreepGoldAirOrb`, `m_iCreepGoldGroundOrb`, `m_iCreepGoldDeny`, `m_iCreepGoldNeutral`, `m_iFarmBaseline` | ✅ (present) | **Farm efficiency** panel: orbs secured, denies, jungle share |
| KDA and more | `m_iPlayerKills`, `m_iDeaths`, `m_iPlayerAssists`, `m_iNPCKills`, `m_iLastHits`, `m_iDenies`, `m_iKillStreak` | ✅ (live, all 12) | Scoreboard, streak banners |
| Life | `m_bAlive`, `m_iHealth`, `m_iHealthMax`, `m_flHealthRegen`, `m_flRespawnTime` (absolute `GameTime_t` server seconds; set 2–4 ticks after `HeroKilled`) | ✅ (health live, all 12; respawn time verified on dem fixtures) | **Respawn timers**, team health bars |
| Level | `m_iLevel` | ✅ | Power curve |
| Combat totals | `m_iHeroDamage`, `m_iHeroHealing`, `m_iSelfHealing`, `m_iObjectiveDamage` | ✅ (damage and healing seen changing) | **Damage/healing meters**, objective damage leaderboard |
| Ultimate | `m_bUltimateTrained`, `m_flUltimateCooldownStart/End`, `m_flUltimateStoppedCooldownRemaining` | ✅ (cooldown start/end live) | **Ultimate readiness tracker** before team fights |
| Revives | `m_bHasRejuvenator`, `m_bHasRebirth` | 📄 | "Has revive" icon |
| Items | `m_vecUpgrades[]` (item IDs as `CUtlStringToken` hashes), `m_tHeldItem`, `m_vecImbuements[]`, `m_vecStolenAbilities[]`, `m_vecAbilityUpgradeState[]` | 📄 | **Item build display**. IDs are hashes; the `items` standard item names them (sec. 13) |
| Connection | `m_iConnected`, `m_bAbandon`, `m_bBotDisconnectTakeover` | 📄 | Disconnect alert |
| Hero card art | `m_strIconHeroCardOverride/CriticalOverride/GloatOverride` | ✅ (empty) | Cosmetic portraits |

## 5. Heroes in the world: `CCitadelPlayerPawn`

| Data | Field(s) | Status | Uses |
|---|---|---|---|
| Position | `CBodyComponent.m_cellX/Y/Z` + `m_vecX/Y/Z` (cell + offset): world = `cell * 512 - 32768 + offset` | ✅ (calibrated on both sources; the `positions` standard item, sec. 13) | **Live map**, heatmaps, proximity ("who's near the bag") |
| Health | `m_iHealth`, `m_iMaxHealth`, `m_lifeState`, `m_flLastDamageTime` | 📄 | Health bars, "low HP" alerts |
| Death and respawn | `m_flDeathTime`, `m_flRespawnTime`, `m_flLastSpawnTime` | 📄 | Respawn timers |
| Hero, level | `m_nHeroID`, `m_nLevel`, `m_unHeroBuildID` | 📄 | Build lookup |
| Spending | `m_nSpentCurrencies[6]` | 📄 | Souls spent by type |
| Abilities owned | `m_vecAbilities[]` (handles to ability entities, sec. 6) | 📄 | Cooldown HUD |
| Buffs and debuffs | `m_pModifierProp.*` + the `ActiveModifiers` string table | 📄 ⚠ | Stuns and silences on the HUD |
| Movement context | `m_nDeducedLane`, `m_nLastEnteredTunnelID`, `m_bInRegenerationZone`; `zipline_player_attached/detached` | 📄 | Rotation tracking, "back at base" |
| Aim target | `m_hEnemyPlayerPrimaryAimTarget`, `m_iEnemyPlayerAimTargetBitVec` | 📄 | "Who is focusing whom" |
| Connection | `m_bNetworkDisconnected` | 📄 | Disconnect alert |

`CCitadelObserverPawn`: a camera entity, with position, `m_iHideHUD`, `m_pObserverServices.m_iObserverMode` and `m_pObserverServices.m_hObserverTarget` (a controller or a hero pawn). Dead players get one on their own team. An **in-game spectator** (team 1, e.g. a tournament observer) has one too: its target is the player the recorded broadcast follows, which the standard `match` item gives as `observer_target`. ⚠ Public matches have no in-game spectator: both spectator controllers have no pawn (`m_hPawn` invalid) in all 7 stored CDN matches and replay 151783842, so there `observer_target` never appears. The CDN `/sync` metadata has no team side either.

## 6. Abilities and items: ~560 classes (`CCitadel_Ability_*`, `CCitadel_*Upgrade_*`, `CCitadelAbility*`)

Every ability and every active item is its own entity with:

`m_flCooldownStart`, `m_flCooldownEnd`, `m_flStoppedCooldownRemaining`, `m_flDeferredCooldownStart`, `m_iRemainingCharges`, `m_flChargeRechargeStart`, `m_nUpgradeInfo` (upgrade tier), `m_bCanBeUpgraded`, `m_bCanBeImbued`, `m_vecImbuedAbilities`. (📄, present in 561 classes)

Uses: a **cooldown HUD for the featured player** (ultimate, key items such as Curse, Knockdown, Refresher); "ability ready" alerts before fights; upgrade-tier tracking. The class name says which ability or item it is (for example `CCitadel_ArmorUpgrade_Colossus`, `CCitadel_WeaponUpgrade_GlassCannon`, `CCitadel_Ability_MeleeParry`).

## 7. Economy objects

| Object | Class | Key fields | Status | Uses |
|---|---|---|---|---|
| **Soul bag** (dropped on death) | `CCitadel_Pickup_SoulBag` | `m_iGoldReward`, `m_bActive`, `m_bInteractive`, position. **Pooled:** inactive→active = new drop. Dropped on the kill tick; times out about **180 s** later (seen 180–192 s); the game also removes all bags at game end | ✅ (CDN and replay) | [Bag detection](broadcast-stream.md#5-bag-detection) |
| Soul pickup | `CCitadel_Pickup_Gold` | `m_iGoldReward`, `m_bActive`, `m_hVacuumTarget` | 📄 | — |
| Trooper soul orbs | `CItemXP` | `m_timeLaunch`, `m_flAttackableTime`, `m_flEndAttackableTime`, `m_nLaunchNum`, `m_iTeamNum` | ✅ (seen) | Orb secure/deny visualisation |
| **Urn (Idol)** | `CCitadelItemPickupIdol` (on the ground) | `m_nCurrencyValue`, `m_iTeamNum` (4 = fresh spawn, else the dropper's team), position; its carrier handles stay invalid. Carried, it is a `CCitadel_Ability_GoldenIdol` on the carrier's pawn (`m_hOwnerEntity`): pickup, drop and delivery swap one entity for the other on the same tick. `CCitadelIdolReturnTrigger` (`m_bDisabled`, team = carrier's team, position) | ✅ lifecycle on `objectives` (`urn_spawn` / `urn_pickup` / `urn_drop` / `urn_steal` / `urn_deliver` / `urn_expire`; expiry = the carried Urn vanishing away from the drop-off, 90 s after pickup); `ReturnIdol` messages not seen in recent recordings; ⚠ delivery `currency.source` not identified in repo fixtures | **Urn tracker**: carrier, value, drop-off, steals |
| Rejuvenator drop | `CCitadelItemPickupRejuv` | `m_bPickedUp`, `m_nDropNumber`, `m_hTargetPlayer` | 📄 | "Rejuv picked up by X" |
| Breakable crates | `CItemCrate` (`m_bAwake`, `m_eLootType`); `crate_spawn`, `crate_spawn_notification` | 📄 | Crate spawn timers |
| Shops | `CCitadel_ShopProp`, `CTriggerItemShop`, `CCitadelTriggerCorruptedItemShop` | ✅ (exist) | — |
| Soul-securing zones | `CCitadelTriggerSecureSouls` | `m_bDisabled` | 📄 | — |
| Street Brawl / KOTH | `CCitadel_KothCashIn`, `CCitadelItemKothSpawner` | — | 📄 | Mode-specific overlays |

## 8. Objectives and NPCs

Mapping class names to in-game names is our best guess; ⚠ confirm before using them in on-screen text.

| Class (likely in-game name) | Key fields | Status |
|---|---|---|
| `CNPC_TrooperBoss` (Guardian) | `m_iHealth`, `m_iMaxHealth`, `m_lifeState`, `m_iLane`, `m_iTeamNum`, `m_hTargetedEnemy` | ✅ (exists) / 📄 |
| `CNPC_Boss_Tier2` (Walker) | same, plus `m_vecWeakPoints[]`, `m_bBeamActive`, `m_nElectricBeamCasts` | ✅ (exists) / 📄 |
| `CNPC_Boss_Tier3` / `CNPC_Boss_Tier3Core` (Patron) | health, weak points | ✅ (exists) / 📄 |
| `CNPC_BarrackBoss` (Shrines / base barracks) | health, team | ✅ (exists) / 📄 |
| `CNPC_BaseDefenseSentry`, `CNPC_ShieldedSentry` (base turrets) | health, team | ✅ (exists) / 📄 |
| `CNPC_MidBoss` (Mid Boss) | `m_iHealth`, `m_iMaxHealth`, `m_bHasPlayedLowHealthSound` | 📄 |
| `CCitadel_Destroyable_Building` | `m_bDestroyed`, `m_bActive`, `m_bFinal`, health | ✅ (exists) / 📄 |
| `CNPC_Trooper`, `CNPC_TrooperNeutral`, `CNPC_Neutral_*` (troopers, jungle) | position (`CBodyComponent` cell + `m_vecX/Y/Z`), `m_iHealth`, `m_iMaxHealth`, `m_lifeState`, `m_NPCState`, `m_iLane`, `m_iTeamNum` | ✅ (exists; 614 lane + 223 neutral created in 10 min of a 12-player broadcast) / 📄 values |
| `CCitadelTrooperMinimap` | `m_vecFOWEntities[].m_nPosX/Y` (0–255 minimap grid) | ✅ (exists) / 📄 |

**Uses:** live lane-pressure map (where each wave is, who's pushing), wave-clear tracking.

### Ziplines

| Class | Key fields | Status | Uses |
|---|---|---|---|
| `CCitadelZipLineNode` (the network; 334 nodes) | position, `m_iNodeIndex`, `m_iPrimaryLane`, `m_bCornerNode`, `m_eCaptureState` (probably which team controls it: unconfirmed), `m_bDisableZippingToByPlayers` | ✅ (exists) / 📄 | Draw the zipline network on a map |
| `CPathParticleRope` (6, likely one per lane rope) | `m_PathNodes_Position[]`, `m_PathNodes_TangentIn/Out[]` | ✅ (exists) / 📄 | Exact rope curves |
| `CCitadel_Ability_ZipLine` (one per player) | `m_eAttachState`, `m_iAttachedZipLineLane`, `m_iDesiredLane`, `m_flTimeStartZipping`, `m_flTimeStopZipping`, `m_pPrevNode`, `m_pNextNode`, `m_bDroppedFromZipline`, `m_vPendulumPosition` | ✅ (exists, 12) / 📄 | **Who is riding which lane right now**, rotation timing |
| Game events | `zipline_player_attached(userid_pawn)`, `zipline_player_detached(userid_pawn)`; pawn `m_eZipLineLaneColor` | 📄 | Rotation feed ("3 Sapphire heroes ziplining to mid") |

**Objective events:** `UM BossKilled(objectiveTeam, objectiveMaskChange, entityKilled, entityKilledClass, entityKiller, gametime, bossesRemaining, entityPosition)`; `UM BossDamaged(objectiveTeam, objectiveId, entityDamaged)` ✅; `UM ObjectiveMask(team0, team1)` (bitmask of standing objectives); `entity_killed(entindex_killed, entindex_attacker, entindex_inflictor, damagebits)`.

**Uses:** an **objective tracker** with live health bars ("Walker at 34%, under attack"), a "who took it" feed, and a map of standing objectives from `ObjectiveMask`.

## 9. Event feed: user messages (`k_EUserMsg_*`)

| Message | Fields | Status | Uses |
|---|---|---|---|
| `HeroKilled` | `entindexVictim`, `entindexAttacker`, `entindexInflictor`, **`entindexAssisters[]`**, `entindexScorer`, `respawnReason`, `victimTeamNumber`, **`killfeedGold`** (the kill's value in the in-game kill feed), `killerAbilityId`, `firstBlood` | ✅ (`killfeedGold` on every kill of both reference inputs) | **Kill feed with assists and the kill's value.** `killfeedGold` is not the sum of the `CurrencyChanged` payouts (sec. 14): in match 157218362 Venator's death showed 1,042 in the kill feed while the payouts added up to 993. It differed from the sum on 29 of 72 kills on replay 151783842 and 24 of 73 on CDN 157091040 |
| `SoulBagPickup` | `pickupPlayer`, `victimPlayer` (handles: low 14 bits = pawn index), `killfeedGold` | ✅ both sources (28 on replay 151783842, 23 on CDN 157091040; standard `game_events`) | **The bag detector's pickup signal**: picker, the bag's owner and its value, on the tick the bag disappears. Every pickup on replays 151783842 and 156813247 and CDN 157091040 (95) came from it, with no disagreement with the soul-change matching, which remains the fallback (`soul_bags.signal`, `matchedPicker` on a disagreement) |
| `KillStreak` | `playerPawn`, `numKills`, **`isFirstBlood`**, `streakEnded`, `duration` | ✅ | First blood, streak and shutdown banners |
| `Damage` | `damage`, `preDamage`, `type`, `citadelType`, `origin`, `entindexVictim/Inflictor/Attacker/Ability`, `damageAbsorbed`, `victimHealthMax`, `victimHealthNew`, … | ✅ (CDN and replay; **every field in sec. 9a**) | **Per-hit damage**: damage-by-ability breakdowns, fight timeline, "biggest hit" |
| `CurrencyChanged` | `userid`, `currencyType`, `currencySource`, `delta`, `newValue`, `entindexVictim`, `victimPos` | ✅ (all 12, CDN and Valve replay) | Soul income and losses by source: **full source table in sec. 14**. `userid` = controller slot from 0 (usually 0–11; no fixed max, e.g. 12 on match 157835743; −1 also appears). The proto field is named `victim` and holds a **handle**: entity index = `& 0x3fff`. A player's own client recording covers only that player |
| `ItemPurchaseNotification` | `userid`, `abilityId`, `sell`, `quickbuy` | ✅ (all 12) | **Purchase ticker** ("X bought Curse"), power-spike alerts |
| `AbilitiesChanged` | `purchaserPlayerSlot`, `abilityId`, `change` | ✅ (all 12) | Ability point spending |
| `ImportantAbilityUsed` | `player`, `caster`, `abilityName` | ✅ (in broadcast) | **Big-ultimate call-outs** |
| `AbilityInterrupted` | `entindexVictim`, `entindexInterrupter`, `abilityIdInterrupted`, `abilityIdInterrupter`, `heroIdInterrupter` | 📄 | "Channel interrupted!" highlights |
| `AbilityNotify` | `entindexVictim`, `entindexAttacker`, `abilityId`, `statusImpact` | ✅ | Stun/silence call-outs |
| `ModifierApplied`, `AuraModifierApplied` | caster, target, modifier ID, times | 📄 | Buff/debuff tracking |
| `RejuvStatus` | `killingTeam`, `playerPawn`, `userTeam`, `eventType` | ✅ (seen; values not checked) | Rejuvenator taken |
| `ReturnIdol` | `locationIndex`, `returnLocation`, `locationEnabled` | ✅ as `objectives` `objective` (unchanged); also watched by the Urn lifecycle detector. Observed in fixtures as drop-off enable/disable more than as a sole delivery signal — delivery is primarily Idol entity removal while carried | Urn drop-off / delivery assist |
| `BossKilled` / `BossDamaged` / `ObjectiveMask` / `MidBossSpawned` | see sec. 8 | ✅ (`BossKilled`, `BossDamaged`, `MidBossSpawned`) / 📄 | Objective feed |
| `FlexSlotUnlocked` | `teamNumber`, `flexslotUnlocked` | ✅ | Flex-slot pop-up |
| `GameOver` | `winningTeam` | ✅ (once, both sources) | End scene; the reliable "match over" signal |
| `TeamRewards` | `xp`, `gold`, `winner` | 📄 | — |
| `GoldHistory` | `entindexPlayer`, `minuteRecords` | 📄 | **Per-minute net-worth history** (ready-made graph data) |
| `RecentDamageSummary` | `playerSlot`, `damageRecords`, `startTime`, `endTime`, `totalDamage`, **`lostGold`** | 📄 | Death recap |
| `DeathReplayData` | `killerScorer`, `killerInflictor`, `damageSummary` | 📄 | "How they died" panel |
| `PlayerRespawned` | `playerPawn`, `facingYaw` | ✅ | Respawn feed |
| `StaminaConsumed` | `entindexTarget`, `staminaBefore/After`, `staminaMax`, … | ✅ | Movement and stamina analytics |
| `MeleeHit` / `BulletHit` | `hitEntindex`, `heavy` / `shotid`, `hitEntindex`, `weaponEntindex` | ✅ | Accuracy and melee stats |
| `HudGameAnnouncement` | `titleLocstring`, `descriptionLocstring`, … | ✅ | Mirror the in-game announcements |
| `BannedHeroes` | `bannedHeroIds` | 📄 | Draft overlay |
| `ChatMsg`, `ChatEvent`, `ChatWheel`, `MapPing`, `MapLine`, `QuickResponse`, `TeamMsg` | slot, text, ping data | ✅ ⚠ (`ChatMsg`, `ChatWheel`, `MapPing`, `TeamMsg` seen in a public broadcast) | ⚠ **Team communications.** Showing them live can leak strategy; get the organizer's approval |
| `PostMatchDetails`, `PlayerLifetimeStatInfo` | match details blob, stats | ✅ `PostMatchDetails` (once, at the end, both sources; contents not decoded yet) / 📄 | Post-game summary. The same data is easier to get as JSON (sec. 15) |
| `CameraController`, `SetClientCameraAngles`, `PostProcessingAnim` | camera/effects | ✅ | Not useful for overlays |

The full list of 60 is in [research/game-schema/user_messages.txt](../research/game-schema/user_messages.txt).

### 9a. Per-hit damage: `Damage` (✅ measured on both sources)

**One message per damage instance**, for every unit (heroes, troopers, jungle creeps, bosses, buildings), stamped with its tick. Both sources carry the same 26 fields, filled the same way. Measured on the replay of 151783842 (0:00–32:40) and the CDN recording of 157091040 (5:10–33:22):

| | Replay | CDN |
|---|---|---|
| Damage messages | 59,299 | 64,224 |
| Ticks with at least one hit | 39,496 | 39,723 |
| Most hits in one tick | 25 | 46 |
| Hero → hero hits | 12,394 | 12,460 |

Other common pairs: hero → jungle creeps (~12–17k), trooper → trooper (~9–10k), hero → troopers (~8–9k), jungle creeps → hero (~2.4k), hero → Mid Boss, Walkers, Guardians, buildings and sentries (~0.6–1.4k each).

**Fields** ("On" = how many of the replay's 59,299 hits have it; the CDN ratios are the same):

| Field | Meaning | On |
|---|---|---|
| `serverTick` | Tick of the hit (also the message's own tick) | all |
| `entindexAttacker`, `entindexVictim`, `entindexInflictor` | Who hit whom, and what dealt it. **Plain entity indexes** (`demo.getEntity(i)`), not handles: never above 16383 on either source | all |
| `attackerClass`, `victimClass` | Numeric unit category (1–31 replay, up to 101 CDN). 1 appears to be hero. Not mapped yet | all |
| `damage` | Damage dealt (max 1,927 replay / 2,028 CDN) | all |
| `preDamage` | Damage before resistances (decimal) | all |
| `healthLost` | Health actually removed (differs from `damage` when overkill or absorbed) | all |
| `critDamage` | Extra crit/headshot damage. Non-zero only on `citadelType` 1 | 10,326 non-zero |
| `damageAbsorbed` | Soaked by a shield or barrier | all (mostly 0) |
| `effectiveness` | 0.1–1; probably falloff or resistance (unconfirmed) | all |
| `hitgroupId` | Body part hit (−1 = none). Set almost only on `citadelType` 1 | all |
| `origin` | Where the damage came from (world position) | all |
| `damageDirection` | Unit vector of the hit; 0,0,0 for some hits | all |
| `type`, `flags` | Source engine damage-type bits / 64-bit flags (`{low, high}`). Not decoded | all |
| `citadelType` | Deadlock damage category; see below | all |
| `entindexAbility`, `abilityId` | The ability or item that did it. `abilityId` is a hash: needs the hash → name table (sec. 13) | 40,705 |
| `isSecondaryStat` | Unknown (true on 254) | 40,705 |
| `victimHealthNew`, `victimHealthMax` | Victim's health after the hit, and max. **Present exactly when the victim is a hero**; within 50 HP of the pawn's `m_iHealth` on 87% of hits | 16,936 |
| `victimShieldNew`, `victimShieldMax` | Victim's shield after the hit | 198 replay / 1,273 CDN |
| `entindexAttackingObject` | A placed object or summon that did the hit (turret etc.) | 1,376 |

**`citadelType`** (no official names; meanings inferred from the data, replay numbers):

| Value | Hits | Total damage | Evidence | Likely meaning |
|---|---|---|---|---|
| 1 | 33,570 | 786,532 | Has a body part on 91%; all crits are here | **Bullet (weapon) damage**: confident |
| 2 | 17,036 | 517,367 | Almost all have an ability; no body part, no crits | **Spirit / ability damage**: likely |
| 3 | 3,333 | 241,586 | Large hits (avg ~72), mostly to non-heroes | Unconfirmed (melee?) |
| 7 | 3,223 | 13,390 | Always hero → hero, small, always an ability | Unconfirmed (damage over time?) |
| 8 | 333 | 0 | Always hero → hero, zero damage, has a body part | Unconfirmed (blocked/parried?) |
| 0, 4 | 1,620, 184 | 3,240, 18,201 | No ability, no hero → hero | Unconfirmed |

**Builds well on this:** damage by ability or item, bullet vs spirit split, headshot/crit rate, fight timelines ("who took the most damage in the last 10 s"), biggest hit, damage taken from jungle and objectives, time-to-kill. Positions (`origin`) give where fights happened.

**Repeat:** `node research/scripts/damage_fields.mjs demo <file> <out.json>` or `archive data/<matchId_key> <out.json>`. Results: [research/observations/observed_damage_replay.json](../research/observations/observed_damage_replay.json), [research/observations/observed_damage_cdn.json](../research/observations/observed_damage_cdn.json).

## 10. Event feed: game events

The broadcast-relevant subset; all 190 are in [research/game-schema/game_events.txt](../research/game-schema/game_events.txt).

| Event | Keys | Status | Uses |
|---|---|---|---|
| **`citadeltv_chase_hero`** | `target1`, `target2`, `type`, **`priority`**, `gametime`, **`highlight`**, `target1playerid`, `target2playerid`, `eventtype` | ✅ CDN only (282 in a match). ⚠ **Not in Valve replays** | **The auto-director's "something interesting is happening here" signal.** Suggests camera targets to the observer, marks highlights |
| `citadeltv_unit_event` | `victim`, `attacker`, `basepriority`, `priority`, `eventtype` | 📄 | Same idea, per unit |
| `player_death` | `userid`, `attacker`, `attackername`, `headshot`, `type`, `assister1–5controller`, `bounty`, `dropped_gold`, `victim_x/y/z` | ✅ ⚠ | Kill feed. ⚠ `bounty`, `dropped_gold` and position were 0 in a client replay |
| `player_healed` | `entindex_healer`, `entindex_healed`, `heal_amount`, `abilityid_healing_source` | ✅ | Healing by source |
| `player_given_shield`, `player_given_barrier` | provider, target, amounts | 📄 | Support impact meter |
| `player_heal_prevented` | `entindex_attacker`, `entindex_victim`, `prevented_amount` | 📄 | Anti-heal value |
| `player_used_ability`, `player_used_item`, `ability_cast_succeeded/failed` | caster, ability | 📄 | Ability usage counts |
| `player_level_changed`, `player_ability_upgraded`, `ability_level_changed` | pawn, level, ability | 📄 | Power-spike call-outs |
| `player_respawned`, `player_respawn_time_changed` | pawn | 📄 | Respawn timers |
| `player_rez_incoming` | rezzer, rezzee, position | 📄 | Revive call-outs |
| `currency_denied`, `currency_claimed_display`, `currency_missed` | player, type, amount, orb | 📄 | Deny counter |
| `match_clock` | `match_time`, `paused` | 📄 | Clock source |
| `midboss_respawn_pending`, `midboss_respawned`, `crate_spawn` | times | 📄 | Timers |
| `zipline_player_attached/detached` | pawn | 📄 | Rotation tracking |
| `weapon_reload_started/complete` | player, bullets left | 📄 | — |
| `team_score`, `round_start/end` | team, score | 📄 | Mode scoreboards |
| `player_chat`, `hltv_chat` | text | 📄 ⚠ | Comms (see the warning in sec. 9) |

## 11. Other streams

- **`ActiveModifiers` string table.** Every buff and debuff on every entity (decoded by deadem as `CModifierTableEntry`). Uses: stun/silence/invisibility indicators, active-item uptime. ⚠ Changes on most ticks, so it's expensive; filter by modifier name.
- **`svc_UserCmds` (player inputs every tick).** ✅ Present in the broadcast. Uses: APM, aim/flick analytics, parry-attempt timing. ⚠ Heavy; deadem decodes it on request (`InterceptorStage.USER_COMMAND`).
- **`GE_FireBullets`, `TE_EffectDispatch`, `UM_ParticleManager`, sound events.** Visual and audio effects. Mostly not useful for overlays.

---

## 12. Broadcast tool ideas this data enables

Each idea lists the data it needs. ✅ = everything it needs has been verified; 📄 = depends on schema-only fields.

| Idea | Built from | Status |
|---|---|---|
| **Soul bag tracker** (dropped, picked up, stolen, recovered) | sec. 7 + `m_iGold` deltas | ✅ prototype works |
| **Team net-worth lead graph** | `m_iGoldNetWorth` per player, summed per team (`m_nAmberGold`/`m_nSapphireGold` are −1) | ✅ |
| **Farm efficiency panel** (orbs secured/denied, jungle vs lane share) | `m_iCreepGold*`, `m_iLastHits`, `m_iDenies` | ✅ / 📄 |
| **Damage, healing and objective-damage meters** | `m_iHeroDamage`, `m_iHeroHealing`, `m_iObjectiveDamage`; per-hit `UM Damage` | ✅ |
| **Kill feed with assists, first blood, streaks** | `UM HeroKilled`, `UM KillStreak` | ✅ |
| **Respawn timers** for every player | `m_flRespawnTime`, `m_bAlive` | 📄 |
| **Ultimate readiness board** before fights | `m_flUltimateCooldownEnd`, ability entities | 📄 |
| **Item build and purchase ticker** | `m_vecUpgrades`, `UM ItemPurchaseNotification` (needs the hash → name table) | ✅ (all 12; names still need the table) |
| **Objective tracker** (Guardians, Walkers, Shrines, Patron health) | sec. 8 entities, `UM BossKilled`, `ObjectiveMask` | 📄 |
| **Mid Boss, Rejuvenator and camp timers** | sec. 2 | 📄 |
| **Urn tracker** | `objectives` Urn lifecycle (`urn_*`) plus `CCitadelItemPickupIdol` / `UM ReturnIdol` | ✅ lifecycle records; ⚠ payout `currency.source` unverified in repo fixtures |
| **Live tactical minimap / heatmaps** | `CCitadelTeam.m_vecFOWEntities`, or pawn positions + minimap bounds | 📄 / ✅ |
| **Director assist**: suggest where to point the camera, auto-mark highlights for replays | `citadeltv_chase_hero` (priority, highlight), Play-of-the-Game triggers | ✅ CDN only ⚠ (flag: not in replays) / 📄 |
| **Team-fight detector and recap** (start/end, damage swing, souls swing) | `UM Damage` clustering + kills + bag tracker | ✅ |
| **Death recap** ("lost X souls; killed by A+B with C") | `UM RecentDamageSummary`, `DeathReplayData` | 📄 |
| **Draft and ban overlay** | `m_vecBannedHeroes`, `UM BannedHeroes`, draft handles | 📄 |
| **Base-under-attack and disconnect alerts** | `m_bEnemyIn*Base`, `m_iConnected`, `m_bAbandon` | 📄 |
| **Post-match summary card** | controller totals at game end, `GoldHistory`, `PostMatchDetails` | 📄 |

---

## 13. Practical notes for tool builders

- **Handles vs indexes.** Fields like `m_hHeroPawn` hold *handles*; resolve them with `demo.getEntityByHandle(h)`. Messages like `HeroKilled` use *entity indexes* (of the hero pawns, not the controllers); resolve them with `demo.getEntity(i)`. ⚠ Other messages use handles despite their names: in the 12-player broadcast, `KillStreak.playerPawn`, `PlayerRespawned.playerPawn`, `ImportantAbilityUsed.player/caster` and `AbilityNotify.entindexVictim/Attacker` all held handle-sized values (millions). Try `getEntityByHandle` first, then `getEntity`. `CurrencyChanged.userid` and `ItemPurchaseNotification.userid` are **controller slots** from 0 (usually 0–11; no fixed max, e.g. 12 on match 157835743), matching `svc_UserCmds.playerSlot`. `16777215` (0xFFFFFF) means "none".
- **Lookups you'll need to build** (module pages have them as `ui.heroName`, `ui.itemName` and `ui.heroIcon`): hero ID → name and portrait (`m_nHeroID`; names from `npm run data:heroes`); item/ability `CUtlStringToken` → name: MurmurHash2 of the lower-case internal name with seed `0x31415926` ([string-token.js](../packages/core/src/extract/string-token.js)). The tool's table (`npm run data:items`) comes from deadlock-api's public item list, checked row by row against that hash, and named every item and ability ID in `ItemPurchaseNotification`, `AbilitiesChanged`, `Damage` and ability entities' `m_nSubclassID` on both reference inputs; team number → side: **2 = Amber (The Hidden King), 3 = Sapphire (The Archmother)**, verified: `m_pGameRules.m_hTowerAmber` resolves to the Amber Patron (`CNPC_Boss_Tier3`) with `m_iTeamNum` 2; class name → in-game objective name.
- **Positions** are split into cell + offset (`CBodyComponent.m_cellX` + `m_vecX`). ✅ World position = **`cell * 512 - 32768 + offset`** (the offset runs 0–1024). Checked against `Damage.origin`, the server's own hit position: on 12,394 hero-on-hero hits in replay 151783842 the victim matched exactly in 53% and within 150 units in 98% (the rest moved within the tick). Checked against Valve's post-match `death_pos` (sec. 15): all 72 replay deaths and all 73 deaths in the CDN recording's window were within 210 units (medians 19 and 12). Every hero position fell inside `m_pGameRules.m_vMinimapMins/Maxs` (±10752 on both axes, z 0). Team 2 (Hidden King) starts at y ≈ −10150, team 3 at y ≈ +10300, so with y pointing up the Hidden King base is at the bottom. The usual `cell * 128 - 16384` is wrong for Deadlock. Repeat: `node research/scripts/position_calibration.mjs demo <file>`.
- **Pooled entities.** Some objects are reused rather than recreated (proven for soul bags). Track state changes, not only entity creation.
- **The CDN keeps only about 6.5 minutes.** Older fragments are deleted, and the whole stream disappears minutes after the match ends. Event history (kill feed, bags, damage, positions) is only complete if a tool is connected from the start or archives the raw stream; running totals are always correct from any keyframe. See the [broadcast stream notes](broadcast-stream.md#41-the-broadcast-stream). For a finished match, the Valve replay has the whole match (sec. A).
- **Broadcast delay.** The stream is about 21 s behind the live game (`rtdelay` in `/sync`), so everything here is delayed by that much, in step with the observer's view.
- **Performance.** Entity decoding dominates. If a tool only needs a few classes, use `new ParserConfiguration({ entityClasses: [...] })`.
- **Patches change things.** Re-run `research/scripts/dump_schema.mjs` after a game update and diff `research/game-schema/entity_classes.txt`, and run the protocol coverage check below.

### deadem protocol coverage

deadem 4.0.2's protobuf schema predates the current game and dropped data silently in two ways: the decoder discarded fields its schema didn't list, and messages with an id it didn't register never reached a detector. `HeroKilled.killfeed_gold` was lost this way. The policy is to **decode everything the server sends**, whether or not anything uses it yet. `npm install` applies two patches (`patch-package`):

- [patches/deadem+4.0.2.patch](../patches/deadem+4.0.2.patch) brings `proto/compiled/proto.js` up to the upstream protos: 38 fields on messages deadem already decoded (e.g. `HeroKilled` #8 `killfeed_gold`, #9 `killer_ability_id`, #10 `first_blood`; `BossKilled` #9 `killfeed_gold`; `TeamMsg` #5 `killfeed_gold`; `Damage` #31 `attacker_subclass`; `CameraController` #14 `target_pawn`; `PingCommonData` #8–11), enum values (`AbilitiesChanged.Change` `ELeveledUp = 4`, `EFailure = 5`), a type fix (`StaminaConsumed` #1 is an entity handle, `uint32`) and supporting types. It also registers 117 server message ids (`EXTRA_MESSAGE_TYPES`), e.g. 358 `MusicQueue`, 367 `CombatLogEntry`, 368 `CombatLogBulkData`, 369 `PlayerTyping`, 372 `SoulBagPickup`, 374 `ItemAcquired`, and base game, server, temp-entity, user and entity messages.
- [patches/@deademx+engine+4.0.2.patch](../patches/@deademx+engine+4.0.2.patch) keeps the client-demo fixes and counts every message the parser still drops in `globalThis.__droppedMessages` (`id:reason`: `unregistered`, `no proto`, `decode failed`). A session prints a warning with the counts when its parse ends; a clean parse prints nothing.

Seen after the patch: `SoulBagPickup`, `MusicQueue` and `PlayerTyping` on both reference inputs, and `GE_ClothStiffenAnimEvent` on replays. `CombatLogEntry`, `CombatLogBulkData` and `ItemAcquired` were not present. Not registered: ids with no message body upstream (306 `AbilityFailed`, 600 `svc_dummy`, 18 `bi_GameEvent_DEPRECATED`, 1 `net_Disconnect_Legacy`, UM 149, 158, 159, 161, 163), client-to-server ids (`clc_*`, `CITADEL_CM_*`, `CM_*`) and `BPE_Diagnostic`; demo commands are packet types. Decoding the extra messages costs parse time (about 7 s → 11 s for one full match).

**After each game patch**, download [SteamDatabase/GameTracking-Deadlock `Protobufs/`](https://github.com/SteamDatabase/GameTracking-Deadlock/tree/master/Protobufs) and run `npm run data:protocol -- <folder>`. It lists missing fields, type differences, missing enum values and unregistered server message ids, and exits non-zero when something can still be added: fold those into the deadem patch. Then check that a fresh `.dem` and broadcast parse print no dropped-message warning.

---

## 14. Soul income by source: `CurrencyChanged` (✅ measured on both sources)

Every change to a player's souls arrives as a `CurrencyChanged` message, for all 12 players on CDN and replay. Fields: `userid` (controller slot from 0; usually 0–11; no fixed max, e.g. 12 on match 157835743; −1 also appears), `currencyType`, `currencySource`, `delta`, `newValue`, `entindexVictim` (proto name `victim`; a **handle**, entity index = `& 0x3fff`; `16777215` = none), `victimPos`, `abilityId`, `notification`.

⚠ **There is no official name list for `currencySource`.** It's a plain `int32` in Valve's protos (checked in SteamDatabase's GameTracking-Deadlock `citadel_usermessages.proto` and `citadel_gcmessages_common.proto`). The meanings below come from our own checks. "Guess" means unconfirmed: verify before putting it on screen.

**Currency types:** `0` = souls (use this one). `3` = a second ledger that repeats some type-0 sources one-for-one (15, 36, 37) and has its own negative source 8; probably unsecured souls (guess). `1` and `2` = ±1 steps, sources 4 and 6; probably ability points (guess).

**Type 0 sources.** Counts are for the whole replay of 151783842 (32:40), then the recorded CDN match 157091040 (5:10–33:22). "Players" counts distinct `userid`s; 13 means all 12 plus −1.

| Source | Meaning | Status | Events (replay / CDN) | Total souls (replay) | Players |
|---|---|---|---|---|---|
| 11 | Kill, final blow | ✅ | 72 / 72 | +39,967 | 12 |
| 12 | Kill assist | ✅ | 146 / 155 | +26,744 | 13 |
| 38 | Team share of a kill (only some kills: 28 of 72) | ✅ | 168 / 145 | +4,876 | 13 |
| 36 | Soul bag picked up (also appears as type 3) | ✅ | 28 / 23 | +18,083 | 11 |
| 9 | Death loss (negative; matched the bag amount where checked). 44 vs 28 bags in the replay, so not every one makes a bag | ✅ / ⚠ | 44 / 34 | −18,982 | 12 |
| 0 | Spending (large negatives) | ✅ | 208 / 198 | −446,400 | 13 |
| 14, 24 | Trooper soul orbs | ✅ | 2,074 + 1,945 / 1,684 + 1,770 | +92,461 / +80,376 | 13 |
| 13 | Unidentified (avg ~234) | — | 157 / 167 | +36,688 | 13 |
| 15 | Unidentified (avg ~78; also as type 3) | — | 742 / 725 | +58,226 | 12 |
| 37 | Unidentified (avg ~68; also as type 3) | — | 824 / 632 | +56,361 | 12 |
| 39 | Unidentified: small steady trickle (avg ~3) | — | 6,324 / 6,706 | +21,131 | 10 |
| 2 | Unidentified: large (avg 1,120); objective reward? (guess). **Not confirmed as Soul Urn delivery** — no Urn turn-in was present in repo dem fixtures to match against `CurrencyChanged` | — | 20 / 28 | +22,400 | 9 |
| 3 | Unidentified (avg ~476) | — | 18 / 18 | +8,574 | 6 |
| 16 | Unidentified (avg ~176) | — | 48 / 72 | +8,462 | 11 |
| 33 | Unidentified; only 3 players | — | 38 / 50 | +6,917 | 3 |
| 31, 35, 23 | Unidentified small gains | — | 174 / 440, 263 / 306, 77 / 23 | +4,749, +2,398, +3,051 | 6–12 |
| 19, 20 | Unidentified; 1–2 players (hero-ability based) | — | 3,892 / 0, 6 / 9 | +3,892, +2,321 | 1–2 |

**Kill reward recipe (used by the `kill` event):** sum the type-0 positive deltas from sources 11, 12 and 38 within ±2 ticks of `HeroKilled`, matched by `entindexVictim & 0x3fff` = the victim pawn. Verified on 72/72 replay kills and 40/40 CDN kills; e.g. 733 = 311 + 422 for the biggest drop in 151783842.

For a guide to which post-match income categories exist, see `EGoldSource` in sec. 15. It doesn't map onto these numbers one-for-one.

**Repeat:** `node research/scripts/source_compare.mjs demo <file> <out.json>` or `archive data/<matchId_key> <out.json>`; the `currency` block is keyed `type:source`.

## 15. Post-match metadata (JSON, after the match)

`https://api.deadlock-api.com/v1/matches/<id>/metadata` (~1 MB, a decoded copy of Valve's `CMsgMatchMetaDataContents`). No tick-level data, but quick to fetch and good for season stats or a post-game card. ⚠ Not real-time, so it can't drive live graphics.

⚠ **Conventions differ from the replay and stream:**
- `team` is **0 / 1** (0 = Amber = game team 2; 1 = Sapphire = game team 3). `winning_team` uses the same 0/1.
- `player_slot` does **not** match the in-game controller order. Join players by `hero_id` (unique in a match) or `account_id` (should equal controller `m_steamID` minus 76561197960265728: the standard conversion, not yet checked here).

| Key | Contents |
|---|---|
| top level | `hero_build_ids`, `pregame_hero_ids`, `banned_hero_ids` |
| `match_info` | `match_id`, `start_time`, `duration_s`, `winning_team`, `match_outcome`, `game_mode`, `match_mode`, `average_badge_team0/1`, `match_pauses[]` (`game_time_s`, `pause_duration_s`, `player_slot`), `objectives_mask_team0/1` |
| `match_info.objectives[]` | Each objective: `team_objective_id`, `team`, `destroyed_time_s`, `first_damage_time_s`, `player_damage`, `creep_damage`, `player_spirit_damage` |
| `match_info.mid_boss[]` | `team_killed`, `team_claimed`, `destroyed_time_s` |
| `match_info.match_paths` | **Positions of every player every `interval_s` (1 s)**: per player `x_pos[]`, `y_pos[]` on a 0–16383 grid with `x_min/x_max/y_min/y_max`, plus `health[]`, `combat_type[]`, `move_type[]`. The easiest source for heatmaps |
| `match_info.damage_matrix` | `damage_dealers`, `sample_time_s`, `source_details`: who damaged whom over time |
| `players[]` | `account_id`, `player_slot`, `team`, `hero_id`, `kills`, `deaths`, `assists`, `net_worth`, `last_hits`, `denies`, `level`, `assigned_lane`, `abandon_match_time_s`, `accolades`, `ability_stats`, `power_up_buffs`, `mvp_rank` |
| `players[].death_details[]` | `game_time_s`, `killer_player_slot`, `death_pos`, `killer_pos` (world coordinates, as the `positions` item), `time_to_kill_s`, `death_duration_s`. `game_time_s` leaves out pauses, as the HUD clock and the app's match clock do: compare them directly (all 72 deaths of replay 151783842 within 1 s of the matching kill). ⚠ On CDN 157091040 the game's clock anchor puts 0:00 1.03 s before `m_flGameStartTime` (66 ticks; 1 tick on the replay), and Valve's death times sit 0.1–2 s (median 1.4 s) before our kill clocks: they follow the start time there, the app follows the anchors the HUD is drawn from |
| `players[].items[]` | Purchase timeline: `game_time_s`, `item_id`, `upgrade_id`, `sold_time_s`, `imbued_ability_id` |
| `players[].stats[]` | Snapshots every 180 s: `net_worth`, `gold_lane_creep_orbs`, `gold_neutral_creep`, `gold_boss`, `gold_treasure`, `gold_denied`, `gold_death_loss`, `player_damage`, `player_healing`, `shots_hit/missed`, `max_health`, `weapon_power`, `tech_power`, and `gold_sources[]` by `EGoldSource` |

**`EGoldSource`** (from `citadel_gcmessages_common.proto`): 1 Players, 2 Lane creeps, 3 Neutrals, 4 Bosses, 5 Treasure, 6 Assists, 7 Denies, 8 Team bonus, 9 Ability assassinate, 10 Item Trophy Collector, 11 Item Cultist Sacrifice, 12 Breakable, 13 Item Goose Egg.
