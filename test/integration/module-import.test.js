import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadModules } from '@patrons-box/server/modules';
import { ModuleManager } from '@patrons-box/server/module-manager';

test('a reviewed folder and its ZIP have the same checksum and can be installed and removed', async (t) => {
    const work = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-package-test-'));
    t.after(() => rmSync(work, { recursive: true, force: true }));
    const source = path.resolve('test/fixtures/modules/input-lab');
    const makerRoot = path.join(work, 'maker', 'modules');
    mkdirSync(makerRoot, { recursive: true });
    cpSync(source, path.join(makerRoot, 'input-lab'), { recursive: true });
    const maker = new ModuleManager({ root: makerRoot, registry: await loadModules(makerRoot) });
    const zip = await maker.pack('input-lab', path.join(work, 'input-lab.zip'));
    const root = path.join(work, 'fresh', 'modules');
    const registry = await loadModules(root);
    const manager = new ModuleManager({ root, registry, reload: async () => Object.assign(registry, await loadModules(root, registry)) });
    const folder = await manager.inspect(source);
    const review = await manager.inspect(zip.target);
    assert.equal(folder.checksum, review.checksum);
    const { version, author, github, description } = JSON.parse(readFileSync(path.join(source, 'module.json'), 'utf8'));
    assert.deepEqual({ version: review.version, author: review.author, github: review.github, description: review.description }, { version, author, github, description });
    assert.equal(zip.checksum, review.checksum);
    assert.equal(review.requests.length, 2);
    assert.equal(registry.modules.has('input-lab'), false);
    await assert.rejects(manager.install({ token: review.token, checksum: 'unconfirmed' }), /confirm its checksum/);
    manager.discard(folder.token);
    await manager.install({ token: review.token, checksum: review.checksum });
    assert.equal(registry.modules.has('input-lab'), true);
    const lock = () => JSON.parse(readFileSync(path.join(work, 'fresh', 'modules.lock.json'))).modules['input-lab'];
    assert.equal(lock().checksum, review.checksum);
    assert.equal(lock().enabled, true);
    assert.equal(registry.modules.get('input-lab').pages.get('monitor').source.id, 'monitor');
    await manager.toggle('input-lab', 'disable');
    assert.equal(lock().enabled, false);
    assert.equal(registry.modules.has('input-lab'), false);
    await manager.toggle('input-lab', 'enable');
    assert.equal(registry.modules.has('input-lab'), true);
    await manager.toggle('input-lab', 'remove');
    assert.equal(registry.modules.has('input-lab'), false);
    assert.equal(lock().removed, true);
    assert.equal(existsSync(path.join(root, 'input-lab')), false);
    assert.ok(existsSync(path.join(root, '.retired', lock().retired, 'module.json')));

    await maker.toggle('input-lab', 'remove');
    const bundledLock = () => JSON.parse(readFileSync(path.join(work, 'maker', 'modules.lock.json'))).modules['input-lab'];
    assert.equal(existsSync(path.join(makerRoot, 'input-lab')), false);
    assert.ok(existsSync(path.join(makerRoot, '.retired', bundledLock().retired, 'module.json')));
    await maker.toggle('input-lab', 'enable');
    assert.ok(existsSync(path.join(makerRoot, 'input-lab', 'module.json')));
    assert.equal(bundledLock().retired, undefined);
});

test('Logic imports run after enablement and updates load the reviewed dependencies', async (t) => {
    const work = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-logic-package-'));
    t.after(() => rmSync(work, { recursive: true, force: true }));
    const root = path.join(work, 'modules');
    const source = path.join(work, 'candidate');
    mkdirSync(source);
    const registry = await loadModules(root);
    const manager = new ModuleManager({ root, registry, reload: async () => Object.assign(registry, await loadModules(root, registry)) });
    const manifest = {
        id: 'rating', name: 'Rating', version: '1.0.0', api: '^1.0.0', author: 'test-author', github: 'https://github.com/test-author/modules', description: 'A module made for this test', kind: 'logic', permissions: ['logic'],
        purpose: 'analytics',
        data: { use: [], inputs: ['replay', 'cdn'] }, sources: [],
        inspection: { title: 'Rating', page: 'control/inspect.html' },
        server: 'logic.mjs',
    };
    mkdirSync(path.join(source, 'control'));
    writeFileSync(path.join(source, 'control', 'inspect.html'), '<!doctype html><title>Rating</title>');
    writeFileSync(path.join(source, 'logic.mjs'), "export { default } from './dep.mjs';\n");
    writeFileSync(path.join(source, 'dep.mjs'), 'export default () => 1;\n');
    writeFileSync(path.join(source, 'module.json'), JSON.stringify(manifest));
    const first = await manager.inspect(source);
    assert.match(first.warnings.join(' '), /runs code on this computer/);
    assert.equal(registry.modules.has('rating'), false);
    await manager.install(first);
    assert.equal(registry.modules.has('rating'), true);
    assert.equal(registry.modules.get('rating').setup(), 1);
    manifest.version = '1.1.0';
    writeFileSync(path.join(source, 'dep.mjs'), 'export default () => 2;\n');
    writeFileSync(path.join(source, 'module.json'), JSON.stringify(manifest));
    const next = await manager.inspect(source);
    assert.equal(next.update, true);
    assert.equal(registry.modules.get('rating').setup(), 1);
    await manager.install(next);
    assert.equal(registry.modules.get('rating').setup(), 2);
    assert.equal(registry.modules.get('rating').manifest.version, '1.1.0');
});
