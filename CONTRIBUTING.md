# Contributing to Patron’s Box

Thanks for helping out. You can fix a bug, improve the docs, add a module, or fork the project and build your own thing on it.

**New modules are the easiest way in.** A module is one folder with its own graphics and review pages, so you can write one without touching the rest of the code. You don’t need to add it here either: keep it in your own repository, and anyone can install it from a ZIP or a GitHub link.

## Reporting bugs and requesting features

[Open an issue](https://github.com/Nalon/patrons-box/issues/new/choose) and pick a form. Search the [existing issues](https://github.com/Nalon/patrons-box/issues) first. For help with setup or OBS, start with the [operator guide](docs/operator-guide.md); for help writing a module, the [module guide](docs/module-guide.md).

- **Bug report:** something is broken, crashes or shows the wrong result.
- **Feature request:** the app works as intended, but you want it to do something new or different. Module ideas go here too.

Each form asks for what we need to act on the issue. Required fields are marked, and GitHub adds the `bug` or `enhancement` label for you. Blank issues are turned off, so pick the closest form and choose **Other** or **Not sure** where nothing fits.

To make an issue easy to act on:

- **Write a specific title** after the prefix. “[Bug]: Soul report is empty after re-extracting a replay” is useful; “[Bug]: Reports broken” isn’t.
- **Name the input.** Say whether you used a live broadcast, a replay or both.
- **Give the match ID and game patch** if the bug shows up in a match. A game patch can break data that worked before.
- **Keep to one bug or idea per issue.**
- **Never upload `data/`** or anything from it, and leave out personal information. Issues are public, so check logs and screenshots before you post them.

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

Every module names its author (your GitHub username) and the GitHub URL where it is hosted in `module.json`; `module new` fills them in from `--author` and `--github`, or from `git config github.user` and your checkout's GitHub remote. It also needs a `description` of 10 to 250 characters. The [module guide](docs/module-guide.md) explains the kinds, the data you can use and the SDK. The [data reference](docs/data-reference.md) lists every field. If you use a coding agent, it will pick up [AGENTS.md](AGENTS.md), and `module new` prints a prompt you can give it.

## Send a pull request

1. Fork the repository and branch from `main`, with a [conventional branch name](#branch-commit-and-pull-request-names).
2. Keep the change to one topic. For a large feature or a new bundled module, open an issue first so nobody does work that won’t be merged. Give each separate feature or fix its own commit.
3. Run the checks:

   ```sh
   npm run lint
   npm run build
   npm test
   ```

4. Update the docs your change affects: a module’s `README.md`, the [module guide](docs/module-guide.md), the [operator guide](docs/operator-guide.md), or this file.
5. Open the pull request against `main`, with a [conventional title](#branch-commit-and-pull-request-names). In the description, say what changed, why, and how you tested it, with a screenshot for anything visible. GitHub runs lint, the build, the tests and the module checks.
6. Wait for a maintainer’s review. Don’t merge before it is approved and the checks pass, even if GitHub lets you.

## Branch, commit and pull request names

**Branches** follow [Conventional Branch](https://conventionalbranch.org/): `<type>/<description>`, in lowercase with hyphens.

| Type | For | Example |
|---|---|---|
| `feature/` | New features and improvements | `feature/studio-page-improvements` |
| `bugfix/` | Bug fixes | `bugfix/clock-drift-after-pause` |
| `hotfix/` | Urgent fixes | `hotfix/broadcast-page-crash` |
| `release/` | Preparing a release | `release/v1.2.0` |
| `chore/` | Docs, dependencies and other upkeep | `chore/update-contributing-guide` |

**Commits and pull request titles** follow [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/): `<type>(<scope>): <description>`. The scope is optional and names the part you changed, such as `studio`, `sdk` or a module ID.

```
feat(studio): reorder layers by drag and drop
fix(soul-tracker): count bags that expire during a pause
docs(readme): clarify the live data delay
```

- Use `feat` for a feature and `fix` for a bug fix. Otherwise use `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore` or `revert`.
- Write the description as a short instruction (“add”, not “added”), without a period at the end. Explain what changed and why in the body when the title isn’t enough.
- Mark a breaking change with `!` before the colon, as in `feat(sdk)!: rename the clock option`, and explain it in a `BREAKING CHANGE:` footer.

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

If you change the extractor, run `npm run data:reference -- --data <folder with the reference recordings>` to regenerate the data reference and `packages/sdk/data.d.ts`. Add `--replay <match ID>` and `--archive <recorded match folder>` to use other reference matches; pick recent, complete ones on the current patch. After a game patch, `npm run data:items` and `npm run data:heroes` rebuild the item and hero name tables, including the copy in the SDK (`packages/sdk/name-table.js`).

## License and credit

Patron’s Box was created by Nolan Edwards // Paintbrush, [Nalon](https://github.com/Nalon) on GitHub, and is available under the [Apache License 2.0](LICENSE). By sending a pull request, you agree that your contribution is available under the same license.

You can fork it, change it, and use it in your own projects, including commercial ones. If you redistribute it, keep the [LICENSE](LICENSE) and [NOTICE](NOTICE) files. A visible “Built on Patron’s Box” with a link is appreciated. Modules you write yourself can use any license you like.
