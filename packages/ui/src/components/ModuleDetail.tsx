import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { CatalogModule, ManagerModule } from '@/api/types';
import { Dialog } from '@/components/Dialog';
import { ModuleMeta } from '@/components/ModuleMeta';
import { ModuleSettingsForm } from '@/components/ModuleSettingsForm';
import { SourceUrlField } from '@/components/SourceUrlField';
import { dedicatedUrl, sourcePath, withTheme } from '@/lib/urls';
import { useLive } from '@/state/LiveStore';
import { useTheme } from '@/theme/ThemeProvider';

/** Everything one module offers: control page, settings, browser sources, reports, exports. */
export function ModuleDetail({ row, catalog, onAction }: {
  row: ManagerModule;
  catalog?: CatalogModule;
  onAction: (action: 'enable' | 'disable' | 'prepare') => void;
}) {
  const { snapshot, run, refreshModules, moduleIssues } = useLive();
  const { theme } = useTheme();
  const [confirmPrepare, setConfirmPrepare] = useState(false);
  const inspections = catalog?.inspections ?? [];
  const sources = catalog?.sources ?? row.sources ?? [];
  const exports = catalog?.exports ?? [];
  const issues = moduleIssues.filter((issue) => issue.id === row.id);
  const hasMatch = !!snapshot?.session;
  const controlHref = withTheme(`/m/${row.id}/control`, theme);
  const job = row.backfill;
  const jobText = job?.state === 'preparing' ? `Preparing stored matches (${job.done ?? 0} of ${job.total ?? 0})`
    : job?.state === 'error' ? `Could not prepare ${job.failures?.length ?? 0} matches: ${job.failures?.join(' · ') ?? ''}`
      : job?.state === 'complete' ? 'Stored matches prepared' : '';

  return (
    <div className="module-detail">
      <div className="page-header">
        <div className="page-title">
          <Link className="back-link" to="/modules">← Modules</Link>
          <h1>{row.name}</h1>
          <ModuleMeta module={row} />
          {row.description ? <p className="module-description">{row.description}</p> : null}
        </div>
        <div className="actions">
          {row.enabled && row.requests ? (
            <button
              type="button"
              className="secondary"
              disabled={job?.state === 'preparing'}
              title="Collect this module’s extra data from matches you already have"
              onClick={() => setConfirmPrepare(true)}
            >
              Prepare stored matches
            </button>
          ) : null}
          <button type="button" className={row.enabled ? 'secondary' : 'primary'} onClick={() => onAction(row.enabled ? 'disable' : 'enable')}>
            {row.enabled ? 'Disable' : 'Enable'}
          </button>
        </div>
      </div>

      {issues.map((issue) => <p className="notice error" role="alert" key={issue.message}>{issue.message}</p>)}
      {jobText ? <p className={`notice${job?.state === 'error' ? ' error' : ''}`} role="status">{jobText}</p> : null}
      {row.comms && !row.commsApproved ? <p className="notice">This module uses team communications, which need organizer approval through the CLI.</p> : null}
      {!row.enabled && !issues.length ? <p className="notice">Enable this module to edit its settings and use its pages.</p> : null}

      {catalog?.settings?.length ? (
        <section className="detail-section">
          <header><h2>Settings</h2><p>Shared by all of this module’s pages.</p></header>
          <ModuleSettingsForm key={catalog.id} module={catalog} />
        </section>
      ) : null}

      {catalog?.control ? (
        <section className="detail-section">
          <header>
            <h2>Control page</h2>
            <p>{hasMatch ? 'Acts on the active match.' : 'Acts on the active match. None is loaded right now.'}</p>
            <a className="button-link" href={controlHref} target="_blank" rel="noopener noreferrer">Open in new tab ↗</a>
          </header>
          <div className="control-frame"><iframe title={`${row.name} controls`} src={controlHref} /></div>
        </section>
      ) : null}

      {sources.length ? (
        <section className="detail-section">
          <header><h2>Browser sources</h2><p>Graphics you can put on Program.</p></header>
          <div className="source-list">
            {sources.map((source) => {
              const path = sourcePath(row.id, source.id);
              return (
                <div className="source-list-row" key={source.id}>
                  <div className="source-list-name">
                    <strong>{source.title}</strong>
                    <span className="muted">{source.size.join(' × ')}</span>
                  </div>
                  {catalog ? (
                    <>
                      <SourceUrlField url={dedicatedUrl(path, source, snapshot?.settings ?? {}, snapshot?.program ?? '')} label={`OBS URL of ${source.title}`} />
                      <Link className="button-link" to="/" state={{ source: path }}>Configure in Studio →</Link>
                    </>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {inspections.length ? (
        <section className="detail-section">
          <header><h2>Reports</h2><p>Shown when you open a match in Matches. Untick one to hide it.</p></header>
          <div className="report-toggles">
            {inspections.map((page) => (
              <label className="check" key={page.path}>
                <input
                  type="checkbox"
                  checked={page.enabled !== false}
                  onChange={(event) => {
                    const enabled = event.target.checked;
                    void run('inspection-settings', { id: row.id, route: page.path.split('/').pop() ?? '', enabled }, enabled ? 'Report shown' : 'Report hidden')
                      .then(() => refreshModules()).catch(() => undefined);
                  }}
                />
                <span>{page.title}</span>
              </label>
            ))}
          </div>
        </section>
      ) : null}

      {exports.length ? (
        <section className="detail-section">
          <header>
            <h2>Exports</h2>
            <p>{hasMatch ? 'From the active match. For a stored match, open it in Matches.' : 'Load a match to export it, or open a stored one in Matches.'}</p>
          </header>
          <div className="actions">
            {exports.map(({ id, title }) => (hasMatch
              ? <a key={id} className="button-link" href={`/api/modules/${row.id}/export/${id}`}>{title}</a>
              : <button key={id} type="button" className="secondary" disabled>{title}</button>))}
          </div>
        </section>
      ) : null}

      {confirmPrepare ? (
        <Dialog title="Prepare stored matches?" onClose={() => setConfirmPrepare(false)}>
          <p>The app backs up the affected files, then reads this module’s data out of your stored recordings. This can take a while.</p>
          <div className="actions dialog-actions">
            <button type="button" className="text-button" onClick={() => setConfirmPrepare(false)}>Cancel</button>
            <button type="button" className="primary" onClick={() => { setConfirmPrepare(false); onAction('prepare'); }}>Prepare</button>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
