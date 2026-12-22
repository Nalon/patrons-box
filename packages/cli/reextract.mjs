#!/usr/bin/env node
// Rebuild standard extracts for stored matches from retained recordings.
// Delegates staging, atomic swap, and meta preservation to core reextractMatch.
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
    defaultDataDir, matchFolders, reextractMatch, resolveStandardItems,
} from '@patrons-box/core';

const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
        data: { type: 'string' },
        force: { type: 'boolean', default: true },
        use: { type: 'string' },
        all: { type: 'boolean', default: false },
        worker: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
    },
});

if (values.help) {
    console.log(`Usage: npm run reextract -- [--data <dir>] [--use a,b,c|--all] [--worker] [<folder>...]

Re-extract standard streams for stored matches from retained recordings.
Previous extract/ is replaced atomically; meta.json provenance and operator
annotations (tags, series, opponent, notes) are preserved.`);
    process.exit(0);
}

const data = path.resolve(values.data ?? defaultDataDir);
if (!existsSync(data)) throw new Error(`Data directory not found: ${data}`);

const matches = matchFolders(data).filter((dir) => !positionals.length || positionals.includes(path.basename(dir)));
if (positionals.some((name) => !matches.some((dir) => path.basename(dir) === name))) {
    throw new Error('Unknown match folder');
}

let items;
if (values.use && values.all) throw new Error('Pass only one of --all or --use');
if (values.use) items = resolveStandardItems(values.use.split(/[,\s]+/).filter(Boolean));
else if (values.all) items = resolveStandardItems(['*']);
else items = resolveStandardItems(['*']);

const backupRoot = path.join(data, '_reextract-backup');
mkdirSync(backupRoot, { recursive: true });
const backup = mkdtempSync(path.join(backupRoot, 'run-'));

try {
    for (const match of matches) {
        const name = path.basename(match);
        try {
            const result = await reextractMatch(data, match, {
                items,
                force: values.force !== false,
                useWorker: values.worker,
            });
            if (result.skipped) {
                console.log(`${name}: skipped (${result.reason})`);
                continue;
            }
            const index = result.index;
            const bytes = Object.values(index.items ?? {}).reduce((sum, item) => sum + (item.bytes ?? 0), 0);
            const kills = index.items?.kills?.records ?? 0;
            const damage = index.items?.damage?.records ?? 0;
            console.log(`${name}: ${index.input ?? 'recording'}, ${kills} kills, ${damage} damage, ${bytes} extract bytes`);
        } catch (error) {
            process.exitCode = 1;
            console.error(`${name}: ${error.message}`);
        }
    }
} finally {
    // Core staging cleans itself; keep the backup marker directory for operators.
    if (!existsSync(backup)) rmSync(backup, { recursive: true, force: true });
    console.log(`Re-extract backup marker at ${backup}`);
}
