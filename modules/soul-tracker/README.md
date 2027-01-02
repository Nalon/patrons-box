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

# Soul tracker

Tracks every soul bag in a Deadlock match: who dropped it, who picked it up, steals, recoveries, bags still on the ground, and bags that timed out. Works on live CDN broadcasts and on Valve replays. Tallies are computed once in the Logic script and saved with the match.

## Browser sources

| Source | Shows | Options |
|---|---|---|
| **Soul-bag table** (`table`, 780 × 726) | Per-player bag stats for one or both teams | `team`, `totals`, `bags`, `ground`, `swing`, `legend`, `theme`, `fit`, `clock`, `since` |
| **Soul-bag team totals** (`teams`, 720 × 210) | The table’s stats as one row per team | `bags`, `ground`, `swing`, `legend`, `theme`, `fit`, `clock`, `since` |
| **Biggest bag drop** (`biggest`, 480 × 270) | The largest tracked drop so far, with outcome and “Mugged by” | `team`, `worth`, `theme`, `fit`, `clock`, `since` |

**Soul-bag team totals** is the table’s card with a team in each row, in the same columns, so the two look alike side by side.

**Biggest bag drop** is styled like the table: the line by the title is the dropper’s team colour on top and the picker’s below (one colour when they are teammates or nobody picked it up), and portraits have a ring in their team’s colour. Here and in the table, long player names are cut off with “…” so the card keeps its size.

`fit` is on by default: the graphic fills its source, less 4–8 px at the edges for the card’s slight drop shadow (the same one the parry tracker uses). `fit=0` keeps the natural size at the top left and shrinks only when the content (for example the extra `bags=2` columns) would be cut off.

In Studio the options are in two groups: **Content** (what the card shows) and **Display** (theme, size, the clock and the Tracking since note), each with a short explanation under it. The full list is in the [operator guide](../../docs/operator-guide.md#overlay-url-options). `demo=1` (or Studio’s **Sample data**) previews with sample data.

Colours and fonts come from `/sdk/tokens.css`. `theme=light` uses darker team, gain and loss colours, so they read on the light card.

## Settings (Modules)

- **Clock label**: the text before the time in the “Stats as of …” stamp on every source. Show or hide the stamp and the Tracking since note per source, with the `clock` and `since` options.

## Report

**Soul report** (a tab on each match in **Matches**), in the app's look and theme (`/sdk/report.css`):

- A heading with the team names, the Total Soul Swing and, after a late join, the Tracking since note.
- A section per team: its Net, Picked up / Dropped / Stolen / Lost with bag counts, and a bar of where its dropped souls went (Recovered, Lost to enemy, Expired, On ground, with shares).
- The biggest drop by each team: amount, dropper, clock, what became of it, and who made the kill.
- A player table per team with hero portraits and every column (Picked up, Dropped, Stolen, Recovered, Lost to enemy, Expired, On ground, Lost, Net) with bag counts and a team total. Click a column heading to sort.
- Hover any player icon/name in the player tables or biggest-drop cards for their **final** item build and ability upgrades (shared SDK popover). OBS browser sources never show this popover.

With several matches selected (`"matches": "many"`), the report shows a combined **All N matches** section first (sums across the selection; fate shares and other rates recomputed from those totals — never an average of per-match percentages), a compact matches table (collapse past six with **+N more**), soft-fail notes for any match with no saved soul-bag tallies, then an **Individual matches** break and a **full single-match report** for each selected match in **selection order** (the `matches=` URL / producer tick order). Jump links in the table scroll to that match’s section. It loads each match through the SDK `multiMatch` helpers (`loadMatchReports`, `mergePlayers`, `sumFields`, `rateFromTotals`). Players are matched by Steam **account id** (`accountId`); when that is missing, by a **normalized name** (trimmed, case-insensitive), except placeholder names like `Player 4`, which never merge across matches. Combined player rows keep hero portraits: **most-played** hero across the selection (ties → most recent), with a **+N** badge listing the other heroes when they played more than one. Build hover works in each per-match section (scoped to that match’s streams); it is omitted in the combined section because a row can span several matches. A single selected match keeps the original single-match report chrome.

## Export

**Export CSV**: one row per player with bag counters and nets.

## Develop

```sh
npm run module -- dev soul-tracker
npm run module -- test soul-tracker
npm run check-math -- <match-folder>
```

`check-math` (also via `npm test` when stored matches exist) replays each match’s event journal through the tallies and checks that the ledger balances.

The Logic script (`server/index.js`) announces every change with a function, `mod.setState(() => stats.snapshot())`. The app calls it only when the state is next read (a page poll, a save or an export), so a burst of events costs one snapshot instead of one each. `BagStats` (shared at `@patrons-box/sdk/bag-stats.js`, re-exported from `server/bag-stats.js`) holds the tallies in between.

## Author

Made by **Paintbrush** (Nolan Edwards), GitHub [@Nalon](https://github.com/Nalon). Find Paintbrush on [Twitch](https://www.twitch.tv/paintbrush), [X](https://x.com/paintbrush) and [YouTube](https://www.youtube.com/@Paintbrush).

- Manifest: `"author": "Nalon"`, `"github": "https://github.com/Nalon/patrons-box/tree/main/modules/soul-tracker"`
- Source: [github.com/Nalon/patrons-box/tree/main/modules/soul-tracker](https://github.com/Nalon/patrons-box/tree/main/modules/soul-tracker)
- Questions, bugs and ideas: open an issue on [Nalon/patrons-box](https://github.com/Nalon/patrons-box/issues).
- The images in `assets/author/` are the author's avatar and social icons, used only in this README.
