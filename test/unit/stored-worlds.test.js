import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { moduleClosure, StoredWorlds } from '../../packages/server/src/modules/history.js';
import { copyRecord, ModuleWorld } from '../../packages/server/src/modules/world.js';

function scratch(t) {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-worlds-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

const descriptor = (id, use, setup) => ({ manifest: { id, data: { use, inputs: ['replay', 'cdn'] } }, setup });
const registryOf = (...modules) => ({ modules: new Map(modules.map((module) => [module.manifest.id, module])) });
const kill = (tick, extra = {}) => ({ type: 'kill', tick, clock: tick / 64, ...extra });

test('setState(fn) builds the state only when it is read', (t) => {
    const dir = scratch(t);
    let calls = 0;
    let total = 0;
    const world = new ModuleWorld(registryOf(descriptor('lazy', ['kills'], (mod) => {
        mod.on('kills', () => { total++; mod.setState(() => { calls++; return { total }; }); });
        mod.export('csv', (state) => `total\n${state.total}`);
    })), dir, 'demo');
    for (let tick = 1; tick <= 5; tick++) world.apply(kill(tick));
    assert.equal(calls, 0);
    assert.deepEqual(world.state('lazy'), { total: 5 });
    assert.deepEqual(world.state('lazy'), { total: 5 });
    assert.equal(calls, 1, 'a state that was read is kept');

    world.apply(kill(6));
    world.save();
    assert.equal(calls, 2);
    assert.deepEqual(JSON.parse(readFileSync(path.join(dir, 'modules', 'lazy', 'state.json'), 'utf8')), { total: 6 });

    world.apply(kill(7));
    assert.equal(world.export('lazy', 'csv', world.state('lazy')), 'total\n7');
});

test('the latest setState wins, whether a value or a function, and reset clears it', (t) => {
    let set;
    const world = new ModuleWorld(registryOf(descriptor('latest', ['kills'], (mod) => { set = mod.setState; })), scratch(t), 'demo');
    set(() => assert.fail('replaced before it was read'));
    set(() => ({ from: 'second function' }));
    assert.deepEqual(world.state('latest'), { from: 'second function' });
    set(() => assert.fail('replaced by a value'));
    set({ from: 'value' });
    assert.deepEqual(world.state('latest'), { from: 'value' });
    set(() => assert.fail('cleared by the reset'));
    world.rebuild([]);
    assert.equal(world.state('latest'), null);
});

test('a state function that throws counts as an error and keeps the last state', (t) => {
    let set;
    const world = new ModuleWorld(registryOf(descriptor('throws', ['kills'], (mod) => { set = mod.setState; })), scratch(t), 'demo');
    set({ good: true });
    for (let attempt = 1; attempt <= 3; attempt++) {
        set(() => { throw new Error('broken state'); });
        assert.deepEqual(world.state('throws'), { good: true });
    }
    const [health] = world.health();
    assert.deepEqual({ errors: health.errors, disabled: health.disabled }, { errors: 3, disabled: true });
    assert.match(health.messages[0], /broken state/);
});

test('modules cannot change a record another module or the history sees', (t) => {
    const record = kill(1, { killer: 4, assisters: [1, 2], netWorth: { 1: { souls: 10 } } });
    const expected = structuredClone(record);
    const seen = [];
    const world = new ModuleWorld(registryOf(
        descriptor('vandal', ['kills'], (mod) => mod.on('kills', (event) => {
            event.assisters.push(99);
            event.netWorth[1].souls = -1;
            event.killer = null;
        })),
        descriptor('reader', ['kills'], (mod) => mod.on('kills', (event) => seen.push(event))),
    ), scratch(t), 'demo');
    world.apply(record);
    assert.deepEqual(seen, [expected]);
    assert.deepEqual(world.history.get('kills'), [expected]);

    const special = { when: new Date(5), big: 3n, none: null, list: [{ deep: [1] }] };
    const copy = copyRecord(special);
    assert.deepEqual(copy, special);
    copy.list[0].deep.push(2);
    copy.when.setTime(9);
    assert.deepEqual([special.list[0].deep, special.when.getTime()], [[1], 5]);
});

test('moduleClosure follows module events through other modules, and survives cycles', () => {
    const registry = registryOf(
        descriptor('first', ['kills']), descriptor('second', ['first.a']), descriptor('third', ['players', 'second.b']),
        descriptor('ping', ['pong.x']), descriptor('pong', ['ping.x']), descriptor('orphan', ['missing.x']),
    );
    const closure = (id) => [...moduleClosure(registry, id).modules.keys()];
    assert.deepEqual(closure('first'), ['first']);
    assert.deepEqual(closure('third'), ['first', 'second', 'third']);
    assert.deepEqual(closure('ping'), ['ping', 'pong']);
    assert.deepEqual(closure('orphan'), ['orphan']);
    assert.deepEqual(closure('unknown'), []);
});

test('stored matches run only the module asked for, and replacing one keeps the others cached', (t) => {
    const dir = scratch(t);
    writeFileSync(path.join(dir, 'events.jsonl'), [kill(1), kill(2), kill(3)].map((row) => JSON.stringify(row)).join('\n'));
    const runs = {};
    const counter = (id, use) => descriptor(id, use, (mod) => {
        let total = 0;
        for (const item of use) {
            mod.on(item, () => {
                runs[id] = (runs[id] ?? 0) + 1;
                mod.setState({ total: ++total });
                if (item === 'kills') mod.emit('counted', { total });
            });
        }
    });
    const registry = registryOf(counter('alpha', ['kills']), counter('beta', ['kills']), counter('child', ['alpha.counted']));
    const worlds = new StoredWorlds(registry);
    const match = { dir, meta: { kind: 'demo' } };

    const alpha = worlds.get(match, { module: 'alpha' });
    assert.deepEqual(alpha.state('alpha'), { total: 3 });
    assert.deepEqual(runs, { alpha: 3 });
    const child = worlds.get(match, { module: 'child' });
    assert.deepEqual(child.state('child'), { total: 3 });
    assert.equal(runs.beta, undefined);
    const beta = worlds.get(match, { module: 'beta' });

    registry.modules.set('beta', counter('beta', ['kills']));
    assert.equal(worlds.get(match, { module: 'alpha' }), alpha);
    assert.equal(worlds.get(match, { module: 'child' }), child);
    assert.notEqual(worlds.get(match, { module: 'beta' }), beta);

    registry.modules.set('alpha', counter('alpha', ['kills']));
    assert.notEqual(worlds.get(match, { module: 'alpha' }), alpha);
    assert.notEqual(worlds.get(match, { module: 'child' }), child, 'a dependency change reloads the modules that read it');
    assert.notEqual(worlds.get(match, { module: 'child', forceRefresh: true }), worlds.get(match, { module: 'alpha' }));
    assert.deepEqual([...worlds.get(match).logic.keys()], ['alpha', 'beta', 'child']);
});
