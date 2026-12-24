# __MODULE_NAME__

**Surface:** analytics (no OBS sources). A Patron's Box analytics-only Logic module. Its server script tallies each hero's kills, item purchases and souls spent, and emits a `big_purchase` event for items of 3,000 souls or more. Producers read the report on a match in **Matches** and can download the CSV export.

## Report

| Page | Address |
|---|---|
| __MODULE_NAME__ | `http://127.0.0.1:8787/m/__MODULE_ID__/inspect?match=<folder>` |

Open a saved or live match in **Matches** and choose its tab. It shows one match at a time (`"matches": "single"`).

## Export

**Tally (CSV):** downloadable from **Modules**, or **More** on a match, when the module is enabled.

## Data

| Field | Value |
|---|---|
| `data.use` | `match`, `players`, `kills`, `items`, `__MODULE_ID__.big_purchase` |
| `data.request` | _(none)_ |
| `data.inputs` | `cdn`, `replay` |

## Develop

```sh
npm run module -- dev __MODULE_ID__     # reloads on every save, against a stored match
npm run module -- test __MODULE_ID__    # checks, runs on your newest stored replay and live recording, screenshots
npm run module -- pack __MODULE_ID__    # validates and makes __MODULE_ID__-<version>.zip
```

Rewrite this README for your analytics module (purpose/surface, routes/options/exports, data requirements, develop/test). See [the module guide](../../docs/module-guide.md) and [the data reference](../../docs/data-reference.md).
