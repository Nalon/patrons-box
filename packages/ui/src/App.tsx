import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppShell } from '@/layout/AppShell';
import { ComparePage } from '@/pages/ComparePage';
import { MatchPage } from '@/pages/MatchPage';
import { MatchesPage } from '@/pages/MatchesPage';
import { ModulesPage } from '@/pages/ModulesPage';
import { StudioPage } from '@/pages/StudioPage';

/** Preserve legacy `/control?match=<folder>` deep links. */
function ControlRedirect() {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const folder = params.get('match');
  if (folder) {
    params.delete('match');
    const rest = params.toString();
    return <Navigate to={`/matches/${encodeURIComponent(folder)}${rest ? `?${rest}` : ''}`} replace />;
  }
  return <StudioPage />;
}

export function App() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<StudioPage />} />
        <Route path="control" element={<ControlRedirect />} />
        <Route path="studio" element={<StudioPage />} />
        <Route path="matches" element={<MatchesPage />} />
        <Route path="matches/compare" element={<ComparePage />} />
        <Route path="matches/:folder" element={<MatchPage />} />
        {/* Old links to the former Analytics page. */}
        <Route path="analytics" element={<Navigate to="/matches" replace />} />
        <Route path="modules" element={<ModulesPage />} />
        <Route path="modules/:id" element={<ModulesPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
