import { useId, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AddMatchError,
  estimatedSelectionBytes,
  formatBytes,
  formatMatchClock,
  formatMatchDate,
  playerImportRequest,
  previewPlayerMatches,
  resolvePlayer,
  type PlayerCandidate,
  type PlayerMatchPreview,
} from '@/api/fromPlayer';
import { isRunning } from '@/lib/match';
import { useLive } from '@/state/LiveStore';

type Feedback = { tone: 'error' | 'success' | 'info'; title: string; message?: string; children?: ReactNode } | null;

function feedbackFrom(error: unknown, fallbackTitle: string): Feedback {
  if (error instanceof AddMatchError) {
    const raw = error.message ?? '';
    // Upstream sometimes returns a non-429 status with "HTTP 429" in the body (Steam vanity XML).
    if (error.status === 429 || /HTTP 429|rate[- ]?limit/i.test(raw)) {
      return {
        tone: 'error',
        title: 'Rate limited',
        message: 'Steam or the Deadlock API asked us to slow down. Try again in a moment.',
      };
    }
    if (error.aborted) return { tone: 'info', title: error.title, message: error.message };
    // Prefer short producer copy when the server echoes a raw upstream path.
    if (/answered HTTP 404/i.test(raw)) {
      return { tone: 'error', title: error.title || 'Not found', message: 'No player matched that input. Try an account ID or Steam profile URL.' };
    }
    return { tone: 'error', title: error.title, message: error.message };
  }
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

type Phase = 'query' | 'candidates' | 'preview' | 'done';

export function FromPlayerPanel({ onClose }: { onClose: () => void }) {
  const { notify } = useLive();
  const navigate = useNavigate();
  const fieldId = useId();
  const [query, setQuery] = useState('');
  const [phase, setPhase] = useState<Phase>('query');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [candidates, setCandidates] = useState<PlayerCandidate[]>([]);
  const [player, setPlayer] = useState<PlayerCandidate | null>(null);
  const [matches, setMatches] = useState<PlayerMatchPreview[]>([]);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [importTag, setImportTag] = useState('');

  const availableIds = useMemo(
    () => matches.filter((match) => match.status === 'available').map((match) => match.matchId),
    [matches],
  );
  const selectedBytes = useMemo(() => estimatedSelectionBytes(matches, selected), [matches, selected]);
  const canImport = selected.size > 0 && !busy;

  const resetToQuery = () => {
    setPhase('query');
    setCandidates([]);
    setPlayer(null);
    setMatches([]);
    setSelected(new Set());
    setImportTag('');
    setFeedback(null);
  };

  const loadPreview = async (candidate: PlayerCandidate) => {
    setBusy(true);
    setFeedback(null);
    try {
      const preview = await previewPlayerMatches(candidate.accountId);
      setPlayer(preview.player);
      setMatches(preview.matches);
      setSelected(new Set(preview.preselected));
      setImportTag(preview.importTag);
      setPhase('preview');
    } catch (error) {
      setFeedback(feedbackFrom(error, 'Preview failed'));
    } finally {
      setBusy(false);
    }
  };

  const search = async () => {
    const text = query.trim();
    if (!text) {
      setFeedback({ tone: 'error', title: 'Enter a player', message: 'Name, account ID, SteamID64, or a Steam profile URL.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const result = await resolvePlayer(text);
      if (result.kind === 'candidates') {
        setCandidates(result.candidates);
        setPhase('candidates');
        if (!result.candidates.length) {
          setFeedback({ tone: 'error', title: 'No players found', message: 'Try a different name or paste an account ID.' });
        }
        return;
      }
      await loadPreview(result.player);
    } catch (error) {
      setFeedback(feedbackFrom(error, 'Lookup failed'));
    } finally {
      setBusy(false);
    }
  };

  const toggle = (matchId: string, enabled: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (enabled) next.add(matchId);
      else next.delete(matchId);
      return next;
    });
  };

  const selectAllAvailable = () => setSelected(new Set(availableIds));
  const selectNone = () => setSelected(new Set());

  const submit = async () => {
    if (!player || !selected.size) return;
    const ids = matches.map((match) => match.matchId).filter((id) => selected.has(id));
    const { route, body } = playerImportRequest(ids, {
      accountId: player.accountId,
      personaName: player.personaName,
    });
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
      notify(ids.length === 1 ? 'Player match queued' : `Queued ${ids.length} matches for ${player.personaName}`);
      setPhase('done');
    } catch (error) {
      setFeedback(feedbackFrom(error, 'Import failed'));
    } finally {
      setBusy(false);
    }
  };

  const showInMatches = () => {
    onClose();
    navigate(importTag ? `/matches?tag=${encodeURIComponent(importTag)}` : '/matches');
  };

  if (phase === 'done' && player) {
    return (
      <div className="dialog-form from-player-panel">
        <FeedbackPanel
          feedback={{
            tone: 'success',
            title: 'Import queued',
            message: `${selected.size} match${selected.size === 1 ? '' : 'es'} for ${player.personaName}. Watch progress in Import queue.`,
          }}
        />
        <p className="field-hint">Tag <code>{importTag}</code> is written after each extract finishes.</p>
        <div className="actions add-match-actions">
          <button type="button" className="text-button" onClick={resetToQuery}>Import another</button>
          <button type="button" className="primary" onClick={showInMatches}>Show in Matches</button>
        </div>
      </div>
    );
  }

  if (phase === 'candidates') {
    return (
      <div className="dialog-form from-player-panel">
        {candidates.length ? (
          <p className="field-hint">Names are not unique. Pick the profile to import from.</p>
        ) : null}
        {candidates.length ? (
          <ul className="player-candidate-list" role="listbox" aria-label="Matching players" aria-busy={busy || undefined}>
            {candidates.map((candidate) => (
              <li key={candidate.accountId} role="none">
                <button
                  type="button"
                  role="option"
                  className="player-candidate"
                  disabled={busy}
                  aria-label={`${candidate.personaName}, account ${candidate.accountId}, ${candidate.matchesPlayedLast30d} matches in 30 days`}
                  onClick={() => void loadPreview(candidate)}
                >
                  <img className="player-avatar" src={candidate.avatarUrl} alt="" width={32} height={32} />
                  <span className="player-candidate-meta">
                    <strong>{candidate.personaName}</strong>
                    <span className="muted mono">{candidate.accountId}</span>
                    <span className="muted">{candidate.matchesPlayedLast30d} matches · 30d</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="empty-state muted" role="status">No matching players.</p>
        )}
        {busy ? <p className="field-hint" role="status">Loading match preview…</p> : null}
        <FeedbackPanel feedback={feedback} />
        <div className="actions add-match-actions">
          <button type="button" className="text-button" onClick={resetToQuery} disabled={busy}>Back</button>
        </div>
      </div>
    );
  }

  if (phase === 'preview' && player) {
    return (
      <div className="dialog-form from-player-panel">
        <div className="player-preview-head">
          <img className="player-avatar" src={player.avatarUrl} alt="" width={32} height={32} />
          <div>
            <strong>{player.personaName}</strong>
            <div className="muted mono">{player.accountId}</div>
          </div>
          <button type="button" className="text-button" onClick={resetToQuery} disabled={busy}>Change</button>
        </div>

        <div className="player-match-toolbar">
          <span className="muted">
            {selected.size} selected
            {selectedBytes > 0 ? ` · ~${formatBytes(selectedBytes)}` : ''}
          </span>
          <span className="actions">
            <button type="button" className="text-button" onClick={selectAllAvailable} disabled={!availableIds.length || busy}>
              Select all
            </button>
            <button type="button" className="text-button" onClick={selectNone} disabled={!selected.size || busy}>
              Select none
            </button>
          </span>
        </div>

        <div className="player-match-table-wrap">
          <table className="player-match-table">
            <thead>
              <tr>
                <th scope="col" className="check-col">
                  <span className="visually-hidden">Select</span>
                </th>
                <th scope="col">Date</th>
                <th scope="col">Hero</th>
                <th scope="col">Mode</th>
                <th scope="col">Result</th>
                <th scope="col">Length</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {matches.map((match) => {
                const selectable = match.status === 'available';
                const checked = selected.has(match.matchId);
                return (
                  <tr key={match.matchId} data-status={match.status}>
                    <td className="check-col">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!selectable || busy}
                        aria-label={`Select match ${match.matchId}`}
                        onChange={(event) => toggle(match.matchId, event.target.checked)}
                      />
                    </td>
                    <td>
                      <div>{formatMatchDate(match.startTime)}</div>
                      <div className="muted mono">{match.matchId}</div>
                    </td>
                    <td>
                      <span className="player-hero">
                        {match.heroId ? (
                          <img className="player-hero-icon" src={`/hero/${match.heroId}.png`} alt="" width={20} height={20} />
                        ) : null}
                        <span>{match.heroName}</span>
                      </span>
                    </td>
                    <td>{match.gameModeLabel}</td>
                    <td>{match.result}</td>
                    <td className="mono">{formatMatchClock(match.durationSeconds)}</td>
                    <td>
                      <span className={`tag${statusTone(match.status)}`}>
                        {match.statusLabel}
                        {match.status === 'available' && match.size != null ? ` · ${formatBytes(match.size)}` : ''}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {matches.length === 0 ? <p className="muted">No recent matches on the Deadlock API for this player.</p> : null}
        </div>

        <p className="field-hint">
          Latest 10 available Normal matches are preselected. Street Brawl and other modes stay listed but unchecked.
          Replays expire; sizes are estimates from Valve.
        </p>
        <HoldNotice />
        <FeedbackPanel feedback={feedback} />
        <div className="actions add-match-actions">
          <button type="button" className="text-button" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="primary" disabled={!canImport} onClick={() => void submit()}>
            {busy ? 'Queuing…' : selected.size > 1 ? `Import ${selected.size} matches` : 'Import'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <form
      className="dialog-form from-player-panel"
      onSubmit={(event) => { event.preventDefault(); void search(); }}
    >
      <label htmlFor={fieldId}>Player</label>
      <input
        id={fieldId}
        name="player-query"
        type="text"
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => { setQuery(event.target.value); setFeedback(null); }}
        placeholder="Name, account ID, SteamID64, or Steam profile URL"
        aria-describedby={`${fieldId}-hint`}
      />
      <p id={`${fieldId}-hint`} className="field-hint">
        Resolves through the unofficial Deadlock API. Vanity URLs use Steam’s public profile XML. Only the identifier you enter is sent.
      </p>
      <FeedbackPanel feedback={feedback} />
      <div className="actions add-match-actions">
        <button type="button" className="text-button" onClick={onClose}>Cancel</button>
        <button type="submit" className="primary" disabled={busy || !query.trim()}>
          {busy ? 'Looking up…' : 'Look up'}
        </button>
      </div>
    </form>
  );
}

function statusTone(status: string): string {
  if (status === 'available') return ' good';
  if (status === 'already') return '';
  if (status === 'expired' || status === 'no_link' || status === 'unavailable') return ' danger';
  return ' warning';
}
