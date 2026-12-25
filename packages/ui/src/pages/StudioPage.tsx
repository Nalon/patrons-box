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
import { Inspector } from '@/studio/Inspector';
import { MonitorCanvas, type LayerSpec, type Tally } from '@/studio/MonitorCanvas';
import { LayerList } from '@/studio/LayerList';
import { MatchBanner } from '@/studio/MatchBanner';
import { MatchControls } from '@/studio/MatchControls';
import { PositionCard } from '@/studio/PositionCard';
import { SourceOptionsCard } from '@/studio/SourceOptionsCard';
import { previewRoutes, transitionPlan } from '@/studio/composition';
import { Dialog } from '@/components/Dialog';
import { post } from '@/api/client';
import type { AppSettings } from '@/api/types';

const LOCK_KEY = 'patrons-box-lock-on-air';

type InspectorTabId = 'source' | 'layers' | 'clock' | 'teams';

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
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [tab, setTab] = useState<InspectorTabId>('source');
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
      if (target.closest('button, a, input, select, textarea, label, summary, .inspector, .drawer, [role="dialog"]')) return;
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
    setTab('source');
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
  const previewChanged = pendingCount > 0 || orderChanged || stagedNew;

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

  const blank = settings.broadcastBlank === true;

  const toggleBlank = async () => {
    const next = !blank;
    setBusy(true);
    try {
      const result = await post<{ settings: AppSettings }>('settings', { broadcastBlank: next });
      if (result.settings?.broadcastBlank !== next) {
        throw new Error('The server did not change the broadcast. Restart Patron’s Box to load the update.');
      }
      notify(next ? 'Broadcast is blank' : 'Broadcast is showing Program');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not change the broadcast', true);
    } finally {
      setBusy(false);
    }
  };

  const clearProgram = async () => {
    setConfirmingClear(false);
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
    if (!unstage) setTab('source'); // its options are what comes next
  };

  const discardPreview = () => {
    setStaged('');
    setPreviewOrder([]);
    setPreviewPositions({});
    if (!liveRoutes.includes(armed)) { setArmed(''); setSelection(null); }
  };

  const titleOf = (path: string) => sourceEntries.get(path)?.title ?? path;

  const airText = blank ? 'Broadcast is blank' : liveRoutes.length === 0 ? 'Nothing on air' : liveRoutes.length > 1
    ? `${liveRoutes.length} layers on air`
    : [sourceEntries.get(liveRoutes[0])?.module, titleOf(liveRoutes[0])].filter(Boolean).join(' / ');

  const previewTally: Tally = previewChanged ? 'warn' : previewLayers.length ? 'preview' : 'off';
  const programTally: Tally = blank ? 'warn' : programLayers.length ? 'program' : 'off';

  const bankModules = modules.filter((mod) => (mod.sources?.length ?? 0) > 0);

  return (
    <div className="studio-page">
      <div className="page-header studio-bar">
        <h1>Studio</h1>
        <div className="input-combo obs-url">
          <span className="obs-url-label legend">OBS URL</span>
          <input type="text" aria-label="Global OBS browser source URL" readOnly value={broadcastUrl} />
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
        <span className={`tag${blank ? ' warning' : liveRoutes.length ? ' on-air' : ''}`} id="air-badge">{airText}</span>
        <div className="actions studio-bar-end">
          <label className="latch" title="Stops Program layers from being dragged or resized by accident">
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
          <label className="latch" title="Shows a sample match in Preview only. Program is never affected.">
            <input type="checkbox" checked={demo} onChange={(event) => setDemo(event.target.checked)} />
            Sample data in Preview
          </label>
          <button type="button" className="primary" onClick={openAddMatch}><span aria-hidden="true">＋</span> Add match</button>
        </div>
      </div>

      <MatchBanner />

      <div className="desk">
        <div className="desk-main">
          <div className="studio-boards">
            <MonitorCanvas
              label="Preview"
              tally={previewTally}
              status={previewChanged ? 'Not on Program yet' : previewLayers.length ? 'Matches Program' : 'Set up graphics here'}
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
              tally={programTally}
              status={blank ? 'Blank in OBS' : programLayers.length ? 'On air' : 'What OBS shows'}
              emptyTitle="Program clear"
              emptyHint="Send Preview to Program, or choose Go live on a source."
              layers={programLayers}
              blank={blank}
              selectedRoute={editProgramPath}
              locked={lockOnAir}
              onSelect={(route) => select('program', route)}
              onCommit={onProgramCommit}
              onTransformPreview={(route, transform) => {
                setDraftProgram(transform ? { route, transform } : null);
              }}
            />
          </div>

          <div className="transition-bar" role="group" aria-label="Transition">
            <button type="button" className="primary send-btn" disabled={busy || !changesProgram} title="Make Program match Preview: layers, positions and order" onClick={() => void sendToProgram()}>
              Send to Program
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy || !previewChanged}
              title="Make Preview match Program again"
              onClick={discardPreview}
            >
              Discard Preview changes
            </button>
            <div className="transition-pending">
              {pendingCount ? (
                <span className="tag warning" id="preview-pending">
                  {pendingCount} Preview edit{pendingCount === 1 ? '' : 's'} not on Program
                </span>
              ) : null}
              {orderChanged ? <span className="tag warning">Layer order not on Program</span> : null}
              {stagedNew ? <span className="tag warning">1 source staged</span> : null}
              {previewChanged ? null : <span className="muted">Preview matches Program</span>}
            </div>
            <button
              type="button"
              className={`secondary blank-btn${blank ? ' active' : ''}`}
              disabled={busy}
              title={blank ? 'Show the Program layers in OBS again' : 'Hide everything in OBS. Program keeps its layers, positions and order.'}
              onClick={() => void toggleBlank()}
            >
              {blank ? 'Show broadcast' : 'Blank broadcast'}
            </button>
            <button type="button" className="danger" disabled={!liveRoutes.length || busy} onClick={() => setConfirmingClear(true)}>
              Clear Program
            </button>
          </div>

          <section className="source-bank" aria-label="Sources">
            <header className="bank-head">
              <h2>Sources</h2>
              <p>Pick a source to stage it in Preview, or put it straight on Program.</p>
            </header>
            <div id="broadcast-choices">
              {bankModules.map((mod) => (
                <div className="source-group" key={mod.id}>
                  <h3>{mod.name}</h3>
                  <div className="source-keys">
                    {mod.sources.map((source) => {
                      const path = sourcePath(mod.id, source.id);
                      const liveOn = liveRoutes.includes(path);
                      const stagedOn = path === stagedRoute && !liveOn;
                      return (
                        <div className={`source-row${liveOn ? ' live' : stagedOn ? ' staged' : ''}`} key={path}>
                          <button
                            type="button"
                            className="source-choice"
                            aria-pressed={path === armed}
                            data-on-air={liveOn}
                            onClick={() => stage(path)}
                          >
                            <span className="source-title">{source.title}</span>
                            {stagedOn ? <span className="tag staged-tag">Staged</span> : null}
                          </button>
                          <button
                            type="button"
                            className="source-live-toggle"
                            aria-pressed={liveOn}
                            aria-label={`${liveOn ? 'LIVE' : 'Go live'}: ${source.title}`}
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
                </div>
              ))}
              {!bankModules.length ? (
                <p className="bank-empty muted">Enable a module with browser sources.</p>
              ) : null}
            </div>
          </section>
        </div>

        <Inspector
          tab={tab}
          onTab={setTab}
          tabs={[
            {
              id: 'source',
              label: 'Selected source',
              alert: draftOptions ? 'Unsaved options, in Preview only' : undefined,
              body: <SourceOptionsCard path={armed || liveRoutes[0] || ''} onDraft={onDraftOptions} />,
            },
            {
              id: 'layers',
              label: 'Layers',
              count: previewLayers.length,
              body: (
                <section className="panel-section">
                  <header className="panel-head">
                    <div>
                      <h2>Layers</h2>
                      <p>Front layer first. Drag to reorder. A new order shows in Preview until you send it to Program.</p>
                    </div>
                  </header>
                  <LayerList
                    id="active-layers-list"
                    layers={[...previewLayers].reverse().map(({ route }) => ({
                      route,
                      title: titleOf(route),
                      module: sourceEntries.get(route)?.module ?? '',
                      live: liveRoutes.includes(route),
                    }))}
                    selectedRoute={selection?.route ?? ''}
                    busy={busy}
                    onSelect={(route) => select('preview', route)}
                    onReorder={(routes) => setPreviewOrder([...routes].reverse())}
                    onRemove={(route) => (liveRoutes.includes(route) ? void toggleLive(route, false) : setStaged(''))}
                  />
                </section>
              ),
            },
            { id: 'clock', label: 'Clock sync', body: <MatchControls show="clock" /> },
            {
              id: 'teams',
              label: 'Team names',
              alert: snapshot?.teamNamesCarried ? 'Names carried over from the previous match' : undefined,
              body: <MatchControls show="teams" />,
            },
          ]}
          foot={editPreviewPath ? (
            <PositionCard
              board="preview"
              title="Preview position"
              hint={`${titleOf(editPreviewPath)} · on air when sent`}
              transform={previewTransform(editPreviewPath)}
              native={sourceSizeFor(editPreviewPath)}
              locked={busy}
              onChange={(next) => onPreviewCommit(editPreviewPath, next)}
              onDraft={(next) => setDraftPreview(next ? { route: editPreviewPath, transform: next } : null)}
              onReset={() => onPreviewCommit(editPreviewPath, defaultTransform(sourceSizeFor(editPreviewPath)))}
            />
          ) : editProgramPath ? (
            <PositionCard
              board="program"
              title="Program position"
              hint={`${titleOf(editProgramPath)} · ${lockOnAir ? 'Lock On-Air is on' : 'changes are on air at once'}`}
              transform={programTransform(editProgramPath)}
              native={sourceSizeFor(editProgramPath)}
              locked={busy || lockOnAir}
              onChange={(next) => onProgramCommit(editProgramPath, next)}
              onDraft={(next) => setDraftProgram(next ? { route: editProgramPath, transform: next } : null)}
              onReset={() => void commitProgramPosition(editProgramPath, defaultTransform(sourceSizeFor(editProgramPath)), true)}
            />
          ) : (
            <section className="position">
              <header className="panel-head">
                <div>
                  <h2>Position</h2>
                  <p>Select a layer on a monitor to move, size or fade it.</p>
                </div>
              </header>
            </section>
          )}
        />
      </div>

      {confirmingClear ? (
        <Dialog title="Clear Program?" onClose={() => setConfirmingClear(false)}>
          <p>
            This takes {liveRoutes.length === 1 ? 'the 1 layer' : `all ${liveRoutes.length} layers`} off Program right away.
            To use them again, you add each source back and redo the layer order.
          </p>
          {blank ? null : <p>To hide the graphics for a moment and keep the setup, use Blank broadcast instead.</p>}
          <div className="actions dialog-actions">
            <button type="button" className="secondary" onClick={() => setConfirmingClear(false)}>Cancel</button>
            <button type="button" className="danger" disabled={busy} onClick={() => void clearProgram()}>Clear Program</button>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
