import { useEffect, useRef, useState } from 'react';
import { deleteMatch } from '@/api/matches';
import type { MatchRow } from '@/api/types';
import { Dialog } from '@/components/Dialog';
import { TeamNames } from '@/components/TeamNames';
import { isRunning, matchDate } from '@/lib/match';
import { useLive } from '@/state/LiveStore';

export type DeletableMatch = Pick<MatchRow, 'id' | 'folder' | 'kind' | 'state' | 'live' | 'teamNames' | 'startedAt'>;

function warningFor(match: DeletableMatch, pinned: boolean): string {
  const stops = match.kind === 'broadcast' && isRunning(match.state) ? 'stops recording it' : 'stops playback';
  if (match.live && pinned) return `This match is active and pinned. Deleting it ${stops} and unpins graphics.`;
  if (match.live) return `This is the active match. Deleting it ${stops} and clears it from Studio.`;
  if (pinned) return 'This match is pinned to graphics. Deleting it unpins the graphics.';
  return '';
}

/** Asks before deleting a stored match, and stays open with the server's reason when it could not be deleted. */
export function DeleteMatchDialog({ match, onBusy, onDeleted, onClose }: {
  match: DeletableMatch;
  /** True while the server is deleting it, false again if that failed. */
  onBusy?: (busy: boolean) => void;
  onDeleted: () => void;
  onClose: () => void;
}) {
  const { snapshot, notify } = useLive();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const confirmRef = useRef<HTMLButtonElement>(null);
  const mounted = useRef(false);

  // The server takes the match off its list while it deletes it, so keep showing it as it was last listed.
  const overlay = snapshot?.history?.overlay ?? null;
  const listed = snapshot?.history?.matches?.find((row) => row.folder === match.folder);
  const last = useRef({ match, pinned: overlay === match.folder });
  if (listed) last.current = { match: listed, pinned: overlay === match.folder };
  const { match: shown, pinned } = last.current;
  const warning = warningFor(shown, pinned);
  const date = matchDate(shown.startedAt);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // The key was disabled while deleting, which drops the focus.
  useEffect(() => { if (error) confirmRef.current?.focus(); }, [error]);

  const confirm = async () => {
    setBusy(true);
    onBusy?.(true);
    setError('');
    try {
      await deleteMatch(match.folder);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not delete this match');
      setBusy(false);
      onBusy?.(false);
      return;
    }
    notify(`Match ${shown.id} deleted`);
    if (mounted.current) onDeleted(); // the producer may have gone to another page meanwhile
  };

  return (
    <Dialog title="Delete match?" onClose={() => { if (!busy) onClose(); }}>
      <div className="dialog-match">
        <strong><TeamNames names={shown.teamNames} /></strong>
        <span className="muted wrap">Match {shown.id} · <code>{shown.folder}</code>{date ? ` · ${date}` : ''}</span>
      </div>
      {warning ? <p className="notice warning">{warning}</p> : null}
      <p>
        This removes everything Patron’s Box stored for this match in <code>data/</code>: its recording copy, report
        data, tags and notes, and its cached replay in <code>data/_replays/</code> if no other match uses it. It can’t be undone.
      </p>
      <p className="muted">Deadlock’s Steam files and any original <code>.dem</code> you uploaded from disk are never touched.</p>
      {error ? <p className="notice error wrap" role="alert">{error}</p> : null}
      <div className="actions dialog-actions">
        <button type="button" className="secondary" disabled={busy} onClick={onClose}>Cancel</button>
        <button ref={confirmRef} type="button" className="danger" disabled={busy} aria-busy={busy} onClick={() => void confirm()}>
          {busy ? 'Deleting…' : 'Delete match'}
        </button>
      </div>
    </Dialog>
  );
}
