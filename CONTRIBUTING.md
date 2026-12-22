# Contributing to Patron’s Box

Thanks for helping out. You can fix a bug, improve the docs, add a module, or fork the project and build your own thing on it.

**New modules are the easiest way in.** A module is one folder with its own graphics and review pages, so you can write one without touching the rest of the code. You don’t need to add it here either: keep it in your own repository, and anyone can install it from a ZIP or a GitHub link.

## Set up

You need [Node.js 24](https://nodejs.org/).

```sh
git clone https://github.com/Nalon/patrons-box.git
cd patrons-box
npm install
npm run build
npm start
```

Open `http://127.0.0.1:8787/`. In PowerShell, use `npm.cmd` if the script policy blocks `npm`. When you work on the producer UI, keep `npm start` running and start `npm run dev:ui` beside it.

## Make a module

```sh
npm run module -- new my-graphic      # add --kind logic or --kind analytics if you need them
npm run module -- dev my-graphic      # plays a match you have stored; add --match <folder in data/>
npm run module -- test my-graphic     # checks it, runs it on your stored matches, takes screenshots
```

Every module names its author (your GitHub username) and the GitHub URL where it is hosted in `module.json`; `module new` fills them in from `--author` and `--github`, or from `git config github.user` and your checkout's GitHub remote. The [module guide](docs/module-guide.md) explains the kinds, the data you can use and the SDK. The [data reference](docs/data-reference.md) lists every field. If you use a coding agent, it will pick up [AGENTS.md](AGENTS.md), and `module new` prints a prompt you can give it.

## Send a pull request

1. Fork the repository and branch from `main`.
2. Keep the change to one topic. For a large feature or a new bundled module, open an issue first so nobody does work that won’t be merged.
3. Run the checks:

   ```sh
   npm run lint
   npm run build
   npm test
   ```

4. Update the docs your change affects: a module’s `README.md`, the [module guide](docs/module-guide.md), the [operator guide](docs/operator-guide.md), or this file.
5. Open the pull request against `main`. Say what changed and how you tested it, with a screenshot for anything visible. GitHub runs lint, the build, the tests and the module checks.

## Project rules

- **Support both inputs.** Features should work on live broadcasts and on replays. If one can only work on one of them, say so in the pull request and the docs.
- **Show how current a graphic is.** Every browser source has a “Stats as of” clock (`ui.statsAsOf`).
- **Keep team chat and pings private.** They need the `comms` permission and the organizer’s approval, and must never reach public output without it.
- **Don’t commit match data or personal information.** Recordings and everything else in `data/` stay on your computer.
- **Use the game’s own terms** where there is one. A soul bag nobody picked up is **Lost**, **Unclaimed** or **Expired**. **Mugged** is only used for the biggest-drop graphic’s “Mugged by” line.
- **Never recommend the console command `demo_flush 1`.**
- **Style:** kebab-case file names, four-space indentation, UTF-8 and LF. Don’t reformat code you aren’t changing.

The [architecture doc](docs/architecture.md#16-repository-layout) shows where everything lives.

## Test on real matches

`npm test` uses small files that are in the repository. To try a change on a whole match, use a separate data folder and port so your normal setup isn’t affected:

```sh
npm start -- --port 8792 --data ../pb-scratch --no-log --match <match ID> --final
npm run check-math -- ../pb-scratch/<match folder>
```

`module test` runs a module on your newest stored replay and your newest recorded live match, and skips an input you have none of. To choose the matches yourself:

```sh
npm run module -- test my-graphic --replay <file.dem> --archive <recorded match folder>
```

Use matches played on the current game patch: that is how you find out whether a patch broke something. Expectations in `test/expect.json` have to hold for any normal match, so don’t put one match’s counts in them. GitHub has no matches, so it only checks the module’s files. Say in your pull request which inputs you tested.

`npm run test:full` is for maintainers. It compares exact totals for two recordings (replay `151783842` and broadcast `157091040_2056395330`) that are too large to keep in the repository.

If you change the extractor, run `npm run data:reference -- --data <folder with the reference recordings>` to regenerate the data reference and `packages/sdk/data.d.ts`. Add `--replay <match ID>` and `--archive <recorded match folder>` to use other reference matches; pick recent, complete ones on the current patch. After a game patch, `npm run data:items` rebuilds the item name table.

## License and credit

Patron’s Box was created by Nolan Edwards // Paintbrush, [Nalon](https://github.com/Nalon) on GitHub, and is available under the [Apache License 2.0](LICENSE). By sending a pull request, you agree that your contribution is available under the same license.

You can fork it, change it, and use it in your own projects, including commercial ones. If you redistribute it, keep the [LICENSE](LICENSE) and [NOTICE](NOTICE) files. A visible “Built on Patron’s Box” with a link is appreciated. Modules you write yourself can use any license you like.
