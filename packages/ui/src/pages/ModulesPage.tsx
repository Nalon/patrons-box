import { useDeferredValue, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { request } from '@/api/client';
import type { CatalogModule, ManagerModule } from '@/api/types';
import { ModuleDetail } from '@/components/ModuleDetail';
import { ModuleMeta } from '@/components/ModuleMeta';
import { SearchBar } from '@/components/SearchBar';
import { matchesSearch, searchTerms } from '@/lib/search';
import { useLive } from '@/state/LiveStore';
import { routeKey } from '@/lib/urls';

type PurposeFilter = 'all' | 'broadcast' | 'analytics';
type StatusFilter = 'all' | 'enabled' | 'disabled';

const PURPOSE_LABELS: Record<string, string> = {
  broadcast: 'Graphics',
  analytics: 'Reports',
  both: 'Graphics + reports',
};

const SECTION_TITLES: Record<'both' | 'broadcast' | 'analytics', string> = {
  both: 'Graphics & reports',
  broadcast: 'Graphics',
  analytics: 'Reports',
};

type ModulePurpose = 'broadcast' | 'analytics' | 'both';

function purposeOf(mod: CatalogModule | ManagerModule): ModulePurpose {
  if (mod.purpose === 'analytics' || mod.purpose === 'broadcast' || mod.purpose === 'both') return mod.purpose;
  const sources = 'sources' in mod ? (mod.sources?.length ?? 0) : 0;
  const inspections = 'inspections' in mod ? ((mod as CatalogModule).inspections?.length ?? 0) : 0;
  if (sources > 0 && inspections > 0) return 'both';
  if (inspections > 0) return 'analytics';
  return 'broadcast';
}

function providesGraphics(purpose: ModulePurpose): boolean {
  return purpose === 'broadcast' || purpose === 'both';
}

function providesReports(purpose: ModulePurpose): boolean {
  return purpose === 'analytics' || purpose === 'both';
}

function sortModules<T extends { row: ManagerModule }>(items: T[]): T[] {
  return [...items].sort((a, b) => Number(b.row.enabled) - Number(a.row.enabled) || a.row.name.localeCompare(b.row.name));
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
        version: mod.version,
        author: mod.author,
        github: mod.github,
        description: mod.description,
        kind: mod.kind,
        purpose: purposeOf(mod),
        enabled: true,
        sources: mod.sources.map((source) => ({ id: source.id, title: source.title, size: source.size })),
        control: !!mod.control,
      }));

    return base.map((row) => {
      const catalog = catalogById.get(row.id);
      const purpose = purposeOf(catalog ?? row);
      return { row, catalog, purpose };
    });
  }, [managerRows, modules, catalogById]);

  const filtered = useMemo(() => {
    const terms = searchTerms(deferredQuery);
    return rows.filter(({ purpose, row, catalog }) => {
      if (purposeFilter === 'broadcast' && !providesGraphics(purpose)) return false;
      if (purposeFilter === 'analytics' && !providesReports(purpose)) return false;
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
        row.author,
        row.description,
        (catalog?.sources ?? row.sources ?? []).map((source) => source.title),
        (catalog?.inspections ?? []).map((page) => page.title),
      ], terms);
    });
  }, [rows, purposeFilter, statusFilter, deferredQuery]);

  const sections = useMemo(() => {
    if (purposeFilter === 'broadcast') {
      return [{ title: SECTION_TITLES.broadcast, items: sortModules(filtered) }];
    }
    if (purposeFilter === 'analytics') {
      return [{ title: SECTION_TITLES.analytics, items: sortModules(filtered) }];
    }
    return (['both', 'broadcast', 'analytics'] as const)
      .map((purpose) => ({
        title: SECTION_TITLES[purpose],
        items: sortModules(filtered.filter((item) => item.purpose === purpose)),
      }))
      .filter((section) => section.items.length > 0);
  }, [filtered, purposeFilter]);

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
        <div className="page-title">
          <h1>Modules</h1>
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

      <div className="toolbar">
        <SearchBar
          id="module-search"
          value={query}
          onChange={setQuery}
          label="Search modules"
          placeholder="Search by name, author, description, ID…"
          resultLabel={rows.length ? `${filtered.length} of ${rows.length}` : undefined}
        />
        <div className="segmented" role="group" aria-label="Module purpose filter">
          {([
            ['all', 'All'],
            ['broadcast', 'Graphics'],
            ['analytics', 'Reports'],
          ] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={purposeFilter === value} onClick={() => setPurposeFilter(value)}>
              {label}
            </button>
          ))}
        </div>
        <div className="segmented" role="group" aria-label="Module status filter">
          {([
            ['all', 'Any status'],
            ['enabled', 'Enabled'],
            ['disabled', 'Disabled'],
          ] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={statusFilter === value} onClick={() => setStatusFilter(value)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {sections.map((section) => (
        <ModuleSection
          key={section.title}
          title={section.title}
          items={section.items}
          onToggle={toggle}
        />
      ))}

      {filtered.length === 0 ? (
        <p className="empty-state muted" id="module-empty">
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
            <article key={row.id} className={`module-row${row.enabled ? '' : ' disabled'}`} data-module={row.id}>
              <span className={`status-dot${row.enabled ? ' on' : ''}`} aria-hidden="true" />
              <div className="module-row-name">
                <h3><Link to={`/modules/${encodeURIComponent(row.id)}`}>{row.name}</Link></h3>
                <ModuleMeta module={row} />
                {row.description ? <p className="module-row-description" title={row.description}>{row.description}</p> : null}
              </div>
              <code>{row.id}</code>
              <span>{PURPOSE_LABELS[purpose] ?? purpose}</span>
              <span className="muted">
                {isAnalyticsOnly
                  ? `${inspectionCount} report${inspectionCount === 1 ? '' : 's'} · no OBS sources`
                  : `${sourceCount} source${sourceCount === 1 ? '' : 's'}${inspectionCount ? ` · ${inspectionCount} report${inspectionCount === 1 ? '' : 's'}` : ''}`}
                {row.backfill?.state ? ` · backfill ${row.backfill.state}` : ''}
              </span>
              <span className={`module-state${row.enabled ? ' on' : ''}`}>{row.enabled ? 'Enabled' : 'Disabled'}</span>
              <div className="module-row-actions">
                <button
                  type="button"
                  className={row.enabled ? 'secondary' : 'primary'}
                  aria-label={`${row.enabled ? 'Disable' : 'Enable'} ${row.name}`}
                  onClick={() => void onToggle(row.id, row.enabled)}
                >
                  {row.enabled ? 'Disable' : 'Enable'}
                </button>
                <Link className="button-link" aria-label={`Details of ${row.name}`} to={`/modules/${encodeURIComponent(row.id)}`}>Details</Link>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
