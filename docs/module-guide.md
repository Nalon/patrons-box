# Module guide

How to build a Patron's Box module: a folder of browser pages, and optionally a server script, that turns Deadlock match data into OBS graphics. Written for coding agents and people alike. You never need to read the tool's source.

**References:** [data reference](data-reference.md) (every data item, field, example and size) · [SDK guide](sdk-guide.md) · [SDK types](../packages/sdk/module.d.ts) and [data types](../packages/sdk/data.d.ts) · [manifest schema](../packages/server/src/modules/module.schema.json) · [design](architecture.md).

## 1. The loop

```sh
npm run module -- new my-graphic                 # a working Sources module in modules/my-graphic/
npm run module -- new my-tally --kind logic      # or a Logic module (server script + page + control panel)
npm run module -- new my-stats --kind analytics  # analytics-only: Logic + a report, no OBS sources
#   new also takes --author <GitHub username> (default: git config github.user) and
#   --github <repo URL> (default: the module's folder in this checkout's GitHub origin)
npm run module -- dev my-graphic --speed 8       # plays a stored match at 8x, reloads on every save
npm run module -- test my-graphic                # checks, runs on two real matches, screenshots
npm run module -- pack my-graphic                # validates again, writes my-graphic-<version>.zip
```

Run them from the repository root. With a modules folder other than `modules/`, add `--modules <folder>` to each. The `new` command prints a prompt for a coding agent.

`test` is the definition of done: it must print `PASSED`. Then look at its screenshots. A page can pass and still look wrong.

Start from the template: it already connects, shows live data and passes `test`. Change it step by step, running `test` as you go. Rewrite the template's `description`, source `title` and `size`, **README** and demo data for your graphic, and note that its `test/expect.json` expects the template's items (`kills`…): when you change `data.use`, run `test --update` once to rewrite it.

**Every module needs a complete, non-empty `README.md`.** Keep it current for humans and AI agents creating or changing modules. Cover at least:

- **Purpose / surface:** broadcast (OBS sources), analytics (match reports), or both
- **Routes / options / exports:** each source or report, URL options, settings, and downloadable exports
- **Data requirements:** `data.use`, `data.request`, and `data.inputs` (`cdn` / `replay`)
- **Develop / test commands:** `npm run module -- dev <id>`, `test`, and `pack` as applicable

`npm run module -- test <id>` (and `pack`) fail when `README.md` is missing or empty/whitespace-only.

## 2. Kinds

| Kind | Contains | Use it when |
|---|---|---|
| **Sources** (default) | `module.json`, pages in `sources/`, files in `assets/` | The page can compute what it shows from the data it receives. Most graphics |
| **Logic** | The above plus `server/index.js` and `"permissions": ["logic"]` | Results must be computed once and saved with the match (tallies, records, streaks), or a producer must correct them |
| **Analytics** (`--kind analytics`) | Logic without OBS sources: `sources: []`, `purpose: "analytics"`, a report (`inspection`), optional control panel and exports | Match review only — producers open it from a match in **Matches**, never from the Sources bank |

Every module must declare **at least one** browser source (`sources` non-empty) **or** at least one report (`inspection`). Empty modules are rejected.

Optional manifest field `purpose`: `"broadcast"` | `"analytics"` | `"both"`. When omitted it is inferred: sources only → `broadcast`, inspection only → `analytics`, both → `both`. An explicit value must match that inference.

## 3. Folder and how files are served

```
my-graphic/
  module.json          manifest (required)
  README.md            required: purpose/surface, routes/options/exports, data needs, develop/test
  sources/main.html    a browser source page (one per entry in "sources")
  sources/main.js      its code
  sources/main.css
  assets/demo.json     sample data for ?demo=1 previews
  control/panel.html   optional control panel, shown under Modules
  control/inspection.html  optional match report (section 7)
  server/index.js      Logic only
  test/expect.json     optional expectations for `module test`
  jsconfig.json        editor type checking (not needed at runtime)
```

Analytics-only modules may omit `sources/*.html` entirely (`"sources": []` in the manifest) and ship only `control/inspection.html` (plus Logic when needed).

**The page `sources/main.html` is served at `/m/<id>/<source id>`, and the module's files at `/m/<id>/files/<path>`.** So inside a page, refer to files as `./files/sources/main.js`, `./files/assets/logo.png`. Inside a `.js` or `.css` file, paths are relative to that file (`./util.js`, `../assets/logo.png`).

- Only `sources/`, `control/` and `assets/` are served. Types: `.html .js .mjs .css .svg .png .webp .woff .woff2 .json`. HTML and SVG files only from `assets/`. No `.jpg` or `.gif`: convert them to `.png` or `.webp`.
- **No inline scripts.** `<script>…</script>` with code is blocked by the page's security policy. Put code in a file: `<script type="module" src="./files/sources/main.js"></script>`. Inline `<style>` and `style=""` are fine.
- **No other websites** (fonts, CDNs, APIs) unless the manifest asks for the `network` permission, which producers must accept. Copy files into `assets/` instead.
- Absolute paths allowed: `/sdk/…` (the SDK, including its [stylesheets and fonts](#colours-fonts-and-names)), `/hero/<hero id>.png` (portraits; use `ui.heroIcon`), and `/item/<id>` (shop item / ability icons; use `ui.itemIcon`).
- No npm packages, no build step. Plain ES modules. Vendored libraries go in the folder.
- `module test` reports every path that would not be served, with the fix.

## 4. Manifest (`module.json`)

```json
{
  "$schema": "/schema/module.schema.json",
  "id": "my-graphic", "name": "My graphic", "version": "0.1.0",
  "author": "your-github-username", "github": "https://github.com/you/your-repo/tree/main/modules/my-graphic",
  "description": "Net worth and K/D/A for every hero, with the latest kill.", "license": "MIT",
  "api": "^1.0.0", "kind": "sources", "purpose": "both",
  "data": { "use": ["match", "players", "kills"], "request": [], "inputs": ["cdn", "replay"] },
  "sources": [{
    "id": "main", "title": "My graphic", "page": "sources/main.html", "size": [480, 520],
    "options": [{ "key": "team", "label": "Team", "values": [["", "Both teams"], ["2", "Hidden King"], ["3", "Archmother"]] }],
    "presets": [["", "Both teams"], ["?team=2", "Hidden King only"]]
  }],
  "settings": [{ "key": "minimum", "label": "Show from (souls)", "type": "number", "default": 3000 }],
  "inspection": { "title": "Match summary", "page": "control/inspection.html" },
  "control": null, "server": null, "permissions": [], "demo": "assets/demo.json"
}
```

| Field | Notes |
|---|---|
| `id` | **Required.** Lower-case `a-z0-9-`, same as the folder name |
| `name` | **Required.** The display name |
| `version` | **Required.** Semver, e.g. `0.1.0` |
| `author` | **Required.** The author's GitHub username, without `@` |
| `github` | **Required.** Where the module is hosted: `https://github.com/<owner>/<repo>`, optionally down to the module folder (`/tree/<branch>/modules/<id>`) |
| `description` | **Required.** What the module does, in 10 to 250 characters. Spaces at the start and end don't count towards the minimum. Producers read it in **Modules**, so keep it to a sentence or two |
| `purpose` | Optional `"broadcast"` \| `"analytics"` \| `"both"`. Inferred when omitted; an explicit value must match sources/inspection |
| `data.use` | Every item the module reads. **Pages and scripts receive only these.** Include `match` for `m.match` and `players` for `m.players`. Use `"*"` to declare every standard stream (selective extraction / backfill treat that as the full standard set) |
| `data.request` | Extra data beyond the standard set (section 9) |
| `data.inputs` | Keep both `cdn` and `replay`. Leaving one out shows producers a warning, and the module is switched off on that input |
| `sources` | OBS browser sources. May be `[]` for analytics-only modules that declare `inspection` instead |
| `sources[].size` | Suggested OBS size in pixels. Screenshots use it |
| `sources[].options` | URL options, read as `m.options.<key>`. `values` limits choices; `type: "number"` or `"boolean"` parses them; `type: "player"` takes a player slot (1–12, parsed to a number) and Studio lists the match's players by name (a `["", "…"]` entry labels the empty default); `default` fills a missing value. The key `options` is reserved: `?options=saved` makes a page follow the options saved in Studio, reloading when they change. `hint` is a short explanation under the field; `group` lists options under a heading (keep it to two or three groups, e.g. Content and Display) |
| `presets` | Ready-made URL option sets in the source's page editor. The producer can save a preset per source for preview and broadcast. |
| `settings` | Producer settings under **Modules**. Supports `boolean`, `number`, `text`, `team` (2, 3 or null), `player` (1–12 or null) and `clock` (a moment of the match in seconds, or null for the latest: a slider from 0:00 to the current match clock that saves when released). Read as `m.settings.<key>`. Changes arrive live. `player` lists the match's players by name. Optional `hint` (a short explanation under the field) and `group` (a heading: settings with the same group are listed together; groups of checkboxes form a compact grid) |
| `control` | A control panel, shown in a frame on the module's page under **Modules** (the **Control page** section). Only it can call `m.command()` |
| `inspection` | The module's **reports**: one `{ "title", "page", "matches"? }` or a list `[{ "id", "title", "page", "matches"? }]`, shown as tabs on a match (section 7). `matches` is `"single"` (default) or `"many"`: how many matches the report can show at once |
| `exports` | Files the producer can download (Logic): `{ "id", "title", "extension": "csv" \| "json" \| "txt" }` |
| `demo` | JSON for `?demo=1`: `{ "match": {…}, "players": [ … ], "state": {…}, "events": { "<item>": [ records ] } }`. Use made-up player names |

**Writing options and settings.** Producers read these under live pressure. Give each a short label (a few words), short choice labels ("Shown" / "Hidden", "Dark" / "Light"), and put any explanation in `hint`, not in the label or the choices. Don't add an option that repeats a module setting, or one Studio already offers (it has **Sample data** for `?demo=1`). Presets must use only declared option keys: Studio drops any other key.

In **Modules**, analytics-only modules show a **Reports** label instead of `0 sources`. They keep report toggles, settings, control panels and exports. They do not appear in the Sources bank or OBS program pickers.

## 5. The data

Everything comes from the tool's extraction, the same on the live CDN stream and on Valve replays. Modules never parse game data. The [data reference](data-reference.md) lists every field of every item with a real example, how often it is present on each input, and its size. The [data types](../packages/sdk/data.d.ts) give the same as TypeScript.

| Item | What | Main record types |
|---|---|---|
| `match` | Match ID, input, team names, game phase, pauses, winner, the player the spectator camera follows (only in matches with an in-game spectator) | `match_state`, `match_rules`, `game_over`, `observer_target` |
| `players` | Roster (with the starting lane, which orders the HUD portraits) and every stat change: souls, net worth, K/D/A, level, health, alive, damage… | `player`, `player_stats` |
| `kills` | Killer, victim, assisters, the kill's value as the in-game kill feed shows it, the payouts, net worth before | `kill` |
| `soul_bags` | Bag drop, claim (picker, stolen/recovered), expiry | `bag_drop`, `bag_claim`, `bag_expire` |
| `currency` | Every soul gain and loss with its source | `currency` |
| `damage` | Every hit: attacker, victim, amount, ability name, position | `damage` |
| `items` | Purchases, sales, items added/removed, every ability's cooldowns, charges and upgrade tier, with English names | `item_purchased`, `item_sold`, `item_changed`, `ability_added`, `ability_state`, `ability_removed` |
| `abilities_used` | Big abilities, stuns/silences, interrupts, with ability names | `ability` |
| `objectives` | Bosses, guardians, walkers, Mid Boss, Rejuvenator | `objective`, `objective_state` |
| `positions` | All heroes' positions, 4 per second | `positions` |
| `modifiers` | Buffs and debuffs on heroes | `modifier_added`, `modifier_updated`, `modifier_removed` |
| `game_events` | Kill streaks, respawns, flex slots, announcements… | `game_event`, `user_message` |

Conventions:
- **Players are numbers 1–12** in every item. `m.players.get(n)` gives the name, `team` and `hero`, merged with the latest stats (`m_iGoldNetWorth`, `m_iPlayerKills`, …).
- **Teams:** `2` is the Hidden King side (amber), `3` the Archmother side (blue). Use `ui.teamName(team, m.match)` for the producer's team names, and `var(--team-2)` and `var(--team-3)` from `/sdk/tokens.css` for their colours.
- **Time:** `tick` is the server tick (64 a second); `clock` is match seconds as the in-game HUD shows them: it stops during pauses (null until the clock is known). `m.match.displayClock` and `history` ranges use the same clock, and the producer's clock sync moves every module together: a module never syncs on its own. Cooldown fields in `items` are match-clock seconds: an ability is ready when `m.match.displayClock >= cooldownEnd`.
- **Positions:** every frame lists every hero (not only those that moved), with `x, y, z` in world units and `mapX, mapY` from 0 to 1 across the minimap (0, 0 at the top left; all reference positions fell inside 0–1). Hidden King's base is at the bottom (`mapY` near 1). Dead heroes keep a position (where they died, then their base). To place a dot on a square map: `left = mapX * width`, `top = mapY * height`. No map image is supplied.
- **Alive or dead:** use `m_bAlive` from `players`. The frame's `alive` flag agreed with it 99.8% of the time on the replay but lags by a moment at deaths and respawns, and is not updated when the game ends.
- **`m.players` is always the latest moment shown**, while `history(item, { to })` returns earlier records. To show an earlier moment, read `players` records from history too.
- **A record type you don't handle should be ignored.** New types and fields can be added (a minor API version); none are removed without a major version.
- **CDN streams can start mid-match.** History before the tool connected is missing (`kills`, `items`…), while running totals in `players` are always right. Compute totals from `players` stats when you can, not by counting events.
- Strings in records are game data (names, classes). Player names come only from `players`.

## 6. Browser pages: the SDK

```js
import { connect, ui } from '/sdk/module.js';

const m = await connect();          // this page's module, source and options come from its address
ui.theme(m.options.theme);           // adds class theme-<name> to <body>
ui.fit(document.querySelector('main'));   // scale down to the OBS source size
ui.statsAsOf(m, document.querySelector('#clock'));   // "Stats as of 22:05", kept up to date

m.on('kills', (kill) => show(kill));             // each new record, in match order
m.on('players', redraw);                           // m.players.all() has the latest values
m.on('$reset', () => catchUp());                   // timeline changed: redraw from history
await catchUp();                                    // and once on load

async function catchUp() {
    const kills = await m.history('kills', { limit: 10 });   // latest 10 so far, oldest first
    redraw(); for (const kill of kills) show(kill);
}
```

| API | Notes |
|---|---|
| `m.on(item, fn)` | New records of a `data.use` item, a module event (`"<module>.<event>"`) or a request alias. Returns an unsubscribe function |
| `m.history(item, { from, to, limit })` | Records already shown, oldest first. `from`/`to` in match seconds. `limit` keeps the latest ones: default 250, max 2000 |
| `m.historyAll(item, { from, to, … })` | Every one of those records, however many there are ([Whole-match history](#whole-match-history)) |
| `m.listMatches` / `m.matchSummary` / `m.historyFor` / `m.historyForAll` / `m.stateFor` | Reports only: read other stored matches (section 7) |
| `m.on('$reset', fn)` | **Always handle it.** Fires when the producer switches or pins a match, or the clock is rewound. Clear and redraw from `history` |
| `m.on('$state' \| '$settings' \| '$match' \| '$error', fn)` | Fires when that value changes; `$match` fires as the clock advances |
| `m.on('$ahead', ({ tick, records }) => …)` | Active match only: `{ item, record }` for up to 0.75 s after the moment shown, with every update. Use it to draw smooth movement between samples, never to show something early; the same records arrive again as events at their moment. See `modules/dynamic-map/sources/motion.js` |
| `m.match` | `{ id, displayClock, tick, speed, state, input, teamNames, pinned }`; `displayClock` is what the producer's picture shows |
| `m.players` | `get(n)`, `all()`, `team(2)` |
| `m.options`, `m.settings`, `m.state`, `m.id`, `m.demo`, `m.error` | See [module.d.ts](../packages/sdk/module.d.ts) |
| `m.command(name, data)` | Control panel only: runs a Logic command |
| `ui.*` | `escape`, `number`, `compactNumber` (27.5k), `clock` (16:55), `heroIcon`, `heroName`, `itemName`, `soulIcon`, `teamColor`, `teamName`, `theme`, `fit`, `statsAsOf` |

### Whole-match history

`m.history` returns at most 2,000 records, the latest ones, and does not say when it left some out. When a graphic or report needs all of them, use `m.historyAll`. It reads page after page and returns one list, oldest first:

```js
const damage = await m.historyAll('damage');                       // the whole match so far
const lane = await m.historyAll('kills', { from: 0, to: 600 });    // the first ten minutes, all of it
```

| Option | Notes |
|---|---|
| `from`, `to` | Match seconds, both included |
| `limit` | Records per request (default and max 2000). It does not limit what you get |
| `after` | Start after the `nextCursor` of an earlier `historyPage`, instead of at the first record |
| `maxPages` | Give up when more pages than this are needed (default 1000) |
| `forceRefresh` | Reports of a stored match only: read the match again first. `$reset` follows, so don't pass it from a `$reset` handler |

It never returns part of the records: when `maxPages` is not enough or a cursor leads nowhere, it rejects. When the match is switched or rewound while it reads, it starts over by itself. A long match has tens of thousands of `damage` and `positions` records, so prefer `from`/`to`, or a Logic script that adds them up, on pages that redraw often.

`m.historyPage(item, { from, to, cursor, limit })` gets one page at a time, to draw while the rest loads. It returns `{ records, nextCursor, truncated, offset?, total? }` like `historyFor` (section 7). A cursor belongs to one item and one timeline: after a `$reset` it is refused with `error.status === 409`.

**Required: the "Stats as of" clock.** Every browser source must show how current it is, e.g. "Stats as of 22:05". The broadcast picture and the data can drift apart, and this is how the producer and viewers can tell. Add an element and call `ui.statsAsOf(m, element)`: it keeps the text up to date and hides it while no match clock is known (`{ at: () => seconds }` shows another moment, for a graphic that is not at the match clock, and `{ label: 'Map as of' }` changes the words). Also declare the `clock` option (`""` shown, `0` hidden), so producers can turn it off in Studio. The templates include both. `module test`, `module pack` and installation reject a source without the clock. Inspection and control pages don't need it.

Good practice:
- **`players` fires very often** (every stat change). Redraw at most once per frame (see the template's `redraw()`).
- **Escape every string** you put into `innerHTML` with `ui.escape`. Player names are user-chosen.
- Pages are transparent: set your own panel background. Text must stay readable over gameplay.
- Keep the layout inside `size`. `ui.fit` scales down but never up.
- Show something useful with no match (`m.match` null) and with `m.error` set.
- `?demo=1` shows the manifest's `demo` data: nothing updates, `history` returns `demo.events[item]`. Make the demo look like a real moment of a match.

### Colours, fonts and names

**`/sdk/tokens.css`** has the colours, fonts and spacing of the app's own pages, as CSS variables. Link it before your own stylesheet:

```html
<link rel="stylesheet" href="/sdk/tokens.css">
<link rel="stylesheet" href="./files/sources/main.css">
```

It paints nothing, so a browser source stays transparent. Archmother is the default theme; `data-theme="hidden-king"` on `<html>` switches to Hidden King. Broadcast sources keep the default, so changing the app's theme never changes what is on air.

| Variables | For |
|---|---|
| `--team-2`, `--team-3` | A side's colour by team number: Amber (Hidden King) and Sapphire (Archmother). The same in both themes |
| `--team-amber-text`, `-surface`, `-field`, `-border` and the same for `--team-sapphire` | Lighter text in the side's colour, and darker backgrounds and borders behind it |
| `--well`, `--chassis`, `--panel`, `--raised` | Backgrounds, darkest to lightest. `--chassis` is the page |
| `--key`, `--key-hover`, `--key-edge`, `--key-shine` | Buttons |
| `--seam`, `--seam-strong` | 1px lines between things |
| `--text`, `--muted` | Text, and text that matters less |
| `--accent`, `--accent-hover`, `--accent-text`, `--accent-surface`, `--ink` | What is selected or can be used. `--ink` is text on `--accent` |
| `--good`, `--warning`, `--danger`, and `--warning-surface`, `--danger-surface` | Gains, cautions and losses |
| `--tally-program`, `--tally-preview`, `--tally-warn` (each with `-text`), `--lamp-program`, `--lamp-preview` | On air, Preview and attention, as in Studio. Don't use them for anything else |
| `--font`, `--label`, `--mono` | Barlow, Barlow Semi Condensed (small capitals over a figure) and a monospaced font. Barlow comes with the SDK in weights 400, 500 and 600, Barlow Semi Condensed in 600 |
| `--space-1` to `--space-4`, `--gutter`, `--radius` | 4, 8, 14 and 28px; the space at a page's sides; corners |

`ui.teamColor(team)` returns slightly darker shades than `--team-2` and `--team-3`. It keeps them so that existing graphics don't change colour; use the variables in new ones.

**`ui.heroName(hero)`** and **`ui.itemName(item)`** give the game's English names. Never write a list of names into a module: these come from the same tables as the names in the data, and are updated with the app.

```js
ui.heroName(player.hero);             // 1 → "Infernus"
ui.heroName('hero_inferno');          // internal names and short names ("infernus") work too
ui.itemName(purchase.item);           // 3261353684 → "Superior Cooldown"; abilities too
ui.itemName('upgrade_new_gadget');    // not in the table yet → "New Gadget"
ui.heroName(null);                    // → ''
```

An ID that isn't in the table reads "Hero 999" or "Item 123". Escape the result like any other text ("Mo & Krill").

## 7. Match reports

A **report** is a page where producers and casters review one match. They open a match from **Matches** (`/matches/<folder>`); every report of every enabled module is a tab there, and the chosen one fills the page. Use reports for what does not fit on air: full per-player tallies, every event in order, comparisons and breakdowns. **Most modules that compute or collect results should have one.** A Logic module's saved state makes a natural table, and a Sources module can build one from `history`. For analytics-only modules (`sources: []`, `purpose: "analytics"`) the report is the main surface.

In the manifest the key is `inspection`, and its pages are served under `/m/<id>/inspect`. The title is the tab label, so keep it short and say what the report is about ("Soul report", "Map replay"). If two modules use the same title, the tabs also show the module names.

Declare one page as an object. It is served at `/m/<id>/inspect`:

```json
"inspection": { "title": "Match summary", "page": "control/inspection.html" }
```

Or declare several as a list, each with an `id`. Each is served at `/m/<id>/inspect-<id>` and shown as its own tab, in list order. The IDs must be unique, and no source may use the ID `inspect-<id>`:

```json
"inspection": [
  { "id": "summary", "title": "Match summary", "page": "control/summary.html" },
  { "id": "drops", "title": "Every bag drop", "page": "control/drops.html" }
]
```

Put reports in `control/`. They use the normal SDK (`connect()`), with these differences:

| | On a report |
|---|---|
| `m.match`, `m.state`, `m.players`, `history` | With `?match=<folder>`, the selected recording — even when another match is live or pinned to overlays. For a saved recording the whole match is available: `history` reaches the end, and `m.state` is that match's saved Logic state. For the live active match, the page sees the match up to the moment shown and keeps updating. **Without `?match=`** (a comparison), `m.match` is `null` and the multi-match APIs below are the way to load data |
| `m.match.pinned` | `false` |
| `m.options` | Empty: reports have no URL options or presets |
| `m.demo` | Always `false`: `?demo=1` does not apply |
| `m.command()` | Not allowed (403) |
| Theme | The address carries `?theme=archmother` or `?theme=hidden-king`, the producer app's theme. Put it on `<html>` and `/sdk/report.css` does the rest ([Report styles](#report-styles)) |

### Report styles

Link **`/sdk/report.css`** and a report looks like part of **Matches** in both themes. It includes `tokens.css`, so the [variables](#colours-fonts-and-names) work too. Control pages can use it as well; browser sources can't, because it paints a page background.

```html
<link rel="stylesheet" href="/sdk/report.css">
<link rel="stylesheet" href="./files/control/inspection.css">   <!-- only what your report adds -->
```

```js
// At the top of the script, so the page never shows in the wrong theme.
const theme = new URLSearchParams(location.search).get('theme');
document.documentElement.dataset.theme = theme === 'hidden-king' ? theme : 'archmother';
```

Plain HTML is styled as it is: headings, tables, buttons, fields, checkboxes and sliders. A report is sections stacked from edge to edge with a 1px line between them, not cards on a background.

| Class | Use |
|---|---|
| `.report-head` | The heading: `<h1>`, a line under it, and what goes on the right, such as a `.readout` (one figure with its label) |
| `.panel`, `.split` | A section; panels side by side where there is room |
| `.stats` with `.stat` | A strip of figures: `<div class="stat"><span class="label">Kills</span><b>41</b><small>in 32:10</small></div>` |
| `.scroll` | Around a table, so a narrow window scrolls the table and not the page |
| `.num`, `tr.group`, `tr.total` | In tables: a column of numbers, a side's heading row, and the sum |
| `<th aria-sort="descending"><button>` | A heading that sorts, with its arrow |
| `.team-2`, `.team-3` | On anything that belongs to a side. Inside it, `.team-name` gets the side's square, `.hero` its ring, and `--team`, `--team-text`, `--team-surface`, `--team-field` and `--team-border` its colours |
| `.player` with `.hero` | A portrait and a name: `<span class="player"><img class="hero" src="…" alt=""><span>Name</span></span>` |
| `.label`, `.muted`, `.pos`, `.neg`, `.zero` | Small capitals; less important text; a gain, a loss and nothing |
| `.badge` (`.good`, `.warning`, `.danger`, `.accent`) | A state in a word or two |
| `.controls`, `.field`, `.segmented`, `.latch` | A row of controls; a field under its label; one choice out of a few (buttons with `aria-pressed`); a checkbox that looks like a key |
| `button.primary`, `button.danger` | The main action, and one that removes something |
| `.notice` (`.warning`, `.danger`) | Something the reader should know, such as tracking that started late |
| `.empty` | Nothing to show, still loading, or failed. Hidden while it has no text |
| `.foot` | Notes at the end |
| `.build-popover` | Player build hover card from `ui.buildHover` (report pages only) |

The analytics template (`npm run module -- new <id> --kind analytics`) and the bundled modules' reports are working examples.

### One match or several

Producers choose which matches a report shows. The app draws the match picker itself, around the report, so a module neither needs one nor can change it. The report only declares how many matches it can show at once, with `matches`:

| `matches` | The producer can select | Your page must handle |
|---|---|---|
| `"single"` (default) | One match | One match, or none |
| `"many"` | One or more matches | One match, several, or none |

Declare `"many"` only when the page really draws several matches. The server enforces the limit: a `"single"` report opened with several matches gets the first one.

```json
"inspection": { "title": "Player form", "page": "control/form.html", "matches": "many" }
```

While such a module is enabled, **Matches** shows a checkbox on every match that has been read, and a **Compare** button. Compare opens `/matches/compare?matches=<folder>,<folder>`, with a tab for each report that supports it. `m.matches` lists the selected match folders:

```js
if (m.matches.length > 1) {
    const bundle = await multiMatch.loadMatchReports(m, {
        isOk: (row) => row.state != null,
        missing: (folder, summary) => `Match ${summary?.id ?? folder} excluded: no data`,
    });
    // Combined view from bundle.included (sums + rateFromTotals); then one section per match.
    // Prefer multiMatch.mergePlayers / sumFields / matchScopedClient — see the SDK guide.
} else {
    // one match, as in any other report: m.match, m.state, m.players, m.history
}
```

The same page is also a normal tab on each single match, so handle both. To keep them apart, declare two pages and set `"matches": "many"` on one; that one still gets a tab on single matches. Changing the selection reloads the page. Several matches are always finished recordings that the module can read (`data.inputs`); the active match can only be shown on its own. The Soul report and the Parry report (`control/compare.js` in both modules) are working examples: combined report first, then one full report per match in selection order.

To follow a player across matches, use `accountId` (their Steam account ID as text) from the `matchSummary` roster or `players` records: names change, and `player` is only a slot in one match. It is `null` for a bot, and missing in matches read before the app saved it, until they are re-extracted.

`"compare": true` is the older way to write `"matches": "many"`. It still works, and `module test` asks you to replace it.

### When a report appears

A report is a tab on a match when:

- The module is enabled.
- The producer has not unticked it under **Modules → (the module) → Reports**. Reports are on by default.
- The recording's input (`cdn` for broadcasts, `replay` for demos) is in `data.inputs`.
- The recording is not just downloaded, meaning it has been read at least once.

The match page loads the selected tab with `?embed=1`. **Open in new tab ↗** opens `/m/<id>/inspect` or `/m/<id>/inspect-<page>?match=<folder>` without embedding. That full page is a frame the app draws around every report: a header with the match picker, tabs when the module has several reports, and the report below. Changing the match or the tab updates the address, so it can be shared. Other query params are forwarded to the embedded page. Embedded pages stay on the raw page. The page is interactive (sorting, filters and tabs are fine) and scrolls when it is tall. It is never offered as a broadcast source.

Pages run in a sandboxed, opaque-origin frame (`sandbox allow-scripts`). Reading `localStorage`, `sessionStorage` or `document.cookie` there throws a `SecurityError`, even through `typeof`. Guard every access in `try` / `catch` and fall back to keeping the value in memory. An uncaught error at module top level stops the whole page script, and the page never leaves its static loading text.

**Loading indicator.** While a page waits for the SDK (`connect()`, `m.history`, `m.listMatches`, `m.matchSummary`, `m.stateFor` and the other `history` calls), the SDK shows a spinner: a centred card on the first load, then a small one in the top right corner for later slow reads. You don't need to build one. It appears on reports and control pages only, never on broadcast sources.

### Multi-match APIs (reports only)

These `ModuleClient` methods are available on reports only. Broadcast sources that call them get 403. They read **stored** matches only (never the live broadcast session), and only items declared in this module's `data.use` / `data.request`. Match folder ids are sanitized (no path traversal).

| API | Notes |
|---|---|
| `m.listMatches({ tags, series, opponent, player, team, forceRefresh? }, { forceRefresh? })` | Stored matches, newest first. Annotation filters (`tags` / `series` / `opponent`) and `player` go through `@patrons-box/core` `filterStoredMatches`: tags are case-insensitive AND-combined, series/opponent are case-insensitive exact matches, and `player` matches an account id, a name or a controller slot in the match roster. `team` stays a local roster / team-name filter. Matches that lack a filtered field are omitted. `forceRefresh: true` (filter or second argument) bypasses the caches (`?refresh=1`) |
| `m.matchSummary(id, { forceRefresh? })` | Core `meta` (including annotations) + roster for one stored match folder. Uses an mtime-keyed memory cache and a per-match on-disk `.summary-cache.json`. `forceRefresh: true` rebuilds both |
| `m.historyFor(id, item, { from, to, cursor, limit, forceRefresh? })` | Cursor-paged records past the usual 2,000-record page size. Oldest first within `from`/`to` (match-clock seconds). Default `limit` 250, max 2000 per page. Returns `{ records, nextCursor, truncated, offset?, total? }` — pass `nextCursor` as the next `cursor` until it is `null`. Standard items and requested streams read from cached extract files (no Logic replay); module-produced events still rebuild via StoredWorlds. `forceRefresh: true` → `?refresh=1` |
| `m.historyForAll(id, item, { from, to, after, limit, maxPages, forceRefresh? })` | Every record of `historyFor` in one list. Same options and guarantees as [`m.historyAll`](#whole-match-history); `after` takes a `nextCursor` from `historyFor`. `forceRefresh` applies to the first page only |
| `m.stateFor(id, { forceRefresh? })` | This Logic module's own saved state for another stored match, or `null` when absent / not a Logic module. Never another module's state. `forceRefresh: true` (`?refresh=1`) replays the match through the module's script and returns that state, as opening its report does: use it when the saved one may be older than the script or the extracted data. It takes as long as opening the match and does not change the saved state. The match open in the app, and one without extracted data, still answer with the saved state |

Server helpers for producers / tooling: `POST /api/cache/refresh` with optional `{ folder }` clears memory + on-disk summary caches; `POST /api/matches/<folder>/reextract` rebuilds a stored match from its retained recording and invalidates that folder's caches.

```js
const matches = await m.listMatches({ tags: ['scrim'], series: 'Week 3', player: 'OldNick' });
const summary = await m.matchSummary(matches[0].folder);
const kills = await m.historyForAll(matches[0].folder, 'kills');   // every page
const prior = await m.stateFor(matches[1].folder); // this module only
// After a re-extract or external edit:
await m.matchSummary(matches[0].folder, { forceRefresh: true });
await m.stateFor(matches[1].folder, { forceRefresh: true });
```

Example: [modules/soul-tracker/control/inspection.js](../modules/soul-tracker/control/inspection.js) renders a per-player table from `m.state`.

### Match annotations (core + HTTP)

`@patrons-box/core` stores optional operator fields on each match's `meta.json` (`tags`, `series`, `opponent`, `notes`). Producers edit them in **Matches → Edit details**. Useful exports:

| Helper | Role |
|---|---|
| `updateMatchAnnotations(matchDir, patch)` | Patch tags / series / opponent / notes (supports `addTags` / `removeTags` / clear flags) |
| `filterStoredMatches` | Filter stored matches by tag, series, opponent, and `player` |

Producer HTTP routes (same-origin; mutating routes require the local producer origin):

| Route | Notes |
|---|---|
| `GET /api/matches?tag\|tags\|series\|opponent\|player` | Match history with optional core filters; annotation fields are merged from on-disk `meta.json` |
| `POST\|PATCH /api/matches/<folder>/annotations` | Update annotations for one stored match |

Invalid folder ids (path traversal, control characters) return **400**; unknown matches return **404**.

## 8. Logic modules

```js
/** @param {import('/sdk/module.js').LogicApi} mod */
export default function setup(mod) {
    let best = {};                                       // all state lives in variables that reset() clears
    mod.on('kills', (kill) => {
        best[kill.killer] = (best[kill.killer] ?? 0) + 1;
        if (best[kill.killer] === 5) mod.emit('five_kills', { player: kill.killer }, kill.tick);
        mod.setState({ best });                          // sent to pages as m.state, saved with the match
    });
    mod.reset(() => { best = {}; mod.setState({ best }); });
    // Optional: streams that exist on disk (including empty) after each rebuild — not the same as “saw a row”.
    mod.extractedStreams((names) => { /* mark present so empty ≠ unavailable */ });
    mod.command('clear', () => { best = {}; mod.setState({ best }); });          // from the control panel
    mod.export('csv', (state) => Object.entries(state.best).map((row) => row.join(',')).join('\n'));
}
```

**Typed state.** Describe the state once in `server/index.js`, and pages get it checked and completed by the editor. `m.state` is then `State | null` and `m.stateFor()` returns a `Promise<State | null>`; without it both are `unknown`:

```js
// server/index.js
/** @typedef {{ best: Record<string, number> }} State */

// sources/main.js, with // @ts-check or checkJs
/** @type {import('/sdk/module.js').ModuleClient<import('../server/index.js').State>} */
const m = await connect();        // in TypeScript: connect<State>()
```

The `import()` is only a type: the browser never loads the server script.

- Callbacks run **synchronously, in match order**: no `async`, timers or network. Async callbacks are an error.
- The same script **rebuilds every past match** and runs again after rewinds and reloads, so results must depend only on the records received, never on `Date.now()` or randomness.
- `mod.emit(name, data, tick)` saves an event; pages and other modules read it as `"<module id>.<name>"` if they `use` it. Pass the record's `tick`.
- `mod.setState(state)` copies the whole state on every call. When the state is large or takes work to build, pass a function instead: `mod.setState(() => buildState())`. It runs only when the state is next read (a page poll, a save or an export), so call it on every change and keep heavy work out of the callbacks. The function sees your variables as they are when it runs, and must return JSON.
- A **stored** match is replayed in a worker thread, through this module and any modules whose events it reads. The **active** match runs in the app's own process, where a slow callback delays everything else. Don't share data between modules through globals or files; use events.
- A script that throws three times is switched off for that match; `module test` prints the error. Calls over 50 ms are reported.
- Logic scripts run as trusted code inside the tool. They may import Node built-ins (`node:…`), their own files, and shared helpers from `@patrons-box/sdk/…` (the same files served to pages under `/sdk/`). No other npm packages. `module dev` reloads `server/index.js` on save; restart it after editing files that `index.js` imports.

## 9. Requesting more data

When the standard set lacks something, request it in `data.request`, choosing from the requestable catalogue in the [data reference](data-reference.md#requestable-catalogue) (and `/api/data`):

```json
"request": [
  { "as": "troopers", "entity": "CNPC_Trooper", "fields": ["position", "m_iHealth", "m_iTeamNum"], "rate": "2/s" },
  { "as": "streaks", "message": "KillStreak" },
  { "as": "inputs", "group": "player_inputs" }
]
```

Each request becomes an item named by `as`: add it to `data.use`. Records look like `{ type: "entity_sample", tick, clock, name, entity, data: { position: [x, y, z], m_iHealth: 120 } }`, or `{ type: "message", name, data }` for messages. `position` uses the same world coordinates as `positions`. Requests cost storage for every match while the module is installed; `module test` prints the measured cost and the install dialog shows it to producers. Prefer `"rate": "change"` or low rates.

**Index ranges.** The entries of a list are separate fields (`m_vecFOWEntities.0000.m_nPosX`, `m_vecFOWEntities.0001.m_nPosX`, …). Write a range instead of listing them:

```json
{ "as": "dots", "entity": "CCitadelTrooperMinimap", "fields": ["m_vecFOWEntities.0000..0039.m_nPosX", "m_vecFOWEntities.0000..0039.m_nPosY"] }
```

- Both ends are included, and must be whole numbers between dots or at the end of the name. Zero-padding is kept, so write the ends as the data reference does (`0000..0039`, not `0..39`).
- Several ranges in one name select every combination.
- A request can have 128 fields, counted after ranges are written out. Split longer lists into several requests, as [dynamic-map](../modules/dynamic-map/module.json) does with its 576.
- It is only a shorter way to write the list: records have the full field names, and data already extracted for the listed fields is used as it is.
- Ranges work in `fields`, not in `where`.

**Team chat and pings** (`ChatMsg`, `MapPing`, …) need the `comms` permission and the organizer's approval at install. Never show them on air without it.

## 10. Testing

`npm run module -- test <id>`:
1. Checks the manifest against the schema, every file and path, and that every `use` and `request` exists in the data reference.
2. Runs the module through the real server on your newest stored **replay** and your newest recorded **live (CDN) match**, read at full speed. Pass `--replay <file>` or `--archive <folder>` to choose others. An input you have no match for is skipped, and the result says so. A live recording under about 15 minutes is only used when you have no longer one, and unmet expectations on it are warnings.
3. Prints, for each input: load and script errors, records received per item, module events, final state, extra extraction size, and differences from `test/expect.json`. A warning lists declared data the match had none of.
4. Opens every source, the control panel and every report headless with that match's data, and the sources once with `?demo=1`, and saves PNGs in `modules/.test-output/<id>/screenshots/`. Page exceptions, console errors and blocked requests fail the test.

`test/expect.json` says what every normal match should produce, per input. `[min, max]` is a range, with `null` for no limit; a number means exactly. Everyone tests on different matches, so ask for “at least one” rather than one match’s counts, and leave out what a normal match can go without. Test exact calculations with hand-written events in a unit test instead (see [parry-tracker.test.js](../test/unit/parry-tracker.test.js)). `state` entries, when present, must match exactly:

```json
{ "replay": { "records": { "kills": [1, null] }, "events": { "my-tally.five_kills": [1, null] } },
  "cdn": { "records": { "kills": [1, null] } } }
```

`--update` rewrites it to “at least one” of everything the current matches produced and does not check the old file. `--no-screenshots` skips the browser. Screenshots show the **end** of each match (often a base fight with many heroes dead) with default options; to check a mid-match moment or an option, temporarily change the page or the option's `default`. Matches come from the data folder (`data/`, or `--data`); `npm start -- --match <match ID>` downloads a finished one.

`npm run module -- dev <id>` runs the app on port 8790 with a stored match playing back (`--speed 8`, `--final` for all at once, `--match <data folder name>` to pick one). Open `http://127.0.0.1:8790/m/<id>/<source>`. (Producers' OBS sources use the app's own port, 8787 by default.) Saving a file reloads the module, rebuilds its Logic state, and refreshes open pages.

## 11. Checklist

Done means every item below holds (and `module test` prints `PASSED`):

- [ ] `npm run module -- test <id>` prints `PASSED`, and the screenshots look right for the replay, the CDN recording and the demo.
- [ ] `README.md` is complete and non-empty: purpose/surface (broadcast / analytics / both), routes/options/exports, data requirements (`data.use` / `data.request` / `data.inputs`), and develop/test commands.
- [ ] `data.inputs` lists both `cdn` and `replay`.
- [ ] If the module computes or collects results, it has a report, and its `<input>-inspect*.png` screenshots show the whole match.
- [ ] `data.use` lists every item the code reads (including `match` and `players` if used).
- [ ] Every page handles `$reset` and loads its history on start.
- [ ] All text from data is escaped; layout fits the source `size`.
- [ ] Colours and fonts come from `/sdk/tokens.css` or `/sdk/report.css`, reports read well in both themes, and hero and item names come from `ui.heroName` and `ui.itemName`.
- [ ] `assets/demo.json` uses made-up names and shows a believable moment.
- [ ] No inline scripts, other websites or npm packages; all paths relative.
- [ ] No team chat or pings unless the organizer approved (`comms`).
- [ ] Wording: a soul bag nobody picked up is **Lost**, **Unclaimed** or **Expired**. Only the soul tracker's biggest-drop view uses "Mugged by".
- [ ] `npm run module -- pack <id>` succeeds.

**Documentation:** PR authors update docs in their change’s scope (this guide, module READMEs, operator docs). QA gates doc completeness before merge.

## 12. Common errors

| `module test` says | Fix |
|---|---|
| `has no README.md` / `README.md: is empty` | Add a complete, non-empty `README.md` (purpose/surface, routes/options/exports, data requirements, develop/test commands) |
| `should have required property 'description'` / `description must be 10 to 250 characters` / `.description should NOT be shorter than 10 characters` | Describe the module in `module.json` in 10 to 250 characters |
| `main.css resolves to /m/<id>/main.css, which the tool does not serve` | In pages write `./files/sources/main.css` |
| `has an inline <script>` | Move the code to a `.js` file and load it with `src` |
| `loads https://… from another website` | Copy the file into `assets/`, or add the `network` permission |
| `imports "lodash", a package name` | Copy the code into the module and import it relatively |
| `unknown or restricted data item` | Use a name from the data reference, or add a `data.request` with that `as` |
| `Unknown field … on …` (request) | Check the field name in the requestable catalogue |
| `Request …: "…" has a malformed range` / `runs backwards` / `pads the ends of its range differently` | Write the range as `first..last` between dots, smallest first, both ends with the same zero-padding: `m_vecItems.0000..0011` |
| `Request …: its ranges come to … fields` | Split the range over several requests of at most 128 fields |
| `The server script threw …` | The message and stack follow. Logic callbacks must be synchronous |
| `expect.json: records.kills is 0` | The module did not receive the item: check `data.use` and `data.inputs` |
| A blank screenshot | Look for `exception:` lines; check the page imports `/sdk/module.js` and draws when `m.match` is null |
