import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAddMatch } from '@/state/AddMatch';
import { useLive } from '@/state/LiveStore';
import { useTheme } from '@/theme/ThemeProvider';
import { routeKey, sourcePath, sourceUrl, withTheme } from '@/lib/urls';
import {
  clampTransform,
  defaultTransform,
  normalizeTransform,
  positionPayload,
  sameTransform,
  type Transform,
} from '@/studio/geometry';
import { MonitorCanvas, type LayerSpec } from '@/studio/MonitorCanvas';
import { MatchBanner } from '@/studio/MatchBanner';
import { MatchControls } from '@/studio/MatchControls';
import { PositionCard } from '@/studio/PositionCard';
import { SourceOptionsCard } from '@/studio/SourceOptionsCard';
import { moveLayer, previewRoutes, transitionPlan } from '@/studio/composition';
import { post } from '@/api/client';
import type { AppSettings } from '@/api/types';

const LOCK_KEY = 'patrons-box-lock-on-air';

export function StudioPage() {
  const { snapshot, modules, command, run, notify, sourceSizeFor } = useLive();
  const openAddMatch = useAddMatch();
  const location = useLocation();
  const navigate = useNavigate();
  const { theme } = useTheme();
  const settings = snapshot?.settings ?? {};
  const program = snapshot?.program ?? '';
  const programs = snapshot?.programs ?? [];

  // What the producer last picked. `armed` / `stagedRoute` / the edit paths below drop a pick whose module is gone.
  // `armed` is the source whose options are open; it stays open when the highlight is cleared, so unsaved options survive.
  const [armedPick, setArmed] = useState('');
  const [staged, setStaged] = useState('');
  /** The one highlighted layer, on Preview or on Program, never both. */
  const [selection, setSelection] = useState<{ board: 'preview' | 'program'; route: string } | null>(null);
  const [draftOptions, setDraftOptions] = useState<{ route: string; values: Record<string, string> } | null>(null);
  const [previewPositions, setPreviewPositions] = useState<Record<string, Transform>>({});
  /** Pending layer order, back to front. Empty: same as Program. */
  const [previewOrder, setPreviewOrder] = useState<string[]>([]);
  const [demo, setDemo] = useState(false);
  const [lockOnAir, setLockOnAir] = useState(() => localStorage.getItem(LOCK_KEY) === '1');
  const [busy, setBusy] = useState(false);
  const [draftPreview, setDraftPreview] = useState<{ route: string; transform: Transform } | null>(null);
  const [draftProgram, setDraftProgram] = useState<{ route: string; transform: Transform } | null>(null);

  const sourceEntries = useMemo(() => {
    const map = new Map<string, { title: string; module: string; moduleId: string; sourceId: string }>();
    for (const mod of modules) {
      for (const source of mod.sources ?? []) {
        map.set(sourcePath(mod.id, source.id), {
          title: source.title,
          module: mod.name,
          moduleId: mod.id,
          sourceId: source.id,
        });
      }
    }
    return map;
  }, [modules]);

  const liveRoutes = useMemo(() => {
    const routes = Array.isArray(settings.broadcastSources) && settings.broadcastSources.length
      ? settings.broadcastSources
      : (program ? [program] : []);
    const seen = new Set<string>();
    const out: string[] = [];
    for (const route of routes) {
      const path = routeKey(route);
      if (!path || seen.has(path)) continue;
      seen.add(path);
      out.push(path);
    }
    return out;
  }, [settings.broadcastSources, program]);

  const known = (path: string) => (sourceEntries.has(path) || liveRoutes.includes(path) ? path : '');
  const armed = known(armedPick);

  const select = useCallback((board: 'preview' | 'program', route: string) => {
    setArmed(route);
    setSelection({ board, route });
  }, []);

  // A click beside the layers clears the highlight. Controls and the settings of the selected layer keep it.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element;
      if (event.button !== 0 || target === document.documentElement) return; // the page's scrollbar
      if (target.closest('button, a, input, select, textarea, label, summary, .studio-side, .drawer, [role="dialog"]')) return;
      setSelection(null);
    };
    // Layers stop the event when they are picked, so it only gets here for clicks beside them.
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, []);

  // Modules → "Configure in Studio" names the source to stage.
  const requested = (location.state as { source?: string } | null)?.source ?? '';
  useEffect(() => {
    if (!requested || !sourceEntries.has(requested)) return;
    setStaged(requested);
    select('preview', requested);
    navigate(location.pathname, { replace: true, state: null });
  }, [requested, sourceEntries, navigate, location.pathname, select]);

  const onDraftOptions = useCallback((route: string, values: Record<string, string> | null) => {
    setDraftOptions((prev) => (values ? { route, values } : prev?.route === route ? null : prev));
  }, []);

  const savedPosition = useCallback((path: string) => (
    normalizeTransform(settings.sourcePositions?.[path], sourceSizeFor(path))
  ), [settings.sourcePositions, sourceSizeFor]);

  const previewTransform = useCallback((path: string) => {
    if (draftPreview?.route === path) return draftPreview.transform;
    const native = sourceSizeFor(path);
    return normalizeTransform(previewPositions[path] ?? savedPosition(path), native);
  }, [draftPreview, previewPositions, savedPosition, sourceSizeFor]);

  const programTransform = useCallback((path: string) => {
    if (draftProgram?.route === path) return draftProgram.transform;
    return savedPosition(path);
  }, [draftProgram, savedPosition]);

  const withDemo = useCallback((url: string) => {
    if (!demo) return url;
    const next = new URL(url, window.location.origin);
    next.searchParams.set('demo', '1');
    return next.pathname + next.search;
  }, [demo]);

  const themed = useCallback((url: string) => withTheme(url, theme), [theme]);

  const layerUrl = useCallback((path: string) => (
    programs.find((route) => routeKey(route) === path) ?? sourceUrl(path, settings as AppSettings, program)
  ), [programs, settings, program]);

  const stagedRoute = staged && sourceEntries.has(staged) ? staged : '';

  const previewUrl = useCallback((path: string) => {
    if (draftOptions?.route !== path) return layerUrl(path);
    const query = new URLSearchParams(Object.entries(draftOptions.values).filter(([, value]) => value !== ''));
    return query.size ? `${path}?${query}` : path;
  }, [draftOptions, layerUrl]);

  const previewLayers: LayerSpec[] = useMemo(() => (
    previewRoutes(liveRoutes, stagedRoute, previewOrder).map((path) => ({
      route: path,
      href: themed(withDemo(previewUrl(path))),
      transform: previewTransform(path),
      native: sourceSizeFor(path),
    }))
  ), [liveRoutes, stagedRoute, previewOrder, themed, withDemo, previewUrl, previewTransform, sourceSizeFor]);

  const programLayers: LayerSpec[] = useMemo(() => (
    liveRoutes.map((path) => ({
      route: path,
      href: themed(layerUrl(path)),
      transform: programTransform(path),
      native: sourceSizeFor(path),
    }))
  ), [liveRoutes, themed, layerUrl, programTransform, sourceSizeFor]);

  const pendingEdits = useMemo(() => {
    const out: Record<string, Transform> = {};
    for (const [path, position] of Object.entries(previewPositions)) {
      if (!sameTransform(position, savedPosition(path), sourceSizeFor(path))) out[path] = position;
    }
    return out;
  }, [previewPositions, savedPosition, sourceSizeFor]);
  const pendingCount = previewLayers.filter((layer) => pendingEdits[layer.route]).length;

  const broadcastUrl = `${window.location.origin}/broadcast`;

  const commitProgramPosition = async (path: string, transform: Transform, reset = false) => {
    const native = sourceSizeFor(path);
    // Hold the new position until the server confirms it, so the layer doesn't jump back in between.
    const draft = { route: path, transform };
    setDraftProgram(draft);
    setBusy(true);
    try {
      const result = await post<{ settings: AppSettings; program: string }>('settings', {
        positionSource: path,
        position: reset ? null : positionPayload(transform, native),
      });
      if (!reset) {
        const saved = result.settings?.sourcePositions?.[path];
        const payload = positionPayload(transform, native);
        if (!saved || saved.x !== payload.x || saved.y !== payload.y || (saved.opacity ?? 1) !== (payload.opacity ?? 1)) {
          throw new Error('The server did not save the position. Restart Patron’s Box to load the positioning update.');
        }
      }
      if (reset) notify('Position reset');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not save the position', true);
    } finally {
      setBusy(false);
      setDraftProgram((current) => (current === draft ? null : current));
    }
  };

  const onPreviewCommit = (route: string, transform: Transform) => {
    setPreviewPositions((prev) => ({ ...prev, [route]: clampTransform(transform, sourceSizeFor(route)) }));
    setDraftPreview(null);
  };

  const onProgramCommit = (route: string, transform: Transform) => {
    void commitProgramPosition(route, clampTransform(transform, sourceSizeFor(route)));
  };

  const forgetOrder = (path: string) => setPreviewOrder((prev) => prev.filter((route) => route !== path));

  const toggleLive = async (path: string, force?: boolean) => {
    const on = force ?? !liveRoutes.includes(path);
    const next = on
      ? [...liveRoutes.filter((route) => route !== path), path]
      : liveRoutes.filter((route) => route !== path);
    setBusy(true);
    try {
      await command('settings', { broadcastSources: next });
      forgetOrder(path); // it went live on top, or left
      if (on) {
        select('program', path);
      } else if (staged === path) {
        setStaged('');
      }
    } catch {
      /* notified */
    } finally {
      setBusy(false);
    }
  };

  const picked = (board: 'preview' | 'program', layers: LayerSpec[]) => (
    selection?.board === board && layers.some((layer) => layer.route === selection.route) ? selection.route : ''
  );
  const editPreviewPath = picked('preview', previewLayers);
  const editProgramPath = picked('program', programLayers);

  const plan = transitionPlan({ liveRoutes, staged: stagedRoute, order: previewOrder, pending: pendingEdits });
  const changesProgram = plan.positions.length > 0 || plan.broadcastSources.join() !== liveRoutes.join();
  const orderChanged = plan.broadcastSources.filter((route) => liveRoutes.includes(route)).join() !== liveRoutes.join();
  const stagedNew = !!stagedRoute && !liveRoutes.includes(stagedRoute);

  const sendToProgram = async () => {
    if (!plan.broadcastSources.length) return;
    const [first, ...rest] = plan.positions.map(({ route, position }) => ({
      positionSource: route,
      position: positionPayload(position, sourceSizeFor(route)),
    }));
    setBusy(true);
    try {
      // The server takes one position per call: the composition goes first so every route is active.
      await command('settings', { broadcastSources: plan.broadcastSources, ...first });
      for (const edit of rest) await command('settings', edit);
      setPreviewPositions((prev) => {
        const copy = { ...prev };
        for (const route of plan.broadcastSources) delete copy[route];
        return copy;
      });
      setPreviewOrder([]);
      setStaged('');
      notify('Program updated');
    } catch {
      /* notified */
    } finally {
      setBusy(false);
    }
  };

  const clearProgram = async () => {
    setBusy(true);
    await run('settings', { broadcastSources: [] }, 'Program cleared');
    setBusy(false);
  };

  const stage = (path: string) => {
    // Picking the staged source again takes it back off Preview.
    const unstage = staged === path && armed === path && !liveRoutes.includes(path);
    if (path !== staged && !liveRoutes.includes(path)) forgetOrder(path); // a newly staged source starts on top
    setStaged(unstage ? '' : path);
    setArmed(unstage ? '' : path);
    setSelection(unstage ? null : { board: 'preview', route: path });
  };

  const discardPreview = () => {
    setStaged('');
    setPreviewOrder([]);
    setPreviewPositions({});
    if (!liveRoutes.includes(armed)) { setArmed(''); setSelection(null); }
  };

  const titleOf = (path: string) => sourceEntries.get(path)?.title ?? path;

  return (
    <div className="studio-page">
      <div className="page-header">
        <div>
          <h1>Studio<span>.</span></h1>
          <p>Set up graphics in Preview, then send them to Program, which is what OBS shows.</p>
        </div>
        <button type="button" className="primary" onClick={openAddMatch}><span aria-hidden="true">＋</span> Add match</button>
      </div>

      <MatchBanner />

      <div className="studio-toolbar card">
        <div className="input-combo obs-url">
          <input aria-label="Global OBS browser source URL" readOnly value={broadcastUrl} />
          <button
            type="button"
            className="secondary"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(broadcastUrl);
                notify('URL copied');
              } catch {
                notify('Copy the OBS URL from the field', true);
              }
            }}
          >
            Copy URL
          </button>
        </div>
        <div className="studio-toolbar-end">
          <label className="check slim" title="Stops Program layers from being dragged or resized by accident">
            <input
              type="checkbox"
              checked={lockOnAir}
              onChange={(event) => {
                const next = event.target.checked;
                setLockOnAir(next);
                localStorage.setItem(LOCK_KEY, next ? '1' : '0');
              }}
            />
            Lock On-Air
          </label>
          <label className="check slim" title="Shows a sample match in Preview only. Program is never affected.">
            <input type="checkbox" checked={demo} onChange={(event) => setDemo(event.target.checked)} />
            Sample data in Preview
          </label>
          <span className={`tag${liveRoutes.length ? ' good' : ''}`} id="air-badge">
            {liveRoutes.length
              ? (liveRoutes.length === 1
                ? `${sourceEntries.get(liveRoutes[0])?.module ?? ''} / ${sourceEntries.get(liveRoutes[0])?.title ?? liveRoutes[0]}`
                : `${liveRoutes.length} layers on air`)
              : 'Nothing on air'}
          </span>
        </div>
      </div>

      <div className="studio-boards">
        <MonitorCanvas
          label="Preview"
          emptyTitle="No source selected"
          emptyHint="Choose a source to stage it on Preview."
          layers={previewLayers}
          selectedRoute={editPreviewPath}
          onSelect={(route) => select('preview', route)}
          onCommit={onPreviewCommit}
          onTransformPreview={(route, transform) => {
            setDraftPreview(transform ? { route, transform } : null);
          }}
        />
        <MonitorCanvas
          label="Program"
          emptyTitle="Program clear"
          emptyHint="Send Preview to Program, or choose Go live on a source."
          layers={programLayers}
          selectedRoute={editProgramPath}
          locked={lockOnAir}
          onSelect={(route) => select('program', route)}
          onCommit={onProgramCommit}
          onTransformPreview={(route, transform) => {
            setDraftProgram(transform ? { route, transform } : null);
          }}
        />
      </div>

      <div className="transition-bar">
        <button type="button" className="primary send-btn" disabled={busy || !changesProgram} title="Make Program match Preview: layers, positions and order" onClick={() => void sendToProgram()}>
          Send to Program
        </button>
        {pendingCount ? (
          <span className="tag warning" id="preview-pending">
            {pendingCount} Preview edit{pendingCount === 1 ? '' : 's'} not on Program
          </span>
        ) : null}
        {orderChanged ? <span className="tag warning">Layer order not on Program</span> : null}
        {stagedNew ? <span className="tag">1 source staged</span> : null}
        <button
          type="button"
          className="text-button"
          disabled={busy || !(pendingCount || orderChanged || stagedNew)}
          onClick={discardPreview}
        >
          Discard Preview changes
        </button>
        <button type="button" className="text-button" disabled={!liveRoutes.length || busy} onClick={() => void clearProgram()}>
          Clear Program
        </button>
      </div>

      <div className="studio-body">
        <div className="studio-column">
          <section className="card">
            <header className="card-head">
              <div>
                <h2>Sources</h2>
                <p>Pick a source to stage it in Preview, or put it straight on Program.</p>
              </div>
            </header>
            <div id="broadcast-choices">
              {modules.filter((mod) => (mod.sources?.length ?? 0) > 0).map((mod) => (
                <div className="source-group" key={mod.id}>
                  <h4>{mod.name}</h4>
                  {mod.sources.map((source) => {
                    const path = sourcePath(mod.id, source.id);
                    const liveOn = liveRoutes.includes(path);
                    return (
                      <div className="source-row" key={path}>
                        <button
                          type="button"
                          className="source-choice"
                          aria-pressed={path === armed}
                          data-on-air={liveOn}
                          onClick={() => stage(path)}
                        >
                          <span aria-hidden="true">◈</span> {source.title}
                          {path === stagedRoute && !liveOn ? <span className="tag">Staged</span> : null}
                        </button>
                        <button
                          type="button"
                          className="source-live-toggle"
                          aria-pressed={liveOn}
                          disabled={busy}
                          title={liveOn ? 'On Program. Click to take it off' : 'Put this source on Program now'}
                          onClick={() => void toggleLive(path)}
                        >
                          {liveOn ? 'LIVE' : 'Go live'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              ))}
              {!modules.some((mod) => mod.sources?.length) ? (
                <p className="muted">Enable a module with browser sources.</p>
              ) : null}
            </div>

            <header className="card-head card-head-spaced">
              <div>
                <h2>Layers</h2>
                <p>Front layer first. A new order shows in Preview until you send it to Program.</p>
              </div>
              <span className="nav-count">{previewLayers.length || ''}</span>
            </header>
            <div id="active-layers-list" role="list">
              {previewLayers.length === 0 ? <p className="muted" id="active-layers-empty">No layers yet.</p> : null}
              {[...previewLayers].reverse().map(({ route: path }, index) => {
                const entry = sourceEntries.get(path);
                const label = entry ? `${entry.module} / ${entry.title}` : path;
                const selected = path === selection?.route;
                const liveOn = liveRoutes.includes(path);
                const move = (step: 1 | -1) => setPreviewOrder(moveLayer(plan.broadcastSources, path, step));
                return (
                  <div className={`active-layer${selected ? ' selected' : ''}`} key={path} role="listitem">
                    <button
                      type="button"
                      className="active-layer-select"
                      aria-pressed={selected}
                      onClick={() => select('preview', path)}
                    >
                      {label}
                      {liveOn ? null : <span className="tag">Staged</span>}
                    </button>
                    <button
                      type="button"
                      className="text-button"
                      aria-label={`Bring ${label} forward`}
                      title="Bring forward"
                      disabled={busy || index === 0}
                      onClick={() => move(1)}
                    >
                      ▲
                    </button>
                    <button
                      type="button"
                      className="text-button"
                      aria-label={`Send ${label} back`}
                      title="Send back"
                      disabled={busy || index === previewLayers.length - 1}
                      onClick={() => move(-1)}
                    >
                      ▼
                    </button>
                    <button
                      type="button"
                      className="text-button"
                      disabled={busy}
                      title={liveOn ? 'Take it off Program now' : 'Take it off Preview'}
                      onClick={() => (liveOn ? void toggleLive(path, false) : setStaged(''))}
                    >
                      {liveOn ? 'Remove' : 'Unstage'}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
          <MatchControls />
        </div>

        <div className="studio-column studio-side">
          <SourceOptionsCard path={armed || liveRoutes[0] || ''} onDraft={onDraftOptions} />
          {editPreviewPath ? (
            <PositionCard
              title="Preview position"
              hint={`${titleOf(editPreviewPath)} · goes on air with Send to Program`}
              transform={previewTransform(editPreviewPath)}
              native={sourceSizeFor(editPreviewPath)}
              locked={busy}
              onChange={(next) => onPreviewCommit(editPreviewPath, next)}
              onDraft={(next) => setDraftPreview(next ? { route: editPreviewPath, transform: next } : null)}
              onReset={() => onPreviewCommit(editPreviewPath, defaultTransform(sourceSizeFor(editPreviewPath)))}
            />
          ) : null}
          {editProgramPath ? (
            <PositionCard
              title="Program position"
              hint={`${titleOf(editProgramPath)} · ${lockOnAir ? 'Lock On-Air is on' : 'changes show on air immediately'}`}
              transform={programTransform(editProgramPath)}
              native={sourceSizeFor(editProgramPath)}
              locked={busy || lockOnAir}
              onChange={(next) => onProgramCommit(editProgramPath, next)}
              onDraft={(next) => setDraftProgram(next ? { route: editProgramPath, transform: next } : null)}
              onReset={() => void commitProgramPosition(editProgramPath, defaultTransform(sourceSizeFor(editProgramPath)), true)}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
