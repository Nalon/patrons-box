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
import { HERO_RADIUS } from '../../modules/dynamic-map/sources/render.js';
import { markerScaleForZoom } from '../../modules/dynamic-map/sources/viewport.js';

const sample = (tick, x, y = 0, z = null, on = true) => ({ tick, x, y, z, on });

test('calibrated Z thresholds match Midtown lane / subterranean / highground bands', () => {
    // Measured from soultest + match 160036352: secret shop -144, purple pit -32,
    // deep tunnels < 112, depressed side lanes ≥ 112 (mode ≈ 128), street ≈ 248, highground ≥ 640.
    assert.equal(Z_UNDERGROUND_MAX, 112);
    assert.equal(Z_HIGHGROUND_MIN, 640);
    assert.equal(Z_TUNNEL_CEILING, 200);
    assert.equal(Z_SUBWAY_MAX, 112);
    assert.ok(Z_UNDERGROUND_MAX <= Z_SUBWAY_MAX);
    assert.ok(Z_SUBWAY_MAX < Z_TUNNEL_CEILING);
    assert.ok(Z_TUNNEL_CEILING < Z_HIGHGROUND_MIN);
});

test('classifyElevation: deep Z is underground; depressed lane Z is base without footprint', () => {
    assert.equal(classifyElevation(-144), 'underground'); // secret shop
    assert.equal(classifyElevation(-32), 'underground'); // purple-pit sinners
    assert.equal(classifyElevation(50), 'underground');
    assert.equal(classifyElevation(Z_UNDERGROUND_MAX - 1), 'underground');
    assert.equal(classifyElevation(Z_UNDERGROUND_MAX), 'base'); // lane floor band starts here
    // Match 160036352 @ 1:04 west/east side-lane depressions (z ≈ 128) — no down arrow.
    assert.equal(classifyElevation(128), 'base');
    assert.equal(classifyElevation(128, 7200, 200), 'base'); // east lane, outside tunnel AABB
    assert.equal(classifyElevation(128, -7843, -593), 'base'); // west lane, outside high-alpha fog
    assert.equal(classifyElevation(192), 'base'); // urn drop-off / plaza — not underground
    assert.equal(classifyElevation(248), 'base'); // lane shop / street mode
    assert.equal(classifyElevation(400), 'base');
    assert.equal(classifyElevation(Z_HIGHGROUND_MIN - 1), 'base');
    assert.equal(classifyElevation(Z_HIGHGROUND_MIN), 'highground');
    assert.equal(classifyElevation(1500), 'highground');
    assert.equal(classifyElevation(null), null);
    assert.equal(classifyElevation(undefined), null);
    assert.equal(classifyElevation(Number.NaN), null);
});

test('classifyElevation: tunnel footprint in the 112–200 band still gets a down-arrow', () => {
    // Inside subway/rat AABB at depressed-lane Z → underground (passage, not street).
    assert.equal(classifyElevation(140, 0, 0), 'underground');
    assert.equal(classifyElevation(160, -6000, -2000), 'underground');
    // Same Z off footprint → base (side-lane ground).
    assert.equal(classifyElevation(140, 9000, 9000), 'base');
    // Street-mode Z on soft-fog AABB stays base (ceiling is 200).
    assert.equal(classifyElevation(248, 0, 0), 'base');
});

test('detectTunnelLayer separates ground, subway and rat with Z + XY bounds fallback', () => {
    // Street / highground always ground even inside soft-fog AABBs.
    assert.equal(detectTunnelLayer(248, 0, 0), 'ground');
    assert.equal(detectTunnelLayer(400, 0, 0), 'ground');
    assert.equal(detectTunnelLayer(1400, 0, 0), 'ground');
    // Deep mid tunnel (subway AABB + low z).
    assert.equal(detectTunnelLayer(50, 0, 0), 'subway');
    assert.equal(detectTunnelLayer(-44, 0, 0), 'subway');
    // Rat tunnel band: higher underground, inside rat AABB, below street ceiling.
    assert.equal(detectTunnelLayer(160, -6000, -2000), 'rat');
    // Overlap: prefer subway when z is in the deeper band.
    assert.equal(detectTunnelLayer(50, 0, 0), 'subway');
    // Overlap at higher tunnel-band z prefers rat.
    assert.equal(detectTunnelLayer(160, 0, 0), 'rat');
    // Deep underground off soft-fog footprint still reads as subway.
    assert.equal(detectTunnelLayer(50, 9000, 9000), 'subway');
    // Depressed side lane off footprint is ground (not a tunnel layer).
    assert.equal(detectTunnelLayer(128, 7200, 200), 'ground');
    // Missing z / xy → ground.
    assert.equal(detectTunnelLayer(null, 0, 0), 'ground');
    assert.equal(detectTunnelLayer(50, null, 0), 'ground');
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
    assert.equal(detectTunnelLayer(50, 0, 0, masks), 'subway');
    assert.equal(detectTunnelLayer(160, -6000, -2000, masks), 'rat');
});

test('hero marker hit radius inverse-scales with zoom so stacked portraits separate', () => {
    assert.equal(HERO_RADIUS, 13 * 2.04);
    assert.equal(markerScaleForZoom(1) * HERO_RADIUS, HERO_RADIUS);
    assert.equal(markerScaleForZoom(2) * HERO_RADIUS, HERO_RADIUS / 2);
    assert.equal(markerScaleForZoom(4) * HERO_RADIUS, HERO_RADIUS / 4);

    // Two heroes 40 map-units apart: hit discs overlap at 1× (2·r ≈ 53), separate by 2×+.
    const gap = 40;
    const overlaps = (zoom) => gap < 2 * HERO_RADIUS * markerScaleForZoom(zoom);
    assert.equal(overlaps(1), true);
    assert.equal(overlaps(2), false);
    assert.equal(overlaps(3), false);
    assert.equal(overlaps(4), false);
});
