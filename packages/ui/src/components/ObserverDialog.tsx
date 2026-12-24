import { useId, useState, type FormEvent } from 'react';
import { post } from '@/api/client';
import type { Snapshot } from '@/api/types';
import { Dialog } from '@/components/Dialog';
import { LAUNCH_STEPS, observerProblem } from '@/lib/observer';
import { useLive } from '@/state/LiveStore';

type Reply = { observer: Snapshot['observer'] };

/** Choose where Deadlock's console.log is. After Following failed to start, it also turns Following on again. */
export function ObserverDialog({ onClose }: { onClose: () => void }) {
  const { snapshot, notify } = useLive();
  const fieldId = useId();
  const observer = snapshot?.observer;
  const problem = observerProblem(observer);
  const fixed = observer?.fixedPath ?? null;
  const saved = observer?.path ?? '';
  const [path, setPath] = useState(saved);
  const [resume] = useState(!!problem);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const changed = path.trim() !== saved;

  const attempt = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  const browse = () => attempt(async () => {
    const { path: picked } = await post<{ path: string | null }>('observer-browse');
    if (picked) setPath(picked);
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void attempt(async () => {
      if (changed && !fixed) {
        const { observer: next } = await post<Reply>('observer-path', { path });
        setPath(next?.path ?? '');
      }
      if (resume) {
        const { observer: next } = await post<Reply>('follow');
        if (!next?.following) return; // the notice above says what is still missing
        notify('Following the observer');
      } else {
        notify(path.trim() ? 'Deadlock location saved' : 'Using Steam’s usual folders');
      }
      onClose();
    });
  };

  return (
    <Dialog title={problem ? 'Following is off' : 'Deadlock location'} onClose={onClose}>
      {problem ? (
        <p className="notice error" role="alert">{problem.detail}</p>
      ) : (
        <p>Following reads Deadlock’s console.log to open the match the observer watches and keep the clock in sync. The game only writes it when launched with -condebug. {LAUNCH_STEPS}</p>
      )}
      <form className="dialog-form" onSubmit={submit}>
        <label htmlFor={fieldId}>console.log, deadlock.exe or the Deadlock folder</label>
        <div className="input-combo">
          <input
            id={fieldId}
            type="text"
            value={fixed ?? path}
            disabled={busy || !!fixed}
            spellCheck={false}
            autoComplete="off"
            placeholder="Steam’s usual folders"
            aria-describedby={`${fieldId}-hint`}
            onChange={(event) => { setPath(event.target.value); setError(''); }}
          />
          {observer?.canBrowse && !fixed ? (
            <button type="button" className="secondary" disabled={busy} onClick={() => void browse()}>Browse…</button>
          ) : null}
        </div>
        <small id={`${fieldId}-hint`} className="muted">
          {fixed
            ? 'Set by --log when the app was started.'
            : 'If Deadlock runs on another PC, use a shared folder, such as \\\\OBSERVER-PC\\Deadlock.'}
        </small>
        {error ? <p className="notice error" role="alert">{error}</p> : null}
        <div className="actions dialog-actions">
          <button type="button" className="secondary" onClick={onClose}>{resume ? 'Leave it off' : 'Cancel'}</button>
          <button type="submit" className="primary" disabled={busy || (!resume && (!changed || !!fixed))}>
            {resume ? 'Turn on Following' : 'Save'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
