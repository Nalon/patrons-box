import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadModules } from '@patrons-box/server/modules';
import { ModuleWorld } from '../../packages/server/src/modules/world.js';

function scratch(t) {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-module-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

const descriptor = (id, use, setup) => ({ manifest: { id, data: { use, inputs: ['replay', 'cdn'] } }, setup });

test('loader validates manifests and declines undeclared or restricted feeds', async (t) => {
    const dir = scratch(t);
    const base = {
        name: 'Fixture', version: '1.0.0', api: '^1.0.0', author: 'test-author', github: 'https://github.com/test-author/modules', description: 'A module made for this test', kind: 'sources',
        data: { use: ['kills'], inputs: ['replay', 'cdn'] },
        sources: [{ id: 'feed', title: 'Feed', page: 'feed.html', size: [480, 320] }],
    };
    for (const [id, overrides] of [['valid', {}], ['malformed', { kind: 'other' }], ['restricted', { data: { ...base.data, use: ['team_chat'] } }]]) {
        const folder = path.join(dir, id);
        mkdirSync(folder);
        writeFileSync(path.join(folder, 'feed.html'), '<!doctype html><title>Fixture</title>');
        writeFileSync(path.join(folder, 'module.json'), JSON.stringify({ ...base, id, ...overrides }));
    }
    const registry = await loadModules(dir, undefined, { enableForRun: ['valid', 'malformed', 'restricted'] });
    assert.deepEqual([...registry.modules.keys()], ['valid']);
    assert.deepEqual(registry.errors.map(({ id }) => id), ['malformed', 'restricted']);
});

test('Logic scripts rebuild state, persist module events and contain repeated errors', (t) => {
    const dir = scratch(t);
    const broken = descriptor('broken', ['kills'], (mod) => mod.on('kills', () => { throw new Error('fixture error'); }));
    const healthy = descriptor('healthy', ['kills'], (mod) => {
        let total = 0;
        const update = (n) => { total = n; mod.setState({ total }); };
        mod.on('kills', () => { update(total + 1); mod.emit('counted', { total }); });
        mod.command('increase', ({ amount }) => update(total + amount));
        mod.reset(() => update(0));
    });
    const consumer = descriptor('consumer', ['healthy.counted'], (mod) => {
        mod.on('healthy.counted', ({ total }) => mod.setState({ last: total }));
    });
    const world = new ModuleWorld({ modules: new Map([['broken', broken], ['healthy', healthy], ['consumer', consumer]]) }, dir, 'demo');
    const events = Array.from({ length: 5 }, (_, tick) => ({ type: 'kill', tick }));
    for (const event of events) world.apply(event);
    const { disabled, errors } = world.health().find(({ id }) => id === 'broken');
    assert.deepEqual({ disabled, errors }, { disabled: true, errors: 3 });
    assert.deepEqual(world.state('consumer'), { last: 5 });
    const { type, data } = world.prepareCommand('healthy', 'increase', { amount: 7 });
    const manual = { type, ...data, manual: true, tick: 5 };
    world.apply(manual);
    assert.deepEqual(world.state('healthy'), { total: 12 });
    world.rebuild([...events, manual]);
    assert.deepEqual(world.state('healthy'), { total: 12 });
    world.save();
    const read = (name) => JSON.parse(readFileSync(path.join(dir, 'modules', 'healthy', name), 'utf8'));
    assert.deepEqual(read('state.json'), { total: 12 });
    assert.equal(read('module-events.json').length, 5);
});
