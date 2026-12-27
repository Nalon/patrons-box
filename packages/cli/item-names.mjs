// Builds the item and ability name table used by the `items`, `abilities_used` and `damage` extracts, and by `ui.itemName`
// in the browser SDK.
//
//   npm run data:items                      download deadlock-api's public item list (no personal details are sent)
//   npm run data:items -- --file items.json use a list downloaded earlier
//
// Rerun after a game patch. Each row's ID is checked against the game's hash of its internal name.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { stringToken } from '@patrons-box/core/string-token';
import { writeItemLookup, writeNameTable } from './lib/sdk-names.mjs';

const SOURCE = 'https://api.deadlock-api.com/v1/assets/items';
const target = path.resolve(import.meta.dirname, '../core/src/extract/item-names.json');
const { values } = parseArgs({ options: { file: { type: 'string' } } });

async function download() {
    const response = await fetch(SOURCE, { headers: { 'user-agent': 'patrons-box-item-table' }, signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`Item list download failed with HTTP ${response.status}`);
    return response.json();
}

const list = values.file ? JSON.parse(readFileSync(values.file, 'utf8')) : await download();
if (!Array.isArray(list) || list.length < 100) throw new Error('Unexpected item list format');

const rows = [];
let mismatched = 0;
for (const entry of list) {
    if (!Number.isInteger(entry.id) || typeof entry.class_name !== 'string' || !['upgrade', 'ability', 'weapon'].includes(entry.type)) continue;
    if (stringToken(entry.class_name) !== entry.id) { mismatched++; continue; }
    const name = typeof entry.name === 'string' && entry.name !== entry.class_name ? entry.name : null;
    const heroes = Array.isArray(entry.heroes) ? entry.heroes : [];
    // Broker Christmas / seasonal holiday items ship under assets …/seasonal/christmas/….
    // They keep weapon|vitality|spirit slots and normal tiers — do not infer holiday from slot alone.
    const holiday = entry.type === 'upgrade' && /\/seasonal\/christmas\//i.test(
        `${entry.image || ''} ${entry.image_webp || ''} ${entry.shop_image || ''} ${entry.shop_image_webp || ''}`,
    );
    rows.push({
        id: entry.id, type: entry.type, className: entry.class_name, name,
        ...(entry.type === 'upgrade' ? {
            slot: entry.item_slot_type ?? null, tier: entry.item_tier ?? null, cost: entry.cost ?? null,
            active: entry.is_active_item === true, shop: entry.shopable === true, holiday,
        } : {}),
        ...(entry.type === 'ability' ? { kind: entry.ability_type ?? null, ...(heroes.length === 1 ? { hero: heroes[0] } : {}) } : {}),
    });
}
rows.sort((a, b) => a.id - b.id);
const table = { source: SOURCE, built: new Date().toISOString().slice(0, 10), count: rows.length, items: rows };
writeFileSync(target, `${JSON.stringify(table, null, 0).replace(/\},\{/g, '},\n{')}\n`);
console.log(`Wrote ${rows.length} names to ${path.relative(process.cwd(), target)}${mismatched ? ` (${mismatched} rows skipped: ID did not match the name hash)` : ''}`);
console.log(`Wrote ${path.relative(process.cwd(), writeNameTable())}`);
console.log(`Wrote ${path.relative(process.cwd(), writeItemLookup())}`);
