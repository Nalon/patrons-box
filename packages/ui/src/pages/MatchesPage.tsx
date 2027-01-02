import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { normalizeAutoPurge } from '@/api/autoPurge';
import { request } from '@/api/client';
import { replayMatchId } from '@/api/replaceWithReplay';
import type { MatchRow, ReplaceWithReplayResult } from '@/api/types';
import { AutoPurgeDialog } from '@/components/AutoPurgeDialog';
import { DeleteMatchDialog } from '@/components/DeleteMatchDialog';
import { MatchDetailsDialog } from '@/components/MatchDetailsDialog';
import { MatchLabels } from '@/components/MatchLabels';
import { Menu } from '@/components/Menu';
import { ReplaceWithReplayDialog } from '@/components/ReplaceWithReplayDialog';
import { SearchBar } from '@/components/SearchBar';
import { TeamNames } from '@/components/TeamNames';
import { clockText, recordedClockRange } from '@/lib/clock';
import { coverageReasonText } from '@/lib/coverage';
import { kindLabel, matchDate, stateLabel, teamsLabel } from '@/lib/match';
import { compareReports } from '@/lib/reports';
import {
  matchFilterValues, matchSearchParts, matchesFilters, matchesSearch, NO_FILTERS, searchTerms, type MatchFilters,
} from '@/lib/search';
import { comparePath, folderList, matchPath } from '@/lib/urls';
import { useMatchSearchIndex } from '@/lib/useMatchSearchIndex';
import { useAddMatch } from '@/state/AddMatch';
import { useLive } from '@/state/LiveStore';

const FILTERS: Array<[keyof MatchFilters, string]> = [['tag', 'Tag'], ['series', 'Series'], ['opponent', 'Opponent']];

function startedAtOf(match: MatchRow): number {
  const value = Number(match.updatedAt ?? match.startedAt ?? 0);
  return Number.isFinite(value) ? value : 0;
}

/** Its data has been read and is no longer changing, so it can be pinned and compared. */
const isReadable = (match: MatchRow) => !match.live && match.state !== 'downloaded';

function rowClock(match: MatchRow): string {
  const coverage = match.coverage;
  if (coverage?.recordedFromClock != null) {
    return recordedClockRange(coverage.recordedFromClock, coverage.recordedToClock);
  }
  const clock = clockText(match.matchClock);
  return clock !== '--:--' ? clock : '';
}

export function MatchesPage() {
  const {
    snapshot, modules, notify, command, replaceProgress, clearReplaceProgress,
    setReplaceDialogOpen, announceReplaceTerminal,
  } = useLive();
  const matches = snapshot?.history?.matches ?? [];
  const openAddMatch = useAddMatch();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<MatchFilters>(NO_FILTERS);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<MatchRow | null>(null);
  const [pinning, setPinning] = useState<string | null>(null);
  const [purgeOpen, setPurgeOpen] = useState(false);
  const [replacingFolder, setReplacingFolder] = useState<string | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const deferredQuery = useDeferredValue(query);
  const overlay = snapshot?.history?.overlay ?? null;
  const autoPurge = normalizeAutoPurge(snapshot?.settings?.autoPurge);

  // From-player finish action deep-links here with ?tag=imported:… — reuse the Tag filter.
  useEffect(() => {
    const tag = searchParams.get('tag');
    if (!tag) return;
    setFilters((prev) => (prev.tag === tag ? prev : { ...prev, tag }));
  }, [searchParams]);

  const rows = useMemo(
    () => [...matches].sort((a, b) => startedAtOf(b) - startedAtOf(a)),
    [matches],
  );
  const folders = useMemo(() => rows.map((match) => match.folder), [rows]);
  const rosterIndex = useMatchSearchIndex(folders);
  const values = useMemo(() => matchFilterValues(rows), [rows]);
  const visible = useMemo(() => {
    const terms = searchTerms(deferredQuery);
    return rows.filter((match) => (
      matchesFilters(match, filters) && matchesSearch(matchSearchParts(match, rosterIndex.get(match.folder)), terms)
    ));
  }, [rows, deferredQuery, filters, rosterIndex]);
  const filtering = Object.values(filters).some(Boolean);

  // Comparing needs a module with a report made for it. The ticks live in the URL, so going back from a comparison keeps them.
  const canCompare = compareReports(modules).length > 0;
  const ticked = folderList(searchParams).filter((folder) => rows.some((match) => match.folder === folder && isReadable(match)));
  const setTicked = (next: string[]) => {
    const params = new URLSearchParams(searchParams);
    if (next.length) params.set('matches', next.join(',')); else params.delete('matches');
    setSearchParams(params, { replace: true });
  };

  // A match that is gone leaves the comparison too. Not while one is being deleted: if that fails, it is listed again and keeps its tick.
  useEffect(() => {
    if (!snapshot || deleting) return;
    const saved = folderList(searchParams);
    const kept = saved.filter((folder) => matches.some((match) => match.folder === folder));
    if (kept.length !== saved.length) setTicked(kept);
  }, [snapshot, deleting, searchParams]);

  // Keep LiveStore's dialog-suppress set in sync so Retry/WS errors toast only when the dialog is closed.
  useEffect(() => {
    if (!replacingFolder) return;
    setReplaceDialogOpen(replacingFolder, true);
    return () => setReplaceDialogOpen(replacingFolder, false);
  }, [replacingFolder, setReplaceDialogOpen]);

  // Close the dialog and clear terminal progress; toasts are owned by LiveStore.announceReplaceTerminal.
  useEffect(() => {
    for (const [folder, progress] of Object.entries(replaceProgress)) {
      if (progress.stage === 'done') {
        clearReplaceProgress(folder);
        if (replacingFolder === folder) setReplacingFolder(null);
      } else if (progress.stage === 'error' && replacingFolder !== folder) {
        clearReplaceProgress(folder);
      }
    }
  }, [replaceProgress, replacingFolder, clearReplaceProgress]);

  const togglePin = async (match: MatchRow) => {
    const pinned = overlay === match.folder;
    setPinning(match.folder);
    try {
      await command('overlay', { match: pinned ? null : match.folder });
      notify(pinned ? 'Unpinned · graphics follow the active match' : `Graphics pinned to match ${match.id}`);
    } catch {
      /* notified */
    } finally {
      setPinning(null);
    }
  };

  const refreshCache = async () => {
    try {
      await request('/api/cache/refresh', {}, { method: 'POST' });
      notify('Report data refreshed. Reopen a report to see it');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Refresh failed', true);
    }
  };

  const onReplaceSuccess = (result: ReplaceWithReplayResult) => {
    const folder = replacingFolder;
    if (!folder) return;
    announceReplaceTerminal({ folder, matchId: result.matchId, stage: 'done' });
    if (result.archivedManualCorrections) {
      notify('Prior manual corrections were backed up to manual.before-replace.jsonl');
    }
    clearReplaceProgress(folder);
    setReplacingFolder(null);
  };

  const edited = editing ? rows.find((match) => match.folder === editing) : undefined;
  const replacingMatch = replacingFolder ? rows.find((match) => match.folder === replacingFolder) : undefined;

  return (
    <div>
      <div className="page-header">
        <div className="page-title">
          <h1>Matches</h1>
          <p>Pick a match to see its reports.</p>
        </div>
        <div className="actions">
          <span className="muted autopurge-status" title={autoPurge.enabled
            ? `Stored matches older than ${autoPurge.days} days are deleted automatically`
            : 'Auto-purge is off'}>
            Auto-purge: {autoPurge.enabled ? `${autoPurge.days}d` : 'Off'}
          </span>
          <Menu label="More">
            <button type="button" title="Use this if a report looks out of date" onClick={() => void refreshCache()}>Refresh report data</button>
            <button type="button" onClick={() => setPurgeOpen(true)}>Auto-purge old matches…</button>
          </Menu>
          <button type="button" className="primary" onClick={openAddMatch}>
            <span aria-hidden="true">＋</span> Add match
          </button>
        </div>
      </div>

      <div className="toolbar">
        <SearchBar
          id="match-search"
          value={query}
          onChange={setQuery}
          label="Search matches"
          placeholder="Search by match ID, team, player, hero #, tag, series, opponent…"
          resultLabel={rows.length ? `${visible.length} of ${rows.length}` : undefined}
        />

        <div className="match-filters" id="match-filters">
          {FILTERS.filter(([key]) => values[key].length || filters[key]).map(([key, label]) => (
            <select
              key={key}
              className={filters[key] ? 'on' : undefined}
              aria-label={label}
              value={filters[key]}
              onChange={(event) => setFilters((prev) => ({ ...prev, [key]: event.target.value }))}
            >
              <option value="">{label}: any</option>
              {[...new Set([...values[key], filters[key]])].filter(Boolean).map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          ))}
          {filtering ? (
            <button
              type="button"
              className="text-button"
              id="filter-clear"
              onClick={() => {
                setFilters(NO_FILTERS);
                if (searchParams.has('tag')) {
                  const params = new URLSearchParams(searchParams);
                  params.delete('tag');
                  setSearchParams(params, { replace: true });
                }
              }}
            >
              Clear filters
            </button>
          ) : null}
          {canCompare ? (
            <div className="compare-bar" id="match-compare">
              <span className="muted">{ticked.length ? `${ticked.length} ticked` : 'Tick matches to compare them'}</span>
              {ticked.length ? <button type="button" className="text-button" onClick={() => setTicked([])}>Clear</button> : null}
              <button type="button" className="primary" disabled={ticked.length < 2} onClick={() => void navigate(comparePath(ticked))}>Compare</button>
            </div>
          ) : null}
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="empty-state" id="matches-empty">
          <strong>No matches stored yet.</strong>
          <p className="muted">Use <em>Add match</em> to import a finished match by ID, or follow the observer’s live match.</p>
        </div>
      ) : null}
      {rows.length > 0 && visible.length === 0 ? (
        <p className="empty-state muted" id="matches-no-results">
          No matches match {query.trim() ? `“${query.trim()}”${filtering ? ' with these filters' : ''}` : 'these filters'}.
        </p>
      ) : null}

      <div className="match-list" id="match-list">
        {visible.length ? (
          <div className="match-list-head legend" aria-hidden="true">
            <span>Teams</span>
            <span>Match</span>
            <span>Date</span>
            <span>Source</span>
            <span>State</span>
            <span className="num">Clock</span>
            <span>Details</span>
          </div>
        ) : null}
        {visible.map((match) => {
          const clock = rowClock(match);
          const pinned = overlay === match.folder;
          const partial = match.coverage?.partial === true;
          const reasons = coverageReasonText(match.coverage);
          const progress = replaceProgress[match.folder];
          const replacing = !!progress && progress.stage !== 'done' && progress.stage !== 'error';
          return (
            <article className={`match-row${pinned ? ' pinned' : ''}${match.live ? ' live' : ''}${partial ? ' partial' : ''}`} key={match.folder} data-folder={match.folder} data-partial={partial ? 'true' : undefined}>
              <div className="match-row-teams">
                {canCompare ? (
                  <input
                    type="checkbox"
                    checked={ticked.includes(match.folder)}
                    disabled={!isReadable(match)}
                    aria-label={`Compare match ${match.id}`}
                    onChange={(event) => setTicked(event.target.checked ? [...ticked, match.folder] : ticked.filter((folder) => folder !== match.folder))}
                  />
                ) : null}
                <Link className="match-row-link" to={matchPath(match.folder)} aria-label={`${teamsLabel(match.teamNames)}, match ${match.id}`}>
                  <TeamNames names={match.teamNames} />
                </Link>
              </div>
              <span className="match-row-id">{match.id}</span>
              <span className="muted">{matchDate(match.startedAt)}</span>
              <span className="muted">{kindLabel(match.kind)}</span>
              <span className="muted">{stateLabel(match)}</span>
              <span className="num" title={partial && reasons ? reasons : undefined}>{clock}</span>
              <span className="match-row-details">
                {match.live ? <span className="tag good">Active</span> : null}
                {pinned ? <span className="tag pinned-tag">Pinned</span> : null}
                {partial ? (
                  <span className="tag warning partial-tag" title={reasons || 'Partial recording'}>
                    Partial{reasons ? ` · ${reasons}` : ''}
                  </span>
                ) : null}
                <MatchLabels {...match} />
              </span>
              <div className="match-row-actions">
                {partial ? (
                  <button
                    type="button"
                    className="secondary replace-button"
                    disabled={replacing}
                    title={replacing ? 'Replacement already in progress' : 'Download Valve’s full replay and replace this partial recording'}
                    onClick={() => setReplacingFolder(match.folder)}
                  >
                    {replacing ? 'Replacing…' : 'Get full replay'}
                  </button>
                ) : null}
                <button
                  type="button"
                  className={`pin-button${pinned ? ' on' : ''}`}
                  aria-pressed={pinned}
                  disabled={!isReadable(match) || pinning !== null}
                  title={match.live
                    ? 'Graphics already follow the active match'
                    : match.state === 'downloaded'
                      ? 'Open and read the replay before pinning it on air'
                      : pinned ? 'Unpin: graphics go back to the active match' : 'Show this match in the graphics instead of the active one'}
                  onClick={() => void togglePin(match)}
                >
                  {pinned ? 'Unpin' : 'Pin'}
                </button>
                <button type="button" className="text-button" onClick={() => setEditing(match.folder)}>Edit details</button>
                <button type="button" className="text-button delete-button" aria-label={`Delete match ${match.id}`} onClick={() => setDeleting(match)}>Delete</button>
              </div>
            </article>
          );
        })}
      </div>

      {edited ? <MatchDetailsDialog folder={edited.folder} initial={edited} onClose={() => setEditing(null)} /> : null}
      {deleting ? <DeleteMatchDialog match={deleting} onDeleted={() => setDeleting(null)} onClose={() => setDeleting(null)} /> : null}
      {purgeOpen ? <AutoPurgeDialog onClose={() => setPurgeOpen(false)} /> : null}
      {replacingMatch ? (
        <ReplaceWithReplayDialog
          key={replacingMatch.folder}
          folder={replacingMatch.folder}
          matchId={replayMatchId(replacingMatch.id)}
          onClose={() => setReplacingFolder(null)}
          onSuccess={onReplaceSuccess}
        />
      ) : null}
    </div>
  );
}
