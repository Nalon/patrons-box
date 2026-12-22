import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
    allStandardItemNames, collectRequiredStandardItems, findMissingStandardItems,
    getExtractedStandardItems, resolveStandardItems, REQUIRED_SUMMARY_ITEMS,
} from '@patrons-box/core';

test('resolveStandardItems expands * to every standard stream', () => {
    assert.deepEqual(resolveStandardItems(['*']), allStandardItemNames());
});

test('resolveStandardItems keeps only declared streams plus summary/roster', () => {
    assert.deepEqual(resolveStandardItems(['kills', 'damage']), ['match', 'players', 'kills', 'damage']);
    assert.deepEqual(REQUIRED_SUMMARY_ITEMS, ['match', 'players']);
});

test('resolveStandardItems ignores request aliases and module events', () => {
    assert.deepEqual(
        resolveStandardItems(['kills', 'my-mod.big_purchase', 'custom_alias']),
        ['match', 'players', 'kills'],
    );
});

test('collectRequiredStandardItems unions modules and honors *', () => {
    assert.deepEqual(
        collectRequiredStandardItems([
            { manifest: { data: { use: ['kills'] } } },
            { data: { use: ['damage', 'items'] } },
        ]),
        ['match', 'players', 'kills', 'damage', 'items'],
    );
    assert.deepEqual(
        collectRequiredStandardItems([{ use: ['kills'] }, { use: ['*'] }]),
        allStandardItemNames(),
    );
});

test('getExtractedStandardItems and findMissingStandardItems read index.json', (t) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-selection-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(path.join(dir, 'extract'), { recursive: true });

    writeFileSync(path.join(dir, 'extract', 'index.json'), `${JSON.stringify({
        version: 1,
        status: 'complete',
        standardItems: ['match', 'players', 'kills'],
        items: {
            match: { file: 'standard/match.jsonl.zst', records: 1 },
            players: { file: 'standard/players.jsonl.zst', records: 2 },
            kills: { file: 'standard/kills.jsonl.zst', records: 3 },
        },
        requests: [],
    })}\n`);

    assert.deepEqual(getExtractedStandardItems(dir), ['match', 'players', 'kills']);
    assert.deepEqual(findMissingStandardItems(dir, ['kills', 'damage']), ['damage']);
    assert.deepEqual(findMissingStandardItems(dir, ['*']).sort(), allStandardItemNames().filter((name) => !['match', 'players', 'kills'].includes(name)).sort());
});

test('getExtractedStandardItems falls back to items keys for legacy extracts', (t) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-selection-legacy-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(path.join(dir, 'extract'), { recursive: true });
    writeFileSync(path.join(dir, 'extract', 'index.json'), `${JSON.stringify({
        version: 1,
        status: 'complete',
        items: { match: {}, players: {}, currency: {} },
        requests: [],
    })}\n`);
    assert.deepEqual(getExtractedStandardItems(dir), ['match', 'players', 'currency']);
});
