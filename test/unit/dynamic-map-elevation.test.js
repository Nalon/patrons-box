import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    LAYER_OPACITY_ACTIVE,
    LAYER_OPACITY_INACTIVE,
    Z_HIGHGROUND_MIN,
    Z_SUBWAY_MAX,
    Z_TUNNEL_CEILING,
    Z_UNDERGROUND_MAX,
    classifyElevation,
    detectTunnelLayer,
    portraitOpacityForLayer,
    readTunnelMaskData,
} from '../../modules/dynamic-map/sources/elevation.js';
import { apply, emptyState } from '../../modules/dynamic-map/sources/map-state.js';
import { Motion, between } from '../../modules/dynamic-map/sources/motion.js';

const sample = (tick, x, y = 0, z = null, on = true) => ({ tick, x, y, z, on });

test('calibrated Z thresholds match Midtown street / subway / highground bands', () => {
    // Documented in elevation.js from soultest.dem positions + data-reference drop-offs.
    assert.equal(Z_UNDERGROUND_MAX, 192);
    assert.equal(Z_HIGHGROUND_MIN, 640);
    assert.equal(Z_TUNNEL_CEILING, 320);
    assert.equal(Z_SUBWAY_MAX, 200);
    assert.ok(Z_UNDERGROUND_MAX < Z_SUBWAY_MAX);
    assert.ok(Z_SUBWAY_MAX < Z_TUNNEL_CEILING);
    assert.ok(Z_TUNNEL_CEILING < Z_HIGHGROUND_MIN);
});

test('classifyElevation covers underground, base, highground, boundaries and unknown z', () => {
    assert.equal(classifyElevation(191), 'underground');
    assert.equal(classifyElevation(Z_UNDERGROUND_MAX - 1), 'underground');
    assert.equal(classifyElevation(Z_UNDERGROUND_MAX), 'base');
    assert.equal(classifyElevation(400), 'base');
    assert.equal(classifyElevation(Z_HIGHGROUND_MIN - 1), 'base');
    assert.equal(classifyElevation(Z_HIGHGROUND_MIN), 'highground');
    assert.equal(classifyElevation(1500), 'highground');
    assert.equal(classifyElevation(null), null);
    assert.equal(classifyElevation(undefined), null);
    assert.equal(classifyElevation(Number.NaN), null);
});

test('detectTunnelLayer separates ground, subway and rat with Z + XY bounds fallback', () => {
    // Street / highground always ground even inside soft-fog AABBs.
    assert.equal(detectTunnelLayer(400, 0, 0), 'ground');
    assert.equal(detectTunnelLayer(1400, 0, 0), 'ground');
    // Deep mid tunnel (subway AABB + low z).
    assert.equal(detectTunnelLayer(140, 0, 0), 'subway');
    // Rat tunnel band: higher underground, inside rat AABB.
    assert.equal(detectTunnelLayer(250, -6000, -2000), 'rat');
    // Overlap: prefer subway when z is in the deeper band.
    assert.equal(detectTunnelLayer(150, 0, 0), 'subway');
    // Overlap at higher underground z prefers rat.
    assert.equal(detectTunnelLayer(250, 0, 0), 'rat');
    // Deep underground off soft-fog footprint still reads as subway.
    assert.equal(detectTunnelLayer(120, 9000, 9000), 'subway');
    // Missing z / xy → ground.
    assert.equal(detectTunnelLayer(null, 0, 0), 'ground');
    assert.equal(detectTunnelLayer(140, null, 0), 'ground');
    assert.equal(detectTunnelLayer(undefined, undefined, undefined), 'ground');
});

test('portraitOpacityForLayer is 1.0 on the active layer and 0.4 elsewhere', () => {
    assert.equal(LAYER_OPACITY_ACTIVE, 1);
    assert.equal(LAYER_OPACITY_INACTIVE, 0.4);
    for (const active of /** @type {const} */ (['ground', 'subway', 'rat'])) {
        for (const hero of /** @type {const} */ (['ground', 'subway', 'rat'])) {
            const opacity = portraitOpacityForLayer(hero, active);
            assert.equal(opacity, hero === active ? 1 : 0.4, `${hero} on ${active}`);
        }
    }
});

test('between interpolates finite z and falls back when an endpoint lacks z', () => {
    assert.deepEqual(between([sample(0, 0, 0, 100), sample(16, 160, 0, 200)], 4), {
        x: 40, y: 0, z: 125,
    });
    // Missing z on the newer sample keeps the older finite z.
    assert.equal(between([sample(0, 0, 0, 100), sample(16, 160, 0, null)], 8).z, 100);
    // Missing z on the older sample uses the newer finite z.
    assert.equal(between([sample(0, 0, 0, null), sample(16, 160, 0, 200)], 8).z, 200);
    // Both missing → null.
    assert.equal(between([sample(0, 0, 0, null), sample(16, 160, 0, undefined)], 8).z, null);
    // Teleport: returns the earlier sample (including its z) without sliding.
    assert.equal(between([sample(0, 0, 0, 100), sample(16, 9000, 0, 200)], 15).z, 100);
});

test('Motion carries z through reset/record/place and tolerates old keyframes without z', () => {
    const motion = new Motion();
    const state = {
        ...emptyState(),
        tick: 100,
        hero: {
            1: { x: 0, y: 0, z: 100 },
            2: { x: 10, y: 10 }, // older keyframe: no z
        },
    };
    motion.reset(state);
    motion.record('positions', {
        tick: 116,
        heroes: [
            { player: 1, x: 160, y: 0, z: 200 },
            { player: 2, x: 170, y: 10, z: 300 },
        ],
    });
    const placed = motion.place(state, 108);
    assert.ok(placed.hero[1].z > 100 && placed.hero[1].z < 200);
    // Player 2 started without z; after the positions row, samples include z.
    assert.ok(Number.isFinite(placed.hero[2].z));
});

test('map-state positions preserve finite z and store null when missing', () => {
    const state = emptyState();
    apply(state, 'positions', {
        tick: 1,
        heroes: [
            { player: 1, x: 1.4, y: 2.6, z: 149.7 },
            { player: 2, x: 3, y: 4 },
        ],
    });
    assert.deepEqual(state.hero[1], { x: 1, y: 3, z: 150 });
    assert.deepEqual(state.hero[2], { x: 3, y: 4, z: null });
});

test('readTunnelMaskData returns null when getImageData throws (tainted canvas) without rethrowing', () => {
    const img = { tagName: 'IMG' };
    const result = readTunnelMaskData(img, 8, 8, {
        createCanvas() {
            return {
                getContext() {
                    return {
                        drawImage() {},
                        getImageData() {
                            const error = new Error("Failed to execute 'getImageData' on 'CanvasRenderingContext2D': The canvas has been tainted by cross-origin data.");
                            error.name = 'SecurityError';
                            throw error;
                        },
                    };
                },
            };
        },
    });
    assert.equal(result, null);
});

test('readTunnelMaskData returns ImageData when the canvas is readable', () => {
    const pixels = new Uint8ClampedArray(4 * 2 * 2);
    pixels[3] = 200;
    const result = readTunnelMaskData({}, 2, 2, {
        createCanvas(width, height) {
            assert.equal(width, 2);
            assert.equal(height, 2);
            return {
                getContext() {
                    return {
                        drawImage() {},
                        getImageData(x, y, w, h) {
                            return { width: w, height: h, data: pixels };
                        },
                    };
                },
            };
        },
    });
    assert.equal(result?.width, 2);
    assert.equal(result?.data[3], 200);
});

test('detectTunnelLayer falls back to AABB when mask is null after a failed getImageData', () => {
    const masks = { subway: null, rat: null };
    assert.equal(detectTunnelLayer(140, 0, 0, masks), 'subway');
    assert.equal(detectTunnelLayer(250, -6000, -2000, masks), 'rat');
});
