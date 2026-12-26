// Builds the hero name table behind `ui.heroName` in the browser SDK.
//
//   npm run data:heroes                       download deadlock-api's public hero list (no personal details are sent)
//   npm run data:heroes -- --file heroes.json use a list downloaded earlier
//
// Rerun when the game adds or renames a hero. Heroes in development are kept, so a test build still shows names.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { writeNameTable } from './lib/sdk-names.mjs';

const SOURCE = 'https://api.deadlock-api.com/v1/assets/heroes';
const target = path.resolve(import.meta.dirname, '../core/src/extract/hero-names.json');
const { values } = parseArgs({ options: { file: { type: 'string' } } });

async function download() {
    const response = await fetch(SOURCE, { headers: { 'user-agent': 'patrons-box-hero-table' }, signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`Hero list download failed with HTTP ${response.status}`);
    return response.json();
}

const list = values.file ? JSON.parse(readFileSync(values.file, 'utf8')) : await download();
if (!Array.isArray(list) || list.length < 20) throw new Error('Unexpected hero list format');

const heroes = list
    .filter((entry) => Number.isInteger(entry.id) && entry.id > 0 && /^hero_[a-z0-9_]+$/.test(entry.class_name))
    .map((entry) => ({ id: entry.id, className: entry.class_name, name: typeof entry.name === 'string' && entry.name !== entry.class_name ? entry.name : null }))
    .sort((a, b) => a.id - b.id);
const table = { source: SOURCE, built: new Date().toISOString().slice(0, 10), count: heroes.length, heroes };
writeFileSync(target, `${JSON.stringify(table).replace(/\},\{/g, '},\n{')}\n`);
console.log(`Wrote ${heroes.length} names to ${path.relative(process.cwd(), target)}`);
console.log(`Wrote ${path.relative(process.cwd(), writeNameTable())}`);
