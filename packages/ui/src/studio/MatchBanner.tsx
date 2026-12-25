import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Dialog } from '@/components/Dialog';
import { TeamNames } from '@/components/TeamNames';
import { clockText } from '@/lib/clock';
import { isLiveBroadcast, isRunning, kindLabel, stateLabel, teamsLabel } from '@/lib/match';
import { matchPath } from '@/lib/urls';
import { useAddMatch } from '@/state/AddMatch';
import { useLive } from '@/state/LiveStore';

/**
 * What the graphics are showing. Always the same three slots: the active match (add, open, clear),
 * the pinned match (open, unpin), and the pin picker. Empty slots say so instead of going away.
 */
export function MatchBanner() {
  const { snapshot, clock, command, notify } = useLive();
  const openAddMatch = useAddMatch();
  const matches = useMemo(() => snapshot?.history?.matches ?? [], [snapshot?.history?.matches]);
  const liveFolder = snapshot?.history?.live ?? null;
  const overlay = snapshot?.history?.overlay ?? null;
  const session = snapshot?.session ?? null;
  const following = !!snapshot?.observer?.following;

  const liveRow = matches.find((match) => match.folder === liveFolder);
  const pinnedRow = matches.find((match) => match.folder === overlay);
  const pinnable = useMemo(
    () => matches.filter((match) => !match.live && match.state !== 'downloaded'),
    [matches],
  );

  const [choice, setChoice] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (overlay) setChoice(overlay);
  }, [overlay]);

  useEffect(() => {
    if (!pinnable.some((match) => match.folder === choice)) setChoice(overlay ?? pinnable[0]?.folder ?? '');
  }, [pinnable, choice, overlay]);

  const pin = async (folder: string | null) => {
    setBusy(true);
    try {
      await command('overlay', { match: folder });
      const row = matches.find((match) => match.folder === folder);
      notify(folder ? `Graphics pinned to match ${row?.id ?? folder}` : 'Unpinned · graphics follow the active match');
    } catch {
      /* notified */
    } finally {
      setBusy(false);
    }
  };

  const sessionState = session?.status?.state;
  const running = !!session && isRunning(sessionState);

  useEffect(() => {
    if (!session) setConfirming(false);
  }, [session]);

  const clear = async () => {
    setConfirming(false);
    setBusy(true);
    try {
      const { cleared } = await command<{ cleared: boolean }>('clear-match');
      notify(cleared ? 'Active match cleared' : 'There was no active match to clear');
    } catch {
      /* notified */
    } finally {
      setBusy(false);
    }
  };

  const activeTitle = session
    ? `Match ${session.id ?? liveRow?.id ?? ''} · ${teamsLabel(session.teamNames ?? liveRow?.teamNames)}`
    : 'No active match';
  const activeDetail = session
    ? [
      kindLabel(session.kind),
      stateLabel({ live: true, state: sessionState ?? 'starting' }),
      clock?.displayClock != null ? clockText(clock.displayClock) : null,
      session.status?.reason,
    ].filter(Boolean).join(' · ')
    : following
      ? 'Following is on: waiting for the observer to open a match'
      : 'Add a match, or turn on Following';

  const pinnedTitle = overlay ? `Match ${pinnedRow?.id ?? overlay} · ${teamsLabel(pinnedRow?.teamNames)}` : '';
  const onAir = overlay
    ? { tone: 'pinned', text: `On air: pinned ${pinnedTitle}` }
    : session
      ? { tone: 'live', text: `On air: ${isLiveBroadcast(session) ? 'live' : session.kind === 'broadcast' ? 'ended' : 'replay'} ${activeTitle}` }
      : { tone: 'idle', text: 'On air: no match · graphics have no data to show' };

  return (
    <section className={`match-banner tone-${onAir.tone}`} id="match-banner" aria-label="Active and pinned match">
      <div className="match-banner-headline" role="status">
        <span className={`signal-dot${onAir.tone === 'idle' ? '' : ` ${onAir.tone}`}`} aria-hidden="true" />
        <strong id="match-banner-on-air">{onAir.text}</strong>
      </div>

      <div className="match-banner-slot" id="match-banner-active">
        <div className="slot-head">
          <span className="legend">Active match</span>
          <div className="slot-actions">
            {session ? (
              <>
                {liveFolder ? <Link className="button-link" to={matchPath(liveFolder)}>Open match</Link> : null}
                <button
                  type="button"
                  className="secondary"
                  id="match-banner-clear"
                  disabled={busy}
                  onClick={() => { if (running) setConfirming(true); else void clear(); }}
                >
                  Clear match
                </button>
              </>
            ) : (
              <button type="button" className="secondary" onClick={openAddMatch}>Add match</button>
            )}
          </div>
        </div>
        <strong title={activeTitle}>
          {session ? <>Match {session.id ?? liveRow?.id ?? ''} <TeamNames names={session.teamNames ?? liveRow?.teamNames} /></> : activeTitle}
        </strong>
        <small title={activeDetail}>{activeDetail}</small>
      </div>

      <div className={`match-banner-slot${overlay ? ' is-pinned' : ''}`} id="match-banner-pinned">
        <div className="slot-head">
          <span className="legend">Pinned to overlay</span>
          <div className="slot-actions">
            {overlay ? <Link className="button-link" to={matchPath(overlay)}>Open match</Link> : null}
            <button type="button" className="secondary" id="match-banner-unpin" disabled={!overlay || busy} onClick={() => void pin(null)}>
              Unpin
            </button>
          </div>
        </div>
        <strong title={pinnedTitle || undefined}>
          {overlay ? <>Match {pinnedRow?.id ?? overlay} <TeamNames names={pinnedRow?.teamNames} /></> : 'Not pinned'}
        </strong>
        <small>{overlay ? 'Graphics show this stored match instead of the active one' : 'Graphics follow the active match'}</small>
      </div>

      <div className="match-banner-slot">
        <label className="legend" htmlFor="match-banner-select">Pin a stored match</label>
        <div className="input-combo">
          <select
            id="match-banner-select"
            value={choice}
            disabled={!pinnable.length || busy}
            onChange={(event) => setChoice(event.target.value)}
          >
            {pinnable.length === 0 ? <option value="">No stored matches yet</option> : null}
            {pinnable.map((match) => (
              <option key={match.folder} value={match.folder}>
                {match.id} · {teamsLabel(match.teamNames)}{match.folder === overlay ? ' (pinned)' : ''}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="secondary"
            id="match-banner-pin"
            disabled={!choice || choice === overlay || busy}
            onClick={() => void pin(choice)}
          >
            {overlay && choice !== overlay ? 'Switch pin' : 'Pin'}
          </button>
        </div>
      </div>

      {confirming && session ? (
        <Dialog title={`Clear match ${session.id ?? ''}?`} onClose={() => setConfirming(false)}>
          <p>This match is still {session.kind === 'broadcast' ? 'streaming' : 'being read'}. If you clear it now:</p>
          <ul className="dialog-list">
            <li>Reading stops. Everything read so far is saved and stays in Matches.</li>
            <li>{overlay ? 'Graphics keep showing the pinned match.' : 'Graphics lose their match data straight away. Program layers stay where they are.'}</li>
            {following ? <li>Following turns off, so the app doesn’t reconnect by itself. Turn it back on for the next match.</li> : null}
            <li>
              {session.kind === 'broadcast'
                ? 'To pick it up again, open it from Matches and choose Reconnect. Reconnect within about 6 minutes to avoid a gap.'
                : 'To read it again, open it from Matches and choose Read final stats or Follow along.'}
            </li>
          </ul>
          <div className="actions dialog-actions">
            <button type="button" className="text-button" onClick={() => setConfirming(false)}>Keep it</button>
            <button type="button" className="danger" onClick={() => void clear()}>Clear match</button>
          </div>
        </Dialog>
      ) : null}
    </section>
  );
}
