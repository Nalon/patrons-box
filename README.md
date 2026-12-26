<p align="center">
  <a href="https://github.com/Nalon"><img src="docs/images/paintbrush.png" alt="Nolan Edwards // Paintbrush on GitHub" width="120" height="120"></a>
</p>
<p align="center">
  <a href="https://www.twitch.tv/paintbrush"><img src="docs/images/twitch.svg" alt="Paintbrush on Twitch" width="40" height="40"></a>
  &nbsp;&nbsp;
  <a href="https://x.com/paintbrush"><img src="docs/images/twitter.svg" alt="Paintbrush on X (Twitter)" width="40" height="40"></a>
  &nbsp;&nbsp;
  <a href="https://www.youtube.com/@Paintbrush"><img src="docs/images/youtube.svg" alt="Paintbrush on YouTube" width="40" height="40"></a>
</p>

> [!IMPORTANT]
> **Work in progress, and contributions are welcome.** At its core, Patron’s Box is a platform for advanced Deadlock analysis and insights for the community. It is still growing, and community contributions are how it will keep growing. You can help by improving the core app, or by building your own modules, broadcast graphics and match reports. See [Contributing](CONTRIBUTING.md), the [module guide](docs/module-guide.md) and the [roadmap](ROADMAP.md).

# Patron’s Box

Patron’s Box turns Deadlock’s live broadcasts and replays into match data for OBS graphics and competitive analytics. Modules supply the on-air graphics and the match reports. Three are bundled: the [soul tracker](modules/soul-tracker/README.md) (soul-bag drops, pickups and steals), the [parry tracker](modules/parry-tracker/README.md) (parries and the damage they lead to) and the [dynamic map](modules/dynamic-map/README.md) (the Midtown minimap rebuilt from game state).

## Inputs and live delay

Patron’s Box reads replays either in real time (**Follow along**) or start to finish (**Read final stats**), and reads live matches from Valve’s broadcast servers in real time.

> [!NOTE]
> **Live data trails the lobby.** Valve’s live stream runs at least 21 seconds behind the game, and the app buffers a few seconds more, so anyone in the lobby (players or a production spectator slot) is always ahead of it. Pausing the game doesn’t close the gap: the stream carries the pause too, so the delay is still there when play resumes. To keep graphics in step with the picture, capture it from the **Watch tab**, which plays the same delayed stream. If you capture from inside the lobby, delay that video to match, or accept that stats lag behind it. The app handles pauses and syncs its clock automatically while **Following** is on. If its clock drifts from the HUD clock in the Watch tab picture, type the HUD clock under **Studio → Clock sync** to sync it manually. Every module source must also show a "Stats as of" timestamp, so any desync is visible on the graphic; producers can hide it per source with the **"Stats as of" clock** option in Studio. See [Clock sync](docs/operator-guide.md#clock-sync).

## Quick start

1. Install Node.js 24. Then, from the repository root, install, build and start the app:

   ```sh
   npm install
   npm run build
   npm start
   ```

   In PowerShell, use `npm.cmd` if the script execution policy blocks `npm`.

2. Open `http://127.0.0.1:8787/` in your browser. The app has three pages: **Studio** for your stream graphics, **Matches** for your recorded matches and their reports, and **Modules** for turning modules on or off and changing their settings. The app starts in the Archmother theme; click the top-left logo to switch to Hidden King and back.

3. Bring in a match. Connect a live stream, download a replay by match ID, or open a recording from your computer. Use **Add match** to queue several match IDs at once and follow them in **Import queue**. To follow a live match automatically, launch Deadlock with `-condebug` and spectate from the Watch tab.

4. Add `http://127.0.0.1:8787/broadcast` once as an OBS Browser Source. In **Studio**, build your scene on the **Preview** monitor, then click **Send to Program** to put it on air. Layer as many module sources as you like, in any order, and drag or resize them (with snap guides, and **Lock On-Air** to stop accidental moves). Studio shows them at the same size as `/broadcast` does in OBS.

5. Review matches in **Matches**. Search, or filter by tag, series or opponent, then click a match to open it. Every module adds its **reports** as tabs: souls, parries and a map replay come bundled. **Edit details** sets a match’s team names, tags and notes. If a report looks wrong or out of date, use **More → Re-extract data** on the match, or **More → Refresh report data** in Matches.

To stop the app, press Ctrl+C. To update it, stop it, then run `npm install`, `npm run build` and `npm start` again.

The app keeps match recordings, the replay cache, icons and producer settings in `data/`. Start it with `npm start -- --data <dir>` to use a different folder.

## Modules

> [!WARNING]
> **Only install modules you trust.** Anyone can write a module with the Patron’s Box SDK, and modules are easy to make. A module is code that the app runs. Its pages run in a sandboxed frame in your browser and OBS, but a logic module (`"permissions": ["logic"]`) runs as trusted code inside the Patron’s Box server, with the same access to your computer as the app itself. Read a module’s code, or get it from someone you trust, before you add it. The bundled modules are written and reviewed as part of this repository.

Copy an unpacked module folder into `modules/` so its manifest is at `modules/<id>/module.json`. Move or delete the folder to remove it. The running app detects both changes automatically. New modules start enabled. Use **Modules** to turn one off or on, configure module-level settings, or jump to **Configure in Studio →** for source options and OBS URLs. Analytics-only modules (`purpose: "analytics"`, `sources: []`) add reports and exports without OBS sources.

From the command line, use `npm run module -- pack <id>`, `npm run module -- inspect <package>` and `npm run module -- add <package>`. See the [operator guide](docs/operator-guide.md#importing-and-sharing-modules) for updates, removals and preparing past matches.

## Development

To work on the producer UI, keep `npm start` running and run `npm run dev:ui` beside it, then open `http://127.0.0.1:5173/app/`. `npm run build` writes the UI to `packages/server/public/app/`, which the app serves. See [Contributing](CONTRIBUTING.md) for tests and project rules.

To make a module, run `npm run module -- new <id>` (add `--kind logic` or `--kind analytics` when needed). Then run `npm run module -- dev <id>` and `npm run module -- test <id>`. Every module needs a complete, non-empty `README.md`. See the [module guide](docs/module-guide.md).

Each match retains its recording and a compressed extract in `extract/standard/` and `extract/requested/`. Use `npm run reextract` to rebuild existing matches from their recordings after closing the app; it copies `extract/` and `meta.json` to `data/_reextract-backup/` first, staging swaps `extract/` atomically and keeps `meta.json` provenance and annotations. Pass `--use kills,damage` for selective streams, `--all` for every standard stream, or `--worker` to parse off the main event loop. Modules may declare `data.use: ["*"]` for the full standard set.

**Documentation:** PR authors update docs in their change’s scope; QA gates doc completeness before merge.

## Documentation

- [Operator guide](docs/operator-guide.md) for input modes, OBS URLs, overlay options, clock sync, and match reports.
- [Match data catalog](docs/data-catalog.md) for verified data from Valve broadcasts and replays.
- [Module guide](docs/module-guide.md) for building modules, multi-match `listMatches` filters, and match annotation APIs.
- [SDK guide](docs/sdk-guide.md) for `/sdk` imports.
- [Generated data reference](docs/data-reference.md) for standard fields, observed availability, measured sizes and requestable selectors. The JSON reference is served at `/api/data`.
- [Game context](docs/game-context.md) for the Deadlock Wiki, the local game install and [gameplay philosophies](docs/gameplay-philosophies.md) from high-level players.
- [Competitive glossary](docs/competitive-glossary.md) for shared competitive terms and Patron's Box analytical concepts.
- [Broadcast stream notes](docs/broadcast-stream.md) for connection and parser details.
- [Architecture and build order](docs/architecture.md) for the module system design.
- [Contributing](CONTRIBUTING.md) for testing and project rules.
- [Bug reports and feature requests](https://github.com/Nalon/patrons-box/issues/new/choose) for problems and ideas. See [what to include](CONTRIBUTING.md#reporting-bugs-and-requesting-features).
- [Roadmap](ROADMAP.md) for ideas worth exploring next.

## Special thanks 

Patron’s Box was built live on stream, and viewers’ suggestions helped shape it. Thank you to BakedAlaskuh, Aaron_buh, LuckyMixx, racc0022 and artinobandito, plus everyone else who stopped by to watch, chat or share ideas.

And thanks to the clankers for their assistance in building out the initial version of this project. I cheated on the love of my life Claude with Grok for a few hours and it was so fucked up and dark. I had to beg Claude to forgive me. It all worked out in the end.

## License and credit

Created by Nolan Edwards // Paintbrush, [Nalon](https://github.com/Nalon) on GitHub.

Patron’s Box is open source under the [Apache License 2.0](LICENSE). Fork it, build on it, and make your own modules. If you redistribute it, keep the [LICENSE](LICENSE) and [NOTICE](NOTICE) files, which carry the credit. A visible “Built on Patron’s Box” with a link back is appreciated.

Deadlock and its artwork belong to Valve Corporation and are not covered by this license. Patron’s Box is not affiliated with or endorsed by Valve.
