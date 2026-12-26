import { useEffect, useId, useState, type FormEvent } from 'react';
import { post } from '@/api/client';
import {
  fetchPurgePreview,
  normalizeAutoPurge,
  previewSkippedNote,
  previewSummary,
  validateAutoPurgeDays,
} from '@/api/autoPurge';
import type { AppSettings, LastAutoPurge, PurgePreview } from '@/api/types';
import { Dialog } from '@/components/Dialog';
import { useLive } from '@/state/LiveStore';

const PREVIEW_DEBOUNCE_MS = 280;

function formatLastRun(last: LastAutoPurge): string {
  const when = new Date(last.at);
  const stamp = Number.isFinite(when.getTime())
    ? when.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : last.at;
  const parts = [`Last run ${stamp}`, `deleted ${last.deletedCount}`];
  if (last.skippedCount > 0) parts.push(`skipped ${last.skippedCount}`);
  return parts.join(' · ');
}

/** Opt-in auto-purge of stored matches older than N days. Matches → More. */
export function AutoPurgeDialog({ onClose }: { onClose: () => void }) {
  const { snapshot, notify } = useLive();
  const saved = normalizeAutoPurge(snapshot?.settings?.autoPurge);
  const last = snapshot?.lastAutoPurge ?? null;
  const enableId = useId();
  const daysId = useId();
  const previewId = useId();

  const [enabled, setEnabled] = useState(saved.enabled);
  const [daysText, setDaysText] = useState(String(saved.days));
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [preview, setPreview] = useState<PurgePreview | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [previewPending, setPreviewPending] = useState(false);

  const daysCheck = validateAutoPurgeDays(daysText);
  const daysValid = 'days' in daysCheck;
  const daysError = 'error' in daysCheck ? daysCheck.error : '';

  useEffect(() => {
    const check = validateAutoPurgeDays(daysText);
    if ('error' in check) {
      setPreview(null);
      setPreviewError('');
      setPreviewPending(false);
      return;
    }
    const controller = new AbortController();
    setPreviewPending(true);
    const timer = window.setTimeout(() => {
      void fetchPurgePreview(check.days, controller.signal)
        .then((result) => {
          if (controller.signal.aborted) return;
          setPreview(result);
          setPreviewError('');
        })
        .catch((failure) => {
          if (controller.signal.aborted || (failure instanceof DOMException && failure.name === 'AbortError')) return;
          setPreview(null);
          setPreviewError(failure instanceof Error ? failure.message : 'Preview failed');
        })
        .finally(() => {
          if (!controller.signal.aborted) setPreviewPending(false);
        });
    }, PREVIEW_DEBOUNCE_MS);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [daysText]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const check = validateAutoPurgeDays(daysText);
    if ('error' in check) {
      setSaveError(check.error);
      return;
    }
    setBusy(true);
    setSaveError('');
    try {
      await post<{ settings: AppSettings }>('settings', {
        autoPurge: { enabled, days: check.days },
      });
      notify(enabled ? `Auto-purge on · older than ${check.days} days` : 'Auto-purge off');
      onClose();
    } catch (failure) {
      setSaveError(failure instanceof Error ? failure.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  };

  const skippedNote = preview ? previewSkippedNote(preview.skippedCount) : null;

  return (
    <Dialog title="Auto-purge old matches" onClose={onClose}>
      <form className="dialog-form autopurge-form" onSubmit={(event) => void save(event)}>
        <p>
          Deletes stored matches older than the number of days you set, using each match’s original start date.
          Only Patron’s Box files in <code>data/</code> and <code>data/_replays/</code> are removed — never Deadlock’s
          Steam files or original uploaded <code>.dem</code>s. The active, pinned, downloading, queued, importing,
          or re-extracting match is never touched.
        </p>

        <label className="switch" htmlFor={enableId}>
          <input
            id={enableId}
            type="checkbox"
            checked={enabled}
            disabled={busy}
            onChange={(event) => { setEnabled(event.target.checked); setSaveError(''); }}
          />
          <span className="switch-track" aria-hidden="true"><i /></span>
          <span>
            Enable auto-purge
            <small>{enabled ? 'Old matches are removed on save, at startup, and about every hour' : 'Off by default — nothing is deleted until you turn this on'}</small>
          </span>
        </label>

        <label htmlFor={daysId}>
          Delete matches older than (days)
          <input
            id={daysId}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            spellCheck={false}
            value={daysText}
            disabled={busy}
            aria-invalid={Boolean(daysError)}
            aria-describedby={`${daysId}-hint ${previewId}`}
            onChange={(event) => { setDaysText(event.target.value); setSaveError(''); }}
          />
        </label>
        <small id={`${daysId}-hint`} className={daysError ? 'field-hint invalid' : 'muted'}>
          {daysError || 'Whole number from 1 to 3650. Lowering this (or turning purge on) deletes matching matches right away.'}
        </small>

        <div id={previewId} className="autopurge-preview" aria-live="polite">
          {daysError ? null : previewPending && !preview ? (
            <p className="muted">Checking how many matches would be deleted…</p>
          ) : previewError ? (
            <p className="notice error" role="alert">{previewError}</p>
          ) : preview ? (
            <>
              <p className={preview.count > 0 ? 'notice warning' : 'muted'}>{previewSummary(preview)}</p>
              {skippedNote ? <p className="muted">{skippedNote}</p> : null}
            </>
          ) : null}
        </div>

        {last ? (
          <div className="autopurge-last">
            <p className="muted">{formatLastRun(last)}</p>
            {last.errors.length > 0 ? (
              <p className="notice error" role="status">
                {last.errors.length === 1
                  ? `Could not delete ${last.errors[0].folder}: ${last.errors[0].error}`
                  : `${last.errors.length} matches could not be deleted.`}
                {last.errors.length > 1 ? (
                  <ul className="dialog-list">
                    {last.errors.map((entry) => (
                      <li key={entry.folder}>{entry.folder}: {entry.error}</li>
                    ))}
                  </ul>
                ) : null}
              </p>
            ) : null}
          </div>
        ) : null}

        {saveError ? <p className="notice error" role="alert">{saveError}</p> : null}

        <div className="actions dialog-actions">
          <button type="button" className="text-button" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="primary" disabled={busy || !daysValid}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
