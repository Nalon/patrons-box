# SDK guide

Browser modules and Node packages share the `@patrons-box/sdk` workspace. Pages load scripts, styles and fonts under the app’s strict CSP, which allows only `/sdk/` and the module’s own files. There is no bundler and no npm install inside a module folder.

| Import | Role |
|---|---|
| `/sdk/module.js` | `connect()`, `ui` re-export — live / history / report client |
| `/sdk/ui.js` | Escape, clocks, team helpers, hero and item names (`heroName`, `itemName`), `fit` / `theme` |
| `/sdk/tokens.css` | The app’s colours, fonts and spacing as CSS variables, for both themes. For any page, including OBS sources |
| `/sdk/report.css` | Base styles for reports and control pages, in the look of the app. Includes `tokens.css`. Not for OBS sources: it paints a background |
| `/sdk/module.d.ts`, `/sdk/data.d.ts` | TypeScript definitions for editors |

## Themes

Archmother is the default. `<html data-theme="hidden-king">` switches a page to Hidden King. The app opens reports and control pages with `?theme=archmother` or `?theme=hidden-king`; broadcast sources always use the default. The variables and classes are in the module guide, under [Colours, fonts and names](module-guide.md#colours-fonts-and-names) and [Report styles](module-guide.md#report-styles).

The values are the app’s own (`packages/ui/src/styles/tokens.css`), and `test/unit/sdk-styles.test.js` fails when the two differ. Change both files together. The fonts in `packages/sdk/fonts/` are copies of the app’s.

## Hero and item names

`ui.heroName` and `ui.itemName` read `packages/sdk/name-table.js`. It is generated from the tables in `packages/core/src/extract/`, so don’t edit it. After a game patch run `npm run data:heroes` and `npm run data:items`; both download the community Deadlock API’s public lists and rewrite it.

See the [module guide](module-guide.md) for `connect()` / report APIs and the [data reference](data-reference.md) for extract field meanings.

## History and saved state

| Call | Returns |
|---|---|
| `m.history(item, { from, to, limit })` | The latest `limit` records (default 250, max 2000), oldest first |
| `m.historyAll(item, options)` | Every record, however many pages that takes |
| `m.historyPage(item, { from, to, cursor, limit })` | One page from the first record on, with `nextCursor` |
| `m.historyFor(id, item, { from, to, cursor, limit })` | Reports: one page of another stored match |
| `m.historyForAll(id, item, options)` | Reports: every record of another stored match |
| `m.stateFor(id, { forceRefresh })` | Reports: the module's saved state for another stored match, or worked out again |

The `All` calls take `from`, `to`, `after`, `limit` (page size), `maxPages` and `forceRefresh`. The paging is in `packages/sdk/paging.js`. It rejects rather than return part of the records: when `maxPages` is reached, when a cursor repeats, or when the match keeps changing while it reads. Details are in the module guide, under [Whole-match history](module-guide.md#whole-match-history) and [Multi-match APIs](module-guide.md#multi-match-apis-reports-only).

## Typed state

`connect<State>()` returns a `ModuleClient<State>`: `m.state` is `State | null` and `m.stateFor()` a `Promise<State | null>`. Without a type both are `unknown`, so a checked page has to say what it expects. JavaScript pages put the type on the variable:

```js
/** @type {import('/sdk/module.js').ModuleClient<import('../server/index.js').State>} */
const m = await connect();
```

A `ModuleClient` without a type in a JSDoc comment, such as a helper's `@param`, still takes any state. `test/unit/sdk-types.test.js` runs the TypeScript compiler on the definitions and on newly made modules.
