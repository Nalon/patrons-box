import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moveLayer, moveLayerTo, previewRoutes, rowDrag, transitionPlan } from '../../packages/ui/src/studio/composition.ts';

const live = ['/m/a/x', '/m/b/y', '/m/c/z'];

test('previewRoutes mirrors every Program layer and stacks a new staged source on top', () => {
    assert.deepEqual(previewRoutes(live, ''), live);
    assert.deepEqual(previewRoutes(live, '/m/d/w'), [...live, '/m/d/w']);
    assert.deepEqual(previewRoutes(live, '/m/b/y'), live, 'an already-live staged source keeps its slot');
    assert.deepEqual(previewRoutes([], '/m/d/w'), ['/m/d/w']);
    assert.deepEqual(previewRoutes([], ''), []);
});

test('sending Preview keeps its order and includes every pending edit', () => {
    const pending = { '/m/a/x': { x: 10, y: 20, width: 300, height: 200 }, '/m/d/w': { x: 1, y: 2, width: 400, height: 220 } };
    const plan = transitionPlan({ liveRoutes: live, staged: '/m/d/w', pending });
    assert.deepEqual(plan.broadcastSources, [...live, '/m/d/w']);
    assert.deepEqual(plan.positions, [
        { route: '/m/a/x', position: pending['/m/a/x'] },
        { route: '/m/d/w', position: pending['/m/d/w'] },
    ]);
});

test('a pending layer order applies to Preview and to what is sent', () => {
    const order = ['/m/c/z', '/m/gone/v', '/m/a/x', '/m/b/y'];
    assert.deepEqual(previewRoutes(live, '', order), ['/m/c/z', '/m/a/x', '/m/b/y'], 'layers that left are skipped');
    assert.deepEqual(previewRoutes(live, '/m/d/w', order).at(-1), '/m/d/w', 'a layer the order does not name goes on top');
    assert.deepEqual(
        transitionPlan({ liveRoutes: live, staged: '/m/d/w', order: ['/m/d/w', ...live], pending: {} }).broadcastSources,
        ['/m/d/w', ...live],
        'a staged source can go live behind the others',
    );
});

test('moveLayer swaps neighbours and stops at the ends', () => {
    assert.deepEqual(moveLayer(live, '/m/a/x', 1), ['/m/b/y', '/m/a/x', '/m/c/z']);
    assert.deepEqual(moveLayer(live, '/m/c/z', -1), ['/m/a/x', '/m/c/z', '/m/b/y']);
    assert.deepEqual(moveLayer(live, '/m/c/z', 1), live);
    assert.deepEqual(moveLayer(live, '/m/a/x', -1), live);
    assert.deepEqual(moveLayer(live, '/m/unknown/q', 1), live);
});

test('moveLayerTo puts a layer at any place in the stack', () => {
    assert.deepEqual(moveLayerTo(live, '/m/a/x', 2), ['/m/b/y', '/m/c/z', '/m/a/x']);
    assert.deepEqual(moveLayerTo(live, '/m/c/z', 0), ['/m/c/z', '/m/a/x', '/m/b/y']);
    assert.deepEqual(moveLayerTo(live, '/m/b/y', 1), live);
    assert.deepEqual(moveLayerTo(live, '/m/unknown/q', 0), live);
});

test('dragging a layer row opens a slot where it would land', () => {
    // The middle row wraps to two lines; rows are 10 px apart.
    const rows = [{ top: 0, height: 40 }, { top: 50, height: 60 }, { top: 120, height: 40 }];
    assert.deepEqual(rowDrag(rows, 0, 5), { to: 0, slotTop: 0, shifts: [0, 0, 0] }, 'a small move changes nothing');
    assert.deepEqual(rowDrag(rows, 0, 45), { to: 1, slotTop: 70, shifts: [0, -50, 0] });
    assert.deepEqual(rowDrag(rows, 0, 120), { to: 2, slotTop: 120, shifts: [0, -50, -50] });
    assert.deepEqual(rowDrag(rows, 2, -120), { to: 0, slotTop: 0, shifts: [50, 50, 0] });
    assert.deepEqual(rowDrag([{ top: 0, height: 40 }], 0, 30), { to: 0, slotTop: 0, shifts: [0] });
});

test('pending edits for layers that do not end up on Program are not sent', () => {
    const plan = transitionPlan({
        liveRoutes: ['/m/a/x'],
        staged: '',
        pending: { '/m/gone/v': { x: 0, y: 0, width: 200, height: 100 } },
    });
    assert.deepEqual(plan.broadcastSources, ['/m/a/x']);
    assert.deepEqual(plan.positions, []);
});
