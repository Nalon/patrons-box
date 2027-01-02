// Link-free @patrons-box/sdk resolution for Logic (registerHooks + exports map).
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import {
    logicSdkPackageRoot,
    registerLogicSdkResolve,
    resolveLogicSdkPath,
} from '../../packages/server/src/modules/logic-sdk-resolve.js';
import { loadModules } from '../../packages/server/src/modules/loader.js';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

test('resolveLogicSdkPath maps package exports to files under packages/sdk', () => {
    const root = logicSdkPackageRoot();
    assert.equal(path.basename(root), 'sdk');
    assert.ok(existsSync(path.join(root, 'package.json')));
    assert.equal(resolveLogicSdkPath('@patrons-box/sdk/steam-id.js'), path.join(root, 'steam-id.js'));
    assert.equal(resolveLogicSdkPath('@patrons-box/sdk/bag-stats.js'), path.join(root, 'bag-stats.js'));
    assert.equal(resolveLogicSdkPath('@patrons-box/sdk/parry-detect.js'), path.join(root, 'parry-detect.js'));
    assert.equal(resolveLogicSdkPath('@patrons-box/sdk'), path.join(root, 'module.js'));
    assert.equal(resolveLogicSdkPath('@patrons-box/sdk/missing.js'), null);
    assert.equal(resolveLogicSdkPath('lodash'), null);
});

test('registerLogicSdkResolve is idempotent and does not write modules/node_modules', () => {
    const link = path.join(repoRoot, 'modules', 'node_modules', '@patrons-box', 'sdk');
    const before = existsSync(link);
    registerLogicSdkResolve();
    registerLogicSdkResolve();
    assert.equal(existsSync(link), before, 'hook registration must not create a symlink');
});

test('Logic from a temp modules root imports @patrons-box/sdk without a local node_modules link', async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-logic-sdk-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const dir = path.join(root, 'sdk-probe');
    mkdirSync(path.join(dir, 'server'), { recursive: true });
    mkdirSync(path.join(dir, 'control'), { recursive: true });
    writeFileSync(path.join(dir, 'control', 'inspection.html'), '<!doctype html><title>Probe</title>');
    writeFileSync(path.join(dir, 'module.json'), JSON.stringify({
        id: 'sdk-probe',
        name: 'SDK probe',
        version: '0.1.0',
        api: '^1.0.0',
        author: 'test-author',
        github: 'https://github.com/test-author/modules',
        description: 'A module made for this test of SDK resolve without symlinks',
        kind: 'logic',
        purpose: 'analytics',
        permissions: ['logic'],
        server: 'server/index.js',
        data: { use: ['match'], inputs: ['replay', 'cdn'] },
        sources: [],
        inspection: { title: 'Probe', page: 'control/inspection.html' },
    }));
    writeFileSync(path.join(dir, 'server', 'index.js'), `
import { parseAccountId } from '@patrons-box/sdk/steam-id.js';
export default function setup(mod) {
    mod.setState({ account: parseAccountId('76561198046075598') });
}
`);
    assert.equal(existsSync(path.join(root, 'node_modules')), false);
    const registry = await loadModules(root);
    assert.deepEqual(registry.errors, []);
    assert.ok(registry.modules.has('sdk-probe'));
    const setup = registry.modules.get('sdk-probe').setup;
    let state;
    setup({
        on() {},
        emit() {},
        setState: (value) => { state = typeof value === 'function' ? value() : value; },
        reset() {},
        export() {},
        command() {},
        extractedStreams() {},
    });
    assert.deepEqual(state, { account: '85809870' });
    assert.equal(existsSync(path.join(root, 'node_modules')), false);
});

test('worker thread that loads Logic via the loader resolves @patrons-box/sdk', async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-logic-worker-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const dir = path.join(root, 'worker-probe');
    mkdirSync(path.join(dir, 'server'), { recursive: true });
    mkdirSync(path.join(dir, 'control'), { recursive: true });
    writeFileSync(path.join(dir, 'control', 'inspection.html'), '<!doctype html><title>W</title>');
    writeFileSync(path.join(dir, 'module.json'), JSON.stringify({
        id: 'worker-probe',
        name: 'Worker probe',
        version: '0.1.0',
        api: '^1.0.0',
        author: 'test-author',
        github: 'https://github.com/test-author/modules',
        description: 'A module made for this test of worker-thread SDK resolve',
        kind: 'logic',
        purpose: 'analytics',
        permissions: ['logic'],
        server: 'server/index.js',
        data: { use: ['match'], inputs: ['replay', 'cdn'] },
        sources: [],
        inspection: { title: 'W', page: 'control/inspection.html' },
    }));
    writeFileSync(path.join(dir, 'server', 'index.js'), `
import { parseAccountId } from '@patrons-box/sdk/steam-id.js';
export default function setup(mod) {
    mod.setState({ account: parseAccountId('85809870') });
}
`);
    const workerFile = path.join(root, 'worker.mjs');
    writeFileSync(workerFile, `
import { parentPort, workerData } from 'node:worker_threads';
import { loadModules } from ${JSON.stringify(pathToFileURL(path.join(repoRoot, 'packages/server/src/modules/loader.js')).href)};
const registry = await loadModules(workerData.root);
const setup = registry.modules.get('worker-probe')?.setup;
let state = null;
setup?.({
    on() {}, emit() {}, setState: (v) => { state = typeof v === 'function' ? v() : v; },
    reset() {}, export() {}, command() {}, extractedStreams() {},
});
parentPort.postMessage({
    ok: registry.errors.length === 0 && state?.account === '85809870',
    errors: registry.errors,
    state,
    linked: false,
});
`);
    const result = await new Promise((resolve, reject) => {
        const worker = new Worker(pathToFileURL(workerFile), { workerData: { root } });
        worker.on('message', resolve);
        worker.on('error', reject);
    });
    assert.equal(result.ok, true, JSON.stringify(result));
});

test('SDK export map resolves real files usable as ESM/CJS targets on any platform', () => {
    // Behavior check for Windows: resolution is export-map + absolute path, never a symlink.
    const file = resolveLogicSdkPath('@patrons-box/sdk/parry-detect.js');
    assert.ok(file && existsSync(file));
    assert.equal(path.basename(file), 'parry-detect.js');
    assert.match(file, /parry-detect\.js$/);
    const { isSuccessfulParry } = createRequire(path.join(logicSdkPackageRoot(), 'package.json'))('./parry-detect.js');
    assert.equal(typeof isSuccessfulParry, 'function');
});
