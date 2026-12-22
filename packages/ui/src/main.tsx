import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from '@/App';
import { AddMatchProvider } from '@/state/AddMatch';
import { LiveStoreProvider } from '@/state/LiveStore';
import { ThemeProvider } from '@/theme/ThemeProvider';
import '@/styles/index.css';

/**
 * Production serves the SPA shell at `/`, `/studio`, `/matches`, … while assets live under `/app/`.
 * Vite `dev:ui` / `preview` still mount the app under `/app/*`, so keep that basename only then.
 */
function routerBasename(): string | undefined {
  const path = window.location.pathname;
  return path === '/app' || path.startsWith('/app/') ? '/app' : undefined;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter basename={routerBasename()}>
      <ThemeProvider>
        <LiveStoreProvider>
          <AddMatchProvider>
            <App />
          </AddMatchProvider>
        </LiveStoreProvider>
      </ThemeProvider>
    </BrowserRouter>
  </StrictMode>,
);
