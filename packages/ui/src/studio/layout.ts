/** Pure layout math for Studio /broadcast layers — kept 1:1 with `/static/broadcast-layout.js`. */
// Canvas coordinates are always 1920×1080. Each module source has a native pixel size
// (from module.json `size`); the iframe stays at that size and is CSS-scaled into its layer box.
// Omitted width/height default to that native size so lower-thirds stay 1:1. Studio `scale`
// expands the `.layer` wrapper so overflow:hidden never clips a zoomed iframe.

export const CANVAS_WIDTH = 1920;
export const CANVAS_HEIGHT = 1080;
export const DEFAULT_NATIVE = Object.freeze({ width: CANVAS_WIDTH, height: CANVAS_HEIGHT });

function finiteNumber(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function positiveNumber(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export type LayoutTransform = {
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
};

export type NativeSize = { width: number; height: number };

/**
 * Normalize a Studio transform.
 * Omitted or invalid `width` / `height` default to the module's native size
 * (itself 1920×1080 when the source size is missing).
 */
export function normalizeLayoutTransform(
  transform: Partial<LayoutTransform> | null | undefined = {},
  nativeSize: Partial<NativeSize> | null | undefined = {},
): LayoutTransform {
  const raw = transform && typeof transform === 'object' && !Array.isArray(transform) ? transform : {};
  const native = normalizeNativeSize(nativeSize);
  return {
    x: finiteNumber(raw.x, 0),
    y: finiteNumber(raw.y, 0),
    width: positiveNumber(raw.width, native.width),
    height: positiveNumber(raw.height, native.height),
    scale: positiveNumber(raw.scale, 1),
  };
}

/** Native module source size (declared OBS size), defaulting to full HD. */
export function normalizeNativeSize(nativeSize: Partial<NativeSize> | null | undefined = {}): NativeSize {
  const raw = nativeSize && typeof nativeSize === 'object' && !Array.isArray(nativeSize) ? nativeSize : {};
  return {
    width: positiveNumber(raw.width, DEFAULT_NATIVE.width),
    height: positiveNumber(raw.height, DEFAULT_NATIVE.height),
  };
}

/**
 * Percentage box for a layer wrapper inside the 1920×1080 canvas.
 * `scale` is applied to the wrapper so the overflow:hidden layer grows with the zoom.
 */
export function layerBox(
  transform: Partial<LayoutTransform> | null | undefined = {},
  nativeSize: Partial<NativeSize> | null | undefined = {},
) {
  const t = normalizeLayoutTransform(transform, nativeSize);
  const effectiveWidth = t.width * t.scale;
  const effectiveHeight = t.height * t.scale;
  return {
    leftPct: (t.x / CANVAS_WIDTH) * 100,
    topPct: (t.y / CANVAS_HEIGHT) * 100,
    widthPct: (effectiveWidth / CANVAS_WIDTH) * 100,
    heightPct: (effectiveHeight / CANVAS_HEIGHT) * 100,
    x: t.x,
    y: t.y,
    width: t.width,
    height: t.height,
    scale: t.scale,
    effectiveWidth,
    effectiveHeight,
  };
}

/**
 * Pixel size of the layer wrapper given the OBS stage (viewport) size, or measured wrapper dims.
 * Stage-derived sizes include `t.scale`. Measured clientWidth/clientHeight already reflect it.
 */
export function wrapperPixels(
  transform: Partial<LayoutTransform> | null | undefined = {},
  stageOrWrapper: {
    width?: number;
    height?: number;
    clientWidth?: number;
    clientHeight?: number;
    wrapperW?: number;
    wrapperH?: number;
  } = {},
  nativeSize: Partial<NativeSize> | null | undefined = {},
) {
  const t = normalizeLayoutTransform(transform, nativeSize);
  const measured = stageOrWrapper;
  if (Number.isFinite(measured.clientWidth) && (measured.clientWidth ?? 0) > 0
    && Number.isFinite(measured.clientHeight) && (measured.clientHeight ?? 0) > 0) {
    return { wrapperW: measured.clientWidth as number, wrapperH: measured.clientHeight as number };
  }
  if (Number.isFinite(measured.wrapperW) && (measured.wrapperW ?? 0) > 0
    && Number.isFinite(measured.wrapperH) && (measured.wrapperH ?? 0) > 0) {
    return { wrapperW: measured.wrapperW as number, wrapperH: measured.wrapperH as number };
  }
  const stageWidth = positiveNumber(measured.width, CANVAS_WIDTH);
  const stageHeight = positiveNumber(measured.height, CANVAS_HEIGHT);
  return {
    wrapperW: stageWidth * ((t.width * t.scale) / CANVAS_WIDTH),
    wrapperH: stageHeight * ((t.height * t.scale) / CANVAS_HEIGHT),
  };
}

/**
 * CSS scale factors so a native-sized iframe fills the (already scale-adjusted) wrapper.
 * Do not multiply by `t.scale` again: wrapperW/wrapperH already include it.
 */
export function iframeScale(
  transform: Partial<LayoutTransform> | null | undefined = {},
  nativeSize: Partial<NativeSize> | null | undefined = {},
  stageOrWrapper: Parameters<typeof wrapperPixels>[1] = {},
) {
  const native = normalizeNativeSize(nativeSize);
  const t = normalizeLayoutTransform(transform, native);
  const { wrapperW, wrapperH } = wrapperPixels(t, stageOrWrapper, native);
  return {
    scaleX: wrapperW / native.width,
    scaleY: wrapperH / native.height,
    wrapperW,
    wrapperH,
    nativeWidth: native.width,
    nativeHeight: native.height,
    scale: t.scale,
  };
}

/**
 * Full layout for one broadcast layer: percentage box + iframe native size + scale.
 */
export function computeLayerLayout(
  transform: Partial<LayoutTransform> | null | undefined = {},
  nativeSize: Partial<NativeSize> | null | undefined = {},
  stageOrWrapper: Parameters<typeof wrapperPixels>[1] = {},
) {
  const native = normalizeNativeSize(nativeSize);
  const box = layerBox(transform, native);
  const scaled = iframeScale(transform, native, stageOrWrapper);
  return { ...box, ...scaled };
}
