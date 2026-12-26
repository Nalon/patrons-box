# Changelog

## Unreleased

- **Live recording survives a struggling broadcast server.** A request that gets no complete answer within 10 seconds is given up and tried again; one hung connection used to stop a live match for up to 5 minutes. While data is missing, the match shows **Waiting for data** instead of **Streaming**, and carries on by itself when the data arrives. A piece that never arrives, or has expired, is skipped as soon as the server has moved past it, and failing to read the piece after it no longer ends the recording. Pieces of the broadcast are saved in one step, so a crash or a full disk can't leave half of one behind to be read as if it were whole.
- **Tidier module options and settings.** Options and settings have short labels, with explanations under them. Modules can group them under headings (`group`) and add a `hint`. The soul tracker's options are in **Content** and **Display** groups; the dynamic map's 22 layer switches are in **View**, **Objectives**, **Map** and **Units** groups; the parry tracker's settings are in **Who to show** and **Damage model**. Soul tracker: the **Show as of clock** and **Show Tracking since note** module settings are gone; each source's `clock` and `since` options (shown unless set to `0`) do the job. The per-source **Sample data** option and the `?demo=1` presets are gone; Studio's **Sample data** covers them.
- **Player pickers show names.** A `player` setting, and the new `player` source-option type, list the match's players by name and team instead of Player 1–12. Studio gets the roster of the live match, or of the past match pinned to graphics.
- Every module manifest now needs `author` (the author's GitHub username) and `github` (the GitHub URL where the module is hosted). Modules without them fail to load and `module test` rejects them. `npm run module -- new` takes `--author` and `--github`, and defaults them from `git config github.user` and the checkout's GitHub origin.
- **Soul Urn tracking works.** Pickups, drops, steals and deliveries were never recorded: the game removes the grounded Urn on pickup and gives the carrier a Golden Idol ability instead, and does the reverse on a drop, so drops also showed up as extra spawns. The `objectives` stream now follows the Urn across both, and adds `urn_expire` for a carried Urn that runs out (90 s after pickup) away from the drop-off. Checked on a replay and a recorded live broadcast. Re-extract a match (`npm run reextract`) to fix its Urn records.

## 2026-12-21

- First public release.
