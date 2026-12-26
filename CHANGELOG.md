# Changelog

## Unreleased

- **Tidier module options and settings.** Options and settings have short labels, with explanations under them. Modules can group them under headings (`group`) and add a `hint`. The soul tracker's options are in **Content** and **Display** groups; the dynamic map's 22 layer switches are in **View**, **Objectives**, **Map** and **Units** groups; the parry tracker's settings are in **Who to show** and **Damage model**. Soul tracker: the **Show as of clock** and **Show Tracking since note** module settings are gone; each source's `clock` and `since` options (shown unless set to `0`) do the job. The per-source **Sample data** option and the `?demo=1` presets are gone; Studio's **Sample data** covers them.
- **Player pickers show names.** A `player` setting, and the new `player` source-option type, list the match's players by name and team instead of Player 1–12. Studio gets the roster of the live match, or of the past match pinned to graphics.
- Every module manifest now needs `author` (the author's GitHub username) and `github` (the GitHub URL where the module is hosted). Modules without them fail to load and `module test` rejects them. `npm run module -- new` takes `--author` and `--github`, and defaults them from `git config github.user` and the checkout's GitHub origin.
- **Soul Urn tracking works.** Pickups, drops, steals and deliveries were never recorded: the game removes the grounded Urn on pickup and gives the carrier a Golden Idol ability instead, and does the reverse on a drop, so drops also showed up as extra spawns. The `objectives` stream now follows the Urn across both, and adds `urn_expire` for a carried Urn that runs out (90 s after pickup) away from the drop-off. Checked on a replay and a recorded live broadcast. Re-extract a match (`npm run reextract`) to fix its Urn records.
- **Modules can read a whole match.** `m.historyAll` returns every record of an item, where `m.history` stops at the latest 2,000, and `m.historyForAll` does the same for another stored match. Neither ever returns only part of the records. `m.historyPage` gets one page at a time. `m.history` and `m.historyFor` work as before.
- **`m.stateFor(id, { forceRefresh: true })`** works a module's state out again from the stored match, for a saved state from before a re-extract or a script change.
- **Typed module state.** `connect<State>()` and `ModuleClient<State>` give `m.state` and `m.stateFor()` a type. New modules use it. Without one they are now `unknown` instead of `any`, which only editors and type checks notice.
- **Index ranges in `data.request`.** `m_vecItems.0000..0011.m_nCount` stands for 12 fields. The dynamic map uses it for its 576 trooper fields; what it extracts is the same, so stored matches don't need preparing again.

## 2026-12-21

- First public release.
