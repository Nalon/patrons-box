import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { getJson, request } from '@/api/client';
import { DeleteMatchDialog } from '@/components/DeleteMatchDialog';
import { MatchDetailsDialog } from '@/components/MatchDetailsDialog';
import { MatchLabels } from '@/components/MatchLabels';
import { Menu } from '@/components/Menu';
import { ReportTabs } from '@/components/ReportTabs';
import { TeamNames } from '@/components/TeamNames';
import { clockText } from '@/lib/clock';
import { isRunning, kindLabel, stateLabel } from '@/lib/match';
import { matchReports } from '@/lib/reports';
import { withTheme } from '@/lib/urls';
import { useLive } from '@/state/LiveStore';
import { useTheme } from '@/theme/ThemeProvider';

type MatchDetail = {
  id: string;
  folder: string;
  live?: boolean;
  meta?: {
    tags?: string[];
    series?: string | null;
    opponent?: string | null;
    notes?: string | null;
    kind?: string;
    state?: string;
    matchClock?: number | null;
    startedAt?: number;
  };
  teamNames?: { 2?: string; 3?: string };
  recording?: string | null;
};

export function MatchPage() {
  const { folder = '' } = useParams();
  // A different match starts from a clean page instead of showing the previous one's fields.
  return <MatchView key={folder} folder={folder} />;
}

function MatchView({ folder }: { folder: string }) {
  const { modules, snapshot, run, notify } = useLive();
  const { theme } = useTheme();
  const navigate = useNavigate();
  const [detail, setDetail] = useState<MatchDetail | null>(null);
  const [missing, setMissing] = useState('');
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [removing, setRemoving] = useState(false); // the server is deleting it now
  const [busy, setBusy] = useState(false);
  const [reextracting, setReextracting] = useState(false);
  const [revision, setRevision] = useState(0); // reloads the report after its data was rebuilt

  const row = snapshot?.history?.matches?.find((match) => match.folder === folder);
  const overlay = snapshot?.history?.overlay ?? null;
  const live = row?.live ?? detail?.live ?? false;
  const session = live ? snapshot?.session : null;
  const kind = row?.kind ?? detail?.meta?.kind ?? 'demo';
  // The match row and session keep updating; the detail is a one-time read.
  const state = session?.status?.state ?? row?.state ?? detail?.meta?.state ?? '';
  const recording = row?.recording ?? detail?.recording;
  const pinned = overlay === folder;

  const load = useCallback(async () => {
    try {
      setDetail(await getJson<MatchDetail>(`/api/matches/${encodeURIComponent(folder)}`));
      setMissing('');
    } catch (error) {
      setMissing(error instanceof Error ? error.message : 'Could not open this match');
    }
  }, [folder]);
  // A match being deleted already counts as gone on the server, so it can't be read again until that has failed.
  useEffect(() => { if (!removing) void load(); }, [load, state, removing]);

  const inputKind = kind === 'demo' ? 'replay' : 'cdn';
  const readable = modules.filter((mod) => !mod.inputs?.length || mod.inputs.includes(inputKind));

  const reports = state === 'downloaded' ? [] : matchReports(modules, kind);
  const hrefFor = (path: string) => withTheme(`${path}?match=${encodeURIComponent(folder)}`, theme);

  const exports = state === 'downloaded' ? [] : readable.flatMap((mod) => (mod.exports ?? []).map((entry) => ({
    href: `/api/modules/${mod.id}/export/${entry.id}?match=${encodeURIComponent(folder)}`,
    label: `${mod.name} · ${entry.title}`,
  })));

  const act = async (action: string, body: unknown, done: string) => {
    setBusy(true);
    await run(action, body, done);
    setBusy(false);
  };

  const reextract = async () => {
    setReextracting(true);
    notify('Re-extracting. This can take a minute');
    try {
      await request(`/api/matches/${encodeURIComponent(folder)}/reextract`, {}, { method: 'POST' });
      notify('Match re-extracted');
      await load();
      setRevision((value) => value + 1);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Re-extract failed', true);
    } finally {
      setReextracting(false);
    }
  };

  if (missing && !row && !detail && !deleting) {
    return (
      <div className="empty-state">
        <strong>Match “{folder}” could not be opened.</strong>
        <p className="muted">{missing}</p>
        <Link className="button-link" to="/matches">Back to Matches</Link>
      </div>
    );
  }

  const running = !!live && isRunning(state);
  const canOpen = !!recording && !running;
  const canReconnect = kind === 'broadcast' && !running;
  const unread = state === 'downloaded';
  const details = {
    ...detail?.meta,
    teamNames: row?.teamNames ?? detail?.teamNames,
    ...(row ? { tags: row.tags, series: row.series, opponent: row.opponent, notes: row.notes } : {}),
  };

  return (
    <div className="match-layout">
      <div className="page-header">
        <div className="page-title">
          <Link className="back-link" to="/matches">← Matches</Link>
          <h1><TeamNames names={details.teamNames} /></h1>
          <p className="match-status">
            {live ? <span className="tag good">Active</span> : null}
            {pinned ? <span className="tag pinned-tag">Pinned</span> : null}
            <span>{[`Match ${row?.id ?? detail?.id ?? folder}`, kindLabel(kind), stateLabel({ live, state }), unread ? '' : clockText(row?.matchClock ?? detail?.meta?.matchClock)].filter(Boolean).join(' · ')}</span>
            <MatchLabels {...details} />
          </p>
        </div>
        <div className="actions" id="match-actions">
          <button
            type="button"
            className={`pin-button${pinned ? ' on' : ''}`}
            aria-pressed={pinned}
            disabled={busy || (!pinned && (live || unread))}
            title={live ? 'Graphics already follow the active match' : unread ? 'Read the replay first' : 'Show this match in the graphics instead of the active one'}
            onClick={() => void act('overlay', { match: pinned ? null : folder }, pinned ? 'Unpinned · graphics follow the active match' : 'Graphics pinned to this match')}
          >
            {pinned ? 'Unpin from graphics' : 'Pin to graphics'}
          </button>
          <Menu label="More">
            <button type="button" disabled={!detail && !row} onClick={() => setEditing(true)}>Edit team names, tags and notes</button>
            {canOpen && !unread ? (
              <>
                <button type="button" disabled={busy} title="Read the whole recording again and make it the active match" onClick={() => void act('open-match', { match: folder, mode: 'final' }, 'Reading the recording')}>
                  Load as the active match
                </button>
                <button type="button" disabled={busy} title="Play the recording at normal speed as the active match" onClick={() => void act('open-match', { match: folder, mode: 'follow' }, 'Playing in real time')}>
                  Play in real time
                </button>
              </>
            ) : null}
            {canReconnect ? (
              <button type="button" disabled={busy} title="Connect to this match’s live broadcast again" onClick={() => void act('open-match', { match: folder, mode: 'resume' }, 'Reconnecting to the broadcast')}>
                Reconnect to the broadcast
              </button>
            ) : null}
            <button
              type="button"
              disabled={live || !recording || reextracting || unread}
              title={live ? 'Not while this is the active match' : 'Rebuild this match’s data from its recording'}
              onClick={() => void reextract()}
            >
              {reextracting ? 'Re-extracting…' : 'Re-extract data'}
            </button>
            {exports.map(({ href, label }) => <a key={href} href={href}>Export · {label}</a>)}
            <button type="button" className="menu-delete" disabled={!detail && !row} onClick={() => setDeleting(true)}>Delete match</button>
          </Menu>
        </div>
      </div>

      {reports.length ? <ReportTabs reports={reports} hrefFor={hrefFor} revision={revision} unloaded={removing} /> : (
        <div className="empty-state">
          <strong>{unread ? 'This replay is downloaded but not read yet.' : 'No reports for this match.'}</strong>
          <p className="muted">
            {unread
              ? 'Read it to see its reports, or play it in real time to run your graphics on it.'
              : <>Enable a module with reports in <Link to="/modules">Modules</Link>.</>}
          </p>
          {unread && canOpen ? (
            <div className="actions">
              <button type="button" className="primary" disabled={busy} onClick={() => void act('open-match', { match: folder, mode: 'final' }, 'Reading the recording')}>Read match</button>
              <button type="button" className="secondary" disabled={busy} onClick={() => void act('open-match', { match: folder, mode: 'follow' }, 'Playing in real time')}>Play in real time</button>
            </div>
          ) : null}
        </div>
      )}

      {editing ? (
        <MatchDetailsDialog folder={folder} initial={details} onClose={() => setEditing(false)} onSaved={() => void load()} />
      ) : null}
      {deleting ? (
        <DeleteMatchDialog
          match={row ?? { id: detail?.id ?? folder, folder, kind, state, live, teamNames: detail?.teamNames, startedAt: detail?.meta?.startedAt }}
          onBusy={setRemoving}
          onDeleted={() => void navigate('/matches', { replace: true })}
          onClose={() => setDeleting(false)}
        />
      ) : null}
    </div>
  );
}
