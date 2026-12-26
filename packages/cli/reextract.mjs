#!/usr/bin/env node
// Rebuild standard extracts for stored matches from retained recordings.
// Copies each match's extract/ and meta.json first, then delegates staging, atomic swap, and meta preservation to core
// reextractMatch.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmdirSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
    defaultDataDir, findRecording, matchFolders, reextractMatch, resolveStandardItems,
} from '@patrons-box/core';
import { MatchBackup } from './lib/reextract-backup.mjs';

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
annotations (tags, series, opponent, notes) are preserved. The previous
extract/ and meta.json are copied to <data>/_reextract-backup/run-*/<folder>.`);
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
let saved = null; // MatchBackup of the match being re-extracted

function putBack() {
    const parts = saved?.restoreMissing() ?? [];
    if (parts.length) console.error(`${path.basename(saved.matchDir)}: restored ${parts.join(' and ')} from the backup`);
}

function reportBackup() {
    if (readdirSync(backup).length) console.log(`Previous extracts and meta.json are in ${backup}`);
    else rmdirSync(backup);
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(signal, () => {
        if (saved) console.error(`${path.basename(saved.matchDir)}: interrupted, its previous extract is kept`);
        try {
            putBack();
            saved?.removeStaging();
            reportBackup();
        } finally {
            process.exit(130);
        }
    });
}

try {
    for (const match of matches) {
        const name = path.basename(match);
        try {
            // Without a recording there is nothing to rebuild from, so nothing gets replaced.
            if (findRecording(match, data)) saved = new MatchBackup(match, backup);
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
            putBack();
        }
        saved = null;
    }
} finally {
    reportBackup();
}
