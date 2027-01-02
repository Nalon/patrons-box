# Patron’s Box module creation

When asked to create a graphic, overlay, tally, or match report, implement it in a module. Keep the control panel generic. Let the module manifest declare its browser sources, settings, control page, reports, and exports as applicable.

Reports matter: a **report** is a page that shows what a module worked out for a recorded match. Producers open a match from **Matches** (`/matches/<folder>`) and get one tab per report. Give a module that computes or collects results at least one. Reports are declared in the manifest as `inspection`: one `{ title, page }` or a list of `{ id, title, page }`; see "Match reports" in the [module guide](docs/module-guide.md). Set `"matches": "many"` on a report that can show several matches at once, or `"single"` (the default) on one that shows one match; the app's match picker and Compare page only let producers select what the report declares.

**Documentation:** PR authors keep documentation in their change’s scope up to date (module READMEs, guides, and related operator docs). QA gates doc completeness before merge.

1. Read the [module guide](docs/module-guide.md), then check the [data reference](docs/data-reference.md) and [SDK types](packages/sdk/module.d.ts) for the match data and APIs you need.
2. Choose a lowercase, hyphenated ID and run `npm run module -- new <id>` from this directory. Use the default Sources template for browser-only graphics. Add `--kind logic` when the module needs server-side state, producer commands, or exports. Add `--kind analytics` for analytics-only modules (`sources: []`, a report, no OBS sources). Read the scaffold's generated prompt. Every module needs `author` (the author's GitHub username) and `github` (the GitHub URL where it is hosted) in `module.json`; pass `--author` / `--github` if the defaults (`git config github.user`, the checkout's GitHub origin) don't apply. It also needs a `description` of 10 to 250 characters; replace the one the scaffold fills in.
3. Build the feature inside `modules/<id>/`. Declare its data needs and public pages in `module.json`, and update the scaffold's description, demo data, and test expectations to reflect the feature. Keep a complete, non-empty `README.md` up to date for humans and AI agents: purpose/surface (broadcast / analytics / both), routes/options/exports, data requirements (`data.use` / `data.request` / `data.inputs`), and develop/test commands. `module test` rejects a missing or empty README. Use the shared match clock and team names from the SDK.
4. Preview with `npm run module -- dev <id>`. Run `npm run module -- test <id>` and review the output and screenshots. Update expectations with `--update` when deliberately changing the module’s declared data, then rerun the test. Use `npm run module -- pack <id>` when a distributable ZIP is requested.

## Repo Map & Commands

Requires **Node.js 24** (see `.nvmrc` and `package.json` `engines`). From the repository root, `npm install` installs workspaces and runs `postinstall` → `patch-package` (patches in `patches/`).

| Path | Role |
|---|---|
| `packages/core/` | Parsing, extraction, storage (no HTTP/UI) |
| `packages/server/` | App process: HTTP/WebSocket, module loader, control, broadcast, and report pages |
| `packages/ui/` | Producer SPA (`@patrons-box/ui`): React 19 + Vite 6 + TypeScript; builds to `packages/server/public/app/` |
| `packages/sdk/` | Browser module SDK served at `/sdk` (`module.js`, `ui.js`, `tokens.css`, `report.css`, fonts, type defs) |
| `packages/cli/` | CLI scripts: module authoring (`module.mjs`), re-extraction and data reference generation |
| `modules/` | Bundled modules: `dynamic-map`, `parry-tracker`, `soul-tracker` |
| `docs/` | Guides and generated data reference |
| `test/` | Root smoke and integration tests (`test/**/*.test.js`); `test/fixtures/match-library/` holds two small committed match extracts |
| `patches/` | `patch-package` patches for `deadem` / `@deademx/engine` |

| Command | Purpose |
|---|---|
| `npm run lint` | `eslint .` |
| `npm run build` | Build `@patrons-box/ui` into `packages/server/public/app/` |
| `npm run dev:ui` | Vite dev server for the producer SPA (proxies `/api`, `/ws`, `/m`, `/sdk`, `/broadcast`, `/static`, `/hero`, `/events` to `:8787`) |
| `npm test` | `node --test "test/**/*.test.js"` |
| `npm run test:full` | Integration tests that need reference replay/CDN data under `data/` |
| `npm run data:reference` | Regenerate `docs/data-reference.md`, `docs/data-reference.json.zst`, and `packages/sdk/data.d.ts` |
| `npm run data:heroes`, `npm run data:items` | Rebuild the hero and item name tables in `packages/core/src/extract/` and `packages/sdk/name-table.js` (after a game patch) |
| `npm run module -- …` | Module scaffold / dev / test / pack (`packages/cli/module.mjs`) |
| `npm run reextract` | Rebuild standard extracts via core `reextractMatch` (atomic `extract/` swap; keeps meta annotations) |
| `npm start` | Run the server (`packages/server/src/main.js`) |

Producer UI: React SPA (`packages/ui` → `packages/server/public/app/`). Develop with `npm run build` / `npm run dev:ui` against `npm start`. Routes (default port 8787): Studio (`/`, `/control`, `/studio`), Matches (`/matches`), a match and its reports (`/matches/:folder`, deep-link compatible with `/control?match=`), Compare (`/matches/compare?matches=`), Modules (`/modules`, `/modules/:id`), plus `/app/*` assets (hashed `/app/assets/*` immutable-cached). Theme toggles only via the top-left brand logo (Archmother default ↔ Hidden King). Studio is a broadcast control desk: side-by-side Preview/Program monitors with tally bars, one Send to Program button, a source bank, and a docked inspector with Selected source, Layers, Clock sync and Team names tabs above fixed Position and Opacity controls. It supports multi-source LIVE layers and native-size iframe scaling matching `/broadcast` / `broadcast-layout.js` (`sourceSizes` on `snapshot()` / WS `hello`; omitted width/height default to native size; Studio `scale` expands the layer wrapper). Finished-match imports default to `final` speed and share a FIFO import queue (`POST /api/matches/import-batch`, `GET /api/matches/import-queue`). `/analytics` redirects to Matches. Multi-match reads use an mtime-keyed LRU + on-disk `.summary-cache.json` (`POST /api/cache/refresh`, SDK `forceRefresh` / `?refresh=1`).

Authoring references (verified paths):

- Manifest schema: `packages/server/src/modules/module.schema.json` (also served as `/schema/module.schema.json`)
- Data reference: `docs/data-reference.md` and `docs/data-reference.json.zst`
- SDK types: `packages/sdk/module.d.ts` (data shapes in `packages/sdk/data.d.ts`)
- Module guide: `docs/module-guide.md`
- Shared styles: `packages/sdk/tokens.css` and `packages/sdk/report.css` (keep the token values equal to `packages/ui/src/styles/tokens.css`; a test compares them)

## Module Authoring

Two complementary surfaces share one module folder and one `module.json`. Prefer the Sources template unless you need saved state, producer commands, or file exports (`--kind logic`). Use `--kind analytics` for match-review modules with no OBS sources.

On both, take colours, fonts and team colours from the SDK's stylesheets instead of writing a palette ("Colours, fonts and names" and "Report styles" in the module guide): `/sdk/tokens.css` on browser sources, `/sdk/report.css` on reports and control pages. Never load `report.css` on a browser source; it paints a background. Get hero and item names from `ui.heroName` and `ui.itemName`, never from a list in the module.

### OBS browser-source modules

Use when the deliverable is an on-air graphic. Declare pages under `sources/` in the manifest (`sources[].page`, `size`, `options`, `presets`). Pages are served at `/m/<id>/<source id>` and load the SDK from `/sdk/module.js` — plain ES modules, no npm or build step, no inline `<script>`.

- Kind **`sources`** (default): compute everything in the browser from declared `data.use` / `data.request`. `data.use: ["*"]` means every standard stream for selective extraction / missing-stream detection. Example: the scaffold template in `packages/cli/templates/sources/`.
- Kind **`logic`**: add `server/index.js` and `"permissions": ["logic"]` when results must be computed once, saved with the match, or corrected via `m.command()` from a control page. Example: `modules/soul-tracker/` (multiple OBS sources plus control panel).
- One `m.history` call returns at most the latest 2,000 records. Use `m.historyAll` (or `m.historyForAll` for another match) when the page needs all of them; never write a pager.
- For the entries of an entity's list, write an index range in `data.request` (`m_vecItems.0000..0011.m_nCount`) instead of listing the fields. At most 128 fields per request, counted after ranges are written out.

**Required for every browser source:** show the shared "Stats as of" clock with `ui.statsAsOf(m, element)` and declare the `clock` option that hides it (both are in the templates). `module test` rejects a source without the clock.

Always handle `$reset`, load history on start, escape user-facing strings with `ui.escape`, and keep layout inside the declared `size` (`ui.fit`). List both `cdn` and `replay` in `data.inputs`.

### Reports and analytics-only modules

Use when the deliverable is a producer review surface rather than (or in addition to) an OBS source. Declare **`inspection`** pages under `control/` — one `{ title, page }` or a list of `{ id, title, page }`. The app calls them **reports**: producers open a match in **Matches** and pick a tab (they are never broadcast sources). Titles are the tab labels, so keep them short ("Soul report"). For a module with no OBS sources, use `npm run module -- new <id> --kind analytics` (`sources: []`, `purpose: "analytics"`).

- Same SDK `connect()` as overlays, but `m.options` is empty, `?demo=1` does not apply, and `m.command()` is forbidden. For a saved recording, `history` covers the whole match and `m.state` is that match’s Logic state. `m.matches` lists the selected match folders. A report with `"matches": "many"` can get several, and then `m.match` is null; it reads those matches with the multi-match APIs (`m.listMatches`, `m.matchSummary`, `m.historyFor`, `m.historyForAll`, `m.stateFor`). Those APIs accept `forceRefresh` (wired to `?refresh=1`) so pages can bypass the analytics stream/summary caches after a re-extract; for `m.stateFor` it replays the match instead of reading the saved state.
- Prefer **`logic`** when you accumulate tallies or exports: persist with `mod.setState` (pass a function, `mod.setState(() => state)`, when the state is costly to build), describe it once as `State` in `server/index.js` and type pages with `ModuleClient<State>`, declare `exports` for CSV/JSON/TXT downloads. Examples: `modules/parry-tracker/`, `modules/soul-tracker/control/inspection.*`.
- A Sources-only module may still ship a report built from `history` when nothing needs server state.
- Reports follow the app's theme: set `data-theme` on `<html>` from `?theme=`, as the template does, and check both Archmother and Hidden King.

Done means `npm run module -- test <id>` prints `PASSED`, the screenshots (including `*-inspect*.png` when you declare inspection) look right, and `README.md` is complete and non-empty (purpose/surface, routes/options/exports, data requirements, develop/test commands).

## Game context

When a module depends on how Deadlock plays (heroes, items, objectives, the map, timings or terms), read [game context](docs/game-context.md). It points to the [Deadlock Wiki](https://deadlock.wiki/), the user's local game install (ask the user for its path and treat it as read-only), the [gameplay philosophies](docs/gameplay-philosophies.md) collected from high-level players, and the [competitive glossary](docs/competitive-glossary.md).

## Working rules for agents

Follow the [project rules](CONTRIBUTING.md#project-rules), and also:

- Leave the user's running app (port 8787 by default) alone. Test on ports 8792–8794 with a scratch `--data` folder, and stop only processes you started.
- Ask before deleting, moving, overwriting or back-filling anything in the user's `data/`, and verify a backup first. Recorded live broadcasts cannot be fetched again.
- Treat user information as private. Send no personal details to outside services.
  **Exception (From player import only):** producer-entered player identifiers may be sent to the
  community Deadlock API (`api.deadlock-api.com`) — account IDs, SteamID64 values, and persona-name
  search strings — and Steam vanity names may be resolved via Steam Community public profile XML
  (`steamcommunity.com/id/<vanity>/?xml=1`). Send nothing beyond the identifier the producer entered
  and the match IDs needed for salt/history lookups. Do not extend this exception to other features.
- If a feature works on only one input (live broadcast or replay), tell the user.
- When a change needs a restart, tell the user: stop the app with Ctrl+C, then run `npm install`, `npm run build` and `npm start` from the repository root.

### Git and pull requests

These apply to every branch, commit and pull request, including ones made for the maintainer. The formats and allowed types are in [CONTRIBUTING.md](CONTRIBUTING.md#branch-commit-and-pull-request-names).

- Name branches by [Conventional Branch](https://conventionalbranch.org/), such as `feature/studio-page-improvements`. Rename a branch that a tool named differently before pushing it.
- Write commit messages and pull request titles by [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/), such as `feat(studio): reorder layers by drag and drop`.
- Put each separate feature or fix in its own commit, with its tests and docs.
- Don't commit to `main` directly. Open pull requests against `main`, and say in the description what changed, why, and how it was tested.
- Never merge a pull request or turn on auto-merge. A maintainer reviews it first.
- Commit, push or open a pull request only when the user asks. Don't rewrite commits that are already pushed unless the user asks for that.

## Notes

The app discovers module folders in `modules/` while running. Module creation, installation, and removal belong to the CLI or filesystem. The control panel configures modules and routes their declared sources. On Windows, use `npm.cmd` if PowerShell blocks the npm script shim.
