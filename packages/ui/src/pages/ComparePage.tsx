import { Link, useSearchParams } from 'react-router-dom';
import { ReportTabs } from '@/components/ReportTabs';
import { TeamNames } from '@/components/TeamNames';
import { compareReports } from '@/lib/reports';
import { folderList, matchPath, withTheme } from '@/lib/urls';
import { useLive } from '@/state/LiveStore';
import { useTheme } from '@/theme/ThemeProvider';

/** Several matches in one report, for modules that declare `"matches": "many"`. */
export function ComparePage() {
  const { modules, snapshot } = useLive();
  const { theme } = useTheme();
  const [searchParams] = useSearchParams();
  const folders = folderList(searchParams);
  const query = `matches=${encodeURIComponent(folders.join(','))}`;
  const rows = snapshot?.history?.matches ?? [];
  const kinds = rows.filter((match) => folders.includes(match.folder)).map((match) => match.kind ?? 'demo');
  const reports = compareReports(modules, kinds);

  return (
    <div className="match-layout">
      <div className="page-header">
        <div className="page-title">
          <Link className="back-link" to={folders.length ? `/matches?${query}` : '/matches'}>← Matches</Link>
          <h1>Compare {folders.length} matches</h1>
          <div className="compared">
            {folders.map((folder) => {
              const row = rows.find((match) => match.folder === folder);
              return <Link key={folder} to={matchPath(folder)}>{row ? <><span className="muted">{row.id}</span> <TeamNames names={row.teamNames} /></> : folder}</Link>;
            })}
          </div>
        </div>
      </div>
      {folders.length < 2 || !reports.length ? (
        <div className="empty-state">
          <strong>{folders.length < 2 ? 'Tick at least two matches to compare.' : 'No module can compare these matches.'}</strong>
          <p className="muted">{folders.length < 2 ? 'Go back to Matches and tick the ones you want.' : 'Install or enable a module with a comparison report.'}</p>
        </div>
      ) : <ReportTabs reports={reports} hrefFor={(path) => `${withTheme(path, theme)}&${query}`} />}
    </div>
  );
}
