import { useEffect, useId, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useLive } from '@/state/LiveStore';
import { isRunning } from '@/lib/match';
import { matchPath } from '@/lib/urls';
import {
  AddMatchError,
  REPLAY_ACCEPT,
  buildConnectBody,
  checkCdnBase,
  checkMatchIdOverride,
  checkReplayFile,
  checkStreamInput,
  connectStream,
  formatBytes,
  matchImportRequest,
  parseMatchIds,
  uploadReplay,
  type ImportMode,
  type ReplayMode,
  type StreamSession,
  type UploadHandle,
  type UploadedMatch,
} from '@/api/addMatch';

import { FromPlayerPanel } from '@/components/FromPlayerPanel';

export type AddMatchTab = 'ids' | 'stream' | 'replay' | 'player';

const TABS: { id: AddMatchTab; label: string; hint: string }[] = [
  { id: 'ids', label: 'Match IDs', hint: 'Download finished matches' },
  { id: 'stream', label: 'Manual CDN Stream', hint: 'Connect to a live broadcast' },
  { id: 'replay', label: 'Local Replay File', hint: 'Upload a .dem from disk' },
  { id: 'player', label: 'From player', hint: "Import a player's recent matches" },
];

type Feedback = { tone: 'error' | 'success' | 'info'; title: string; message?: string; children?: ReactNode } | null;

function feedbackFrom(error: unknown, fallbackTitle: string): Feedback {
  if (error instanceof AddMatchError) return { tone: error.aborted ? 'info' : 'error', title: error.title, message: error.message };
  return { tone: 'error', title: fallbackTitle, message: error instanceof Error ? error.message : 'Something went wrong.' };
}

function FeedbackPanel({ feedback }: { feedback: Feedback }) {
  if (!feedback) return null;
  return (
    <div className={`add-match-feedback ${feedback.tone}`} role={feedback.tone === 'error' ? 'alert' : 'status'}>
      <strong>{feedback.title}</strong>
      {feedback.message ? <p>{feedback.message}</p> : null}
      {feedback.children}
    </div>
  );
}

function ModeChoice<T extends string>({ name, value, options, onChange, disabled, legend }: {
  name: string;
  value: T;
  options: { value: T; label: string; hint: string; disabled?: boolean }[];
  onChange: (value: T) => void;
  disabled?: boolean;
  legend: string;
}) {
  return (
    <fieldset className="mode-choice" disabled={disabled}>
      <legend className="legend">{legend}</legend>
      <div className="mode-choice-options">
        {options.map((option) => (
          <label key={option.value} className={`mode-option${value === option.value ? ' selected' : ''}`}>
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              disabled={option.disabled}
              onChange={() => onChange(option.value)}
            />
            <span className="mode-option-label">{option.label}</span>
            <small>{option.hint}</small>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const IMPORT_MODES: { value: ImportMode; label: string; hint: string }[] = [
  { value: 'final', label: 'Read final stats', hint: 'Process the whole recording now' },
  { value: 'follow', label: 'Follow along', hint: 'Play back at real time' },
  { value: 'download', label: 'Download only', hint: 'Store it without reading it' },
];

const REPLAY_MODES: { value: ReplayMode; label: string; hint: string }[] = [
  { value: 'final', label: 'Read final stats', hint: 'Ingest the whole replay now' },
  { value: 'follow', label: 'Follow along', hint: 'Play back at real time' },
];

export function AddMatchDialog({ onClose, initialTab = 'ids' }: { onClose: () => void; initialTab?: AddMatchTab }) {
  const baseId = useId();
  const [tab, setTab] = useState<AddMatchTab>(initialTab);
  const [locked, setLocked] = useState(false);
  const tabRefs = useRef<Record<AddMatchTab, HTMLButtonElement | null>>({ ids: null, stream: null, replay: null, player: null });

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    tabRefs.current[initialTab]?.focus();
    return () => previous?.focus?.();
  }, [initialTab]);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && !locked) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [locked, onClose]);

  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const index = TABS.findIndex((item) => item.id === tab);
    let next: number;
    if (event.key === 'ArrowRight') next = (index + 1) % TABS.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + TABS.length) % TABS.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = TABS.length - 1;
    else return;
    event.preventDefault();
    const id = TABS[next].id;
    setTab(id);
    tabRefs.current[id]?.focus();
  };

  const blockStrayDrop = (event: DragEvent) => {
    event.preventDefault();
  };

  return (
    <div
      className="dialog-backdrop"
      role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget && !locked) onClose(); }}
      onDragOver={blockStrayDrop}
      onDrop={blockStrayDrop}
    >
      <div
        className={`dialog add-match-dialog${tab === 'player' ? ' from-player' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${baseId}-title`}
        id="add-match-dialog"
      >
        <header className="add-match-head">
          <div>
            <h2 id={`${baseId}-title`}>Add match</h2>
            <p className="muted">{TABS.find((item) => item.id === tab)?.hint}</p>
          </div>
          <button type="button" className="text-button" onClick={onClose} disabled={locked} aria-label="Close Add match">
            ✕
          </button>
        </header>

        <div className="add-match-tabs" role="tablist" aria-label="Add match source">
          {TABS.map((item) => (
            <button
              key={item.id}
              ref={(element) => { tabRefs.current[item.id] = element; }}
              type="button"
              role="tab"
              id={`${baseId}-tab-${item.id}`}
              data-tab={item.id}
              aria-selected={tab === item.id}
              aria-controls={`${baseId}-panel-${item.id}`}
              tabIndex={tab === item.id ? 0 : -1}
              onClick={() => setTab(item.id)}
              onKeyDown={onTabKey}
            >
              {item.label}
            </button>
          ))}
        </div>

        {TABS.map((item) => (
          <section
            key={item.id}
            role="tabpanel"
            id={`${baseId}-panel-${item.id}`}
            aria-labelledby={`${baseId}-tab-${item.id}`}
            className="add-match-panel"
            data-panel={item.id}
            hidden={tab !== item.id}
          >
            {item.id === 'ids' ? <MatchIdsPanel onClose={onClose} /> : null}
            {item.id === 'stream' ? <StreamPanel onClose={onClose} /> : null}
            {item.id === 'replay' ? <ReplayPanel onClose={onClose} onLock={setLocked} /> : null}
            {item.id === 'player' ? <FromPlayerPanel onClose={onClose} /> : null}
          </section>
        ))}
      </div>
    </div>
  );
}

/** Connecting a stream or uploading a replay opens it, which closes the match being followed. */
function ReplaceNotice() {
  const { snapshot } = useLive();
  const session = snapshot?.session;
  if (!session || !isRunning(session.status?.state)) return null;
  return (
    <p className="notice" role="status">
      This replaces the active match {session.id}, which is still {session.kind === 'broadcast' ? 'streaming' : 'being read'}.
      What it has read so far stays in Matches.
    </p>
  );
}

/** Imports by Match ID never cut off the active match: they are read once it is over. */
function HoldNotice() {
  const { snapshot } = useLive();
  const session = snapshot?.session;
  if (!session || !isRunning(session.status?.state)) return null;
  return (
    <p className="notice" role="status">
      Match {session.id} is still {session.kind === 'broadcast' ? 'streaming' : 'being read'}. This downloads now and is read
      when that match ends or you clear it.
    </p>
  );
}

function MatchIdsPanel({ onClose }: { onClose: () => void }) {
  const { notify } = useLive();
  const fieldId = useId();
  const [text, setText] = useState('');
  const [picked, setMode] = useState<ImportMode>('final');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const parsed = useMemo(() => parseMatchIds(text), [text]);
  const many = parsed.ids.length > 1;
  // Follow along plays in real time, so it takes one match at a time.
  const mode = many && picked === 'follow' ? 'final' : picked;
  const options = many
    ? IMPORT_MODES.map((option) => (option.value === 'follow' ? { ...option, hint: 'One match at a time', disabled: true } : option))
    : IMPORT_MODES;
  const canSubmit = parsed.ids.length > 0 && parsed.invalid.length === 0 && !busy;

  const submit = async () => {
    if (!parsed.ids.length) {
      setFeedback({ tone: 'error', title: 'No Match IDs', message: 'Enter at least one Match ID.' });
      return;
    }
    if (parsed.invalid.length) return;
    const { route, body } = matchImportRequest(parsed.ids, mode);
    setBusy(true);
    setFeedback(null);
    try {
      const response = await fetch(route, {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify(body),
        cache: 'no-store',
      }).catch(() => {
        throw new AddMatchError('Network error', 'Could not reach the app server.');
      });
      const result = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new AddMatchError('Import failed', result.error ?? `The server answered ${response.status}.`, response.status);
      notify(parsed.ids.length === 1 ? 'Match import queued' : `Queued ${parsed.ids.length} matches`);
      setText('');
      onClose();
    } catch (error) {
      setFeedback(feedbackFrom(error, 'Import failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="dialog-form" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <label htmlFor={fieldId}>Match IDs</label>
      <textarea
        id={fieldId}
        name="match-ids"
        rows={4}
        value={text}
        onChange={(event) => { setText(event.target.value); setFeedback(null); }}
        placeholder={'One ID per line, or comma-separated\n151783842, 151783843'}
        aria-describedby={`${fieldId}-preview`}
        spellCheck={false}
      />
      <div id={`${fieldId}-preview`} className="add-match-preview" aria-live="polite">
        {parsed.ids.length === 0 && parsed.invalid.length === 0 ? (
          <span className="muted">Paste IDs or match URLs. Duplicates are skipped.</span>
        ) : (
          <>
            <span className="tag good">{parsed.ids.length} valid</span>
            {parsed.duplicateCount ? <span className="tag">{parsed.duplicateCount} duplicate{parsed.duplicateCount === 1 ? '' : 's'} skipped</span> : null}
            {parsed.invalid.length ? (
              <span className="tag danger">Invalid: {parsed.invalid.slice(0, 3).join(', ')}{parsed.invalid.length > 3 ? '…' : ''}</span>
            ) : null}
            {parsed.invalid.length ? (
              <span className="muted">Fix or remove invalid entries to import</span>
            ) : parsed.ids.length > 1 ? <span className="muted">Queued as one batch</span> : null}
          </>
        )}
      </div>
      <ModeChoice legend="Mode" name="import-mode" value={mode} options={options} onChange={setMode} disabled={busy} />
      {mode !== 'download' ? <HoldNotice /> : null}
      <FeedbackPanel feedback={feedback} />
      <div className="actions add-match-actions">
        <button type="button" className="text-button" onClick={onClose}>Cancel</button>
        <button type="submit" className="primary" disabled={!canSubmit}>
          {busy ? 'Importing…' : parsed.ids.length > 1 ? `Import ${parsed.ids.length} matches` : 'Import'}
        </button>
      </div>
    </form>
  );
}

function StreamPanel({ onClose }: { onClose: () => void }) {
  const { notify } = useLive();
  const fieldId = useId();
  const [url, setUrl] = useState('');
  const [cdn, setCdn] = useState('');
  const [matchId, setMatchId] = useState('');
  const [backfill, setBackfill] = useState(true);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [session, setSession] = useState<StreamSession | null>(null);

  const input = checkStreamInput(url);
  const cdnError = checkCdnBase(cdn);
  const matchIdError = checkMatchIdOverride(matchId);
  const valid = input.ok && !cdnError && !matchIdError;
  const showInputError = touched && url.trim() !== '' && !input.ok;

  const submit = async () => {
    setTouched(true);
    if (!valid) {
      setFeedback({ tone: 'error', title: 'Check the stream details', message: input.error ?? cdnError ?? matchIdError ?? undefined });
      return;
    }
    setBusy(true);
    setFeedback(null);
    setSession(null);
    try {
      const result = await connectStream(buildConnectBody({ url, cdn, matchId, backfill }));
      setSession(result);
      const connectedId = result.matchId ?? input.matchId;
      notify(connectedId != null ? `Stream connected · match ${connectedId}` : 'Stream connected');
    } catch (error) {
      setFeedback(feedbackFrom(error, 'Stream failed'));
    } finally {
      setBusy(false);
    }
  };

  if (session) {
    return (
      <div className="dialog-form">
        <FeedbackPanel feedback={{ tone: 'success', title: 'Stream connected' }} />
        <dl className="add-match-details">
          <div><dt>Match</dt><dd>{session.matchId ?? input.matchId ?? '—'}</dd></div>
          <div><dt>Kind</dt><dd>{session.kind ?? 'broadcast'}</dd></div>
          <div><dt>Session</dt><dd className="mono">{session.id ?? '—'}</dd></div>
          <div><dt>URL</dt><dd className="mono wrap">{session.url ?? buildConnectBody({ url, cdn, matchId, backfill }).url}</dd></div>
        </dl>
        <div className="actions add-match-actions">
          <button type="button" className="text-button" onClick={() => { setSession(null); setUrl(''); setTouched(false); }}>
            Connect another
          </button>
          <Link className="button-link" to="/" onClick={onClose}>Open Studio</Link>
          <button type="button" className="primary" onClick={onClose}>Done</button>
        </div>
      </div>
    );
  }

  return (
    <form className="dialog-form" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <label htmlFor={`${fieldId}-url`}>Broadcast URL or matchId_key</label>
      <input
        id={`${fieldId}-url`}
        name="stream-url"
        type="text"
        inputMode="url"
        autoComplete="off"
        spellCheck={false}
        value={url}
        onChange={(event) => { setUrl(event.target.value); setFeedback(null); }}
        onBlur={() => setTouched(true)}
        placeholder="https://dist1-ord1.steamcontent.com/tv/123456_7890"
        aria-invalid={showInputError}
        aria-describedby={`${fieldId}-url-hint`}
      />
      <p id={`${fieldId}-url-hint`} className={`field-hint${showInputError ? ' invalid' : ''}`}>
        {showInputError
          ? input.error
          : input.ok
            ? `Match ${input.matchId} · ${input.kind === 'url' ? 'full broadcast URL' : 'shorthand on the default CDN'}`
            : 'Paste the full http(s):// broadcast URL, or matchId_key shorthand.'}
      </p>

      <label className="switch">
        <input type="checkbox" name="backfill" checked={backfill} onChange={(event) => setBackfill(event.target.checked)} />
        <span className="switch-track" aria-hidden="true"><i /></span>
        <span>
          Backfill
          <small>{backfill ? 'Read the last ~6.5 min the CDN keeps before going live' : 'Start at the live edge'}</small>
        </span>
      </label>

      <details className="add-match-advanced">
        <summary>Advanced options</summary>
        <div className="add-match-advanced-body">
          <label htmlFor={`${fieldId}-cdn`}>Custom CDN base URL <small>optional</small></label>
          <input
            id={`${fieldId}-cdn`}
            name="cdn"
            type="text"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            value={cdn}
            onChange={(event) => setCdn(event.target.value)}
            placeholder="https://custom-cdn.example.com/tv"
            aria-invalid={Boolean(cdnError)}
          />
          {cdnError ? <p className="field-hint invalid">{cdnError}</p> : null}
          <label htmlFor={`${fieldId}-match`}>Match ID override <small>optional</small></label>
          <input
            id={`${fieldId}-match`}
            name="match-id"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={matchId}
            onChange={(event) => setMatchId(event.target.value)}
            placeholder={input.matchId ?? '123456'}
            aria-invalid={Boolean(matchIdError)}
          />
          {matchIdError ? <p className="field-hint invalid">{matchIdError}</p> : null}
        </div>
      </details>

      <ReplaceNotice />
      <FeedbackPanel feedback={feedback} />
      <div className="actions add-match-actions">
        <button type="button" className="text-button" onClick={onClose}>Cancel</button>
        <button type="submit" className="primary" disabled={busy || !url.trim()}>
          {busy ? 'Connecting…' : 'Start Stream'}
        </button>
      </div>
    </form>
  );
}

type UploadPhase = 'idle' | 'uploading' | 'ingesting' | 'done';

function extensionOf(name: string): string {
  const match = /\.dem(?:\.(?:bz2|zst|compressed))?$/i.exec(name);
  return match ? match[0].toLowerCase() : '';
}

function ReplayPanel({ onClose, onLock }: { onClose: () => void; onLock: (locked: boolean) => void }) {
  const { notify } = useLive();
  const fieldId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const uploadRef = useRef<UploadHandle | null>(null);
  const dragDepth = useRef(0);
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<ReplayMode>('final');
  const [dragging, setDragging] = useState(false);
  const [phase, setPhase] = useState<UploadPhase>('idle');
  const [percent, setPercent] = useState(0);
  const [loaded, setLoaded] = useState(0);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [match, setMatch] = useState<UploadedMatch | null>(null);
  const active = phase === 'uploading' || phase === 'ingesting';

  useEffect(() => {
    onLock(active);
  }, [active, onLock]);

  useEffect(() => () => {
    uploadRef.current?.abort();
    onLock(false);
  }, [onLock]);

  useEffect(() => {
    if (barRef.current) barRef.current.style.width = `${phase === 'ingesting' ? 100 : percent}%`;
  }, [percent, phase]);

  const choose = (candidate: File | undefined) => {
    if (!candidate) return;
    const problem = checkReplayFile(candidate);
    setMatch(null);
    setPhase('idle');
    setPercent(0);
    setLoaded(0);
    if (problem) {
      setFeedback({ tone: 'error', title: 'Can’t use that file', message: `${candidate.name}: ${problem}` });
      return;
    }
    setFeedback(null);
    setFile(candidate);
  };

  const clear = () => {
    setFile(null);
    setFeedback(null);
    setMatch(null);
    setPhase('idle');
    setPercent(0);
    setLoaded(0);
    if (inputRef.current) inputRef.current.value = '';
  };

  const browse = () => {
    if (!active) inputRef.current?.click();
  };

  const onDragEnter = (event: DragEvent) => {
    event.preventDefault();
    if (active) return;
    dragDepth.current += 1;
    setDragging(true);
  };
  const onDragOver = (event: DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = active ? 'none' : 'copy';
  };
  const onDragLeave = (event: DragEvent) => {
    event.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepth.current = 0;
    setDragging(false);
    if (active) return;
    const files = event.dataTransfer.files;
    if (files.length > 1) {
      setFeedback({ tone: 'error', title: 'One replay at a time', message: 'Drop a single .dem or .dem.bz2 file.' });
      return;
    }
    choose(files[0]);
  };

  const start = async () => {
    if (!file || active) return;
    setFeedback(null);
    setMatch(null);
    setPercent(0);
    setLoaded(0);
    setPhase('uploading');
    const handle = uploadReplay(file, mode, {
      onProgress: (sent, total) => {
        setLoaded(sent);
        setPercent(total > 0 ? Math.min(100, Math.floor((sent / total) * 100)) : 0);
      },
      onUploaded: () => setPhase('ingesting'),
    });
    uploadRef.current = handle;
    try {
      const result = await handle.promise;
      setMatch(result);
      setPhase('done');
      notify(`Replay ingested${result.id != null ? ` · match ${result.id}` : ''}`);
    } catch (error) {
      setPhase('idle');
      setFeedback(feedbackFrom(error, 'Upload failed'));
    } finally {
      uploadRef.current = null;
    }
  };

  const cancel = () => {
    uploadRef.current?.abort();
  };

  return (
    <form className="dialog-form" onSubmit={(event) => { event.preventDefault(); void start(); }}>
      <input
        ref={inputRef}
        id={`${fieldId}-file`}
        name="replay-file"
        type="file"
        accept={REPLAY_ACCEPT}
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => choose(event.target.files?.[0])}
      />

      {file ? (
        <div className={`replay-file${dragging ? ' dragging' : ''}`} onDragEnter={onDragEnter} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
          <div className="replay-file-meta">
            <strong className="replay-file-name" title={file.name}>{file.name}</strong>
            <span className="muted">
              {formatBytes(file.size)} · <code>{extensionOf(file.name)}</code>
            </span>
          </div>
          <div className="replay-file-actions">
            <button type="button" className="secondary" onClick={browse} disabled={active}>Replace</button>
            <button type="button" className="text-button" onClick={clear} disabled={active} aria-label={`Clear ${file.name}`}>Clear</button>
          </div>
        </div>
      ) : (
        <div
          className={`dropzone${dragging ? ' dragging' : ''}`}
          role="button"
          tabIndex={0}
          aria-describedby={`${fieldId}-drop-hint`}
          onClick={browse}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              browse();
            }
          }}
          onDragEnter={onDragEnter}
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
        >
          <strong>{dragging ? 'Drop to select this replay' : 'Drag a replay here, or click to browse'}</strong>
          <span id={`${fieldId}-drop-hint`} className="dropzone-hint">
            <code>.dem</code>
            <code>.dem.bz2</code>
            <span className="muted">also .dem.zst · .dem.compressed · up to 4 GB</span>
          </span>
        </div>
      )}

      <ModeChoice legend="Ingest mode" name="replay-mode" value={mode} options={REPLAY_MODES} onChange={setMode} disabled={active} />
      {phase === 'idle' ? <ReplaceNotice /> : null}

      {active || phase === 'done' ? (
        <div className={`upload-progress ${phase}`}>
          <div className="upload-progress-head">
            <span>{phase === 'uploading' ? 'Uploading replay…' : phase === 'ingesting' ? 'Ingesting replay…' : 'Replay ingested'}</span>
            <span className="mono">
              {phase === 'uploading' && file ? `${percent}% · ${formatBytes(loaded)} / ${formatBytes(file.size)}` : phase === 'ingesting' ? 'Upload complete' : '100%'}
            </span>
          </div>
          <div
            className="upload-progress-track"
            role="progressbar"
            aria-label="Replay upload progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={phase === 'uploading' ? percent : phase === 'done' ? 100 : undefined}
            aria-valuetext={phase === 'ingesting' ? 'Ingesting replay' : `${phase === 'done' ? 100 : percent}%`}
          >
            <div ref={barRef} className="upload-progress-bar" />
          </div>
        </div>
      ) : null}

      <FeedbackPanel feedback={feedback} />
      {phase === 'done' && match ? (
        <FeedbackPanel
          feedback={{
            tone: 'success',
            title: 'Replay ready',
            message: `${match.filename ?? file?.name ?? 'Replay'}${match.id != null ? ` · match ${match.id}` : ''}${match.mode ? ` · ${match.mode}` : ''}${match.size != null ? ` · ${formatBytes(match.size)}` : ''}`,
          }}
        />
      ) : null}

      <div className="actions add-match-actions">
        {phase === 'uploading' ? (
          <button type="button" className="secondary" onClick={cancel}>Cancel upload</button>
        ) : phase === 'ingesting' ? null : (
          <button type="button" className="text-button" onClick={onClose}>{phase === 'done' ? 'Close' : 'Cancel'}</button>
        )}
        {phase === 'done' ? (
          <>
            <button type="button" className="secondary" onClick={clear}>Upload another</button>
            {match?.folder ? (
              <Link className="button-link primary" to={matchPath(match.folder)} onClick={onClose}>Open match</Link>
            ) : null}
          </>
        ) : (
          <button type="submit" className="primary" disabled={!file || active}>
            {phase === 'uploading' ? 'Uploading…' : phase === 'ingesting' ? 'Ingesting…' : 'Upload replay'}
          </button>
        )}
      </div>
    </form>
  );
}
