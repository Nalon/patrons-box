/** Pure Studio composition rules: what Preview shows, in which order, and what is sent to Program. */
// Kept free of runtime imports so `node --test` can load it directly (type stripping).

export type Position = { x: number; y: number; width: number; height: number; scale?: number; opacity?: number };

/**
 * Preview layers, back to front: every Program layer, plus the staged source when it is not live yet.
 * `order` is the producer's pending layer order; a layer it doesn't name goes on top.
 */
export function previewRoutes(liveRoutes: readonly string[], staged: string, order: readonly string[] = []): string[] {
  const routes = [...liveRoutes];
  if (staged && !routes.includes(staged)) routes.push(staged);
  return [
    ...order.filter((route) => routes.includes(route)),
    ...routes.filter((route) => !order.includes(route)),
  ];
}

/** Swap a layer with its neighbour: `step` 1 moves it forward, -1 back. */
export function moveLayer(routes: readonly string[], route: string, step: 1 | -1): string[] {
  const next = [...routes];
  const from = next.indexOf(route);
  const to = from + step;
  if (from < 0 || to < 0 || to >= next.length) return next;
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** Take a layer out of the stack and put it back in at `index`. */
export function moveLayerTo(routes: readonly string[], route: string, index: number): string[] {
  if (!routes.includes(route)) return [...routes];
  const next = routes.filter((other) => other !== route);
  next.splice(Math.max(0, index), 0, route);
  return next;
}

/** A row of the Layers list, measured before a drag moves anything. */
export type RowBox = { top: number; height: number };

/**
 * Where a row dragged `dy` px would land: the slot it takes, that slot's top, and how far each row moves to make room.
 * It passes a neighbour once its leading edge is over the neighbour's middle.
 */
export function rowDrag(rows: readonly RowBox[], from: number, dy: number): { to: number; slotTop: number; shifts: number[] } {
  const dragged = rows[from];
  const top = dragged.top + dy;
  const bottom = top + dragged.height;
  const middle = (row: RowBox) => row.top + row.height / 2;
  let to = from;
  while (to < rows.length - 1 && bottom > middle(rows[to + 1])) to += 1;
  while (to > 0 && top < middle(rows[to - 1])) to -= 1;

  const gap = rows.length > 1 ? rows[1].top - rows[0].top - rows[0].height : 0;
  const room = dragged.height + gap;
  const shifts = rows.map((_, index) => {
    if (index > from && index <= to) return -room;
    if (index < from && index >= to) return room;
    return 0;
  });
  const slotTop = to > from ? rows[to].top + rows[to].height - dragged.height : rows[to].top;
  return { to, slotTop, shifts };
}

export type TransitionPlan = {
  broadcastSources: string[];
  positions: Array<{ route: string; position: Position }>;
};

/** Program becomes the Preview composition: its layers, their order, and every pending position of those layers. */
export function transitionPlan({
  liveRoutes,
  staged,
  order,
  pending,
}: {
  liveRoutes: readonly string[];
  staged: string;
  order?: readonly string[];
  pending: Readonly<Record<string, Position | undefined>>;
}): TransitionPlan {
  const broadcastSources = previewRoutes(liveRoutes, staged, order);
  const positions = broadcastSources
    .filter((route) => pending[route])
    .map((route) => ({ route, position: pending[route] as Position }));
  return { broadcastSources, positions };
}
