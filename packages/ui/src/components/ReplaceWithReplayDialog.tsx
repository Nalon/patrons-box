import { useEffect, useId, useRef, useState } from 'react';
import { formatBytes } from '@/api/addMatch';
import { replaceMatchWithReplay } from '@/api/replaceWithReplay';
import type { ReplaceProgress, ReplaceWithReplayResult } from '@/api/types';
import { useLive } from '@/state/LiveStore';

type Step = 'confirm' | 'progress' | 'error';

const STAGE_LABEL: Record<Exclude<ReplaceProgress['stage'], 'done' | 'error'>, string> = {
  lookup: 'Looking up replay…',
  download: 'Downloading…',
  ready: 'Download ready…',
  waiting: 'Waiting for another task…',
  extracting: 'Extracting full match…',
};

function stageLabel(progress: ReplaceProgress | undefined): string {
  if (!progress) return 'Starting…';
  if (progress.stage === 'done') return 'Done';
  if (progress.stage === 'error') return 'Failed';
  return STAGE_LABEL[progress.stage] ?? progress.stage;
}

function inFlight(progress: ReplaceProgress | undefined): boolean {
  return !!progress && progress.stage !== 'done' && progress.stage !== 'error';
}

/** Confirm and live-progress dialog for replacing a partial broadcast with Valve's full replay. */
export function ReplaceWithReplayDialog({
  folder,
  matchId,
  onClose,
  onSuccess,
}: {
  folder: string;
  matchId: string;
  onClose: () => void;
  onSuccess: (result: ReplaceWithReplayResult) => void;
}) {
  const titleId = useId();
  const { replaceProgress, clearReplaceProgress, beginReplaceAttempt, announceReplaceTerminal } = useLive();
  const progress = replaceProgress[folder];
  const [step, setStep] = useState<Step>(() => {
    if (inFlight(progress)) return 'progress';
    if (progress?.stage === 'error') return 'error';
    return 'confirm';
  });
  const [error, setError] = useState(progress?.stage === 'error' ? (progress.error ?? 'Replace failed') : '');
  const [busy, setBusy] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const started = useRef(false);
  const closed = useRef(false);
  // Keep the latest handlers without re-subscribing effects.
  const onSuccessRef = useRef(onSuccess);
  const onCloseRef = useRef(onClose);
  onSuccessRef.current = onSuccess;
  onCloseRef.current = onClose;

  const locked = step === 'progress' && (busy || inFlight(progress));

  /** Close the dialog. Clearing progress on error dismisses; LiveStore already suppressed the toast while open. */
  const dismiss = () => {
    if (step === 'error') clearReplaceProgress(folder);
    onClose();
  };
  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    boxRef.current?.querySelector<HTMLElement>('button, [href], input')?.focus();
    return () => previous?.focus?.();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (locked) return;
      dismissRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [locked]);

  useEffect(() => () => { closed.current = true; }, []);

  // Re-open while a swap is already running: jump straight to live progress.
  useEffect(() => {
    if (inFlight(progress) && step === 'confirm') setStep('progress');
  }, [progress, step]);

  // Reopened (or background) dialog: surface a WS error into the error step without toasting.
  useEffect(() => {
    if (progress?.stage === 'error' && step === 'progress') {
      setError(progress.error ?? 'Replace failed');
      setStep('error');
      setBusy(false);
    }
  }, [progress, step]);

  // Swap finished while this dialog is only watching (reopened after Continue in background):
  // the owner instance already called onSuccess and cleared progress, or WS reported done.
  // Only auto-close after we have seen an in-flight stage, so a fresh open does not bounce shut.
  const sawFlight = useRef(false);
  useEffect(() => {
    if (inFlight(progress) || busy) sawFlight.current = true;
    if (!sawFlight.current || busy || step !== 'progress' || closed.current) return;
    if (progress?.stage === 'done' || !progress) onCloseRef.current();
  }, [progress, step, busy]);

  const run = async () => {
    if (started.current && busy) return;
    started.current = true;
    beginReplaceAttempt(folder);
    setBusy(true);
    setError('');
    setStep('progress');
    try {
      const result = await replaceMatchWithReplay(folder);
      onSuccessRef.current(result);
      clearReplaceProgress(folder);
      if (!closed.current) onCloseRef.current();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Replace failed';
      if (closed.current) {
        // Background: share the LiveStore announce path with WS so exactly one toast fires.
        announceReplaceTerminal({ folder, matchId, stage: 'error', error: message });
        clearReplaceProgress(folder);
        return;
      }
      // Dialog open: show the error in-dialog; LiveStore suppress keeps the toast stack empty.
      announceReplaceTerminal({ folder, matchId, stage: 'error', error: message });
      setError(message);
      setStep('error');
      setBusy(false);
      started.current = false;
    }
  };

  const retry = () => {
    beginReplaceAttempt(folder);
    started.current = false;
    void run();
  };

  const downloadLine = (() => {
    if (!progress || (progress.stage !== 'download' && progress.stage !== 'ready')) return null;
    const received = progress.received ?? 0;
    const total = progress.total ?? null;
    if (total != null && total > 0) {
      const pct = Math.min(100, Math.round((received / total) * 100));
      return { text: `${formatBytes(received)} of ${formatBytes(total)} · ${pct}%`, value: received, max: total };
    }
    return { text: `${formatBytes(received)} downloaded`, value: null, max: null };
  })();

  return (
    <div
      className="dialog-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !locked) dismiss();
      }}
    >
      <div
        ref={boxRef}
        className="dialog replace-replay-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <h2 id={titleId}>Get full replay</h2>

        {step === 'confirm' ? (
          <>
            <p>
              Downloads the full Valve replay for match <strong className="mono">{matchId}</strong> and replaces
              this match’s partial live recording, extract, and report data in place.
            </p>
            <ul className="dialog-list">
              <li>Keeps team names, tags, series, opponent, notes, and this match URL.</li>
              <li>
                Recorded live broadcast fragments are deleted once the full replay swaps in — they cannot be
                re-downloaded.
              </li>
              <li>If the replay isn’t available yet or anything fails, the partial match stays untouched.</li>
            </ul>
            <p className="muted">This can take a few minutes. You can leave this page; the swap continues in the background.</p>
            <div className="actions dialog-actions">
              <button type="button" className="text-button" onClick={dismiss}>Cancel</button>
              <button type="button" className="primary" onClick={() => void run()}>Get full replay</button>
            </div>
          </>
        ) : null}

        {step === 'progress' ? (
          <>
            <p className="replace-replay-stage" role="status">{stageLabel(progress)}</p>
            {downloadLine ? (
              <div className="replace-replay-download">
                <div className="replace-replay-download-head">
                  <span className="mono">{downloadLine.text}</span>
                </div>
                {downloadLine.max != null && downloadLine.value != null ? (
                  <progress
                    className="replace-replay-meter"
                    value={downloadLine.value}
                    max={downloadLine.max}
                    aria-label="Replay download progress"
                  />
                ) : (
                  <progress className="replace-replay-meter" aria-label="Replay download progress" />
                )}
              </div>
            ) : null}
            <p className="muted">
              The partial match is unchanged until the swap finishes. You can hide this dialog; progress continues
              and reappears if you open <strong>Get full replay</strong> again.
            </p>
            <div className="actions dialog-actions">
              <button type="button" className="secondary" onClick={dismiss}>Continue in background</button>
            </div>
          </>
        ) : null}

        {step === 'error' ? (
          <>
            <div className="notice error" role="alert">
              <strong>{error}</strong>
              <p>The partial match was not changed.</p>
            </div>
            <div className="actions dialog-actions">
              <button type="button" className="text-button" onClick={dismiss}>Cancel</button>
              <button type="button" className="primary" onClick={retry}>Retry</button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
