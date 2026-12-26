# Changelog

## Unreleased

- **Tidier module options and settings.** Options and settings have short labels, with explanations under them. Modules can group them under headings (`group`) and add a `hint`. The soul tracker's options are in **Content** and **Display** groups; the dynamic map's 22 layer switches are in **View**, **Objectives**, **Map** and **Units** groups; the parry tracker's settings are in **Who to show** and **Damage model**. Soul tracker: the **Show as of clock** and **Show Tracking since note** module settings are gone; each source's `clock` and `since` options (shown unless set to `0`) do the job. The per-source **Sample data** option and the `?demo=1` presets are gone; Studio's **Sample data** covers them.
- **Player pickers show names.** A `player` setting, and the new `player` source-option type, list the match's players by name and team instead of Player 1–12. Studio gets the roster of the live match, or of the past match pinned to graphics.
- Every module manifest now needs `author` (the author's GitHub username) and `github` (the GitHub URL where the module is hosted). Modules without them fail to load and `module test` rejects them. `npm run module -- new` takes `--author` and `--github`, and defaults them from `git config github.user` and the checkout's GitHub origin.
- **Soul Urn tracking works.** Pickups, drops, steals and deliveries were never recorded: the game removes the grounded Urn on pickup and gives the carrier a Golden Idol ability instead, and does the reverse on a drop, so drops also showed up as extra spawns. The `objectives` stream now follows the Urn across both, and adds `urn_expire` for a carried Urn that runs out (90 s after pickup) away from the drop-off. Checked on a replay and a recorded live broadcast. Re-extract a match (`npm run reextract`) to fix its Urn records.
- **Match details survive reopening.** Opening a stored match again dropped its tags, series, opponent and notes, and everything else in `meta.json` that the app does not set itself. They are kept now. Reading a finished match again also keeps when it ended; playing it in real time or reconnecting to its broadcast clears that until it ends again.
- **A finished match is no longer saved every second.** `meta.json` was rewritten once a second for as long as a finished match stayed open. It is now saved when something changes. Corrections made after the match are still saved.
- **Re-extracting keeps changes made meanwhile.** Tags, series, opponent, notes and team names saved while a match was being re-extracted were replaced by the values from before it started.

## 2026-12-21

- First public release.
