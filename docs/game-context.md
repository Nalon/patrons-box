# Game context

Use these sources when a module or doc depends on how Deadlock plays: hero kits, items, objectives, the map, timings or terminology. They are written for both people and coding agents.

| Source | Use it for | Where |
| --- | --- | --- |
| **Deadlock Wiki** | Heroes, abilities, items, souls, objectives, map areas, patch history | <https://deadlock.wiki/> |
| **Local game install** | Ground truth for the current build: `console.log`, recorded `.dem` files, game data and the minimap art | On the user's machine; see below |
| **Gameplay philosophies** | How high-level players read the game: what matters, and when | [gameplay-philosophies.md](gameplay-philosophies.md) |
| **Competitive glossary** | Shared competitive terms and Patron's Box analytical definitions | [competitive-glossary.md](competitive-glossary.md) |
| **Verified match data** | What the broadcast and replays actually contain | [data catalog](data-catalog.md), [data reference](data-reference.md) |

## Precedence

1. Observed match data (data catalog, data reference, `research/observations/`) decides what a module can compute.
2. The local install reflects the user's current build. Prefer it to the wiki when they disagree on numbers or names.
3. The wiki explains game rules and terms. It can lag behind patches, so note the patch or date when you rely on a number from it.
4. Gameplay philosophies guide what is worth showing and how producers and casters will read it. They are opinions, not data.

## Deadlock Wiki

Look things up on <https://deadlock.wiki/> rather than relying on memory, since heroes and items change often. Cite the page when a module's behavior depends on it, for example in the module README. When citing timings or numbers from the philosophies collection or glossary, treat the **Nov 30, 2026** standard-match patch as the documented baseline (wiki checked Dec 20, 2026 unless a newer note says otherwise).

## Local game install

The install path differs between machines. **Agents: ask the user for it** instead of guessing. The default Steam location is:

```
C:\Program Files (x86)\Steam\steamapps\common\Deadlock\
```

Useful places inside it:

- `game/citadel/`: `console.log` (with `-condebug` in the launch options) and `.dem` files while they record. See [broadcast stream notes](broadcast-stream.md).
- `game/citadel/addons/`: user HUD mods. Patron's Box needs no addon. Leave this folder alone.

Treat the install as read-only. Never write, move or delete files in it. Extracted schemas and reference material belong in `research/` (for example, `research/game-schema/`).

## Gameplay philosophies

[gameplay-philosophies.md](gameplay-philosophies.md) collects advice from high-level players. Read it when you decide what a graphic or tally should emphasize. Add new entries using the template in that file.

## Competitive glossary

[competitive-glossary.md](competitive-glossary.md) defines community/wiki competitive terms and Patron's Box **analytical concepts** for modules that review how players and teams perform. Keep product definitions labeled as Patron's Box's own; do not present them as wiki rules or coach quotes.

## Data limitations

Keep these in mind when a module turns match data into a claim. Say so on the page when one of them affects a number.

| Limitation | Effect |
| --- | --- |
| **SourceTV vs client demo** | CDN streams and Valve server replays carry the full match state. A `.dem` recorded on a player's own client only holds what that player could see ([data catalog](data-catalog.md)). |
| **Camps and Fog of War** | An NPC can be reported as removed when it only left the input's visibility, so a missing Haunt marker does not prove the camp was cleared ([dynamic-map README](../modules/dynamic-map/README.md)). |
| **Parry vs Unstoppable** | A successful parry can happen without the usual debuff window when the attacker is Unstoppable or similarly immune ([parry signals](../research/observations/parry-signals.md)). |
| **CDN late join** | Events from before the app connected are missing. Running totals on `players` stay usable. |
| **Team soul fields** | `m_nAmberGold` / `m_nSapphireGold` stay −1. Sum each player's `m_iGoldNetWorth` instead. |
| **Small samples** | Show the match count next to any multi-match rate or tendency. |
