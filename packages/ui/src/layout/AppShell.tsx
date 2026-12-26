import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import type { Snapshot } from '@/api/types';
import { Icon } from '@/components/Icon';
import { ObserverDialog } from '@/components/ObserverDialog';
import { observerProblem } from '@/lib/observer';
import { useLive } from '@/state/LiveStore';
import { useTheme } from '@/theme/ThemeProvider';
import { clockText } from '@/lib/clock';
import { ImportQueueDrawer, useImportQueue } from '@/layout/ImportQueue';

const BUH_IMAGES = ['/static/buh.png', '/static/buh-po.png', '/static/buh-shifu.png'];

function breadcrumbLabel(pathname: string, search: string): string {
  if (pathname === '/matches/compare') return 'Compare matches';
  if (pathname.startsWith('/matches/') && pathname !== '/matches/') return 'Match';
  if (pathname.startsWith('/modules/') && pathname !== '/modules/') return 'Module';
  if (pathname.startsWith('/matches')) return 'Matches';
  if (pathname.startsWith('/modules')) return 'Modules';
  if (new URLSearchParams(search).get('match')) return 'Match';
  return 'Studio';
}

function studioActive(pathname: string): boolean {
  return pathname === '/' || pathname === '/control' || pathname === '/studio';
}

export function AppShell({ children }: { children?: ReactNode }) {
  const { toggleTheme, themeIconUrl, nextThemeLabel } = useTheme();
  const { connection, matchCount, moduleCount, toasts, dismissToast } = useLive();
  const queue = useImportQueue();
  const location = useLocation();
  const [loadedIcon, setLoadedIcon] = useState('');
  const iconRef = useRef<HTMLImageElement>(null);
  const [buhSrc, setBuhSrc] = useState<string | null>(null);
  const clicksRef = useRef<number[]>([]);
  const buhReadyAt = useRef(0);
  const [queueOpen, setQueueOpen] = useState(false);

  // A cached portrait can be complete before its load event reaches React.
  useLayoutEffect(() => {
    const icon = iconRef.current;
    if (icon?.complete && icon.naturalWidth > 0) setLoadedIcon(themeIconUrl);
  }, [themeIconUrl]);

  const onLogoClick = () => {
    toggleTheme();
    const now = performance.now();
    if (now < buhReadyAt.current || buhSrc) return;
    clicksRef.current = clicksRef.current.filter((click) => now - click <= 2000);
    clicksRef.current.push(now);
    if (clicksRef.current.length === 5) {
      clicksRef.current = [];
      buhReadyAt.current = now + 3300 + 10_000;
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const pick = BUH_IMAGES[Math.floor(Math.random() * BUH_IMAGES.length)];
      setBuhSrc(pick);
      window.setTimeout(() => setBuhSrc(null), 3300);
    }
  };

  const label = breadcrumbLabel(location.pathname, location.search);
  const connLabel = connection === 'live' ? 'Connected' : connection === 'connecting' ? 'Connecting' : 'Offline';

  return (
    <>
      <a href="#workspace-root" className="skip-link">Skip to content</a>
      <div className="shell">
        <aside className="rail">
          <div className="brand">
            <button
              type="button"
              className="brand-logo"
              onClick={onLogoClick}
              title={`Switch to ${nextThemeLabel} colors`}
              aria-label={`Switch to ${nextThemeLabel} colors`}
            >
              <span className="brand-mark" aria-hidden="true">
                <i /><i /><i />
                <img
                  key={themeIconUrl}
                  ref={iconRef}
                  src={themeIconUrl}
                  alt=""
                  width={38}
                  height={38}
                  referrerPolicy="no-referrer"
                  hidden={loadedIcon !== themeIconUrl}
                  onLoad={() => setLoadedIcon(themeIconUrl)}
                  onError={() => setLoadedIcon('')}
                />
              </span>
            </button>
            <Link to="/" className="brand-copy" aria-label="Patron’s Box home">
              <strong>Patron’s Box</strong>
              <small>Deadlock Studio</small>
            </Link>
          </div>

          <nav className="navigation" aria-label="Pages">
            <NavLink to="/" end aria-current={studioActive(location.pathname) ? 'page' : undefined}>
              <Icon name="studio" className="nav-icon" /> Studio
            </NavLink>
            <NavLink to="/matches" aria-current={location.pathname.startsWith('/matches') ? 'page' : undefined}>
              <Icon name="matches" className="nav-icon" /> Matches
              <span className="nav-count">{matchCount}</span>
            </NavLink>
            <NavLink to="/modules" aria-current={location.pathname.startsWith('/modules') ? 'page' : undefined}>
              <Icon name="modules" className="nav-icon" /> Modules
              <span className="nav-count">{moduleCount}</span>
            </NavLink>
          </nav>

          <FollowToggle />
        </aside>

        <div className="shell-main">
          <header className="topbar">
            <span className="breadcrumbs">
              Patron’s Box <span aria-hidden="true">/</span> <strong>{label}</strong>
            </span>
            <div className="topbar-actions">
              <button
                type="button"
                className="queue-button"
                aria-expanded={queueOpen}
                onClick={() => setQueueOpen((open) => !open)}
              >
                Import queue
                {queue.activeCount > 0 ? <span className="nav-count">{queue.activeCount}</span> : null}
              </button>
              <span className={`connection${connection === 'offline' ? ' offline' : ''}`} role="status" title="This page’s connection to the Patron’s Box app">
                <i className={`signal-dot${connection === 'live' ? ' live' : ''}`} />
                <span>{connLabel}</span>
              </span>
            </div>
          </header>

          {queueOpen ? (
            <div className="drawer" id="import-queue-drawer">
              <ImportQueueDrawer queue={queue} onClose={() => setQueueOpen(false)} />
            </div>
          ) : null}

          <div className="workspace" id="workspace-root">
            {children ?? <Outlet />}
          </div>
        </div>
      </div>

      <div className="toast-stack" aria-live="polite">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`toast${toast.error ? ' error' : ''}`}
            role="status"
            onClick={() => dismissToast(toast.id)}
          >
            {toast.message}
          </div>
        ))}
      </div>

      {buhSrc ? (
        <div className="buh-overlay" aria-hidden="true">
          <img src={buhSrc} alt="" />
        </div>
      ) : null}
    </>
  );
}

function FollowToggle() {
  const { snapshot, clock, command, notify } = useLive();
  const [busy, setBusy] = useState(false);
  const following = !!snapshot?.observer?.following;
  const problem = observerProblem(snapshot?.observer);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const quietSince = following ? snapshot?.observer?.quietSince : null;
  const detail = following
    ? (clock ? `HUD ${clockText(clock.displayClock)}` : 'Waiting for a match')
    : problem?.short ?? 'Off · click to follow live';

  const toggle = async () => {
    setBusy(true);
    try {
      const { observer } = await command<{ observer: Snapshot['observer'] }>(following ? 'stop-follow' : 'follow');
      if (observerProblem(observer)) setSettingsOpen(true); // it stayed off: say why, and where to fix it
      else notify(following ? 'Following off' : 'Following the observer');
    } catch {
      /* notified */
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="follow-block">
      <button
        type="button"
        role="switch"
        aria-checked={following}
        className={`follow-toggle${following ? ' on' : ''}${problem ? ' problem' : ''}`}
        id="follow-toggle"
        disabled={busy || !snapshot}
        onClick={() => void toggle()}
        title={following ? 'Stop following the observer’s live match' : 'Follow the observer’s live match from the console log'}
      >
        <span className="follow-copy">
          <strong>{following ? 'Following' : 'Observer'}</strong>
          <small>{detail}</small>
        </span>
        <span className="follow-switch" aria-hidden="true"><i /></span>
      </button>
      {quietSince ? (
        <p className="follow-hint" role="status">
          console.log was last written {new Date(quietSince).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.
          If Deadlock is open now, it was launched without -condebug.
        </p>
      ) : null}
      <button
        type="button"
        className={problem ? 'secondary follow-settings alert' : 'text-button follow-settings'}
        disabled={!snapshot}
        onClick={() => setSettingsOpen(true)}
      >
        {problem ? problem.action : 'Deadlock location'}
      </button>
      {settingsOpen ? <ObserverDialog onClose={() => setSettingsOpen(false)} /> : null}
    </div>
  );
}
