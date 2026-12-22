import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    computeLayerLayout,
    iframeScale,
    layerBox,
    normalizeNativeSize,
    normalizeTransform,
} from '../../packages/server/public/broadcast-layout.js';

const approx = (actual, expected, digits = 4) => {
    assert.ok(Number.isFinite(actual), `expected finite number, got ${actual}`);
    assert.ok(Math.abs(actual - expected) < 10 ** -digits, `${actual} ≈ ${expected}`);
};

test('normalizeTransform defaults missing/invalid fields to native size, else full HD', () => {
    assert.deepEqual(normalizeTransform({}), { x: 0, y: 0, width: 1920, height: 1080, scale: 1 });
    assert.deepEqual(normalizeTransform({ x: 'nope', width: 0, scale: -1 }), {
        x: 0, y: 0, width: 1920, height: 1080, scale: 1,
    });
    assert.deepEqual(normalizeTransform({ x: 10, y: 20, scale: 1.5 }), {
        x: 10, y: 20, width: 1920, height: 1080, scale: 1.5,
    });
    assert.deepEqual(normalizeTransform({ x: 100, y: 50 }, { width: 820, height: 160 }), {
        x: 100, y: 50, width: 820, height: 160, scale: 1,
    });
});

test('full-frame 1920×1080 source on a 1920×1080 stage scales 1:1', () => {
    const layout = computeLayerLayout({}, { width: 1920, height: 1080 }, { width: 1920, height: 1080 });
    assert.equal(layout.leftPct, 0);
    assert.equal(layout.topPct, 0);
    assert.equal(layout.widthPct, 100);
    assert.equal(layout.heightPct, 100);
    assert.equal(layout.scaleX, 1);
    assert.equal(layout.scaleY, 1);
    assert.equal(layout.wrapperW, 1920);
    assert.equal(layout.wrapperH, 1080);
});

test('resized 1920×1080 source scales iframe content into the percentage box', () => {
    const transform = { x: 200, y: 100, width: 960, height: 540 };
    const box = layerBox(transform);
    approx(box.leftPct, 10.4167);
    approx(box.topPct, 9.2593);
    assert.equal(box.widthPct, 50);
    assert.equal(box.heightPct, 50);

    const scaled = iframeScale(transform, { width: 1920, height: 1080 }, { width: 1920, height: 1080 });
    assert.equal(scaled.scaleX, 0.5);
    assert.equal(scaled.scaleY, 0.5);
    assert.equal(scaled.wrapperW, 960);
    assert.equal(scaled.wrapperH, 540);
});

test('unpositioned 820×160 native module stays at native size on 1920×1080 and 1280×720', () => {
    const native = { width: 820, height: 160 };
    assert.deepEqual(normalizeNativeSize(native), native);

    for (const transform of [{}, { x: 100, y: 50 }]) {
        const full = computeLayerLayout(transform, native, { width: 1920, height: 1080 });
        approx(full.widthPct, (820 / 1920) * 100);
        approx(full.heightPct, (160 / 1080) * 100);
        approx(full.leftPct, transform.x ? (100 / 1920) * 100 : 0);
        approx(full.topPct, transform.y ? (50 / 1080) * 100 : 0);
        assert.equal(full.effectiveWidth, 820);
        assert.equal(full.effectiveHeight, 160);
        assert.equal(full.wrapperW, 820);
        assert.equal(full.wrapperH, 160);
        assert.equal(full.scaleX, 1);
        assert.equal(full.scaleY, 1);

        const hd720 = computeLayerLayout(transform, native, { width: 1280, height: 720 });
        approx(hd720.wrapperW, 1280 * (820 / 1920));
        approx(hd720.wrapperH, 720 * (160 / 1080));
        approx(hd720.scaleX, 1280 / 1920);
        approx(hd720.scaleY, 720 / 1080);
    }
});

test('scale 1.5 expands the 820×160 layer so the iframe is not clipped', () => {
    const native = { width: 820, height: 160 };
    const layout = computeLayerLayout(
        { x: 100, y: 100, width: 820, height: 160, scale: 1.5 },
        native,
        { width: 1920, height: 1080 },
    );
    approx(layout.leftPct, (100 / 1920) * 100);
    approx(layout.topPct, (100 / 1080) * 100);
    approx(layout.widthPct, (1230 / 1920) * 100);
    approx(layout.heightPct, (240 / 1080) * 100);
    assert.equal(layout.effectiveWidth, 1230);
    assert.equal(layout.effectiveHeight, 240);
    assert.equal(layout.wrapperW, 1230);
    assert.equal(layout.wrapperH, 240);
    assert.equal(layout.scaleX, 1.5);
    assert.equal(layout.scaleY, 1.5);
});

test('non-1920×1080 native overlay resizes into an explicit box, including 1280×720 OBS', () => {
    const native = { width: 820, height: 160 };
    const placed = computeLayerLayout(
        { x: 100, y: 50, width: 410, height: 80 },
        native,
        { width: 1280, height: 720 },
    );
    approx(placed.leftPct, (100 / 1920) * 100);
    approx(placed.topPct, (50 / 1080) * 100);
    approx(placed.widthPct, (410 / 1920) * 100);
    approx(placed.heightPct, (80 / 1080) * 100);
    approx(placed.wrapperW, 1280 * (410 / 1920));
    approx(placed.wrapperH, 720 * (80 / 1080));
    approx(placed.scaleX, placed.wrapperW / 820);
    approx(placed.scaleY, placed.wrapperH / 160);
});

test('explicit scale expands the wrapper; legacy {x,y,scale} uses native size', () => {
    const withScale = iframeScale(
        { x: 0, y: 0, width: 960, height: 540, scale: 2 },
        { width: 1920, height: 1080 },
        { width: 1920, height: 1080 },
    );
    assert.equal(withScale.wrapperW, 1920);
    assert.equal(withScale.wrapperH, 1080);
    assert.equal(withScale.scaleX, 1);
    assert.equal(withScale.scaleY, 1);

    const legacy = computeLayerLayout({ x: 96, y: 54, scale: 0.5 }, { width: 1920, height: 1080 }, { width: 1920, height: 1080 });
    approx(legacy.leftPct, 5);
    approx(legacy.topPct, 5);
    assert.equal(legacy.widthPct, 50);
    assert.equal(legacy.heightPct, 50);
    assert.equal(legacy.scaleX, 0.5);
    assert.equal(legacy.scaleY, 0.5);
});

test('measured wrapper clientWidth/clientHeight overrides stage-derived size', () => {
    const scaled = iframeScale(
        { width: 960, height: 540 },
        { width: 1920, height: 1080 },
        { clientWidth: 480, clientHeight: 270, width: 1920, height: 1080 },
    );
    assert.equal(scaled.wrapperW, 480);
    assert.equal(scaled.wrapperH, 270);
    assert.equal(scaled.scaleX, 0.25);
    assert.equal(scaled.scaleY, 0.25);
});
