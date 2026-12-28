import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    BUTTON_FACTOR,
    IDENTITY,
    MAX_SCALE,
    MIN_SCALE,
    canReset,
    canZoomIn,
    canZoomOut,
    clampPan,
    formatScale,
    mapToScreen,
    markerScaleForZoom,
    normalizeViewport,
    panBy,
    resetViewport,
    screenToMap,
    zoomAt,
    zoomByButton,
    zoomByWheel,
} from '../../modules/dynamic-map/sources/viewport.js';
import { HERO_RADIUS } from '../../modules/dynamic-map/sources/render.js';

const W = 600;
const H = 664;

const approx = (actual, expected, eps = 1e-9) => {
    assert.ok(Number.isFinite(actual), `expected finite, got ${actual}`);
    assert.ok(Math.abs(actual - expected) <= eps, `${actual} ≈ ${expected}`);
};

test('normalizeViewport fills defaults and rejects non-finite / non-positive scale', () => {
    assert.deepEqual(normalizeViewport(null), IDENTITY);
    assert.deepEqual(normalizeViewport({}), IDENTITY);
    assert.deepEqual(normalizeViewport({ scale: 0, tx: 3, ty: 4 }), { scale: 1, tx: 3, ty: 4 });
    assert.deepEqual(normalizeViewport({ scale: -2, tx: NaN, ty: Infinity }), { scale: 1, tx: 0, ty: 0 });
    assert.deepEqual(normalizeViewport({ scale: 2.5, tx: -10, ty: -20 }), { scale: 2.5, tx: -10, ty: -20 });
});

test('resetViewport returns 1× centred', () => {
    assert.deepEqual(resetViewport(), { scale: 1, tx: 0, ty: 0 });
});

test('clampPan keeps tx/ty inside [size*(1-scale), 0]', () => {
    assert.deepEqual(clampPan({ scale: 1, tx: -50, ty: 20 }, W, H), { scale: 1, tx: 0, ty: 0 });
    assert.deepEqual(clampPan({ scale: 2, tx: 10, ty: 10 }, W, H), { scale: 2, tx: 0, ty: 0 });
    assert.deepEqual(clampPan({ scale: 2, tx: -10_000, ty: -10_000 }, W, H), {
        scale: 2,
        tx: W * (1 - 2),
        ty: H * (1 - 2),
    });
    const mid = clampPan({ scale: 2, tx: -100, ty: -200 }, W, H);
    assert.equal(mid.tx, -100);
    assert.equal(mid.ty, -200);
});

test('zoomAt keeps the map point under the cursor stationary', () => {
    const cursor = { x: 150, y: 200 };
    const start = { scale: 1, tx: 0, ty: 0 };
    const mapBefore = screenToMap(start, cursor.x, cursor.y);
    const next = zoomAt(start, { ...cursor, factor: 2, width: W, height: H });
    assert.equal(next.scale, 2);
    const mapAfter = screenToMap(next, cursor.x, cursor.y);
    approx(mapAfter.x, mapBefore.x);
    approx(mapAfter.y, mapBefore.y);
    // Forward: the same map point still projects to the cursor.
    const screen = mapToScreen(next, mapBefore.x, mapBefore.y);
    approx(screen.x, cursor.x);
    approx(screen.y, cursor.y);
});

test('zoomAt clamps to min/max and still clamps pan at the edges', () => {
    const atMin = zoomAt(IDENTITY, { x: 0, y: 0, factor: 0.5, width: W, height: H });
    assert.equal(atMin.scale, MIN_SCALE);
    assert.equal(atMin.tx, 0);
    assert.equal(atMin.ty, 0);

    const atMax = zoomAt(IDENTITY, { x: W, y: H, factor: 100, width: W, height: H });
    assert.equal(atMax.scale, MAX_SCALE);
    // Zooming toward the bottom-right corner pins that corner.
    approx(atMax.tx, W * (1 - MAX_SCALE));
    approx(atMax.ty, H * (1 - MAX_SCALE));
});

test('zoomByButton steps by BUTTON_FACTOR toward centre and disables at bounds', () => {
    let vp = IDENTITY;
    assert.equal(canZoomOut(vp), false);
    assert.equal(canZoomIn(vp), true);
    assert.equal(canReset(vp), false);

    vp = zoomByButton(vp, { direction: 1, width: W, height: H });
    approx(vp.scale, BUTTON_FACTOR);
    assert.equal(canZoomOut(vp), true);
    assert.equal(canReset(vp), true);

    // Centre-anchored: translation recentres the map.
    approx(vp.tx, (W / 2) * (1 - BUTTON_FACTOR));
    approx(vp.ty, (H / 2) * (1 - BUTTON_FACTOR));

    vp = zoomByButton(vp, { direction: -1, width: W, height: H });
    approx(vp.scale, 1);
    approx(vp.tx, 0);
    approx(vp.ty, 0);

    // Climb to max.
    for (let i = 0; i < 20; i++) vp = zoomByButton(vp, { direction: 1, width: W, height: H });
    assert.equal(vp.scale, MAX_SCALE);
    assert.equal(canZoomIn(vp), false);
    assert.equal(canZoomOut(vp), true);
});

test('zoomByWheel zooms in on negative deltaY and out on positive', () => {
    const cursor = { x: 100, y: 80 };
    const zoomed = zoomByWheel(IDENTITY, { ...cursor, deltaY: -100, width: W, height: H });
    assert.ok(zoomed.scale > 1);
    const map = screenToMap(IDENTITY, cursor.x, cursor.y);
    const after = screenToMap(zoomed, cursor.x, cursor.y);
    approx(after.x, map.x);
    approx(after.y, map.y);

    const back = zoomByWheel(zoomed, { ...cursor, deltaY: 100, width: W, height: H });
    approx(back.scale, 1, 1e-6);
});

test('panBy moves when zoomed and is a no-op at 1× (clamped)', () => {
    assert.deepEqual(panBy(IDENTITY, { dx: -40, dy: -50, width: W, height: H }), IDENTITY);

    const zoomed = { scale: 2, tx: -100, ty: -120 };
    const moved = panBy(zoomed, { dx: -50, dy: 30, width: W, height: H });
    assert.equal(moved.scale, 2);
    assert.equal(moved.tx, -150);
    assert.equal(moved.ty, -90);

    // Hitting the far edge clamps.
    const edge = panBy({ scale: 2, tx: 0, ty: 0 }, { dx: 500, dy: 500, width: W, height: H });
    assert.equal(edge.tx, 0);
    assert.equal(edge.ty, 0);
    const other = panBy({ scale: 2, tx: 0, ty: 0 }, { dx: -10_000, dy: -10_000, width: W, height: H });
    assert.equal(other.tx, W * (1 - 2));
    assert.equal(other.ty, H * (1 - 2));
});

test('screenToMap / mapToScreen are inverses at any zoom/pan', () => {
    const cases = [
        IDENTITY,
        { scale: 2, tx: -100, ty: -150 },
        { scale: 3.5, tx: W * (1 - 3.5), ty: H * (1 - 3.5) },
        clampPan({ scale: 2.5, tx: -80, ty: -200 }, W, H),
    ];
    for (const vp of cases) {
        for (const [x, y] of [[0, 0], [W / 2, H / 2], [W - 1, H - 1], [123, 456]]) {
            const map = screenToMap(vp, x, y);
            const screen = mapToScreen(vp, map.x, map.y);
            approx(screen.x, x);
            approx(screen.y, y);
            const roundTrip = screenToMap(vp, ...Object.values(mapToScreen(vp, map.x, map.y)));
            approx(roundTrip.x, map.x);
            approx(roundTrip.y, map.y);
        }
    }
});

test('formatScale prints a compact multiplier readout', () => {
    assert.equal(formatScale(1), '1×');
    assert.equal(formatScale(1.25), '1.25×');
    assert.equal(formatScale(2.5), '2.5×');
    assert.equal(formatScale(4), '4×');
    assert.equal(formatScale(NaN), '1×');
});

test('hit-test style: a logical hero under a zoomed+panned screen point maps back exactly', () => {
    // Hero portrait centre in logical IMAGE space.
    const hero = { x: 420, y: 510, r: 26 };
    let vp = zoomAt(IDENTITY, { x: hero.x, y: hero.y, factor: 2.5, width: W, height: H });
    vp = panBy(vp, { dx: -60, dy: 40, width: W, height: H });
    // Where the hero appears on screen after zoom+pan:
    const screen = mapToScreen(vp, hero.x, hero.y);
    const back = screenToMap(vp, screen.x, screen.y);
    approx(back.x, hero.x);
    approx(back.y, hero.y);
    // A pointer on that screen pixel is inside the portrait radius in map space.
    assert.ok(Math.hypot(back.x - hero.x, back.y - hero.y) < hero.r);
});

test('markerScaleForZoom inverse-scales hero markers above 1× and is identity at 1×', () => {
    assert.equal(markerScaleForZoom(1), 1);
    assert.equal(markerScaleForZoom(2), 0.5);
    assert.equal(markerScaleForZoom(4), 0.25);
    assert.equal(markerScaleForZoom(1.25), 0.8);
    assert.equal(markerScaleForZoom(0.5), 1); // cannot zoom out below 1× in Map Replay
    assert.equal(markerScaleForZoom(NaN), 1);
    assert.equal(markerScaleForZoom(Infinity), 1);
    assert.equal(markerScaleForZoom(undefined), 1);
});

test('heroHits radius tracks markerScaleForZoom so hover matches the drawn portrait at 1×–4×', () => {
    for (const zoom of [1, 2, 3, 4]) {
        const r = HERO_RADIUS * markerScaleForZoom(zoom);
        assert.equal(r, HERO_RADIUS / (zoom > 1 ? zoom : 1));
        // Screen-space radius under ctx.scale(zoom) stays native HERO_RADIUS pixels.
        approx(r * zoom, HERO_RADIUS);
    }
    // Stacked heroes 40 map-units apart: overlap at 1×, separate once zoomed.
    const gap = 40;
    assert.ok(gap < 2 * HERO_RADIUS * markerScaleForZoom(1));
    assert.ok(gap > 2 * HERO_RADIUS * markerScaleForZoom(3));
    assert.ok(gap > 2 * HERO_RADIUS * markerScaleForZoom(4));
});
