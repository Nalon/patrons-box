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

# Parry tracker

How often each player got parried, who parried them, how often they died for it, the damage they took while they were
parried, and how much of that damage was the parry's amplification and the Rebuttal item's. Works on live CDN broadcasts and on replays.

## How a parry is detected

A successful parry puts a debuff on the attacker it parried: a `modifiers` record whose source ability is Parry
(`abilitySubclass` 664285540, `citadel_ability_melee_parry`) and whose `modifierSubclass` is 2538815426. Its `caster`
is the parrier's hero, and it lasts 2.75 s, or less when the parried hero dies. The window runs from that record to its
removal (hits in the removal's own tick count, so the killing blow on a parried hero is included), or 2.75 s when no
removal arrives. Every `damage` record against the parried player inside the window is added up, from any attacker:
heroes, troopers, guardians.

A parried hero takes 25% more damage, so of the damage taken while parried, 25/125 = **20% is the amplification**: the
part they would not have taken without the parry. The percentage is a module setting, so it can follow a balance patch.

## Rebuttal

Rebuttal (`upgrade_melee_rebuttal`) makes a parry return the parried melee's damage at once, then gives the parrier a
damage buff (about 6 s) that multiplies with the parry's bonus: 1.25 × 1.3 = 1.625, a 62.5% increase. The **Rebuttal**
column is one lump sum of both:

- the returned hit (a `damage` record named Rebuttal, parrier → parried, in the parry's tick), all of it; and
- the buff's part of the parrier's other hits on the parried player while parried and buffed (modifier 455432195 on the
  parrier): 30/130 of each hit. Of 162.5 taken from a 100-damage hit, 25 is the parry's bonus and 37.5 Rebuttal's.

The **+25%** column is the parry's own bonus: 25/125 of other hits, 25/162.5 of the parrier's buffed hits. The base
damage, the parry's bonus and Rebuttal's part add up to the damage taken while parried. Both percentages are module
settings (25 and 30). The buff can outlast the parry; hits after the parry ends are not counted.

A Rebuttal hit with no parried debuff on its target (2 of 4 in the recorded matches, maybe a target immune to the stun) is
not a tracked parry and is not counted.

## Parry deaths

A **parry death** is a death (`kills` record) while the player is parried or within **8 seconds** after the parry ends.
It counts once, for the parry before it: a player parried again in those 8 seconds counts for the newer parry. Each parry
records whether it ended in a death, the killer and how many seconds after the parry ended (0 = while parried). The
parrier is credited with a **death caused**. The 8 seconds is `DEATH_SECONDS` in `server/index.js` (server scripts
cannot read module settings).

## Sources

| Source | Shows | Options |
|---|---|---|
| **Parry tracker: one player** (`player`, 480 x 540) | Times parried, parry deaths, damage taken while parried, the parry's bonus and Rebuttal's part (with a bar), and under **Parried by** each parry, newest first: when it happened, who parried them, damage, parry bonus and Rebuttal (a † marks one they died after). The newest five are listed, with a count of the earlier ones. A **Parried** tag pulses while the player is parried | `player` (≥ 1, no fixed max; empty = the setting; Studio lists the match’s players by name), `theme` (`light`), `clock` (`0` hides it) |
| **Parry tracker: teams** (`team`, 560 x 668) | One team or both: each player's times parried, parry deaths, the heroes who parried them, damage taken while parried, the parry's bonus and Rebuttal's part, with team totals | `team` (`2` / `3` / `both`; empty = the setting), `bonus` (`0` hides the +25% column), `rebuttal` (`0` hides the Rebuttal column), `theme`, `clock` |

## Settings (Modules)

**Who to show**

- **Player**: the player the one-player source shows, listed by name from the match. Change it to switch players live.
- **Team**: the team the teams source shows; **Any** shows both teams.

**Damage model**

- **Parry damage bonus (%)**: the extra damage a parried hero takes; 25 by default.
- **Rebuttal bonus (%)**: the parrier's damage buff after a parry with Rebuttal; 30 by default, multiplied with the parry bonus.

Colours and fonts come from `/sdk/tokens.css`, and the item's name from `ui.itemName`. `theme=light` uses darker team colours, so they read on the light card.

Each card sits 4–8 px inside its source to leave room for a slight drop shadow, the same as the soul tracker's cards.

On the teams source, hiding the +25% or Rebuttal column also hides its team total; the source keeps its size and the
player names get the room. Damage is unchanged: it always includes both parts.

`clock=0` hides the "Stats as of" clock on either source. URL options override the settings, so several sources can show different players or teams at once.

## Report

**Parry report** (a tab on each match in **Matches**), in the app's look and theme (`/sdk/report.css`): a heading with the team names and the clock, the match totals (parries, parry deaths, damage taken, the parry bonus and Rebuttal), then every player by team (times parried, parry deaths, who parried them with count, damage and
deaths, damage taken, parry bonus, Rebuttal, parries they landed, deaths they caused) and every parry in order (clock, victim, parrier, seconds parried,
hits taken, damage, parry bonus, Rebuttal, and the death if there was one: how long after, and the killer).

Hover a player icon/name in the **Players** summary or a **Parried by** chip for their **final** item build and ability upgrades (Weapon / Vitality / Spirit, AP). Hover a victim or parrier in **Every parry** for the build at that parry's exact clock. OBS browser sources never show this popover.

With several matches selected (`"matches": "many"`), the report shows a combined **All N matches** section first (sums across the selection; rates recomputed from those totals — never an average of per-match percentages), a compact matches table (collapse past six with **+N more**), soft-fail notes for any match with no saved parry tallies, then an **Individual matches** break and a **full single-match report** for each selected match in **selection order** (the `matches=` URL / producer tick order). Jump links in the table scroll to that match’s section. It loads each match through the SDK `multiMatch` helpers (`loadMatchReports`, `mergePlayers`, `sumFields`, `rateFromTotals`). Players are matched by Steam **account id** (`accountId`); when that is missing, by a **normalized name** (trimmed, case-insensitive), except placeholder names like `Player 4`, which never merge across matches. Combined player rows and **Parried by** chips keep hero portraits: **most-played** hero across the selection (ties → most recent), with a **+N** badge listing the other heroes when they played more than one. Build hover works in each per-match section (scoped to that match’s `items` / `objectives`); it is omitted in the combined section because a row can span several matches. A single selected match keeps the original single-match report chrome.

## Export

**Every parry (CSV)**: `clock, victim, parrier, seconds, hits, damage_taken, parry_part_at_25pct, rebuttal_returned, rebuttal_buffed_hits,
rebuttal_total_at_30pct, parry_death, death_clock, killer, death_seconds_after_parry` (exports cannot read settings, so
the parts use 25% and 30%).

## Notes

- Damage is the `damage` field of each hit: the damage dealt after resistances, as the game reports it, which already
  includes the parry's amplification.
- Player numbers are usually 1–12, but a match with empty slots can number them up to 14 (match 155639809). The server
  script counts them all; the module's player setting and `player` option only go to 12.
- A CDN stream that starts mid-match has no parries from before the tool connected.
- The module emits `parry-tracker.parried` (`victim`, `parrier`) at each parry and `parry-tracker.parry_death`
  (`victim`, `parrier`, `killer`, `after`) at each parry death, for other modules.

## Author

Made by **Paintbrush** (Nolan Edwards), GitHub [@Nalon](https://github.com/Nalon). Find Paintbrush on [Twitch](https://www.twitch.tv/paintbrush), [X](https://x.com/paintbrush) and [YouTube](https://www.youtube.com/@Paintbrush).

- Manifest: `"author": "Nalon"`, `"github": "https://github.com/Nalon/patrons-box/tree/main/modules/parry-tracker"`
- Source: [github.com/Nalon/patrons-box/tree/main/modules/parry-tracker](https://github.com/Nalon/patrons-box/tree/main/modules/parry-tracker)
- Questions, bugs and ideas: open an issue on [Nalon/patrons-box](https://github.com/Nalon/patrons-box/issues).
- The images in `assets/author/` are the author's avatar and social icons, used only in this README.
