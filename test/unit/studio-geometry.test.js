import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    CANVAS_H, CANVAS_W, MIN_H, MIN_W, SNAP_PX,
    clampTransform, defaultTransform, moveTransform, normalizeTransform, positionPayload,
    resizeFromHandle, sameTransform, snapTransform,
} from '../../packages/ui/src/studio/geometry.ts';

test('normalizeTransform fills defaults and truncates integers', () => {
    assert.deepEqual(normalizeTransform(null), defaultTransform());
    assert.deepEqual(normalizeTransform({ x: 10.9, y: -4.2, width: 400.2, height: 300.8 }), {
        x: 10, y: -4, width: 400, height: 300,
    });
    assert.equal(normalizeTransform({ x: 0, y: 0, width: 100, height: 100, scale: 1.5 }).scale, 1.5);
});

test('clampTransform enforces min size and reachable canvas bounds', () => {
    const tiny = clampTransform({ x: 0, y: 0, width: 10, height: 10 });
    assert.equal(tiny.width, MIN_W);
    assert.equal(tiny.height, MIN_H);

    const far = clampTransform({ x: 5000, y: 5000, width: 200, height: 200 });
    assert.ok(Math.abs(far.x) < CANVAS_W);
    assert.ok(Math.abs(far.y) < CANVAS_H);

    const negative = clampTransform({ x: -3000, y: -3000, width: 200, height: 200 });
    assert.ok(negative.x > -CANVAS_W);
    assert.ok(negative.y > -CANVAS_H);
});

test('positionPayload always sends x/y/width/height for settings persistence', () => {
    assert.deepEqual(positionPayload({ x: 12, y: 34, width: 640, height: 360, scale: 2 }), {
        x: 12, y: 34, width: 640, height: 360, scale: 2,
    });
    assert.deepEqual(positionPayload({ x: 0, y: 0 }), {
        x: 0, y: 0, width: CANVAS_W, height: CANVAS_H,
    });
});

test('sameTransform compares normalized boxes', () => {
    assert.equal(sameTransform({ x: 1, y: 2, width: 100, height: 80 }, { x: 1, y: 2, width: 100, height: 80 }), true);
    assert.equal(sameTransform({ x: 1, y: 2 }, { x: 1, y: 2, width: CANVAS_W, height: CANVAS_H }), true);
    assert.equal(sameTransform({ x: 1, y: 2, width: 100, height: 80 }, { x: 1, y: 3, width: 100, height: 80 }), false);
});

test('resizeFromHandle locks aspect on every handle unless free', () => {
    const start = { x: 100, y: 100, width: 400, height: 200 };
    const locked = resizeFromHandle(start, 'se', 100, 0, { free: false });
    assert.equal(locked.width / locked.height, start.width / start.height);

    const free = resizeFromHandle(start, 'se', 100, 0, { free: true });
    assert.equal(free.width, 500);
    assert.equal(free.height, 200);

    const edge = resizeFromHandle(start, 'e', 80, 0, { free: false });
    assert.equal(edge.width, 480);
    assert.equal(edge.height, 240);

    const freeEdge = resizeFromHandle(start, 'e', 80, 0, { free: true });
    assert.equal(freeEdge.width, 480);
    assert.equal(freeEdge.height, 200);
});

test('moveTransform and snapTransform honour 8px guides and Alt bypass', () => {
    const moved = moveTransform({ x: 10, y: 10, width: 200, height: 100 }, 5, -3);
    assert.deepEqual(moved, { x: 15, y: 7, width: 200, height: 100 });

    const nearEdge = snapTransform({ x: SNAP_PX - 1, y: 40, width: 200, height: 100 }, [], { enabled: true });
    assert.equal(nearEdge.transform.x, 0);
    assert.ok(nearEdge.guides.some((guide) => guide.axis === 'x' && guide.at === 0));

    const bypass = snapTransform({ x: SNAP_PX - 1, y: 40, width: 200, height: 100 }, [], { enabled: false });
    assert.equal(bypass.transform.x, SNAP_PX - 1);
    assert.equal(bypass.guides.length, 0);

    const sibling = snapTransform(
        { x: 298, y: 10, width: 100, height: 80 },
        [{ x: 400, y: 0, width: 100, height: 80 }],
        { enabled: true },
    );
    assert.equal(sibling.transform.x, 300);
});
