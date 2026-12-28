// @ts-check
// Elevation, tunnel-layer detection, and portrait opacity for the dynamic map.
// Shared by render.js (browser) and unit tests (Node). Kept free of DOM imports.
//
// Calibrated against Midtown world positions from:
//   • test/fixtures/soultest.dem + livetest_partial.dem (`positions`, `shops`)
//   • Valve replay match 160036352 (`positions`, `shops`, `sinners`) — the
//     reported false down-arrow at 1:04 (player 1, west side lane, z ≈ 128)
//   • research/interactive-map tunnel overlays (midtown_mid_tunnels /
//     midtown_rat_tunnels on the same 1037×1147 canvas at offset (8, 61))
//
// Measured Midtown landmark Z (game-world units):
//   • Secret shops (Curiosity):           z = -144
//   • Purple-pit Sinner's Sacrifices:     z = -32
//   • Deep subway / rat interiors:        z ≈ -896 … 111 (p50 ≈ -12 … -112)
//   • Off-tunnel deep rooms (west edge):  z ≈ 32 … 109
//   • Depressed side-lane floors (York /
//     Sapphire regular ground):           z ≈ 112 … 180 (mode ≈ 128)
//   • Upper street / lane shops / camps:  z ≈ 230 … 400 (mode ≈ 248 … 256;
//     lane shops at 248 / 376; camps ≈ 256)
//   • Urn drop-off (data-reference):      z = 192 (transition / plaza, not a
//     reliable street floor — do not use as the underground ceiling)
//   • Highground / bases / rooftops:      z ≥ 640 (bases ≈ 1200 … 1700)
//
// Soft fog on the tunnel PNGs also paints the surface above passages, so a
// hero only counts as subway/rat (layer *or* down-arrow in the 112–200 band)
// when z is below the street ceiling *and* (x, y) hits the overlay footprint
// (or the pure-JS AABB fallback).

import { BOUNDS, IMAGE } from './map-state.js';

/**
 * z < this → always underground (down-arrow): secret shop, purple pit, deep
 * tunnel interiors and off-tunnel deep rooms. Exclusive upper bound sits in
 * the measured gap below depressed side-lane floors (mode ≈ 128, band ≥ 112).
 */
export const Z_UNDERGROUND_MAX = 112;
/** z >= this → highground (up-arrow). Street fights sit below; bases/roofs above. */
export const Z_HIGHGROUND_MIN = 640;
/**
 * Soft-fog tunnel overlays still paint street-level tiles (~248+). A hero only
 * counts as subway/rat (layer, or down-arrow in the ambiguous band) when z is
 * strictly below this street ceiling — above the depressed-lane band and below
 * the upper-street mode.
 */
export const Z_TUNNEL_CEILING = 200;
/**
 * Within underground / overlapping footprints, mid/subway passages prefer z
 * below this (deep band); higher tunnel-band z prefers rat.
 */
export const Z_SUBWAY_MAX = 112;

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
 * Deep rooms / tunnels (`z < {@link Z_UNDERGROUND_MAX}`) always read underground.
 * Depressed side lanes share ≈ 112–180 with some tunnel passages, so in that
 * band a down-arrow also requires a subway/rat footprint hit below
 * {@link Z_TUNNEL_CEILING}. Pass `x`/`y`/`masks` from render; tests may omit
 * them to assert the pure-Z deep band only.
 *
 * @param {number | null | undefined} z
 * @param {number | null | undefined} [x]
 * @param {number | null | undefined} [y]
 * @param {TunnelMasks | null | undefined} [masks]
 * @returns {ElevationClass} null when z is missing/non-finite
 */
export function classifyElevation(z, x = null, y = null, masks = null) {
    if (!Number.isFinite(z)) return null;
    const wz = /** @type {number} */ (z);
    if (wz < Z_UNDERGROUND_MAX) return 'underground';
    if (wz >= Z_HIGHGROUND_MIN) return 'highground';
    if (
        wz < Z_TUNNEL_CEILING
        && Number.isFinite(x)
        && Number.isFinite(y)
        && (hitsTunnelFootprint('subway', /** @type {number} */ (x), /** @type {number} */ (y), masks)
            || hitsTunnelFootprint('rat', /** @type {number} */ (x), /** @type {number} */ (y), masks))
    ) {
        return 'underground';
    }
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
