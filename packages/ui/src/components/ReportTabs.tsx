import { useState } from 'react';
import type { Report } from '@/lib/reports';

/** One tab per report, with the chosen report filling the rest of the page. */
export function ReportTabs({ reports, hrefFor, revision = 0, unloaded = false }: {
  reports: Report[];
  hrefFor: (path: string) => string;
  /** Change it to reload the report. */
  revision?: number;
  /** Takes the report off the page, so nothing goes on reading the match. The chosen tab stays. */
  unloaded?: boolean;
}) {
  const [tab, setTab] = useState('');
  const active = reports.find((report) => report.path === tab) ?? reports[0];
  if (!active) return null;
  const href = hrefFor(active.path);
  return (
    <section className="report">
      <div className="report-tabbar">
        <div className="report-tabs" role="tablist" aria-label="Reports">
          {reports.map((report) => (
            <button key={report.path} type="button" role="tab" aria-selected={report === active} onClick={() => setTab(report.path)}>
              {report.title}
            </button>
          ))}
        </div>
        <a className="report-open" href={href} target="_blank" rel="noopener noreferrer">Open in new tab ↗</a>
      </div>
      <div className="report-frame">
        {unloaded ? null : <iframe key={`${active.path}:${revision}`} title={active.title} src={`${href}&embed=1`} />}
      </div>
    </section>
  );
}
