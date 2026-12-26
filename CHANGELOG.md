# Changelog

## Unreleased

- **Importing finished matches no longer interrupts a broadcast.** Final stats are read in a worker thread, so Studio, `/broadcast` and the live graphics stay responsive, and the active match stays open: an import doesn't wait for it, replace it, or change its team names. The saved data is the same as before. An imported match is no longer opened in Studio when it is done (also with `npm start -- --match <id>`): open or pin it from **Matches**. Importing the match that is playing in Studio or pinned to the graphics fails with a reason.
- The soul tracker builds its state when something reads it, not on every event. Tallies, reports and exports are unchanged.
- **`npm run reextract` really backs up now.** It created the folder in `data/_reextract-backup/` but copied nothing into it. It now copies each match's `extract/` and `meta.json` there first. A failed or interrupted run keeps the previous extract, and the next run repairs a match whose extract was being replaced when the process was killed.
- **Tidier module options and settings.** Options and settings have short labels, with explanations under them. Modules can group them under headings (`group`) and add a `hint`. The soul tracker's options are in **Content** and **Display** groups; the dynamic map's 22 layer switches are in **View**, **Objectives**, **Map** and **Units** groups; the parry tracker's settings are in **Who to show** and **Damage model**. Soul tracker: the **Show as of clock** and **Show Tracking since note** module settings are gone; each source's `clock` and `since` options (shown unless set to `0`) do the job. The per-source **Sample data** option and the `?demo=1` presets are gone; Studio's **Sample data** covers them.
- **Player pickers show names.** A `player` setting, and the new `player` source-option type, list the match's players by name and team instead of Player 1–12. Studio gets the roster of the live match, or of the past match pinned to graphics.
- Every module manifest now needs `author` (the author's GitHub username) and `github` (the GitHub URL where the module is hosted). Modules without them fail to load and `module test` rejects them. `npm run module -- new` takes `--author` and `--github`, and defaults them from `git config github.user` and the checkout's GitHub origin.
- **Soul Urn tracking works.** Pickups, drops, steals and deliveries were never recorded: the game removes the grounded Urn on pickup and gives the carrier a Golden Idol ability instead, and does the reverse on a drop, so drops also showed up as extra spawns. The `objectives` stream now follows the Urn across both, and adds `urn_expire` for a carried Urn that runs out (90 s after pickup) away from the drop-off. Checked on a replay and a recorded live broadcast. Re-extract a match (`npm run reextract`) to fix its Urn records.

## 2026-12-21

- First public release.
