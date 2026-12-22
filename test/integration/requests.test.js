import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, utimesSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { InterceptorStage } from 'deadem';
import { extractDir, nextRequestedTick, openRequested, RequestedExtractor, requestedHistory, requestedRows, requestPlan, RequestedStore, requestSpec } from '@patrons-box/core';
import { describeRequest } from '../../packages/server/src/modules/request-reference.js';

const define = (request) => ({ ...requestSpec(request), inputs: ['replay', 'cdn'] });

test('input-specific selectors distinguish known availability from reference observations', () => {
    const chase = describeRequest({ as: 'chase', message: 'citadeltv_chase_hero' });
    assert.deepEqual(chase.inputs, ['cdn']);
    assert.ok(chase.warnings.includes('not on replays'));
    const inputs = describeRequest({ as: 'inputs', group: 'player_inputs' });
    assert.deepEqual(inputs.inputs, ['replay', 'cdn']);
    assert.deepEqual(inputs.observedInputs, ['replay', 'cdn']);
});

test('requests deduplicate equivalent selectors and require approval for communications', () => {
    const a = define({ as: 'track', entity: 'Foo', fields: ['x', 'y'], where: { x: 0, y: 1 } });
    const b = define({ as: 'show', entity: 'Foo', fields: ['y', 'x'], rate: 'change', where: { y: 1, x: 0 } });
    const comms = define({ as: 'speech', message: 'ChatMsg' });
    const module = (requests, commsApproved) => ({ manifest: { data: { inputs: ['replay', 'cdn'] } }, requests, commsApproved });
    assert.equal(a.hash, b.hash);
    assert.equal(requestPlan([module([a, comms]), module([b])].map((m) => ({ ...m, requests: new Map(m.requests.map((r) => [r.as, r])) })), 'cdn').size, 1);
    assert.equal(requestPlan([module(new Map([[comms.as, comms]]), true)], 'cdn').size, 1);
});

test('samplers preserve angle vectors and stored history seeks both flushed and pending records', (t) => {
    const work = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-request-test-'));
    t.after(() => rmSync(work, { recursive: true, force: true }));
    const spec = define({ as: 'aim', entity: 'CCitadelPlayerPawn', fields: ['m_angEyeAngles'], where: { m_iTeamNum: 2 }, rate: '8/s' });
    const plan = new Map([[spec.hash, spec]]);
    const store = new RequestedStore(work);
    store.update(plan);
    const callbacks = new Map();
    const entity = { index: 32, getField: (name) => name === 'm_iTeamNum' ? 2 : new Float32Array([10, 20, 0]) };
    const engine = {
        tick: 16, firstEntityTick: 16, clockOf: (tick) => tick / 64,
        parser: { registerPostInterceptor: (stage, run) => callbacks.set(stage, run) },
        demo: { getEntitiesByClassName: () => [entity] },
    };
    new RequestedExtractor(engine, plan, (hash, record) => store.write(hash, record));
    const sample = callbacks.get(InterceptorStage.DEMO_PACKET);
    for (; engine.tick < 24_000; engine.tick++) sample();
    const before = requestedHistory(store.reader(spec.hash), { toTick: 32, limit: 2 });
    assert.deepEqual(before.map(({ tick }) => tick), [24, 32]);
    assert.deepEqual(before[0].data.m_angEyeAngles, [10, 20, 0]);
    assert.equal(requestedHistory(store.reader(spec.hash), { limit: 1 })[0].tick, 23_992);
    store.finish(true, true);
    const reader = openRequested(extractDir(work), spec.hash);
    assert.deepEqual(requestedHistory(reader, { toTick: 32, limit: 2 }), before);
    const index = JSON.parse(readFileSync(path.join(extractDir(work), 'index.json')));
    assert.equal(index.requests[0].complete, true);
    assert.equal(index.requests[0].records, reader.records);
});

test('tick bounds preserve later rows following an out-of-order record', (t) => {
    const work = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-request-test-'));
    t.after(() => rmSync(work, { recursive: true, force: true }));
    const spec = define({ as: 'track', entity: 'Foo', fields: ['x'] });
    const store = new RequestedStore(work);
    store.update(new Map([[spec.hash, spec]]));
    for (const tick of [10, 30, 20, 40]) store.write(spec.hash, { tick });
    const ticks = (reader, range) => [...requestedRows(reader, range)].map(({ record }) => record.tick);
    assert.deepEqual(ticks(store.reader(spec.hash), { toTick: 20 }), [10, 20]);
    store.finish(true, true);
    const reader = openRequested(extractDir(work), spec.hash);
    assert.deepEqual(ticks(reader, { toTick: 20 }), [10, 20]);
    assert.deepEqual(ticks(reader, { fromTick: 25, reverse: true }), [40, 30]);
});

test('the next due tick is known for pending and published rows, and a published stream stays open until replaced', (t) => {
    const work = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-request-test-'));
    t.after(() => rmSync(work, { recursive: true, force: true }));
    const spec = define({ as: 'track', entity: 'Foo', fields: ['x'] });
    const store = new RequestedStore(work);
    store.update(new Map([[spec.hash, spec]]));
    for (const tick of [10, 20, 30]) store.write(spec.hash, { tick });
    assert.equal(nextRequestedTick(store.reader(spec.hash), 1), 20);
    store.finish(true, true);
    const reader = store.reader(spec.hash);
    assert.equal(nextRequestedTick(reader, 0), 10);
    assert.equal(nextRequestedTick(reader, 2), 30);
    assert.equal(store.reader(spec.hash), reader);
    // A back-fill publishes the stream again: the next pass reads the new file.
    const seek = path.join(extractDir(work), 'requested', `${spec.hash}.seek.json`);
    utimesSync(seek, new Date(), new Date(Date.now() + 5000));
    assert.equal(store.reader(spec.hash), reader); // same pass
    store.checked.clear();
    assert.notEqual(store.reader(spec.hash), reader);
});
