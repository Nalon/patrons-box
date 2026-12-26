# SDK guide

Browser modules and Node packages share the `@patrons-box/sdk` workspace. Pages load scripts from `/sdk/` under the app’s strict CSP (`script-src` allows only `/sdk/` and the module root). There is no bundler and no npm install inside a module folder.

| Import | Role |
|---|---|
| `/sdk/module.js` | `connect()`, `ui` re-export — live / history / report client |
| `/sdk/ui.js` | Escape, clocks, team helpers, `fit` / `theme` |
| `/sdk/module.d.ts`, `/sdk/data.d.ts` | TypeScript definitions for editors |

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
