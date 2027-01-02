# SDK guide

Browser modules and Node packages share the `@patrons-box/sdk` workspace. Pages load scripts, styles and fonts under the app’s strict CSP, which allows only `/sdk/` and the module’s own files. There is no bundler and no npm install inside a module folder.

| Import | Role |
|---|---|
| `/sdk/module.js` | `connect()`, `ui` re-export, `multiMatch` helpers — live / history / report client |
| `/sdk/ui.js` | Escape, clocks, team helpers, hero/item names (`heroName`, `itemName`), icons (`heroIcon`, `itemIcon`), `buildAt`, `buildHover` / `hitTestHero`, `fit` / `theme` |
| `/sdk/build.js` | Pure `buildAt(records, player, clock?)` — reconstruct a player's shop items + ability upgrades from the `items` stream |
| `/sdk/multi-match.js` | Multi-match report helpers (also `multiMatch` on `/sdk/module.js`): load N matches, merge players, sum / rate aggregation |
| `/sdk/tokens.css` | The app’s colours, fonts and spacing as CSS variables, for both themes. For any page, including OBS sources |
| `/sdk/report.css` | Base styles for reports and control pages, in the look of the app. Includes `tokens.css`. Not for OBS sources: it paints a background |
| `/sdk/module.d.ts`, `/sdk/data.d.ts` | TypeScript definitions for editors |

## Themes

Archmother is the default. `<html data-theme="hidden-king">` switches a page to Hidden King. The app opens reports and control pages with `?theme=archmother` or `?theme=hidden-king`; broadcast sources always use the default. The variables and classes are in the module guide, under [Colours, fonts and names](module-guide.md#colours-fonts-and-names) and [Report styles](module-guide.md#report-styles).

The values are the app’s own (`packages/ui/src/styles/tokens.css`), and `test/unit/sdk-styles.test.js` fails when the two differ. Change both files together. The fonts in `packages/sdk/fonts/` are copies of the app’s.

## Hero and item names

`ui.heroName` and `ui.itemName` read `packages/sdk/name-table.js`. It is generated from the tables in `packages/core/src/extract/`, so don’t edit it. After a game patch run `npm run data:heroes` and `npm run data:items`; both download the community Deadlock API’s public lists and rewrite them (and `packages/sdk/item-lookup.js` for shop meta / ability kinds).

## Player build at a match clock (`ui.buildAt`)

`ui.buildAt(records, player, clock?, options?)` (also `/sdk/build.js`) reconstructs one player's shop inventory and ability upgrades from `items` history (`m.history('items')` / `m.historyAll('items')`).

- `clock == null` / `undefined` → end-of-match build; otherwise keep rows with `record.clock == null` or `record.clock <= clock`.
- Shop ownership comes from `item_changed` (`changeName` `added` / `removed`) and CDN/live `ability_added` / `ability_removed` with `itemType === 'upgrade'` (plus `ability_removed` without `itemType` when the entity is a tracked shop item). Owned items are keyed by unsigned item id so the paired `item_changed` + `ability_added` edges never duplicate; updates mutate in place so **purchase order** is preserved. Do **not** also apply `item_purchased` / `item_sold`.
- Each `BuildItem` includes `active` and `holiday` from `SHOP_META` (or boolean fixture overrides). `orderedItems` is every owned item in purchase order (never capped). `mainItems` are regular shop items only; `holidayItems` are Broker Christmas / holiday gifts (excluded from `mainItems`). `activeItems` is `orderedItems` filtered to actives. Match-level `isHolidayEvent` is true when any record (any player) references a holiday item; `maxActiveSlots` is then `5`, otherwise `4`. Normal weapon/vitality/spirit catalog items are never marked holiday. Slot groups (`items.weapon` / `.vitality` / `.spirit` / `.other`) stay for callers that still group by category. Missing names fall back to `ui.itemName(id)`.
- Flex slots (3-lane Deadlock): heroes start with **9** base main slots; up to **3** flex slots unlock as the team destroys enemy Walkers (1 per enemy `CNPC_Boss_Tier2`). Prefer `options: { objectives, team }` from `historyAll('objectives')` + the player's team. Counts distinct enemy Walkers destroyed via `objective_state` (`m_bDestroyed` / `m_lifeState`, with carried-forward `m_iTeamNum`) and `BossKilled` (no double-count). When `objectives` is omitted/`null`, falls back to `FlexSlotUnlocked` in `gameEvents` (`data.teamNumber` / `data.flexslotUnlocked`, 1-based `1..3`). `unlockedFlexSlots` is `0..3`; `unlockedMainSlots` is `9 + unlockedFlexSlots` (`9..12`). Combined: `min(3, max(walkersDestroyed, min(3, mainItems.length - 9)))`. When neither stream (or `team`) is provided, defaults to `unlockedFlexSlots: 3` / `unlockedMainSlots: 12`. HUD unlock order is `[10, 5, 11]`.
- Abilities: track `ability_added` / `ability_state` / `ability_removed` for hero-build abilities (`signature` / `ultimate`). Innate, melee, zipline, and other non-AP kinds are filtered out. Prefer `upgradeInfo` bits 16–19 for `{ unlocked, tier }` so locked (`bits === 0`) stays distinct from unlocked T0 (`bits === 1`); `ability_state` often omits `itemType` / `upgradeInfo` and carries prior state forward. AP costs: `0→0`, `1→1`, `2→3`, `3→8`. Pass `options.hero` so that when the extract has not yet emitted signature/ultimate rows, the bar is filled from the static `signature1`…`signature4` catalog (`heroBuildAbilityIds` / `HERO_BUILD_ABILITIES`) as locked placeholders; extract rows win on matching ability ids.
- `hasData` is `false` when `records` is null/undefined/empty (e.g. a selective extract without `items`).

```js
import { ui } from '/sdk/module.js';
const records = await m.historyAll('items');
const objectives = await m.historyAll('objectives');
const build = ui.buildAt(records, player, m.match?.displayClock, { objectives, team });
// build.mainItems / build.holidayItems / build.activeItems — HUD grids
// build.unlockedFlexSlots / build.unlockedMainSlots — 9 base + up to 3 flex
// build.orderedItems — full purchase order; build.isHolidayEvent / build.maxActiveSlots
// build.items.weapon / .vitality / .spirit / .other — slot groups (compat)
// build.abilities[{ id, name, unlocked, tier, apSpent }], build.totalApSpent, build.hasData
```

## Item and ability icons

`ui.itemIcon(id)` returns `/item/<id>` (or `''` when the id is missing / not a positive integer), matching `ui.heroIcon`. The server serves `GET /item/<id>` from a local cache under `data/_item-icons/` (see `ItemIcons` in core), downloading official WebP/PNG art from the community Deadlock assets API on first use. Module CSP allows `img-src … /item/`. Missing or 404 icons fall back to a letter glyph in the build popover (no broken-image icon).

## Player build hover popover (`ui.buildHover`)

Inspection / report pages can show a compact **Final build** or **Build at MM:SS** popover on hover. Styles live in `/sdk/report.css` (Broadcast Control Desk tokens — both Archmother and Hidden King). **Do not** use this on OBS browser sources.

```js
const hover = ui.buildHover(m);
hover.bind(root); // elements with data-player; optional data-clock for a point-in-time build
// Canvas / Map Replay:
const player = ui.hitTestHero(view.heroHits, canvasX, canvasY);
if (player != null) hover.show(player, { clock: view.clock, anchor: { clientX, clientY } });
else hover.hide();
```

- Loads `m.historyAll('items')`, `m.historyAll('objectives')`, and `m.historyAll('game_events')` once per match and caches them (invalidates on `$match` / `$reset`). Soft-fails each stream to `null` when unavailable. Flex unlocks prefer enemy Walker destroys from `objectives`; if that stream is missing, falls back to `game_events`; if both are missing, defaults to fully open (`unlockedMainSlots: 12`).
- Header: hero portrait + player/hero name + context (`Final build` or `Build at 2:01`).
- Item HUD (Deadlock inventory layout, no category headers or tier badges):
  - Main grid is always 6×2 (12 squares). Heroes start with **9** base cells `[0,1,2,3,4,6,7,8,9]`; flex unlock order is `[10,5,11]` (1st / 2nd / 3rd enemy Walker — driven by `unlockedFlexSlots`). Purchase order fills `MAIN_SLOT_ORDER = [0,1,2,3,4,6,7,8,9,10,5,11]` so the first 9 items stay put as flex unlocks. Unlocked empty slots are recessed dark squares; locked flex cells use the hatched style (`title` / `aria-label` `Locked flex slot`).
  - Normal matches (`!isHolidayEvent`): 2×2 active grid from `activeItems.slice(0, 4)`.
  - Holiday-event matches (`isHolidayEvent`): **5** active slots in a 3×2 grid (3 on top, 2 on bottom — no 6th cell), plus a `Holiday` micro-header and 4-slot row from `holidayItems.slice(0, 4)` between the item HUD and abilities.
- Abilities underneath with official icons and `{totalApSpent} AP`. Unlocked abilities show 0–3 upgrade pips; locked (`unlocked === false`) abilities stay in the 2×2 grid but render dimmed with a `Locked` label instead of pips.
- Empty: `No item data for this match` when `!hasData`. When `hasData` with zero purchases, the popover still renders the empty 12-slot main grid (locked flex hatches + empty active recesses) and a 4-slot abilities block (known abilities with pips / Locked, padded with Locked placeholders) — never a "No items bought yet" short-circuit. Holiday row only when `isHolidayEvent`.
- Viewport-clamped via CSSOM `left`/`top` (no static inline `style` attributes; `pointer-events: none` so leaving the trigger dismisses immediately).

`ui.hitTestHero(hits, x, y)` picks the closest drawn portrait circle in canvas / IMAGE space (used by Map Replay).

See the [module guide](module-guide.md) for `connect()` / report APIs and the [data reference](data-reference.md) for extract field meanings.

## History and saved state

| Call | Returns |
|---|---|
| `m.history(item, { from, to, limit })` | The latest `limit` records (default 250, max 2000), oldest first |
| `m.historyAll(item, options)` | Every record, however many pages that takes |
| `m.historyPage(item, { from, to, cursor, limit })` | One page from the first record on, with `nextCursor` |
| `m.historyFor(id, item, { from, to, cursor, limit })` | Reports: one page of another stored match |
| `m.historyForAll(id, item, options)` | Reports: every record of another stored match |
| `m.stateFor(id, { forceRefresh })` | Reports: the module's saved state for another stored match, or worked out again |

The `All` calls take `from`, `to`, `after`, `limit` (page size), `maxPages` and `forceRefresh`. The paging is in `packages/sdk/paging.js`. It rejects rather than return part of the records: when `maxPages` is reached, when a cursor repeats, or when the match keeps changing while it reads. Details are in the module guide, under [Whole-match history](module-guide.md#whole-match-history) and [Multi-match APIs](module-guide.md#multi-match-apis-reports-only).

## Multi-match report helpers (`multiMatch`)

For inspection pages with `"matches": "many"`, import `multiMatch` (or the named exports) from `/sdk/module.js` / `/sdk/multi-match.js` instead of duplicating load / merge / rate logic per module.

| Helper | Role |
|---|---|
| `loadMatchReports(m, options?)` | Load each folder in `m.matches` **in selection order**. Per-match soft-fail: a missing summary/state becomes an `excluded` row with a `note`, and does not abort the rest |
| `mergePlayers([{ folder, players }])` | One row per person across matches (keeps each appearance in `in`; surfaces portrait `hero`) |
| `pickMergedHero(appearances)` | Most-played hero across appearances; ties → most recent in selection order |
| `sumFields(items, keys)` | Sum numeric fields (missing → 0) |
| `rateFromTotals(part, whole, digits?)` | Percentage from **summed** totals (never average per-match percentages). `null` when `whole <= 0` |
| `labelMatch(summary, folder?)` | Readable `id · teams · date\|tags` label |
| `matchScopedClient(m, folder, summary)` | Thin client so `ui.buildHover` can call `historyAll` / read roster for one stored match |
| `normalizePlayerName(name)` | Trim + lowercase; `null` for empty / `Player N` placeholders |

**Player matching rule:** prefer Steam `accountId` when present; otherwise a normalized non-placeholder name. Two players from the same match never share a row. Placeholder names like `Player 4` do not merge across matches.

**Portrait hero on a merged row:** `mergePlayers` keeps every per-match player object (including `hero`) in `row.in`. The row’s `hero` is the **most-played** hero across those appearances (most matches). Ties break to the **most recent** appearance in selection order. `heroes` lists every distinct hero under the same ranking; `extraHeroCount` is `heroes.length - 1` for a “+N” indicator when the player swapped heroes across the selection.

```js
import { connect, multiMatch, ui } from '/sdk/module.js';
const m = await connect();
if (m.matches.length > 1) {
    const bundle = await multiMatch.loadMatchReports(m, {
        isOk: (row) => row.state != null,
        missing: (folder, summary) => `Match ${summary?.id ?? folder} excluded: no data`,
    });
    const totals = multiMatch.sumFields(bundle.included.map((row) => row.state.totals), ['wins', 'games']);
    const winRate = multiMatch.rateFromTotals(totals.wins, totals.games); // from sums, not avg of match win%
    const players = multiMatch.mergePlayers(bundle.included.map((row) => ({ folder: row.folder, players: row.state.players })));
}
```

Soul report, Parry report, and **I Hate Supertf** use this pattern: combined block first, then one full per-match section (build hover only in per-match sections via `matchScopedClient`).

## Shared Logic helpers

Trusted Logic scripts may import workspace SDK helpers with `@patrons-box/sdk/…` (the static checker allows that package only; still no other npm dependencies). The server registers a Node resolve hook (`registerHooks`) so those imports resolve to `packages/sdk` for any modules root — bundled folders, `PATRONS_BOX_MODULES_DIR`, reviewed imports under `.logic/`, and temp copies used in tests — without writing `node_modules` symlinks (which fail without Developer Mode on Windows). Browser pages load the same files under `/sdk/…`.

| Module | Role |
|---|---|
| `/sdk/bag-stats.js` (`@patrons-box/sdk/bag-stats.js`) | `BagStats` soul-bag tallies (soul-tracker and I Hate Supertf) |
| `/sdk/parry-detect.js` | `isSuccessfulParry(record)`, `PARRY_ABILITY`, `PARRIED_MODIFIER` — successful hero parry detection (parry-tracker and I Hate Supertf) |
| `/sdk/steam-id.js` | `parseAccountId`, `toSteamId64`, SteamID64 offset — module settings that accept SteamID64 or account id |


## Typed state

`connect<State>()` returns a `ModuleClient<State>`: `m.state` is `State | null` and `m.stateFor()` a `Promise<State | null>`. Without a type both are `unknown`, so a checked page has to say what it expects. JavaScript pages put the type on the variable:

```js
/** @type {import('/sdk/module.js').ModuleClient<import('../server/index.js').State>} */
const m = await connect();
```

A `ModuleClient` without a type in a JSDoc comment, such as a helper's `@param`, still takes any state. `test/unit/sdk-types.test.js` runs the TypeScript compiler on the definitions and on newly made modules.
