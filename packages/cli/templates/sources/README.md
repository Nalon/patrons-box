# __MODULE_NAME__

**Surface:** broadcast (OBS browser source). A Patron's Box Sources module. Its browser source shows every hero's net worth and K/D/A, and the latest kill.

## Browser sources

| Source | Address | Size |
|---|---|---|
| __MODULE_NAME__ | `http://127.0.0.1:8787/m/__MODULE_ID__/main` | 480 × 520 |

Options: `clock=0` hides the required "Stats as of" clock; `team=2` or `team=3` shows one team; `theme=light` uses the light theme. Add `demo=1` to preview with sample data.

## Data

| Field | Value |
|---|---|
| `data.use` | `match`, `players`, `kills` |
| `data.request` | _(none)_ |
| `data.inputs` | `cdn`, `replay` |

## Develop

```sh
npm run module -- dev __MODULE_ID__     # reloads on every save, against a stored match
npm run module -- test __MODULE_ID__    # checks, runs on your newest stored replay and live recording, screenshots
npm run module -- pack __MODULE_ID__    # validates and makes __MODULE_ID__-<version>.zip
```

Rewrite this README for your graphic (purpose/surface, routes/options/exports, data requirements, develop/test). See [the module guide](../../docs/module-guide.md) and [the data reference](../../docs/data-reference.md).
