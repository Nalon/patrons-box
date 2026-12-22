import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { zstdDecompressSync } from 'node:zlib';
import { Engine, extractDir, StandardExtractor, StandardStore } from '@patrons-box/core';

test('a stopped rebuild preserves the previous decodable extract', async (t) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-store-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const store = new StandardStore(dir);
    const rows = Array.from({ length: 3500 }, (_, n) => ({ tick: n, sample: `row-${n}`.repeat(11) }));
    for (const row of rows) store.write('match', row);
    await store.finish('complete', {});
    const firstIndex = JSON.parse(readFileSync(path.join(extractDir(dir), 'index.json'), 'utf8'));
    assert.ok(Array.isArray(firstIndex.standardItems));
    assert.ok(firstIndex.standardItems.includes('match'));
    const second = new StandardStore(dir);
    second.write('match', { tick: 9001 });
    await second.finish('partial', {});
    const file = path.join(extractDir(dir), 'standard', 'match.jsonl.zst');
    const restored = zstdDecompressSync(readFileSync(file)).toString('utf8').trimEnd().split('\n').map((line) => JSON.parse(line));
    assert.deepEqual(restored, rows);
});

test('team communications never enter the standard stream', () => {
    const records = [];
    const extractor = new StandardExtractor(new Engine(), (item, event) => records.push({ item, event }));
    for (const name of ['ChatMsg', 'ChatWheel', 'TeamMsg', 'MapPing', 'AbilityPing', 'MapLine', 'QuickResponse']) {
        extractor.onMessage({ type: { code: `k_EUserMsg_${name}` }, data: { text: 'synthetic', playerSlot: 1 } });
    }
    assert.deepEqual(records, []);
});
