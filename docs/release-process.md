# Release process: design

How Patron's Box and its module SDK get versioned and published. **Status: proposal, for Nolan to review.** Nothing here is built yet. Repository facts were checked on `main` at `95dc7b7` on 2026-12-26.

**The proposal in short:**
- Keep the SDK in this repository.
- Release the app with `vX.Y.Z` tags and the SDK with `sdk-vX.Y.Z` tags.
- Publish `@patrons-box/sdk` to the public npm registry, so module authors get types and the manifest schema with one `npm install`.

---

## 1. Why the SDK needs its own release process

[CONTRIBUTING.md](../CONTRIBUTING.md) tells authors they can keep a module in their own repository. Take a `movement-tracker` module in its own repo. Its author needs three things from us:

- **Editor types** for `connect()`, `ui`, the Logic API and every data record.
- **The manifest schema**, so the editor can check `module.json`.
- **A version number**, so they know which SDK they built against and when it breaks.

Today all three mean cloning Patron's Box and building against whatever `main` holds that day. The app's own version doesn't help: an app release may not touch the SDK at all, and authors need to know when one does.

## 2. Current state

**Packages.** The repository is an npm workspaces monorepo with five packages: `core`, `server`, `ui`, `sdk` and `cli`. The root and all five are `"private": true` at version `0.1.0`.

**Releases.** There are no git tags and no GitHub Releases. The only workflow is `.github/workflows/ci.yml`, which runs on pull requests to `main` and pushes to `main`, not on tags. [CHANGELOG.md](../CHANGELOG.md) has an `Unreleased` section and one dated entry, with no version numbers.

**SDK at runtime.** The local server serves `packages/sdk` at `/sdk/`. Modules import `/sdk/module.js`, which also re-exports `/sdk/ui.js` as `ui`. Both are plain browser ES modules with no build step.

**SDK types.** All three CLI templates have a `jsconfig.json` that maps `/sdk/module.js` to `../../packages/sdk/module.d.ts`. That path only exists inside this repository. In a standalone repo the import fails to resolve and the types are lost.

**Manifest schema.** It lives in the server package, at `packages/server/src/modules/module.schema.json`, and is served at `/schema/module.schema.json`. The SDK package doesn't contain it.

**Module API version.** Every manifest declares `"api": "^1.0.0"`. `packages/server/src/modules/loader.js` checks that range against a hard-coded `1.0.0` and refuses modules that don't match. This number is separate from the SDK package's `0.1.0`.

| Bundled module | Version | `api` |
|---|---|---|
| `soul-tracker` | `1.0.0` | `^1.0.0` |
| `parry-tracker` | `0.1.0` | `^1.0.0` |
| `dynamic-map` | `0.1.0` | `^1.0.0` |

## 3. Recommendation: release from this repository

Keep `@patrons-box/sdk` in `Nalon/patrons-box`. The SDK is tied to the rest of the code in three places:

- **Types come from the extractor.** `npm run data:reference` runs `packages/core` over reference matches, writes `docs/data-reference.json.zst`, and generates `packages/sdk/data.d.ts` from it.
- **The server serves the SDK.** `packages/server` reads the files straight from `packages/sdk`. The SDK a module runs against is always the one in the installed app.
- **The server enforces compatibility.** The manifest schema and the `api` check are both in `packages/server`.

With a separate repository, one change to a data field would need two pull requests and two releases in the right order, and the published types could drift from what the server sends. Splitting gains nothing in return: npm can publish one workspace from a monorepo.

## 4. Proposed release workflow

A maintainer pushes a tag, and GitHub Actions does the rest.

| Tag | What it releases | Where |
|---|---|---|
| `vX.Y.Z` | The Patron's Box app | GitHub Release |
| `sdk-vX.Y.Z` | `packages/sdk` only | npm, as `@patrons-box/sdk` |
| `cli-vX.Y.Z` (later) | `packages/cli` only | npm, as `@patrons-box/cli` |

The tag filters don't overlap: `v*` matches from the start of the name, so it ignores `sdk-v1.0.0`.

Because `ci.yml` doesn't run on tags, each release workflow first:

1. checks that the tagged commit is on `main`;
2. checks that the tag matches the version in `package.json`;
3. runs lint, build and tests.

### App releases (`vX.Y.Z`)

The workflow creates a GitHub Release with that version's `CHANGELOG.md` section as its notes. The root, `core`, `server`, `ui` and `cli` share the app version, because `server` and `cli` depend on the other packages at exact versions. The SDK has its own version, and no other package lists it as a dependency.

The release is the tagged source. Users still run `npm install`, `npm run build` and `npm start`, since the built producer UI isn't in git.

### SDK releases (`sdk-vX.Y.Z`)

The publish step is:

```sh
npm publish -w @patrons-box/sdk --provenance
```

`--provenance` links the npm package to the commit and workflow that built it. It needs a GitHub-hosted runner and the `id-token: write` permission.

**Before the first SDK release:**

- **Claim the `@patrons-box` scope on npm.** No package is published under it today.
- **Update `packages/sdk/package.json`:**
  - remove `"private": true`;
  - add `"publishConfig": { "access": "public" }`, because npm makes scoped packages private by default;
  - add a `repository` field for `Nalon/patrons-box`, which provenance checks.
- **Complete the package contents.** `npm pack` currently includes the types but no schema, README or license. Add a `prepack` script that copies in `module.schema.json`, `LICENSE` and `NOTICE`, and write a short README. The schema's source stays in `packages/server`.
- **Leave out `soul.svg`.** It is Valve's artwork, not covered by our license. Pages load it from the app, so authors don't need it from npm. A `files` list handles this.
- **Bring the data reference up to date.** `data.d.ts` has two details that the stored reference lacks: `accountId` on players, and `urn_expire` in the `objectives` description. Regenerating from the stored reference drops both. Run `npm run data:reference` on current reference matches first. After that, the release workflow can regenerate the types and fail on any difference.
- **Set up publishing access.** Use npm [trusted publishing](https://docs.npmjs.com/trusted-publishers), so no npm token is stored in GitHub. It is configured in the package's npm settings, so plan on a short-lived token for the first publish.

A published npm version can't be replaced. To fix a bad release, publish a new patch version and run `npm deprecate` on the broken one.

### CLI releases (later)

`@patrons-box/cli` can use the same pattern once `module dev`, `test` and `pack` work outside this repository. Today they can't:

- The CLI imports `@patrons-box/core` and `@patrons-box/server`, which are private.
- It has no `bin` entry, so there is no command to install.
- The server finds the SDK and the templates by paths inside the monorepo.
- The `deadem` patches in `patches/` are applied by the root `postinstall`, so an npm install of the CLI wouldn't get them.

## 5. External module authors

### Workflow

In a standalone module repo, with `module.json` at the root:

```sh
npm install --save-dev @patrons-box/sdk
```

No account or token is needed. Then change three files.

`jsconfig.json`, for types (the leading `./` is required):

```json
"paths": { "/sdk/module.js": ["./node_modules/@patrons-box/sdk/module.d.ts"] }
```

`module.json`, for the manifest schema:

```json
"$schema": "./node_modules/@patrons-box/sdk/module.schema.json"
```

`package.json`, for Logic modules:

```json
"type": "module"
```

Without that last one, a `package.json` made by a current `npm init` says `"type": "commonjs"`, and the app can't load `server/index.js`.

**Nothing changes at runtime.** The module still imports `/sdk/module.js` from the Patron's Box server, with no bundler or build step. The npm package is only for the editor. `module pack` leaves `node_modules` out of the ZIP.

**Until the CLI is published,** `dev`, `test` and `pack` still need a Patron's Box checkout. Point it at the folder that contains the module's folder, which must be named after the module ID:

```sh
npm run module -- test movement-tracker --modules ../my-modules
```

Producers can already install such a module from its GitHub URL with `npm run module -- add https://github.com/<owner>/movement-tracker`.

### Where to publish

| | Public npm (recommended) | GitHub Packages | Git or tarball URL |
|---|---|---|---|
| **Author setup** | None | A GitHub personal access token and an `.npmrc`, even for public packages | None |
| **Version ranges and updates** | Yes | Yes | Unreliable for git, none for tarballs |
| **Package name** | `@patrons-box/sdk` | Scope must match the GitHub owner, so not `@patrons-box` under `Nalon` | `@patrons-box/sdk` |
| **Our setup** | npm scope and trusted publishing | None beyond the workflow | None for git; attach a file to each release for tarballs |

**GitHub Packages** puts the token step on every community author, just to get editor types.

**Git URLs** have two problems:
- A plain `github:Nalon/patrons-box` installs the whole app. npm 11 can pick out a folder with `::path:packages/sdk`, but the npm install docs don't mention it.
- Version ranges look at every tag that ends in a version number. With both kinds of tag in one repo, `#semver:^1.0.0` can resolve to app release `v1.5.0` instead of an SDK release.

**Tarball URLs** work, but each one is fixed to a single version. Authors would have to find and paste a new URL for every update.

## 6. Versioning and repository rules

**Commits** follow [Conventional Commits](../CONTRIBUTING.md#branch-commit-and-pull-request-names). For the SDK they decide the next version:

| Commit | SDK version |
|---|---|
| `fix(sdk): …` | Patch |
| `feat(sdk): …` | Minor |
| `feat(sdk)!: …` with a `BREAKING CHANGE:` footer | Major |

Removing or renaming anything in `module.js`, `ui.js`, the types or the manifest schema is breaking. So is adding a required manifest field.

**SDK version and module API version.** Keep these two numbers in step. Publish the first SDK as `1.0.0`, to match the API version the loader already checks. From then on, raise the loader's version with each minor or major SDK release. A module that needs something new in 1.1 can then declare `"api": "^1.1.0"`, and older apps will refuse it with a clear error. An app with a 2.0 SDK will refuse modules that still declare `^1.0.0`.

**Release steps:**

1. Branch from `main`: `release/vX.Y.Z` for the app, as in CONTRIBUTING.md, or `release/sdk-vX.Y.Z` for the SDK.
2. Update the version, `package-lock.json` and `CHANGELOG.md`.
3. Open a pull request against `main`. A maintainer reviews and merges it.
4. A maintainer tags the merge commit and pushes the tag.

**Who can release.** [AGENTS.md](../AGENTS.md) already says agents never merge pull requests and a maintainer reviews first. It doesn't mention tags, and pushing one would now publish a release. Add a rule that only maintainers push release tags, and back it with a GitHub tag ruleset on `v*` and `sdk-v*`.

## 7. Open decisions for Nolan

**(a) Public npm or GitHub Packages for `@patrons-box/sdk`?**
Recommendation: public npm. Authors need no token, and the package keeps its name. The cost is owning an npm scope.

**(b) When to publish a standalone `@patrons-box/cli`?**
Recommendation: after the SDK, as a separate project. The SDK alone gives authors types and the schema. The CLI first needs the work listed in section 4, including a decision on whether to publish `core` and `server` too.

**(c) Manual tags now, or Changesets from the start?**
Recommendation: manual tags and Actions now. With two things to release, updating a version and a changelog by hand is manageable. Move to [Changesets](https://github.com/changesets/changesets) if we publish more packages and need their versions and changelogs automated.
