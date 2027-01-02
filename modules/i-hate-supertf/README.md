# I Hate Supertf

**Surface:** both (OBS browser sources + match report). A playful hate-watch Logic module for one Steam account. It tallies the negative side of that player's game — times parried, soul bags dropped and stolen, whiffed ults, Hit by Death Slam, Counterspell attempts, SSC losses, deaths and souls fed, unspent souls on death, feed streaks, null-killer deaths, urn fumbles, nemesis, and lowest net-worth finishes — across one or many matches. Changing the tracked-player setting only changes which per-account row pages read; Logic keeps tallies for every account it sees.

## Browser sources

| Source | Address | Size |
|---|---|---|
| Times parried | `/m/i-hate-supertf/parried` | 360 × 160 |
| Biggest soul bag | `/m/i-hate-supertf/soul-bag` | 360 × 160 |
| Whiffed ults | `/m/i-hate-supertf/whiffs` | 360 × 160 |
| Hit by Death Slam | `/m/i-hate-supertf/death-slam` | 360 × 160 |
| Deaths and souls fed | `/m/i-hate-supertf/deaths` | 360 × 180 |

Options: `clock=0` hides the required "Stats as of" clock; `theme=light` uses the light theme. Cards use matte panels, 1 px seams, and 2 px radii (no shadows or glows).

## Match report

| Route | Matches |
|---|---|
| `/m/i-hate-supertf/inspect` | `"matches": "many"` — combined totals plus one full report per selected match |

Partial / CDN late-join recordings show a caveat that there is no data before the connect point. Missing streams render as **unavailable**, never `0`. Combined totals show the match count next to each figure. Multi-match loads each match’s saved Logic `state.json` (same as Soul / Parry reports); append `?refresh=1` to recompute from extracts without rewriting the saved file.

## Settings

| Key | Type | Default | Meaning |
|---|---|---|---|
| `account` | text | `76561198046075598` | SteamID64 or 32-bit account id (Supertf / `85809870`) |

## Exports

| Id | File | Contents |
|---|---|---|
| `hate` | `.json` | Full per-account Logic snapshot for the match |

## Data

| Field | Value |
|---|---|
| `data.use` | `match`, `players`, `modifiers`, `soul_bags`, `abilities_used`, `damage`, `kills`, `items`, `objectives`, `game_events` |
| `data.request` | _(none)_ — zero re-extraction |
| `data.inputs` | `cdn`, `replay` |

Shared SDK helpers: `@patrons-box/sdk/parry-detect.js` (successful parry), `@patrons-box/sdk/bag-stats.js` (soul bags), `@patrons-box/sdk/steam-id.js` (SteamID64 ↔ account id), `/sdk/multi-match.js` (combined reports).

Whiffed-ult windows live in `server/whiffed-ults-config.js` (validated against deadlock.wiki through 2026-12-25). Hits credit that ult's own `abilityId` / modifier `abilitySubclass` unless a row's `credit: "caster"` documents a fallback. Ultimates absent from the table never count as whiffs. Unspent-souls threshold: **1000**. "Parries without a counter" means parries while Counterspell was ready that did not counter a spell (including melee and empty parries) — never "wasted".

## Develop / test

```bash
npm run module -- dev i-hate-supertf
npm run module -- test i-hate-supertf
npm run module -- test i-hate-supertf --no-screenshots
```
