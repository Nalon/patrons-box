// @ts-check
// Pure zoom / pan math for the Map Replay report. The OBS browser source never uses this.
// Coordinates are canvas / IMAGE space (1037×1147). The transform drawn into the 2D context is
//   screen = map * scale + (tx, ty)
// so the inverse is map = (screen - t) / scale. Pan is clamped so the map never shows void.

/** @typedef {{ scale: number, tx: number, ty: number }} Viewport */

export const MIN_SCALE = 1;
export const MAX_SCALE = 4;
/** Multiplicative step for the − / + buttons. */
export const BUTTON_FACTOR = 1.25;
/** Base multiplicative step for one wheel notch (further scaled by |deltaY|). */
export const WHEEL_FACTOR = 1.08;

/** @type {Viewport} */
export const IDENTITY = Object.freeze({ scale: 1, tx: 0, ty: 0 });

/**
 * @param {Partial<Viewport> | null | undefined} value
 * @returns {Viewport}
 */
export function normalizeViewport(value) {
    const scale = Number(value?.scale);
    const tx = Number(value?.tx);
    const ty = Number(value?.ty);
    return {
        scale: Number.isFinite(scale) && scale > 0 ? scale : 1,
        tx: Number.isFinite(tx) ? tx : 0,
        ty: Number.isFinite(ty) ? ty : 0,
    };
}

/** Reset to 1× centred. */
export function resetViewport() {
    return { scale: 1, tx: 0, ty: 0 };
}

/**
 * Clamp translation so the scaled map always covers the viewport.
 * `tx ∈ [width * (1 - scale), 0]`, `ty ∈ [height * (1 - scale), 0]`.
 * @param {Viewport} viewport
 * @param {number} width
 * @param {number} height
 * @returns {Viewport}
 */
export function clampPan(viewport, width, height) {
    const { scale } = normalizeViewport(viewport);
    const minTx = width * (1 - scale);
    const minTy = height * (1 - scale);
    const tx = Number(viewport.tx);
    const ty = Number(viewport.ty);
    return {
        scale,
        tx: Math.min(0, Math.max(minTx, Number.isFinite(tx) ? tx : 0)),
        ty: Math.min(0, Math.max(minTy, Number.isFinite(ty) ? ty : 0)),
    };
}

/**
 * Zoom by `factor` while keeping the map point under `(x, y)` (screen / canvas space) stationary.
 * @param {Viewport} viewport
 * @param {{ x: number, y: number, factor: number, width: number, height: number, minScale?: number, maxScale?: number }} options
 * @returns {Viewport}
 */
export function zoomAt(viewport, options) {
    const current = normalizeViewport(viewport);
    const minScale = options.minScale ?? MIN_SCALE;
    const maxScale = options.maxScale ?? MAX_SCALE;
    const factor = Number(options.factor);
    if (!Number.isFinite(factor) || factor <= 0) return clampPan(current, options.width, options.height);
    const nextScale = Math.min(maxScale, Math.max(minScale, current.scale * factor));
    if (nextScale === current.scale) return clampPan(current, options.width, options.height);
    const mapX = (options.x - current.tx) / current.scale;
    const mapY = (options.y - current.ty) / current.scale;
    return clampPan({
        scale: nextScale,
        tx: options.x - mapX * nextScale,
        ty: options.y - mapY * nextScale,
    }, options.width, options.height);
}

/**
 * Button zoom toward the centre of the map.
 * @param {Viewport} viewport
 * @param {{ direction: 1 | -1, width: number, height: number, factor?: number, minScale?: number, maxScale?: number }} options
 */
export function zoomByButton(viewport, options) {
    const factor = options.factor ?? BUTTON_FACTOR;
    return zoomAt(viewport, {
        x: options.width / 2,
        y: options.height / 2,
        factor: options.direction < 0 ? 1 / factor : factor,
        width: options.width,
        height: options.height,
        minScale: options.minScale,
        maxScale: options.maxScale,
    });
}

/**
 * Smooth wheel zoom toward the cursor. `deltaY` < 0 zooms in (usual mouse-wheel convention).
 * @param {Viewport} viewport
 * @param {{ x: number, y: number, deltaY: number, width: number, height: number, wheelFactor?: number, minScale?: number, maxScale?: number }} options
 */
export function zoomByWheel(viewport, options) {
    const base = options.wheelFactor ?? WHEEL_FACTOR;
    const delta = Number(options.deltaY);
    if (!Number.isFinite(delta) || delta === 0) return clampPan(normalizeViewport(viewport), options.width, options.height);
    // One notch ≈ 100; keep steps gentle for trackpads that send many small deltas.
    const steps = Math.max(0.25, Math.min(3, Math.abs(delta) / 100));
    const factor = delta < 0 ? base ** steps : (1 / base) ** steps;
    return zoomAt(viewport, {
        x: options.x,
        y: options.y,
        factor,
        width: options.width,
        height: options.height,
        minScale: options.minScale,
        maxScale: options.maxScale,
    });
}

/**
 * @param {Viewport} viewport
 * @param {{ dx: number, dy: number, width: number, height: number }} options
 */
export function panBy(viewport, options) {
    const current = normalizeViewport(viewport);
    return clampPan({
        scale: current.scale,
        tx: current.tx + options.dx,
        ty: current.ty + options.dy,
    }, options.width, options.height);
}

/** Inverse of the canvas transform: screen / canvas → logical map (IMAGE) space. */
export function screenToMap(viewport, x, y) {
    const { scale, tx, ty } = normalizeViewport(viewport);
    return { x: (x - tx) / scale, y: (y - ty) / scale };
}

/** Forward transform: logical map → screen / canvas space. */
export function mapToScreen(viewport, x, y) {
    const { scale, tx, ty } = normalizeViewport(viewport);
    return { x: x * scale + tx, y: y * scale + ty };
}

export function canZoomOut(viewport, minScale = MIN_SCALE) {
    return normalizeViewport(viewport).scale > minScale + 1e-9;
}

export function canZoomIn(viewport, maxScale = MAX_SCALE) {
    return normalizeViewport(viewport).scale < maxScale - 1e-9;
}

export function canReset(viewport) {
    const { scale, tx, ty } = normalizeViewport(viewport);
    return scale > 1 + 1e-9 || Math.abs(tx) > 1e-9 || Math.abs(ty) > 1e-9;
}

/** Compact live readout, e.g. `1×`, `1.25×`, `2.5×`. */
export function formatScale(scale) {
    const value = Number(scale);
    if (!Number.isFinite(value) || value <= 0) return '1×';
    const rounded = Math.round(value * 100) / 100;
    const text = Number.isInteger(rounded) ? String(rounded) : String(rounded);
    return `${text}×`;
}

/**
 * Inverse scale for hero portraits / rings / elevation arrows / health bars /
 * hit-test radii when the map is zoomed in. At 1× (and when zooming is not
 * finite) markers keep their native map-space size so OBS `/m/dynamic-map/map`
 * is unchanged; above 1× they shrink as `1 / zoom` so stacked heroes separate
 * on screen while staying crisp in screen pixels under `ctx.scale(zoom, zoom)`.
 *
 * @param {number} zoom
 * @returns {number}
 */
export function markerScaleForZoom(zoom) {
    const value = Number(zoom);
    if (!Number.isFinite(value) || value <= 1) return 1;
    return 1 / value;
}
