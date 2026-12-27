// @ts-check
// Elevation, tunnel-layer detection, and portrait opacity for the dynamic map.
// Shared by render.js (browser) and unit tests (Node). Kept free of DOM imports.
//
// Calibrated against Midtown world positions from test/fixtures/soultest.dem
// (`positions` extract) and docs/data-reference heroes / urn drop-offs, with
// tunnel footprints from research/interactive-map/render_tunnels.py overlays
// (midtown_mid_tunnels / midtown_rat_tunnels on the same 1037×1147 canvas at
// offset (8, 61)):
//
//   • Street / plaza floor clusters around z ≈ 192–350 (urn drop-off example
//     z = 192; soultest surface p50 ≈ 250). Heroes below that sit underground.
//   • Mid / subway tunnels (minimap_midtown_mid_tunnels) are the deeper band:
//     soultest samples that hit the mid overlay at low alpha sit at z ≈ 122–167.
//   • Rat / vent tunnels (minimap_midtown_rat_tunnels) run higher in the
//     underground — station / vent floor — overlapping ≈ 200–320 before street.
//   • Elevated platforms, zip approaches and team bases sit well above street
//     (soultest / data-ref bases ≈ 1200–1700). 640 cleanly separates rooftops
//     from the street cluster (surface p75 ≈ 310).
//
// Soft fog on the tunnel PNGs also paints the surface above passages, so a
// hero only counts as subway/rat when z is below the street ceiling *and*
// (x, y) hits the overlay footprint (or the pure-JS AABB fallback).

import { BOUNDS, IMAGE } from './map-state.js';

/** z < this → underground (down-arrow). Street floor / urn-dropoff ≈ 192. */
export const Z_UNDERGROUND_MAX = 192;
/** z >= this → highground (up-arrow). Street fights sit below; bases/roofs above. */
export const Z_HIGHGROUND_MIN = 640;
/**
 * Soft-fog tunnel overlays still paint street-level tiles. A hero only counts
 * as subway/rat when z is strictly below this street ceiling.
 */
export const Z_TUNNEL_CEILING = 320;
/** Within underground, mid/subway passages prefer z below this when footprints overlap. */
export const Z_SUBWAY_MAX = 200;

/** Portrait opacity when the hero is on the active Map Layer. */
export const LAYER_OPACITY_ACTIVE = 1;
/** Portrait opacity when the hero is on another vertical layer. */
export const LAYER_OPACITY_INACTIVE = 0.4;

/** Alpha on a tunnel overlay that counts as “inside the passage fog”. */
export const TUNNEL_MASK_ALPHA = 40;

/**
 * Axis-aligned world bounds of high-alpha (≥ 200) pixels on each tunnel PNG
 * (see research/interactive-map; same canvas as midtown_base.png). Used as a
 * Node-safe footprint when no ImageData mask is available.
 */
export const TUNNEL_BOUNDS = {
    subway: { minX: -5712, maxX: 5691, minY: -3213, maxY: 3003 },
    rat: { minX: -7077, maxX: 5082, minY: -4263, maxY: 4284 },
};

/** @typedef {'underground' | 'base' | 'highground' | null} ElevationClass */
/** @typedef {'ground' | 'subway' | 'rat'} MapLayer */
/** @typedef {{ subway?: { width: number, height: number, data: Uint8ClampedArray | Uint8Array } | null, rat?: { width: number, height: number, data: Uint8ClampedArray | Uint8Array } | null }} TunnelMasks */

/** World → image pixels (same mapping as render.js). */
export function toImage(x, y) {
    return [IMAGE.x + (x + BOUNDS) / (2 * BOUNDS) * IMAGE.size, IMAGE.y + (BOUNDS - y) / (2 * BOUNDS) * IMAGE.size];
}

/**
 * Classify vertical elevation for the centered portrait arrow.
 * @param {number | null | undefined} z
 * @returns {ElevationClass} null when z is missing/non-finite
 */
export function classifyElevation(z) {
    if (!Number.isFinite(z)) return null;
    if (/** @type {number} */ (z) < Z_UNDERGROUND_MAX) return 'underground';
    if (/** @type {number} */ (z) >= Z_HIGHGROUND_MIN) return 'highground';
    return 'base';
}

/**
 * @param {{ minX: number, maxX: number, minY: number, maxY: number }} box
 * @param {number} x
 * @param {number} y
 */
function inBounds(box, x, y) {
    return x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY;
}

/**
 * Sample overlay alpha at a world position. Returns 0 when the mask is missing
 * or the point is outside the canvas.
 * @param {{ width: number, height: number, data: Uint8ClampedArray | Uint8Array } | null | undefined} mask
 * @param {number} x
 * @param {number} y
 */
export function tunnelMaskAlpha(mask, x, y) {
    if (!mask?.data || mask.width !== IMAGE.width || mask.height !== IMAGE.height) return 0;
    const [ix, iy] = toImage(x, y);
    const px = Math.round(ix);
    const py = Math.round(iy);
    if (px < 0 || py < 0 || px >= mask.width || py >= mask.height) return 0;
    return mask.data[(mask.width * py + px) * 4 + 3] ?? 0;
}

/**
 * Whether (x, y) falls on a tunnel footprint.
 * Prefers a loaded PNG alpha mask; falls back to the calibrated AABB.
 * @param {'subway' | 'rat'} which
 * @param {number} x
 * @param {number} y
 * @param {TunnelMasks | null | undefined} masks
 */
export function hitsTunnelFootprint(which, x, y, masks) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    const mask = masks?.[which];
    if (mask?.data) return tunnelMaskAlpha(mask, x, y) >= TUNNEL_MASK_ALPHA;
    return inBounds(TUNNEL_BOUNDS[which], x, y);
}

/**
 * Detect the hero's vertical map layer for opacity / Map Layer filtering.
 * @param {number | null | undefined} z
 * @param {number | null | undefined} x
 * @param {number | null | undefined} y
 * @param {TunnelMasks | null | undefined} [masks]
 * @returns {MapLayer}
 */
export function detectTunnelLayer(z, x, y, masks = null) {
    if (!Number.isFinite(z) || /** @type {number} */ (z) >= Z_TUNNEL_CEILING) return 'ground';
    if (!Number.isFinite(x) || !Number.isFinite(y)) return 'ground';
    const wx = /** @type {number} */ (x);
    const wy = /** @type {number} */ (y);
    const wz = /** @type {number} */ (z);
    const onSubway = hitsTunnelFootprint('subway', wx, wy, masks);
    const onRat = hitsTunnelFootprint('rat', wx, wy, masks);
    if (onSubway && onRat) return wz < Z_SUBWAY_MAX ? 'subway' : 'rat';
    if (onSubway) return 'subway';
    if (onRat) return 'rat';
    // Deep underground off the soft-fog footprint still reads as subway (mid tunnels).
    if (wz < Z_UNDERGROUND_MAX) return 'subway';
    return 'ground';
}

/**
 * Portrait opacity for the active Map Layer view.
 * @param {MapLayer} heroLayer
 * @param {MapLayer} activeLayer
 */
export function portraitOpacityForLayer(heroLayer, activeLayer) {
    return heroLayer === activeLayer ? LAYER_OPACITY_ACTIVE : LAYER_OPACITY_INACTIVE;
}

/**
 * Sample RGBA ImageData from a loaded image for tunnel footprint hit-tests.
 * Returns null on SecurityError (tainted canvas under CSP sandbox) or any other
 * failure so callers fall back to {@link TUNNEL_BOUNDS} without aborting draw().
 *
 * @param {CanvasImageSource} img
 * @param {number} width
 * @param {number} height
 * @param {{ createCanvas: (width: number, height: number) => { getContext: (type: '2d', attrs?: object) => any } }} factory
 * @returns {ImageData | { width: number, height: number, data: Uint8ClampedArray | Uint8Array } | null}
 */
export function readTunnelMaskData(img, width, height, factory) {
    try {
        const canvas = factory.createCanvas(width, height);
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return null;
        ctx.drawImage(img, 0, 0, width, height);
        return ctx.getImageData(0, 0, width, height);
    } catch {
        return null;
    }
}
