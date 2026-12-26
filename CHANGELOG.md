# Changelog

## Unreleased

- **Modules can use the app's look.** Two stylesheets come with the SDK: `/sdk/tokens.css` has the colours, fonts and spacing of the Archmother and Hidden King themes, and `/sdk/report.css` styles a whole report or control page. New modules made with `npm run module -- new` use them.
- **Reports look like the rest of Matches.** The Soul, Parry and Map reports and the soul tracker's control page follow the app's theme. The bundled overlays use Barlow and the app's Amber and Sapphire. On `theme=light`, team colours and gains and losses are darker, so they are easier to read.
- **`ui.heroName` and `ui.itemName`** give modules the game's hero, item and ability names from an ID or an internal name. Something the tables don't have yet still gets a readable name. `npm run data:heroes` rebuilds the hero list after a patch. `ui.teamColor` returns the same colours as before.
- **Tidier module options and settings.** Options and settings have short labels, with explanations under them. Modules can group them under headings (`group`) and add a `hint`. The soul tracker's options are in **Content** and **Display** groups; the dynamic map's 22 layer switches are in **View**, **Objectives**, **Map** and **Units** groups; the parry tracker's settings are in **Who to show** and **Damage model**. Soul tracker: the **Show as of clock** and **Show Tracking since note** module settings are gone; each source's `clock` and `since` options (shown unless set to `0`) do the job. The per-source **Sample data** option and the `?demo=1` presets are gone; Studio's **Sample data** covers them.
- **Player pickers show names.** A `player` setting, and the new `player` source-option type, list the match's players by name and team instead of Player 1–12. Studio gets the roster of the live match, or of the past match pinned to graphics.
- Every module manifest now needs `author` (the author's GitHub username) and `github` (the GitHub URL where the module is hosted). Modules without them fail to load and `module test` rejects them. `npm run module -- new` takes `--author` and `--github`, and defaults them from `git config github.user` and the checkout's GitHub origin.
- **Soul Urn tracking works.** Pickups, drops, steals and deliveries were never recorded: the game removes the grounded Urn on pickup and gives the carrier a Golden Idol ability instead, and does the reverse on a drop, so drops also showed up as extra spawns. The `objectives` stream now follows the Urn across both, and adds `urn_expire` for a carried Urn that runs out (90 s after pickup) away from the drop-off. Checked on a replay and a recorded live broadcast. Re-extract a match (`npm run reextract`) to fix its Urn records.

## 2026-12-21

- First public release.
