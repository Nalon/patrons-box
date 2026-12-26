import { useEffect, useState } from 'react';
import { clockText } from '@/lib/clock';
import { useLive } from '@/state/LiveStore';

const CLOCK_MODES: Record<string, string> = { auto: 'Auto · console', manual: 'Manual', replay: 'Replay', none: 'Live edge' };

/** Clock sync or team names of the active match. Every graphic follows them. */
export function MatchControls({ show }: { show: 'clock' | 'teams' }) {
  return show === 'clock' ? <ClockSync /> : <TeamNamesForm />;
}

function ClockSync() {
  const { snapshot, clock, run } = useLive();
  const [syncInput, setSyncInput] = useState('');
  const hasMatch = !!snapshot?.session;

  return (
    <section className="panel-section" id="clock-sync">
      <header className="panel-head">
        <div>
          <h2>Clock sync</h2>
          <p>{hasMatch ? 'Match the in-game HUD' : 'Load a match to sync its clock'}</p>
        </div>
        <span className="tag">{hasMatch ? CLOCK_MODES[clock?.mode ?? ''] ?? 'Idle' : 'No match'}</span>
      </header>
      <div className="clock-display">
        <span className="clock-digits">{clockText(clock?.displayClock)}</span>
        {clock?.paused ? <span className="tag warning">Paused</span> : null}
        <dl>
          <div>
            <dt className="legend">Offset</dt>
            <dd>{Number(clock?.offsetSeconds ?? 0).toFixed(1)} s</dd>
          </div>
          <div>
            <dt className="legend">Parsed ahead</dt>
            <dd>{clock?.leadSeconds != null ? `${Number(clock.leadSeconds).toFixed(1)} s` : '—'}</dd>
          </div>
        </dl>
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void run('sync', { clock: syncInput }, 'Clock synced');
        }}
      >
        <fieldset className="plain-fieldset" disabled={!hasMatch}>
          <div className="input-combo">
            <input
              type="text"
              value={syncInput}
              onChange={(event) => setSyncInput(event.target.value)}
              aria-label="In-game HUD clock"
              placeholder="HUD clock · 7:01"
              required
            />
            <button className="secondary" type="submit">Sync</button>
          </div>
          <div className="nudges">
            {[-1, -0.5, 0.5, 1].map((seconds) => (
              <button
                key={seconds}
                type="button"
                className="secondary"
                onClick={() => void run('nudge', { seconds })}
              >
                {seconds > 0 ? '+' : '−'}{Math.abs(seconds)} s
              </button>
            ))}
            <button type="button" className="text-button" onClick={() => void run('clear-offset', {}, 'Clock sync reset')}>
              Reset sync
            </button>
          </div>
        </fieldset>
      </form>
    </section>
  );
}

function TeamNamesForm() {
  const { snapshot, run } = useLive();
  // Compare the names themselves: every settings change sends a new object, which must not wipe typing.
  const saved2 = snapshot?.settings?.teamNames?.[2] ?? 'Hidden King';
  const saved3 = snapshot?.settings?.teamNames?.[3] ?? 'Archmother';
  const [team2, setTeam2] = useState(saved2);
  const [team3, setTeam3] = useState(saved3);
  const hasMatch = !!snapshot?.session;

  useEffect(() => { setTeam2(saved2); }, [saved2]);
  useEffect(() => { setTeam3(saved3); }, [saved3]);

  return (
    <section className="panel-section" id="team-names">
      <header className="panel-head">
        <div>
          <h2>Team names</h2>
          <p>{hasMatch ? `For the active match ${snapshot?.session?.id ?? ''}` : 'Defaults for the next match'}</p>
        </div>
      </header>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void run('settings', { teamNames: { 2: team2, 3: team3 } }, 'Names saved');
        }}
      >
        <label className="team-field amber">
          <span>Amber <small>Team 2</small></span>
          <input type="text" value={team2} onChange={(event) => setTeam2(event.target.value)} maxLength={80} placeholder="Hidden King" />
        </label>
        <label className="team-field sapphire">
          <span>Sapphire <small>Team 3</small></span>
          <input type="text" value={team3} onChange={(event) => setTeam3(event.target.value)} maxLength={80} placeholder="Archmother" />
        </label>
        {snapshot?.teamNamesCarried ? (
          <p className="notice warning">
            Names carried over from the previous match. Check which side each team is on.
            <button type="button" className="text-button" onClick={() => void run('names-ok')}>Looks right</button>
          </p>
        ) : null}
        <div className="actions">
          <button type="submit" className="secondary">Save names</button>
          <button
            type="button"
            className="text-button"
            disabled={!hasMatch}
            title={hasMatch ? undefined : 'Load a match first'}
            onClick={() => void run('swap-sides', {}, 'Sides swapped')}
          >
            ⇄ Swap sides
          </button>
        </div>
      </form>
    </section>
  );
}
