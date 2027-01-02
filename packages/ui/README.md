# `@patrons-box/ui`

Patron’s Box producer SPA — React 19 + Vite 6 + TypeScript + `react-router-dom` v7.

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev:ui` (repo root) | Vite dev server on `:5173` with `/app/` base; proxies API/WS/static to `:8787` |
| `npm run build` (repo root) | Typecheck + build into `packages/server/public/app/` |

## Routes

| Path | Page |
|---|---|
| `/`, `/control`, `/studio` | Studio (Preview + Program, Send to Program, layer order) |
| `/matches` | Matches: search, filters (`?tag=` deep-link), match details, **Partial** lamps + recorded clock range + row **Get full replay** on incomplete broadcasts, **Delete**, **More → Auto-purge old matches…**, and the **Add match** dialog (Match IDs, Manual CDN Stream, Local Replay File, From player) |
| `/matches/:folder` | One match: partial-recording banner when `coverage.partial`, a tab per report, pin, **More** menu (**Get full replay** for every broadcast/archive; **Delete match** at the bottom) |
| `/matches/compare?matches=` | Several matches in reports with `"matches": "many"` |
| `/analytics` | Redirects to `/matches` (old links) |
| `/modules`, `/modules/:id` | Module manager |

**Add match** is one app-wide dialog (`state/AddMatch.tsx`, `useAddMatch()`), so it opens in place on any page. The **From player** tab (`components/FromPlayerPanel.tsx`, `api/fromPlayer.ts`) resolves a player, previews match availability, and queues attributed imports; **Show in Matches** navigates to `/matches?tag=imported:…`. Labels for match states live in `lib/match.ts`, source option rules in `lib/sourceOptions.ts`, report lists in `lib/reports.ts`, match search and filters in `lib/search.ts`, and page addresses in `lib/urls.ts`; they have no runtime imports, so `node --test` can load them.

**Delete** in Matches and **More → Delete match** both open `components/DeleteMatchDialog.tsx`, which calls `deleteMatch()` in `api/matches.ts`. The match leaves the list only when the server says so. The server already leaves it out while it deletes it, and lists it again if that fails, so the dialog keeps its own copy of the row, Compare ticks are only cleaned up once the dialog is closed, and the match page unloads its report until the request is done.

**Partial coverage** (`api/types.ts` `MatchCoverage`, helpers in `lib/coverage.ts` / `lib/clock.ts` `recordedClockRange`) comes on match list rows and `GET /api/matches/:folder`. **Get full replay** reuses `components/ReplaceWithReplayDialog.tsx`. The Import queue drawer (`layout/ImportQueue.tsx`) lists FIFO imports and `kind: 'replace'` jobs; its top-bar `activeCount` includes active replace stages; replace **Retry** calls `replaceMatchWithReplay()` and never shows **Remove**.

Studio's **Selected source** tab and the module page show the same dedicated OBS URL: `dedicatedUrl()` in `lib/urls.ts` builds it and `components/SourceUrlField.tsx` shows it with **Copy** and **Open ↗**.

Theme: click the top-left brand logo (Archmother default ↔ Hidden King). It is saved in `localStorage['patrons-box-theme']`, and `?theme=archmother` or `?theme=hidden-king` in the URL overrides the saved one. The default is set in three places that must agree: `data-theme` in `index.html` (the first paint, since the CSP rules out an inline script), `DEFAULT_THEME` in `theme/ThemeProvider.tsx`, and the bare `:root` in `tokens.css`.

The portrait sits straight on the rail, with no tile or border. A soft light behind it keeps it readable: warm amber for the near-black Hidden King, a fainter sapphire for Archmother. `shell.css` draws it for both themes from the `--halo*` tokens.

## Layout and styles

The UI is drawn as a hardware desk: matte surfaces, 1px seams between parts, 2px radii, and no shadows, glows or pills. The light behind the brand portrait is the one exception. Pages run from edge to edge and are split by seams, not into cards.

| Stylesheet (`src/styles/`) | Holds |
|---|---|
| `tokens.css` | Both themes. Tally colours and the Amber and Sapphire team colours are the same in each |
| `base.css` | Fonts, reset, type sizes, `.legend` labels, tabular figures |
| `controls.css` | Keys, latches, fields, status lamps (`.tag`), tabs, menus, dialogs, notices |
| `shell.css` | Rail, top bar, `.page-header`, import queue drawer, toasts |
| `studio.css`, `pages.css`, `add-match.css` | Studio; Matches, reports and Modules; the Add match dialog |

**Studio** fills a window of at least 1100×620 without page scroll: match strip, Preview and Program with their tally bars, transition keys and the source bank on the left, and the inspector (`studio/Inspector.tsx`) docked on the right. Only the bank and the open inspector tab scroll. Smaller windows stack the same parts and scroll. All inspector tabs stay mounted, so unsaved options and half-typed names survive a tab change, and the position controls sit under every tab.

Tally bars say in words what their colour means: red is on air, green is a Preview that matches Program, and amber is a Preview not sent yet or a blanked broadcast.

Fonts are Barlow and Barlow Semi Condensed (SIL Open Font License, `src/assets/fonts/OFL.txt`). They are bundled because the CSP only loads fonts from the app itself.

## CSP notes

Bundles are external JS/CSS only. Dynamic canvas geometry and the Add match upload progress bar use CSSOM (`el.style.*`) — no JSX `style={{…}}` attributes — so strict `style-src 'self'` (no `style-src-attr`) stays clean.
