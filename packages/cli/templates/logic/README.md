# __MODULE_NAME__

**Surface:** both (OBS browser source + control). A Patron's Box Logic module. Its server script tallies each hero's kills, item purchases and souls spent, and emits a `big_purchase` event for items of 3,000 souls or more. Its browser source shows the tally and the latest big purchases; its control panel resets the tally.

## Browser sources

| Source | Address | Size |
|---|---|---|
| __MODULE_NAME__ | `http://127.0.0.1:8787/m/__MODULE_ID__/main` | 480 × 520 |

Options: `clock=0` hides the required "Stats as of" clock; `theme=light` uses the light theme. Add `demo=1` to preview with sample data.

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

Rewrite this README for your module (purpose/surface, routes/options/exports, data requirements, develop/test). See [the module guide](../../docs/module-guide.md) and [the data reference](../../docs/data-reference.md).
