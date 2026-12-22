/** Pure Studio canvas geometry: clamp, aspect resize, magnetic snap (1920×1080). */

export const CANVAS_W = 1920;
export const CANVAS_H = 1080;
export const MIN_W = 120;
export const MIN_H = 80;
export const SNAP_PX = 8;

export const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
export type ResizeHandle = (typeof HANDLES)[number];

export type Transform = {
  x: number;
  y: number;
  width: number;
  height: number;
  scale?: number;
  /** 0 to 1; left out when the layer is solid. */
  opacity?: number;
};

/** Default transform — native module size when known, else full HD (matches broadcast-layout). */
export function defaultTransform(native?: { width?: number; height?: number }): Transform {
  const width = Number.isFinite(Number(native?.width)) && Number(native!.width) > 0
    ? Math.trunc(Number(native!.width)) : CANVAS_W;
  const height = Number.isFinite(Number(native?.height)) && Number(native!.height) > 0
    ? Math.trunc(Number(native!.height)) : CANVAS_H;
  return { x: 0, y: 0, width, height };
}

/** Normalize a saved or draft transform; omitted width/height fall back to native size. */
export function normalizeTransform(
  raw: Partial<Transform> | null | undefined,
  native?: { width?: number; height?: number },
): Transform {
  const base = defaultTransform(native);
  if (!raw || typeof raw !== 'object') return { ...base };
  const x = Number.isFinite(Number(raw.x)) ? Math.trunc(Number(raw.x)) : base.x;
  const y = Number.isFinite(Number(raw.y)) ? Math.trunc(Number(raw.y)) : base.y;
  const width = Number.isFinite(Number(raw.width)) && Number(raw.width) > 0
    ? Math.trunc(Number(raw.width)) : base.width;
  const height = Number.isFinite(Number(raw.height)) && Number(raw.height) > 0
    ? Math.trunc(Number(raw.height)) : base.height;
  const out: Transform = { x, y, width, height };
  if (raw.scale != null && Number.isFinite(Number(raw.scale))) out.scale = Number(raw.scale);
  if (raw.opacity != null && Number.isFinite(Number(raw.opacity))) out.opacity = Math.min(1, Math.max(0, Number(raw.opacity)));
  return out;
}

/** Visual box on the 1920×1080 canvas after Studio `scale` (matches broadcast layerBox). */
export function effectiveBox(transform: Partial<Transform> | null | undefined, native?: { width?: number; height?: number }) {
  const t = normalizeTransform(transform, native);
  const scale = t.scale ?? 1;
  return { x: t.x, y: t.y, width: t.width * scale, height: t.height * scale, scale };
}

export function positionPayload(
  transform: Transform,
  native?: { width?: number; height?: number },
): Transform {
  const t = normalizeTransform(transform, native);
  const out: Transform = { x: t.x, y: t.y, width: t.width, height: t.height };
  if (t.scale != null && t.scale !== 1) out.scale = t.scale;
  if (t.opacity != null && t.opacity !== 1) out.opacity = t.opacity;
  return out;
}

export function sameTransform(
  a: Partial<Transform> | null | undefined,
  b: Partial<Transform> | null | undefined,
  native?: { width?: number; height?: number },
): boolean {
  const left = normalizeTransform(a, native);
  const right = normalizeTransform(b, native);
  return left.x === right.x && left.y === right.y
    && left.width === right.width && left.height === right.height
    && (left.scale ?? 1) === (right.scale ?? 1)
    && (left.opacity ?? 1) === (right.opacity ?? 1);
}

export function clampTransform(
  raw: Partial<Transform>,
  native?: { width?: number; height?: number },
): Transform {
  const t = normalizeTransform(raw, native);
  let { x, y, width, height } = t;
  width = Math.max(MIN_W, Math.min(CANVAS_W * 4, width));
  height = Math.max(MIN_H, Math.min(CANVAS_H * 4, height));
  const minX = MIN_W - width;
  const maxX = CANVAS_W - MIN_W;
  const minY = MIN_H - height;
  const maxY = CANVAS_H - MIN_H;
  x = Math.max(minX, Math.min(maxX, x));
  y = Math.max(minY, Math.min(maxY, y));
  x = Math.max(1 - CANVAS_W, Math.min(CANVAS_W - 1, x));
  y = Math.max(1 - CANVAS_H, Math.min(CANVAS_H - 1, y));
  const out: Transform = { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
  if (t.scale != null) out.scale = t.scale;
  if (t.opacity != null) out.opacity = t.opacity;
  return out;
}

function applyAspect(width: number, height: number, ratio: number, lockWidth: boolean) {
  if (!(ratio > 0)) return { width, height };
  // Both minimums at once, so a small graphic stops shrinking instead of changing shape.
  const locked = Math.max(lockWidth ? width : height * ratio, MIN_W, MIN_H * ratio);
  return { width: locked, height: locked / ratio };
}

/** Set one side and let the other follow the graphic's own shape. */
export function withSide(
  raw: Partial<Transform>,
  side: 'width' | 'height',
  value: number,
  native?: { width?: number; height?: number },
): Transform {
  const t = normalizeTransform(raw, native);
  const base = defaultTransform(native);
  return clampTransform({ ...t, ...applyAspect(value, value, base.width / base.height, side === 'width') }, native);
}

/** True when the box is a different shape from the graphic, beyond whole-pixel rounding, so it is drawn stretched. */
export function isStretched(raw: Partial<Transform>, native?: { width?: number; height?: number }): boolean {
  const t = normalizeTransform(raw, native);
  const base = defaultTransform(native);
  return Math.abs(t.width - t.height * (base.width / base.height)) > 1
    && Math.abs(t.height - t.width * (base.height / base.width)) > 1;
}

export function resizeFromHandle(
  startRaw: Partial<Transform>,
  handle: ResizeHandle,
  dx: number,
  dy: number,
  { free = false }: { free?: boolean } = {},
  native?: { width?: number; height?: number },
): Transform {
  const start = normalizeTransform(startRaw, native);
  const scaleFactor = start.scale ?? 1;
  // Resize in effective (visual) space so handles on the scale-expanded layer track 1:1.
  const startW = start.width * scaleFactor;
  const startH = start.height * scaleFactor;
  // The graphic's own shape, so resizing also straightens out a layer that was stretched before.
  const ratio = native?.width && native?.height ? native.width / native.height : startW / startH;
  const lockAspect = !free;
  let { x, y } = start;
  let width = startW;
  let height = startH;
  const right = x + width;
  const bottom = y + height;

  if (handle.includes('e')) width = startW + dx;
  if (handle.includes('w')) {
    width = startW - dx;
    x = right - width;
  }
  if (handle.includes('s')) height = startH + dy;
  if (handle.includes('n')) {
    height = startH - dy;
    y = bottom - height;
  }

  if (lockAspect) {
    const corner = handle.length === 2;
    const fromWidth = corner ? Math.abs(dx) >= Math.abs(dy) : handle === 'e' || handle === 'w';
    ({ width, height } = applyAspect(width, height, ratio, fromWidth));
    if (handle.includes('w')) x = right - width;
    if (handle.includes('n')) y = bottom - height;
  }

  width = Math.max(MIN_W, width);
  height = Math.max(MIN_H, height);
  if (handle.includes('w')) x = right - width;
  if (handle.includes('n')) y = bottom - height;

  return clampTransform({
    x,
    y,
    width: width / scaleFactor,
    height: height / scaleFactor,
    scale: start.scale,
    opacity: start.opacity,
  }, native);
}

export function moveTransform(
  startRaw: Partial<Transform>,
  dx: number,
  dy: number,
  native?: { width?: number; height?: number },
): Transform {
  const start = normalizeTransform(startRaw, native);
  return clampTransform({ ...start, x: start.x + dx, y: start.y + dy }, native);
}

function collectSnapTargets(siblings: Array<Partial<Transform>> = []) {
  const xs = [0, CANVAS_W / 2, CANVAS_W];
  const ys = [0, CANVAS_H / 2, CANVAS_H];
  for (const raw of siblings) {
    const t = effectiveBox(raw);
    xs.push(t.x, t.x + t.width / 2, t.x + t.width);
    ys.push(t.y, t.y + t.height / 2, t.y + t.height);
  }
  return { xs, ys };
}

function nearestSnap(value: number, targets: number[], threshold: number) {
  let best: { target: number; delta: number } | null = null;
  for (const target of targets) {
    const delta = target - value;
    if (Math.abs(delta) <= threshold && (best == null || Math.abs(delta) < Math.abs(best.delta))) {
      best = { target, delta };
    }
  }
  return best;
}

export function snapTransform(
  raw: Partial<Transform>,
  siblings: Array<Partial<Transform>> = [],
  { enabled = true, threshold = SNAP_PX }: { enabled?: boolean; threshold?: number } = {},
  native?: { width?: number; height?: number },
): { transform: Transform; guides: Array<{ axis: 'x' | 'y'; at: number }> } {
  const logical = normalizeTransform(raw, native);
  if (!enabled) return { transform: clampTransform(logical, native), guides: [] };

  const t = effectiveBox(logical, native);
  const { xs, ys } = collectSnapTargets(siblings);
  const pointsX = [
    { key: 'left', value: t.x },
    { key: 'center', value: t.x + t.width / 2 },
    { key: 'right', value: t.x + t.width },
  ];
  const pointsY = [
    { key: 'top', value: t.y },
    { key: 'middle', value: t.y + t.height / 2 },
    { key: 'bottom', value: t.y + t.height },
  ];

  let shiftX = 0;
  let guideX: number | null = null;
  for (const point of pointsX) {
    const hit = nearestSnap(point.value, xs, threshold);
    if (!hit) continue;
    if (guideX == null || Math.abs(hit.delta) < Math.abs(shiftX)) {
      shiftX = hit.delta;
      guideX = hit.target;
    }
  }

  let shiftY = 0;
  let guideY: number | null = null;
  for (const point of pointsY) {
    const hit = nearestSnap(point.value, ys, threshold);
    if (!hit) continue;
    if (guideY == null || Math.abs(hit.delta) < Math.abs(shiftY)) {
      shiftY = hit.delta;
      guideY = hit.target;
    }
  }

  const guides: Array<{ axis: 'x' | 'y'; at: number }> = [];
  if (guideX != null) guides.push({ axis: 'x', at: guideX });
  if (guideY != null) guides.push({ axis: 'y', at: guideY });

  return {
    transform: clampTransform({ ...logical, x: logical.x + shiftX, y: logical.y + shiftY }, native),
    guides,
  };
}
