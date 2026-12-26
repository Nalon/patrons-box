import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadModules } from '@patrons-box/server/modules';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(import.meta.url);

test('server package does not export or re-export soul-tracker bag-stats', () => {
    const pkg = JSON.parse(readFileSync(path.join(root, 'packages/server/package.json'), 'utf8'));
    assert.equal(pkg.exports['./bag-stats'], undefined);
    assert.throws(() => require.resolve('@patrons-box/server/bag-stats'), /not defined by "exports"|Cannot find module/);
});

test('core no longer exports soul-tracker-specific path helpers', async () => {
    const core = await import('@patrons-box/core');
    assert.equal(core.soulTrackerFile, undefined);
    assert.equal(core.soulTrackerDir, undefined);
    assert.equal(core.SOUL_TRACKER_FILES, undefined);
    assert.equal(typeof core.eventLogFile, 'function');
    assert.equal(typeof core.moduleFile, 'function');
    assert.equal(typeof core.moduleDir, 'function');
});

test('discovered modules are enabled by default without a lock allowlist', async () => {
    const folders = new Set((await import('node:fs')).readdirSync(path.join(root, 'modules'), { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name));
    assert.equal(folders.has('soul-tracker'), true);
    assert.equal(folders.has('parry-tracker'), true);
    const loader = readFileSync(path.join(root, 'packages/server/src/modules/loader.js'), 'utf8');
    assert.doesNotMatch(loader, /bundledModules/);
    assert.match(loader, /saved \? saved\.enabled === true && !saved\.removed : true/);

    const work = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-default-enable-'));
    const dir = path.join(work, 'modules');
    mkdirSync(dir);
    try {
        const base = {
            name: 'Fixture', version: '1.0.0', api: '^1.0.0', author: 'test-author', github: 'https://github.com/test-author/modules', description: 'A module made for this test', kind: 'sources',
            data: { use: ['kills'], inputs: ['replay', 'cdn'] },
            sources: [{ id: 'feed', title: 'Feed', page: 'feed.html', size: [480, 320] }],
        };
        for (const id of ['alpha', 'beta']) {
            const folder = path.join(dir, id);
            mkdirSync(folder);
            writeFileSync(path.join(folder, 'feed.html'), '<!doctype html><title>Fixture</title>');
            writeFileSync(path.join(folder, 'module.json'), JSON.stringify({ ...base, id }));
        }
        writeFileSync(path.join(work, 'modules.lock.json'), JSON.stringify({
            version: 1, modules: { beta: { enabled: false, version: '1.0.0', checksum: 'x', imported: false, commsApproved: false } },
        }));
        const registry = await loadModules(dir);
        assert.equal(registry.modules.has('alpha'), true);
        assert.equal(registry.modules.has('beta'), false);
    } finally {
        rmSync(work, { recursive: true, force: true });
    }
});

test('request-reference does not import from research/', () => {
    const source = readFileSync(path.join(root, 'packages/server/src/modules/request-reference.js'), 'utf8');
    assert.doesNotMatch(source, /research\//);
    assert.match(source, /observed_extract_sizes\.json/);
    assert.equal(require('node:fs').existsSync(path.join(root, 'packages/server/src/modules/observed_extract_sizes.json')), true);
});
