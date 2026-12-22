import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { collectRequiredStandardItems, resolveStandardItems, allStandardItemNames } from '@patrons-box/core';
import { readManifest } from '@patrons-box/server/modules';

function writeModule(dir, manifest) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'module.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    writeFileSync(path.join(dir, 'source.html'), '<!doctype html><title>t</title>\n');
}

test('module.schema.json and readManifest accept data.use ["*"]', (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-wildcard-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const dir = path.join(root, 'star-mod');
    writeModule(dir, {
        id: 'star-mod',
        name: 'Star Mod',
        version: '1.0.0',
        api: '^1.0.0', author: 'test-author', github: 'https://github.com/test-author/modules',
        description: 'Uses every standard stream',
        kind: 'sources',
        data: { use: ['*'], inputs: ['cdn', 'replay'] },
        sources: [{ id: 'main', title: 'Main', page: 'source.html', size: [800, 600] }],
    });
    const { manifest } = readManifest(dir);
    assert.deepEqual(manifest.data.use, ['*']);
    assert.deepEqual(collectRequiredStandardItems([{ manifest }]), allStandardItemNames());
});

test('readManifest still rejects unknown standard names', (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-wildcard-bad-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const dir = path.join(root, 'bad-mod');
    writeModule(dir, {
        id: 'bad-mod',
        name: 'Bad Mod',
        version: '1.0.0',
        api: '^1.0.0', author: 'test-author', github: 'https://github.com/test-author/modules',
        description: 'Unknown item',
        kind: 'sources',
        data: { use: ['not_a_real_stream'], inputs: ['cdn', 'replay'] },
        sources: [{ id: 'main', title: 'Main', page: 'source.html', size: [800, 600] }],
    });
    assert.throws(() => readManifest(dir), /unknown or restricted data item/);
});

test('resolveStandardItems matches loader-exported helper', () => {
    assert.deepEqual(resolveStandardItems(['positions']), ['match', 'players', 'positions']);
});
