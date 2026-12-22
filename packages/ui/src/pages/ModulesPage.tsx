import { useDeferredValue, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { request } from '@/api/client';
import type { CatalogModule, ManagerModule } from '@/api/types';
import { ModuleDetail } from '@/components/ModuleDetail';
import { SearchBar } from '@/components/SearchBar';
import { matchesSearch, searchTerms } from '@/lib/search';
import { useLive } from '@/state/LiveStore';
import { routeKey } from '@/lib/urls';

type PurposeFilter = 'all' | 'broadcast' | 'analytics';
type StatusFilter = 'all' | 'enabled' | 'disabled';

const PURPOSE_LABELS: Record<string, string> = { broadcast: 'Graphics', analytics: 'Reports', both: 'Graphics + reports' };

function purposeOf(mod: CatalogModule | ManagerModule): 'broadcast' | 'analytics' | 'both' {
  if (mod.purpose === 'analytics' || mod.purpose === 'broadcast' || mod.purpose === 'both') return mod.purpose;
  const sources = 'sources' in mod ? (mod.sources?.length ?? 0) : 0;
  const inspections = 'inspections' in mod ? ((mod as CatalogModule).inspections?.length ?? 0) : 0;
  if (sources > 0 && inspections > 0) return 'both';
  if (inspections > 0) return 'analytics';
  return 'broadcast';
}

function groupBucket(purpose: 'broadcast' | 'analytics' | 'both'): 'broadcast' | 'analytics' {
  return purpose === 'analytics' ? 'analytics' : 'broadcast';
}

export function ModulesPage() {
  const { id } = useParams();
  const { snapshot, modules, managerRows, moduleIssues, notify, refreshModules } = useLive();
  const [purposeFilter, setPurposeFilter] = useState<PurposeFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);

  const catalogById = useMemo(() => new Map(modules.map((mod) => [mod.id, mod])), [modules]);

  const rows = useMemo(() => {
    const base = managerRows.length
      ? managerRows
      : modules.map((mod) => ({
        id: mod.id,
        name: mod.name,
        kind: mod.kind,
        purpose: purposeOf(mod),
        enabled: true,
        sources: mod.sources.map((source) => ({ id: source.id, title: source.title, size: source.size })),
        control: !!mod.control,
      }));

    return base.map((row) => {
      const catalog = catalogById.get(row.id);
      const purpose = purposeOf(catalog ?? row);
      return { row, catalog, purpose, bucket: groupBucket(purpose) };
    });
  }, [managerRows, modules, catalogById]);

  const filtered = useMemo(() => {
    const terms = searchTerms(deferredQuery);
    return rows.filter(({ purpose, row, catalog }) => {
      if (purposeFilter === 'broadcast' && purpose === 'analytics') return false;
      if (purposeFilter === 'analytics' && purpose === 'broadcast') return false;
      if (statusFilter === 'enabled' && !row.enabled) return false;
      if (statusFilter === 'disabled' && row.enabled) return false;
      return matchesSearch([
        row.id,
        row.name,
        row.kind,
        purpose,
        purpose === 'both' ? 'broadcast analytics' : '',
        PURPOSE_LABELS[purpose],
        row.enabled ? 'enabled' : 'disabled',
        catalog?.description,
        (catalog?.sources ?? row.sources ?? []).map((source) => source.title),
        (catalog?.inspections ?? []).map((page) => page.title),
      ], terms);
    });
  }, [rows, purposeFilter, statusFilter, deferredQuery]);

  const broadcast = filtered
    .filter((item) => item.bucket === 'broadcast')
    .sort((a, b) => Number(b.row.enabled) - Number(a.row.enabled) || a.row.name.localeCompare(b.row.name));
  const analytics = filtered
    .filter((item) => item.bucket === 'analytics')
    .sort((a, b) => Number(b.row.enabled) - Number(a.row.enabled) || a.row.name.localeCompare(b.row.name));

  const selected = id ? rows.find((item) => item.row.id === id) ?? null : null;

  const onAction = async (moduleId: string, action: 'enable' | 'disable' | 'prepare') => {
    const onAir = (snapshot?.settings?.broadcastSources ?? []).filter((route) => routeKey(route).startsWith(`/m/${moduleId}/`)).length;
    try {
      await request('/api/module-manager/action', {
        id: moduleId,
        action,
        ...(action === 'prepare' ? { prepare: true } : {}),
      }, { method: 'POST' });
      await refreshModules();
      if (action === 'prepare') notify('Preparing stored matches');
      else if (action === 'enable') notify('Module enabled');
      else notify(onAir ? `Module disabled · ${onAir} layer${onAir === 1 ? '' : 's'} taken off Program` : 'Module disabled');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Module action failed', true);
    }
  };

  const toggle = (moduleId: string, enabled: boolean) => onAction(moduleId, enabled ? 'disable' : 'enable');

  if (selected) {
    return <ModuleDetail key={selected.row.id} row={selected.row} catalog={selected.catalog} onAction={(action) => void onAction(selected.row.id, action)} />;
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Modules<span>.</span></h1>
          <p>Modules add graphics for your stream and reports for your matches. Enabled modules come first.</p>
        </div>
      </div>

      {id && rows.length ? <p className="notice">The module “{id}” is no longer installed.</p> : null}
      {moduleIssues.length ? (
        <div className="notice error" role="alert" id="module-issues">
          <strong>{moduleIssues.length === 1 ? 'A module has a problem' : `${moduleIssues.length} module problems`}</strong>
          <ul>{moduleIssues.map((issue) => <li key={`${issue.id}:${issue.message}`}><code>{issue.id}</code> {issue.message}</li>)}</ul>
        </div>
      ) : null}

      <SearchBar
        id="module-search"
        value={query}
        onChange={setQuery}
        label="Search modules"
        placeholder="Search by name, description, ID, category…"
        resultLabel={rows.length ? `${filtered.length} of ${rows.length}` : undefined}
      />

      <div className="filter-bar">
      <div className="filters" role="group" aria-label="Module purpose filter">
        {([
          ['all', 'All'],
          ['broadcast', 'Graphics'],
          ['analytics', 'Reports'],
        ] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            className="secondary"
            aria-pressed={purposeFilter === value}
            onClick={() => setPurposeFilter(value)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="filters" role="group" aria-label="Module status filter">
        {([
          ['all', 'Any status'],
          ['enabled', 'Enabled'],
          ['disabled', 'Disabled'],
        ] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            className="secondary"
            aria-pressed={statusFilter === value}
            onClick={() => setStatusFilter(value)}
          >
            {label}
          </button>
        ))}
      </div>
      </div>

      {purposeFilter !== 'analytics' ? (
        <ModuleSection
          title="Graphics"
          items={broadcast}
          onToggle={toggle}
        />
      ) : null}

      {purposeFilter !== 'broadcast' ? (
        <ModuleSection
          title="Reports only"
          items={analytics}
          onToggle={toggle}
        />
      ) : null}

      {broadcast.length === 0 && analytics.length === 0 ? (
        <p className="muted" id="module-empty">
          {query.trim() ? `No modules match “${query.trim()}” with these filters.` : 'No modules match these filters.'}
        </p>
      ) : null}
    </div>
  );
}

function ModuleSection({
  title,
  items,
  onToggle,
}: {
  title: string;
  items: Array<{ row: ManagerModule; catalog?: CatalogModule; purpose: string }>;
  onToggle: (id: string, enabled: boolean) => Promise<void>;
}) {
  if (!items.length) return null;
  return (
    <section className="module-section" aria-label={`${title} modules`}>
      <h2>{title} <span className="nav-count">{items.length}</span></h2>
      <div className="card-grid module-grid">
        {items.map(({ row, catalog, purpose }) => {
          const sourceCount = row.sources?.length ?? 0;
          const inspectionCount = catalog?.inspections?.length ?? 0;
          const isAnalyticsOnly = purpose === 'analytics' || (sourceCount === 0 && inspectionCount > 0);
          return (
            <article key={row.id} className={`grid-card module-card${row.enabled ? ' enabled' : ' disabled'}`} data-module={row.id}>
              <header className="grid-card-head">
                <span className="module-title">
                  <span className={`status-dot${row.enabled ? ' on' : ''}`} aria-hidden="true" />
                  <strong>{row.name}</strong>
                </span>
                <span className="grid-card-badges">
                  <span className="purpose-tag">{PURPOSE_LABELS[purpose] ?? purpose}</span>
                  <span className={`tag${row.enabled ? ' good' : ''}`}>{row.enabled ? 'Enabled' : 'Disabled'}</span>
                </span>
              </header>
              {catalog?.description ? <p className="module-description">{catalog.description}</p> : null}
              <div className="module-meta">
                {isAnalyticsOnly
                  ? `${inspectionCount} report${inspectionCount === 1 ? '' : 's'} · no OBS sources`
                  : `${sourceCount} source${sourceCount === 1 ? '' : 's'}${inspectionCount ? ` · ${inspectionCount} report${inspectionCount === 1 ? '' : 's'}` : ''}`}
                {row.backfill?.state ? ` · backfill ${row.backfill.state}` : ''}
              </div>
              <code className="match-folder">{row.id}</code>
              <div className="grid-card-actions">
                <button
                  type="button"
                  className={row.enabled ? 'secondary' : 'primary'}
                  onClick={() => void onToggle(row.id, row.enabled)}
                >
                  {row.enabled ? 'Disable' : 'Enable'}
                </button>
                <Link className="button-link" to={`/modules/${encodeURIComponent(row.id)}`}>Details</Link>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
