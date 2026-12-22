import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { ThemeName } from '@/api/types';

const STORAGE_KEY = 'patrons-box-theme';
const THEME_ICONS: Record<ThemeName, string> = {
  archmother: 'https://cdn.deadlock.wiki/Archmother.png',
  'hidden-king': 'https://cdn.deadlock.wiki/Hidden_King.png',
};

type ThemeContextValue = {
  theme: ThemeName;
  toggleTheme: () => void;
  themeIconUrl: string;
  nextThemeLabel: string;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readInitialTheme(): ThemeName {
  if (typeof window === 'undefined') return 'hidden-king';
  const fromQuery = new URLSearchParams(window.location.search).get('theme');
  if (fromQuery === 'hidden-king' || fromQuery === 'archmother') return fromQuery;
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'archmother' || stored === 'hidden-king') return stored;
  } catch {
    /* private mode */
  }
  return 'hidden-king';
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<ThemeName>(readInitialTheme);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      /* private mode */
    }
    const url = new URL(window.location.href);
    if (theme === 'hidden-king') url.searchParams.set('theme', theme);
    else url.searchParams.delete('theme');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'hidden-king' ? 'archmother' : 'hidden-king'));
  }, []);

  const value = useMemo<ThemeContextValue>(() => ({
    theme,
    toggleTheme,
    themeIconUrl: THEME_ICONS[theme],
    nextThemeLabel: theme === 'hidden-king' ? 'Archmother' : 'Hidden King',
  }), [theme, toggleTheme]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme requires ThemeProvider');
  return ctx;
}
