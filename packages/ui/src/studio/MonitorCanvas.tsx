import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { NativeSize, SourceTransform } from '@/api/types';
import {
  HANDLES,
  effectiveBox,
  moveTransform,
  normalizeTransform,
  resizeFromHandle,
  sameTransform,
  snapTransform,
  type ResizeHandle,
  type Transform,
} from '@/studio/geometry';
import { SourceLayer } from '@/studio/SourceLayer';

export type LayerSpec = {
  route: string;
  href: string;
  transform: SourceTransform;
  native: NativeSize;
};

/** Lamp of a monitor: red on air, green in Preview, amber when Preview and OBS don't show what the board does. */
export type Tally = 'program' | 'preview' | 'warn' | 'off';

type Props = {
  label: string;
  tally: Tally;
  /** What the lamp means right now, in words. */
  status: string;
  emptyTitle: string;
  emptyHint: string;
  layers: LayerSpec[];
  selectedRoute: string;
  locked?: boolean;
  /** The layers are set up but hidden from viewers. */
  blank?: boolean;
  onSelect: (route: string) => void;
  onCommit: (route: string, transform: Transform) => void;
  onTransformPreview?: (route: string, transform: Transform | null) => void;
};

type DragState = {
  mode: 'move' | 'resize';
  handle?: ResizeHandle;
  route: string;
  startX: number;
  startY: number;
  startTransform: Transform;
  scale: number;
  free: boolean;
  alt: boolean;
};

export function MonitorCanvas({
  label,
  tally,
  status,
  emptyTitle,
  emptyHint,
  layers,
  selectedRoute,
  locked = false,
  blank = false,
  onSelect,
  onCommit,
  onTransformPreview,
}: Props) {
  const screenRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const selectionRef = useRef<HTMLDivElement>(null);
  const guidesRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [liveTransform, setLiveTransform] = useState<Transform | null>(null);
  const [guides, setGuides] = useState<Array<{ axis: 'x' | 'y'; at: number }>>([]);

  const nativeFor = useCallback((route: string) => (
    layers.find((item) => item.route === route)?.native
  ), [layers]);

  const layoutStage = useCallback(() => {
    const screen = screenRef.current;
    const stage = stageRef.current;
    if (!screen || !stage) return 1;
    const next = Math.min(screen.clientWidth / 1920, screen.clientHeight / 1080);
    stage.style.width = '1920px';
    stage.style.height = '1080px';
    stage.style.left = `${(screen.clientWidth - 1920 * next) / 2}px`;
    stage.style.top = `${(screen.clientHeight - 1080 * next) / 2}px`;
    stage.style.transform = `scale(${next})`;
    setScale(next || 1);
    return next || 1;
  }, []);

  useEffect(() => {
    layoutStage();
    const screen = screenRef.current;
    if (!screen) return;
    const observer = new ResizeObserver(() => layoutStage());
    observer.observe(screen);
    return () => observer.disconnect();
  }, [layoutStage, layers.length]);

  const transformFor = useCallback((route: string) => {
    if (drag?.route === route && liveTransform) return liveTransform;
    const layer = layers.find((item) => item.route === route);
    return normalizeTransform(layer?.transform, layer?.native);
  }, [drag, liveTransform, layers]);

  useEffect(() => {
    const selection = selectionRef.current;
    const screen = screenRef.current;
    if (!selection || !screen) return;
    if (!selectedRoute || !layers.some((layer) => layer.route === selectedRoute)) {
      selection.hidden = true;
      return;
    }
    const box = effectiveBox(transformFor(selectedRoute), nativeFor(selectedRoute));
    const originX = (screen.clientWidth - 1920 * scale) / 2;
    const originY = (screen.clientHeight - 1080 * scale) / 2;
    selection.hidden = false;
    selection.style.left = `${originX + box.x * scale}px`;
    selection.style.top = `${originY + box.y * scale}px`;
    selection.style.width = `${box.width * scale}px`;
    selection.style.height = `${box.height * scale}px`;
    selection.classList.toggle('locked', !!locked);
  }, [selectedRoute, layers, scale, locked, transformFor, liveTransform, nativeFor]);

  useEffect(() => {
    const root = guidesRef.current;
    if (!root || !screenRef.current) return;
    root.replaceChildren();
    const screen = screenRef.current;
    const originX = (screen.clientWidth - 1920 * scale) / 2;
    const originY = (screen.clientHeight - 1080 * scale) / 2;
    for (const guide of guides) {
      const el = document.createElement('div');
      el.className = `snap-guide ${guide.axis === 'x' ? 'vertical' : 'horizontal'}`;
      if (guide.axis === 'x') el.style.left = `${originX + guide.at * scale}px`;
      else el.style.top = `${originY + guide.at * scale}px`;
      root.appendChild(el);
    }
  }, [guides, scale]);

  const hitTest = useCallback((clientX: number, clientY: number) => {
    const screen = screenRef.current;
    if (!screen || !scale) return '';
    const originX = (screen.clientWidth - 1920 * scale) / 2;
    const originY = (screen.clientHeight - 1080 * scale) / 2;
    const rect = screen.getBoundingClientRect();
    const x = (clientX - rect.left - originX) / scale;
    const y = (clientY - rect.top - originY) / scale;
    for (let i = layers.length - 1; i >= 0; i -= 1) {
      const layer = layers[i];
      const box = effectiveBox(transformFor(layer.route), layer.native);
      if (x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height) {
        return layer.route;
      }
    }
    return '';
  }, [layers, scale, transformFor]);

  const siblingsOf = useCallback((route: string) => (
    layers.filter((layer) => layer.route !== route).map((layer) => transformFor(layer.route))
  ), [layers, transformFor]);

  const beginDrag = (
    event: ReactPointerEvent,
    mode: 'move' | 'resize',
    route: string,
    handle?: ResizeHandle,
  ) => {
    if (locked || !route) return;
    event.preventDefault();
    event.stopPropagation();
    screenRef.current?.focus({ preventScroll: true }); // so the arrow keys work after a click
    onSelect(route);
    const startTransform = transformFor(route);
    setDrag({
      mode,
      handle,
      route,
      startX: event.clientX,
      startY: event.clientY,
      startTransform,
      scale,
      free: event.shiftKey,
      alt: event.altKey,
    });
    setLiveTransform(startTransform);
    (event.target as HTMLElement).setPointerCapture?.(event.pointerId);
  };

  useEffect(() => {
    if (!drag) return;
    const native = nativeFor(drag.route);

    const onMove = (event: PointerEvent) => {
      const dx = (event.clientX - drag.startX) / drag.scale;
      const dy = (event.clientY - drag.startY) / drag.scale;
      let next: Transform;
      if (drag.mode === 'resize' && drag.handle) {
        next = resizeFromHandle(drag.startTransform, drag.handle, dx, dy, {
          free: event.shiftKey || drag.free,
        }, native);
      } else {
        next = moveTransform(drag.startTransform, dx, dy, native);
      }
      const snapped = snapTransform(next, siblingsOf(drag.route), {
        enabled: !(event.altKey || drag.alt),
      }, native);
      setLiveTransform(snapped.transform);
      setGuides(snapped.guides);
      onTransformPreview?.(drag.route, snapped.transform);
    };

    const onUp = () => {
      onTransformPreview?.(drag.route, null);
      // A plain click only selects the layer.
      if (liveTransform && !sameTransform(liveTransform, drag.startTransform, native)) onCommit(drag.route, liveTransform);
      setDrag(null);
      setLiveTransform(null);
      setGuides([]);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [drag, liveTransform, onCommit, onTransformPreview, siblingsOf, nativeFor]);

  const nudge = (event: ReactKeyboardEvent) => {
    const step = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[event.key];
    if (!step || locked || !layers.some((layer) => layer.route === selectedRoute)) return;
    event.preventDefault();
    const by = event.shiftKey ? 10 : 1;
    onCommit(selectedRoute, moveTransform(transformFor(selectedRoute), step[0] * by, step[1] * by, nativeFor(selectedRoute)));
  };

  const hasContent = layers.length > 0;
  // Fixed DOM order, stacked by z-index: moving an iframe in the DOM would reload it.
  const mounted = layers.map((layer, index) => ({ ...layer, zIndex: index })).sort((a, b) => (a.route < b.route ? -1 : 1));

  return (
    <section className="monitor" data-tally={tally} aria-label={label}>
      <div className="tally-bar">
        <h2>{label}</h2>
        <span className="tally-status">{status}</span>
        <span className="tally-layers">
          {locked ? 'Locked · ' : ''}
          {hasContent ? `${layers.length} layer${layers.length === 1 ? '' : 's'}` : 'Clear'}
        </span>
      </div>
      <div
        ref={screenRef}
        className={`monitor-screen${hasContent && !locked ? ' editing' : ''}${locked ? ' locked-on-air' : ''}${blank ? ' blank' : ''}`}
        tabIndex={hasContent && !locked ? 0 : -1}
        aria-label={`${label} canvas. Drag a layer, or move the selected one with the arrow keys`}
        onKeyDown={nudge}
        onPointerDown={(event) => {
          if (locked) return;
          const route = hitTest(event.clientX, event.clientY);
          if (!route) return;
          beginDrag(event, 'move', route);
        }}
      >
        <div ref={stageRef} className="monitor-stage" hidden={!hasContent}>
          {mounted.map((layer) => {
            const transform = layer.route === drag?.route && liveTransform
              ? liveTransform
              : normalizeTransform(layer.transform, layer.native);
            return (
              <SourceLayer
                key={layer.route}
                route={layer.route}
                href={layer.href}
                transform={transform}
                native={layer.native}
                zIndex={layer.zIndex}
                selected={layer.route === selectedRoute}
              />
            );
          })}
        </div>
        <div className="monitor-empty" hidden={hasContent}>
          <strong>{emptyTitle}</strong>
          <span>{emptyHint}</span>
        </div>
        <div ref={guidesRef} className="snap-guides" aria-hidden="true" />
        <div ref={selectionRef} className="layer-selection" hidden>
          <div
            className="layer-body"
            data-resize="move"
            onPointerDown={(event) => beginDrag(event, 'move', selectedRoute)}
          />
          {HANDLES.map((handle) => (
            <button
              key={handle}
              type="button"
              className="resize-handle"
              data-handle={handle}
              aria-label={`Resize ${handle}`}
              onPointerDown={(event) => beginDrag(event, 'resize', selectedRoute, handle)}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
