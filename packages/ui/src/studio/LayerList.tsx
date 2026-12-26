import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { moveLayer, moveLayerTo, rowDrag, type RowBox } from '@/studio/composition';

export type LayerRow = { route: string; title: string; module: string; live: boolean };

/** Pointer travel, in px, that turns a click into a drag. */
const DRAG_THRESHOLD = 4;

type Drag = { route: string; from: number; dy: number; rows: RowBox[]; /** Row order when the drag began. */ order: string };

/** Studio's Layers list, front layer first. Drag a row, or use its arrows, to change the order. */
export function LayerList({ id, layers, selectedRoute, busy, onSelect, onReorder, onRemove }: {
  id: string;
  layers: LayerRow[];
  selectedRoute: string;
  busy: boolean;
  onSelect: (route: string) => void;
  /** Gets every route in its new order, front first. */
  onReorder: (routes: string[]) => void;
  onRemove: (route: string) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  const [dragState, setDrag] = useState<Drag | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  /** The click that ends a drag must not also select the layer. */
  const skipClick = useRef(false);

  const routes = layers.map((layer) => layer.route);
  const order = routes.join();
  const latest = useRef({ routes, order, onReorder });
  useEffect(() => { latest.current = { routes, order, onReorder }; });
  useEffect(() => () => stopRef.current?.(), []);

  // The measured rows are only good for the list they were measured in: a layer that comes or goes ends the drag.
  const drag = dragState?.order === order ? dragState : null;

  // Set on the elements: the page's CSP rules out style attributes.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || !drag) return;
    const { from, dy } = drag;
    const { slotTop, shifts } = rowDrag(drag.rows, from, dy);
    const elements = [...list.querySelectorAll<HTMLElement>('.active-layer')];
    elements.forEach((element, index) => {
      element.style.transform = `translateY(${index === from ? dy : shifts[index]}px)`;
    });
    if (slotRef.current) {
      slotRef.current.style.height = `${drag.rows[from].height}px`;
      slotRef.current.style.transform = `translateY(${slotTop}px)`;
    }
  }, [drag]);
  const dragging = !!drag;
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || !dragging) return;
    return () => {
      for (const element of list.querySelectorAll<HTMLElement>('.active-layer')) element.style.transform = '';
    };
  }, [dragging]);

  const startDrag = (event: ReactPointerEvent<HTMLDivElement>, route: string, from: number) => {
    const target = event.target as Element;
    if (event.button !== 0 || !event.isPrimary || target.closest('.text-button')) return;
    // Elsewhere on the row, a touch scrolls the page.
    if (event.pointerType === 'touch' && !target.closest('.active-layer-grip')) return;
    event.stopPropagation(); // Studio clears the selection on a press beside the layers.
    if (busy || layers.length < 2) return;

    const list = listRef.current;
    if (!list) return;
    stopRef.current?.();
    const row = event.currentTarget;
    const { pointerId, clientY: startY } = event;
    const listTop = () => list.getBoundingClientRect().top;
    // Measured from the list, so the row stays under the pointer when the page scrolls.
    const grabbedAt = startY - listTop();
    let current: Drag | null = null;

    const controller = new AbortController();
    const { signal } = controller;
    const stop = () => {
      controller.abort();
      stopRef.current = null;
      setDrag(null);
    };
    stopRef.current = stop;

    window.addEventListener('pointermove', (move) => {
      if (move.pointerId !== pointerId) return;
      if (!current) {
        if (Math.abs(move.clientY - startY) < DRAG_THRESHOLD) return;
        const top = listTop();
        const rows = [...list.querySelectorAll('.active-layer')].map((element) => {
          const box = element.getBoundingClientRect();
          return { top: box.top - top, height: box.height };
        });
        current = { route, from, dy: 0, rows, order };
        skipClick.current = true;
        // Clear once the click that follows the release has been dispatched, also after Esc.
        const release = () => {
          window.removeEventListener('pointerup', release);
          window.removeEventListener('pointercancel', release);
          setTimeout(() => { skipClick.current = false; });
        };
        window.addEventListener('pointerup', release);
        window.addEventListener('pointercancel', release);
        row.setPointerCapture(pointerId); // keeps the drag alive over the graphics' iframes
      }
      const { rows } = current;
      const last = rows[rows.length - 1];
      const lowest = rows[0].top - rows[from].top;
      const highest = last.top + last.height - rows[from].top - rows[from].height;
      const dy = Math.min(highest, Math.max(lowest, move.clientY - listTop() - grabbedAt));
      current = { ...current, dy };
      setDrag(current);
    }, { signal });
    window.addEventListener('pointerup', (up) => {
      if (up.pointerId !== pointerId) return;
      const done = current;
      stop();
      if (!done || done.order !== latest.current.order) return;
      const { to } = rowDrag(done.rows, from, done.dy);
      if (to !== from) latest.current.onReorder(moveLayerTo(latest.current.routes, route, to));
    }, { signal });
    window.addEventListener('pointercancel', (cancel) => { if (cancel.pointerId === pointerId) stop(); }, { signal });
    window.addEventListener('keydown', (key) => { if (key.key === 'Escape') stop(); }, { signal });
  };

  return (
    <div
      ref={listRef}
      id={id}
      className={`layer-list${drag ? ' dragging' : ''}`}
      role="list"
      onClickCapture={(event) => { if (skipClick.current) event.stopPropagation(); }}
    >
      {layers.length === 0 ? <p className="muted" id="active-layers-empty">No layers yet.</p> : null}
      {drag ? <div ref={slotRef} className="layer-drop-slot" aria-hidden="true" /> : null}
      {layers.map(({ route, title, module, live }, index) => {
        const label = module ? `${module} / ${title}` : title;
        const selected = route === selectedRoute;
        const dragged = drag?.route === route;
        return (
          <div
            className={`active-layer${live ? ' live' : ''}${selected ? ' selected' : ''}${dragged ? ' dragged' : ''}`}
            key={route}
            role="listitem"
            onPointerDown={(event) => startDrag(event, route, index)}
          >
            <span className="active-layer-grip" aria-hidden="true" title="Drag to reorder">⠿</span>
            <button type="button" className="active-layer-select" aria-pressed={selected} onClick={() => onSelect(route)}>
              <span className="active-layer-title">{title}</span>
              <small>{module}{live ? null : <span className="tag">Staged</span>}</small>
            </button>
            <button
              type="button"
              className="text-button"
              aria-label={`Bring ${label} forward`}
              title="Bring forward"
              disabled={busy || index === 0}
              onClick={() => onReorder(moveLayer(routes, route, -1))}
            >
              ▲
            </button>
            <button
              type="button"
              className="text-button"
              aria-label={`Send ${label} back`}
              title="Send back"
              disabled={busy || index === layers.length - 1}
              onClick={() => onReorder(moveLayer(routes, route, 1))}
            >
              ▼
            </button>
            <button
              type="button"
              className="text-button"
              disabled={busy}
              title={live ? 'Take it off Program now' : 'Take it off Preview'}
              onClick={() => onRemove(route)}
            >
              {live ? 'Remove' : 'Unstage'}
            </button>
          </div>
        );
      })}
    </div>
  );
}
