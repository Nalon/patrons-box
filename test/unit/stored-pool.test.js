import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { invalidateCaches, invalidationListeners } from '../../packages/server/src/modules/cache.js';
import { StoredPool } from '../../packages/server/src/modules/stored-pool.js';

const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-pool-'));
const modules = path.join(root, 'modules');
const previousRoot = process.env.PATRONS_BOX_MODULES_DIR;
process.env.PATRONS_BOX_MODULES_DIR = modules; // the workers read their modules from here
after(() => {
    if (previousRoot === undefined) delete process.env.PATRONS_BOX_MODULES_DIR;
    else process.env.PATRONS_BOX_MODULES_DIR = previousRoot;
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function install(id) {
    const folder = path.join(modules, id);
    mkdirSync(path.join(folder, 'server'), { recursive: true });
    mkdirSync(path.join(folder, 'control'));
    writeFileSync(path.join(folder, 'control', 'page.html'), '<!doctype html><title>Pool fixture</title>');
    writeFileSync(path.join(folder, 'module.json'), JSON.stringify({
        id, name: id, version: '1.0.0', api: '^1.0.0', author: 'test-author', github: 'https://github.com/test-author/modules', description: 'A module made for this test', kind: 'logic', permissions: ['logic'], server: 'server/index.js',
        data: { use: ['kills'], inputs: ['replay', 'cdn'] }, sources: [], inspection: { title: 'Kills', page: 'control/page.html' },
        exports: [{ id: 'sum', title: 'Sum', extension: 'txt' }],
    }));
    // Killer 99 marks a match this module never finishes reading.
    writeFileSync(path.join(folder, 'server', 'index.js'), `export default function setup(mod) {
        let sum = 0;
        mod.on('kills', (kill) => { while (kill.killer === 99); sum += kill.killer; mod.setState(() => ({ sum })); });
        mod.export('sum', (state) => String(state.sum));
    }\n`);
}
for (const id of ['pool-a', 'pool-b', 'pool-c']) install(id);

function match(folder, killers) {
    const dir = path.join(root, 'data', folder);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'events.jsonl'), killers.map((killer, tick) => JSON.stringify({ type: 'kill', tick, clock: tick, killer })).join('\n'));
    return { id: folder, folder, dir, live: false, teamNames: { 2: 'Copper', 3: 'Indigo' }, meta: { kind: 'demo', state: 'finished' } };
}
const exportSum = async (pool, module, stored) => JSON.parse(await pool.run(module, 'export', { module, name: 'sum', match: stored, teamNames: stored.teamNames })).contents;

test('the pool answers concurrent reads from several modules and matches', async (t) => {
    const pool = new StoredPool({ revision: 0 }, { size: 2 });
    t.after(() => pool.close());
    const small = match('small', [1, 2, 3]);
    const large = match('large', [10, 20, 30]);
    const requests = ['pool-a', 'pool-b', 'pool-c'].flatMap((id) => [[id, small, '6'], [id, large, '60'], [id, small, '6']]);
    assert.deepEqual(await Promise.all(requests.map(([id, stored]) => exportSum(pool, id, stored))), requests.map(([, , sum]) => sum));
    assert.equal(new Set(pool.assigned.values()).size, 2, 'modules are spread over the workers');

    const extras = { settings: { shown: true }, preparing: false };
    const snapshot = JSON.parse(await pool.run('pool-a', 'snapshot', { module: 'pool-a', source: 'inspect', match: small, query: '', extras }));
    assert.deepEqual(snapshot.state, { sum: 6 });
    assert.deepEqual(snapshot.settings, { shown: true });
    await assert.rejects(pool.run('pool-a', 'snapshot', { module: 'gone', source: 'inspect', match: small, query: '', extras }), { status: 404 });
    assert.equal(await exportSum(pool, 'pool-a', small), '6', 'a failed read leaves the worker usable');
});

test('a stuck worker is replaced, without disturbing the other one', async (t) => {
    const pool = new StoredPool({ revision: 0 }, { size: 2, stuckMs: 2500 });
    t.after(() => pool.close());
    const good = match('good', [4, 5]);
    const endless = match('endless', [99]);
    assert.equal(await exportSum(pool, 'pool-a', good), '9');
    const stuck = assert.rejects(exportSum(pool, 'pool-a', endless), { status: 503, message: /took too long/ });
    const queued = assert.rejects(exportSum(pool, 'pool-a', good), { status: 503 });
    assert.equal(await exportSum(pool, 'pool-b', good), '9');
    await Promise.all([stuck, queued]);
    assert.equal(await exportSum(pool, 'pool-a', good), '9');
});

test('clearing the caches reaches the workers', async (t) => {
    const pool = new StoredPool({ revision: 0 }, { size: 1 });
    t.after(() => pool.close());
    const stored = match('edited', [1, 1]);
    const file = path.join(stored.dir, 'events.jsonl');
    const { atime } = statSync(file);
    utimesSync(file, atime, new Date(1_700_000_000_000));
    assert.equal(await exportSum(pool, 'pool-a', stored), '2');
    // Same size and time: only an explicit refresh can reveal this change.
    match('edited', [3, 4]);
    utimesSync(file, atime, new Date(1_700_000_000_000));
    assert.equal(await exportSum(pool, 'pool-a', stored), '2');
    invalidateCaches({ dataDir: path.join(root, 'data'), folder: 'edited' });
    assert.equal(await exportSum(pool, 'pool-a', stored), '7');
});

test('close rejects what is pending and stops listening for cache refreshes', async () => {
    const listeners = invalidationListeners.size;
    const pool = new StoredPool({ revision: 0 }, { size: 1 });
    assert.equal(invalidationListeners.size, listeners + 1);
    const pending = assert.rejects(exportSum(pool, 'pool-a', match('closing', [1])), { status: 503, message: /closing/ });
    pool.close();
    await pending;
    assert.equal(invalidationListeners.size, listeners);
    assert.ok(pool.slots.every(({ worker }) => worker === null));
});
