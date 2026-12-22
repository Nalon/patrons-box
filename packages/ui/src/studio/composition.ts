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
