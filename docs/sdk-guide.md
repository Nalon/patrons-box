# SDK guide

Browser modules and Node packages share the `@patrons-box/sdk` workspace. Pages load scripts from `/sdk/` under the app’s strict CSP (`script-src` allows only `/sdk/` and the module root). There is no bundler and no npm install inside a module folder.

| Import | Role |
|---|---|
| `/sdk/module.js` | `connect()`, `ui` re-export — live / history / report client |
| `/sdk/ui.js` | Escape, clocks, team helpers, `fit` / `theme` |
| `/sdk/module.d.ts`, `/sdk/data.d.ts` | TypeScript definitions for editors |

See the [module guide](module-guide.md) for `connect()` / report APIs and the [data reference](data-reference.md) for extract field meanings.
