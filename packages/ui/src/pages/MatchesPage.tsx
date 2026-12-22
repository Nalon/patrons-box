import { useDeferredValue, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { request } from '@/api/client';
import type { MatchRow } from '@/api/types';
import { MatchDetailsDialog } from '@/components/MatchDetailsDialog';
import { Menu } from '@/components/Menu';
import { SearchBar } from '@/components/SearchBar';
import { clockText } from '@/lib/clock';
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

export function MatchesPage() {
  const { snapshot, modules, notify, command } = useLive();
  const matches = snapshot?.history?.matches ?? [];
  const openAddMatch = useAddMatch();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<MatchFilters>(NO_FILTERS);
  const [editing, setEditing] = useState<string | null>(null);
  const [pinning, setPinning] = useState<string | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const deferredQuery = useDeferredValue(query);
  const overlay = snapshot?.history?.overlay ?? null;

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

  const edited = editing ? rows.find((match) => match.folder === editing) : undefined;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Matches<span>.</span></h1>
          <p>Pick a match to see its reports.</p>
        </div>
        <div className="actions">
          <Menu label="More">
            <button type="button" title="Use this if a report looks out of date" onClick={() => void refreshCache()}>Refresh report data</button>
          </Menu>
          <button type="button" className="primary" onClick={openAddMatch}>
            <span aria-hidden="true">＋</span> Add match
          </button>
        </div>
      </div>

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
        {filtering ? <button type="button" className="text-button" id="filter-clear" onClick={() => setFilters(NO_FILTERS)}>Clear filters</button> : null}
        {canCompare ? (
          <div className="compare-bar" id="match-compare">
            <span className="muted">{ticked.length ? `${ticked.length} ticked` : 'Tick matches to compare them'}</span>
            {ticked.length ? <button type="button" className="text-button" onClick={() => setTicked([])}>Clear</button> : null}
            <button type="button" className="primary" disabled={ticked.length < 2} onClick={() => void navigate(comparePath(ticked))}>Compare</button>
          </div>
        ) : null}
      </div>

      {rows.length === 0 ? (
        <div className="empty-state" id="matches-empty">
          <strong>No matches stored yet.</strong>
          <p className="muted">Use <em>Add match</em> to import a finished match by ID, or follow the observer’s live match.</p>
        </div>
      ) : null}
      {rows.length > 0 && visible.length === 0 ? (
        <p className="muted" id="matches-no-results">
          No matches match {query.trim() ? `“${query.trim()}”${filtering ? ' with these filters' : ''}` : 'these filters'}.
        </p>
      ) : null}

      <div className="card-grid" id="match-list">
        {visible.map((match) => {
          const teams = teamsLabel(match.teamNames);
          const clock = clockText(match.matchClock);
          const pinned = overlay === match.folder;
          return (
            <article className={`grid-card match-card${pinned ? ' pinned' : ''}${match.live ? ' live' : ''}`} key={match.folder} data-folder={match.folder}>
              <header className="grid-card-head">
                <span className="match-card-title">
                  {canCompare ? (
                    <input
                      type="checkbox"
                      checked={ticked.includes(match.folder)}
                      disabled={!isReadable(match)}
                      aria-label={`Compare match ${match.id}`}
                      onChange={(event) => setTicked(event.target.checked ? [...ticked, match.folder] : ticked.filter((folder) => folder !== match.folder))}
                    />
                  ) : null}
                  <Link className="match-card-link" to={matchPath(match.folder)} aria-label={`${teams}, match ${match.id}`}>{teams}</Link>
                </span>
                <span className="grid-card-badges">
                  {match.live ? <span className="tag good">Active</span> : null}
                  {pinned ? <span className="tag pinned-tag">Pinned</span> : null}
                </span>
              </header>
              <div className="match-meta">
                <div>{[`Match ${match.id}`, matchDate(match.startedAt)].filter(Boolean).join(' · ')}</div>
                <div>{[kindLabel(match.kind), stateLabel(match), clock !== '--:--' ? clock : ''].filter(Boolean).join(' · ')}</div>
              </div>
              {match.tags?.length || match.series || match.opponent || match.notes ? (
                <div className="chip-row">
                  {(match.tags ?? []).map((tag) => <span className="chip" key={tag}>{tag}</span>)}
                  {match.series ? <span className="chip muted-chip">Series · {match.series}</span> : null}
                  {match.opponent ? <span className="chip muted-chip">vs {match.opponent}</span> : null}
                  {match.notes ? <span className="chip muted-chip">Notes</span> : null}
                </div>
              ) : null}
              <div className="grid-card-actions">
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
                  <span aria-hidden="true">{pinned ? '◆' : '◇'}</span> {pinned ? 'Unpin' : 'Pin'}
                </button>
                <button type="button" className="text-button" onClick={() => setEditing(match.folder)}>Edit details</button>
              </div>
            </article>
          );
        })}
      </div>

      {edited ? <MatchDetailsDialog folder={edited.folder} initial={edited} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}
