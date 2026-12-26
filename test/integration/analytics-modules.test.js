import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createModule } from '@patrons-box/server/authoring';
import { checkModule } from '@patrons-box/server/check';
import { inferredPurpose, loadModules, modulePurpose, readManifest } from '@patrons-box/server/modules';
import { ModuleManager } from '@patrons-box/server/module-manager';

function scratch(t) {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-analytics-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

function writeModule(root, id, manifest, files = {}) {
    const folder = path.join(root, id);
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, 'module.json'), JSON.stringify(manifest, null, 2));
    for (const [name, contents] of Object.entries(files)) {
        const file = path.join(folder, name);
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, contents);
    }
    return folder;
}

const base = {
    name: 'Fixture', version: '1.0.0', api: '^1.0.0', author: 'test-author', github: 'https://github.com/test-author/modules', description: 'A module made for this test', kind: 'sources',
    data: { use: [], inputs: ['replay', 'cdn'] },
};

test('rejects modules with neither sources nor inspection pages', async (t) => {
    const root = scratch(t);
    writeModule(root, 'empty-mod', {
        ...base, id: 'empty-mod', sources: [],
    }, { 'feed.html': '<!doctype html><title>x</title>' });
    const registry = await loadModules(root);
    assert.equal(registry.modules.has('empty-mod'), false);
    assert.match(registry.errors.find(({ id }) => id === 'empty-mod')?.error ?? '', /at least one browser source or one inspection page/);
});

test('infers and validates purpose for broadcast, analytics and both', async (t) => {
    const root = scratch(t);
    writeModule(root, 'broadcast-only', {
        ...base, id: 'broadcast-only',
        sources: [{ id: 'feed', title: 'Feed', page: 'feed.html', size: [480, 320] }],
    }, { 'feed.html': '<!doctype html><title>Feed</title>' });
    writeModule(root, 'analytics-only', {
        ...base, id: 'analytics-only', kind: 'logic', purpose: 'analytics', permissions: ['logic'], server: 'server.js',
        sources: [],
        inspection: { title: 'Summary', page: 'control/inspect.html' },
    }, {
        'server.js': 'export default () => {};\n',
        'control/inspect.html': '<!doctype html><title>Summary</title>',
    });
    writeModule(root, 'hybrid', {
        ...base, id: 'hybrid', purpose: 'both',
        sources: [{ id: 'feed', title: 'Feed', page: 'feed.html', size: [480, 320] }],
        inspection: { title: 'Summary', page: 'control/inspect.html' },
    }, {
        'feed.html': '<!doctype html><title>Feed</title>',
        'control/inspect.html': '<!doctype html><title>Summary</title>',
    });
    writeModule(root, 'purpose-mismatch', {
        ...base, id: 'purpose-mismatch', purpose: 'analytics',
        sources: [{ id: 'feed', title: 'Feed', page: 'feed.html', size: [480, 320] }],
    }, { 'feed.html': '<!doctype html><title>Feed</title>' });

    const registry = await loadModules(root);
    assert.deepEqual([...registry.modules.keys()].sort(), ['analytics-only', 'broadcast-only', 'hybrid']);
    assert.equal(modulePurpose(registry.modules.get('broadcast-only').manifest), 'broadcast');
    assert.equal(modulePurpose(registry.modules.get('analytics-only').manifest), 'analytics');
    assert.equal(modulePurpose(registry.modules.get('hybrid').manifest), 'both');
    assert.equal(inferredPurpose(registry.modules.get('broadcast-only').manifest), 'broadcast');
    assert.match(registry.errors.find(({ id }) => id === 'purpose-mismatch')?.error ?? '', /purpose "analytics" does not match/);

    const analytics = registry.modules.get('analytics-only');
    assert.equal(analytics.manifest.sources.length, 0);
    assert.ok(analytics.pages.has('inspect'));
    assert.ok(analytics.pages.has('control') === false || analytics.pages.get('inspect').inspection);
    assert.equal(analytics.pages.get('inspect').inspection, true);
    assert.equal(typeof analytics.setup, 'function');
});

test('analytics-only modules load with logic, exports, settings and stay out of source lists', async (t) => {
    const root = scratch(t);
    writeModule(root, 'review-board', {
        id: 'review-board', name: 'Review board', version: '1.0.0', api: '^1.0.0', author: 'test-author', github: 'https://github.com/test-author/modules', description: 'A module made for this test',
        kind: 'logic', purpose: 'analytics', permissions: ['logic'], server: 'server.js',
        data: { use: [], inputs: ['replay', 'cdn'] },
        sources: [],
        settings: [{ key: 'minimum', label: 'Minimum', type: 'number', default: 100 }],
        exports: [{ id: 'csv', title: 'CSV', extension: 'csv' }],
        inspection: { title: 'Board', page: 'control/inspect.html' },
        control: 'control/panel.html',
    }, {
        'server.js': 'export default (mod) => { mod.export("csv", () => "a,b\\n"); };\n',
        'control/inspect.html': '<!doctype html><title>Board</title>',
        'control/panel.html': '<!doctype html><title>Panel</title>',
    });
    const registry = await loadModules(root);
    const manager = new ModuleManager({ root, registry });
    const [row] = manager.rows();
    assert.equal(row.purpose, 'analytics');
    assert.deepEqual(row.sources, []);
    assert.equal(row.control, true);
    assert.equal(row.enabled, true);

    const module = registry.modules.get('review-board');
    assert.equal(modulePurpose(module.manifest), 'analytics');
    assert.equal(module.manifest.settings[0].key, 'minimum');
    assert.equal(module.manifest.exports[0].id, 'csv');
    assert.ok(module.pages.has('inspect'));
    assert.ok(module.pages.has('control'));
    assert.equal([...module.pages.values()].some((page) => !page.control && !page.inspection), false);

    const candidate = path.join(root, 'candidate');
    writeModule(candidate, 'review-board', {
        id: 'review-board', name: 'Review board', version: '1.0.1', api: '^1.0.0', author: 'test-author', github: 'https://github.com/test-author/modules', description: 'A module made for this test',
        kind: 'logic', purpose: 'analytics', permissions: ['logic'], server: 'server.js',
        data: { use: [], inputs: ['replay', 'cdn'] },
        sources: [],
        inspection: { title: 'Board', page: 'control/inspect.html' },
    }, {
        'server.js': 'export default () => {};\n',
        'control/inspect.html': '<!doctype html><title>Board</title>',
    });
    // Install into a separate empty modules root so review treats it as an import candidate.
    const importRoot = path.join(root, 'import-root');
    mkdirSync(importRoot, { recursive: true });
    const importRegistry = await loadModules(importRoot);
    const importer = new ModuleManager({
        root: importRoot,
        registry: importRegistry,
        reload: async () => Object.assign(importRegistry, await loadModules(importRoot, importRegistry)),
    });
    const review = await importer.inspect(path.join(candidate, 'review-board'));
    t.after(() => importer.discard(review.token));
    assert.equal(review.purpose, 'analytics');
    assert.deepEqual(review.sources, []);
    await importer.install({ token: review.token, checksum: review.checksum });
    assert.equal(importRegistry.modules.get('review-board').manifest.sources.length, 0);
    assert.ok(importRegistry.modules.get('review-board').pages.get('inspect').inspection);
});

test('--kind analytics scaffolds a module that checks and loads', async (t) => {
    const root = scratch(t);
    const created = createModule({ author: 'test-author', github: 'https://github.com/test-author/modules', id: 'kill-ledger', kind: 'analytics', name: 'Kill ledger', root });
    assert.equal(created.kind, 'analytics');
    assert.match(created.prompt, /analytics-only/);
    const manifest = JSON.parse(readFileSync(path.join(created.dir, 'module.json'), 'utf8'));
    assert.equal(manifest.purpose, 'analytics');
    assert.deepEqual(manifest.sources, []);
    assert.equal(manifest.kind, 'logic');
    assert.ok(manifest.inspection);
    assert.equal(modulePurpose(manifest), 'analytics');
    const check = await checkModule(created.dir);
    assert.deepEqual(check.errors, [], check.errors.join('\n'));
    const registry = await loadModules(root);
    assert.deepEqual(registry.errors, []);
    assert.equal(registry.modules.get('kill-ledger').pages.get('inspect').inspection, true);
    assert.equal(registry.modules.get('kill-ledger').manifest.sources.length, 0);
});

test('readManifest surfaces a clear empty-module error', (t) => {
    const root = scratch(t);
    const folder = writeModule(root, 'blank', {
        ...base, id: 'blank', sources: [],
    });
    assert.throws(() => readManifest(folder), /at least one browser source or one inspection page/);
});
