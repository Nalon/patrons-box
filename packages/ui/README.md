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
| `/matches` | Matches: search, filters, match details + **Add match** dialog (Match IDs, Manual CDN Stream, Local Replay File) |
| `/matches/:folder` | One match: a tab per report, pin, **More** menu |
| `/matches/compare?matches=` | Several matches in reports with `"compare": true` |
| `/analytics` | Redirects to `/matches` (old links) |
| `/modules`, `/modules/:id` | Module manager |

**Add match** is one app-wide dialog (`state/AddMatch.tsx`, `useAddMatch()`), so it opens in place on any page. Labels for match states live in `lib/match.ts`, source option rules in `lib/sourceOptions.ts`, report lists in `lib/reports.ts`, and match search and filters in `lib/search.ts`; they have no runtime imports, so `node --test` can load them.

Theme: click the top-left brand logo (Hidden King default ↔ Archmother). Persistence key: `localStorage['patrons-box-theme']`.

## CSP notes

Bundles are external JS/CSS only. Dynamic canvas geometry and the Add match upload progress bar use CSSOM (`el.style.*`) — no JSX `style={{…}}` attributes — so strict `style-src 'self'` (no `style-src-attr`) stays clean.
