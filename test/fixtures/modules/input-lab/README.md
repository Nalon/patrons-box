# Input Lab

**Surface:** broadcast. Test fixture module that requests player inputs and hero aim for import / packaging checks.

## Browser sources

| Source | Address | Size |
|---|---|---|
| Input monitor | `/m/input-lab/monitor` | 420 × 140 |

Option: `clock=0` hides the shared "Stats as of" clock.

## Data

| Field | Value |
|---|---|
| `data.use` | `match`, `inputs`, `aim` |
| `data.request` | `inputs` (`player_inputs` group), `aim` (`CCitadelPlayerPawn.m_angEyeAngles` at 8/s) |
| `data.inputs` | `cdn`, `replay` |

## Develop

This folder is a test fixture under `test/fixtures/modules/input-lab/`. Copy it into a scratch `modules/` directory (or pack it from there) when verifying reviewed imports.
