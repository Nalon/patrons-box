import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sourcePositionChoice } from '../../packages/server/src/modules/browser.js';
import {
    isStretched, moveTransform, positionPayload, resizeFromHandle, sameTransform, withSide,
} from '../../packages/ui/src/studio/geometry.ts';

const native = { width: 780, height: 630 };
const start = { x: 100, y: 100, width: 780, height: 630 };

test('every handle keeps the graphic in shape unless Shift frees it', () => {
    for (const handle of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']) {
        assert.ok(!isStretched(resizeFromHandle(start, handle, 90, 40, {}, native), native), handle);
        assert.ok(!isStretched(resizeFromHandle(start, handle, -3000, -3000, {}, native), native), `${handle} at the minimum size`);
    }
    assert.ok(isStretched(resizeFromHandle(start, 'e', 90, 0, { free: true }, native), native));
});

test('resizing or typing one side straightens a stretched layer', () => {
    const stretched = { x: -10, y: 452, width: 809, height: 628 };
    assert.ok(isStretched(stretched, native));
    assert.ok(!isStretched(resizeFromHandle(stretched, 'e', 5, 0, {}, native), native));
    assert.deepEqual(withSide(stretched, 'height', 628, native), { x: -10, y: 452, width: 777, height: 628 });
    assert.deepEqual(withSide(start, 'width', 390, native), { x: 100, y: 100, width: 390, height: 315 });
});

test('whole-pixel rounding does not count as stretched', () => {
    assert.ok(!isStretched({ x: 0, y: 0, width: 661, height: 661 }, { width: 720, height: 720 }));
    assert.ok(!isStretched({ x: 0, y: 0, width: 778, height: 628 }, native));
    assert.ok(!isStretched({ x: 0, y: 0, width: 409, height: 76 }, { width: 820, height: 152 }));
});

test('opacity survives moving and resizing, and is saved only when the layer is see-through', () => {
    const faded = { ...start, opacity: 0.6 };
    assert.equal(moveTransform(faded, 5, 5, native).opacity, 0.6);
    assert.equal(resizeFromHandle(faded, 'se', 40, 40, {}, native).opacity, 0.6);
    assert.equal(withSide(faded, 'width', 400, native).opacity, 0.6);
    assert.equal(positionPayload(faded, native).opacity, 0.6);
    assert.ok(!('opacity' in positionPayload({ ...start, opacity: 1 }, native)));
    assert.ok(!sameTransform(faded, start, native));
    assert.ok(sameTransform({ ...start, opacity: 1 }, start, native));
});

test('the server keeps a valid opacity and refuses others', () => {
    assert.deepEqual(sourcePositionChoice({ x: 1, y: 2, opacity: 0.55 }), { x: 1, y: 2, opacity: 0.55 });
    assert.throws(() => sourcePositionChoice({ x: 1, y: 2, opacity: 1.5 }), /opacity/);
});
