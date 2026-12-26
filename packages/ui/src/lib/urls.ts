import type { AppSettings, ModuleSource, ThemeName } from '@/api/types';

export function sourcePath(moduleId: string, sourceId: string): string {
  return `/m/${moduleId}/${sourceId}`;
}

export function routeKey(choice: string | null | undefined): string {
  return String(choice ?? '').split('?')[0];
}

export function sourceUrl(path: string, settings: AppSettings, program: string): string {
  const [, , moduleId, sourceId] = path.split('/');
  const saved = settings.sourceOptions?.[moduleId]?.[sourceId];
  if (!saved && routeKey(program) === path) return program;
  const options = new URLSearchParams(saved as Record<string, string> | undefined);
  return options.size ? `${path}?${options}` : path;
}

/**
 * The address of a source page as its own OBS browser source. It keeps following the options saved in Studio,
 * unless the source has none or the options saved now are kept `fixed` in it.
 */
export function dedicatedUrl(path: string, source: ModuleSource, settings: AppSettings, program: string, fixed = false): string {
  return fixed || !source.options?.length ? sourceUrl(path, settings, program) : `${path}?options=saved`;
}

export function withTheme(path: string, theme: ThemeName): string {
  const url = new URL(path, typeof location !== 'undefined' ? location.origin : 'http://127.0.0.1');
  url.searchParams.set('theme', theme);
  return url.pathname + url.search;
}

/** A module's `github` address, or null when it is missing or not an https://github.com page. */
export function githubUrl(value: string | null | undefined): string | null {
  if (!value || !URL.canParse(value)) return null;
  const url = new URL(value);
  return url.protocol === 'https:' && url.hostname === 'github.com' ? url.href : null;
}

export function matchPath(folder: string): string {
  return `/matches/${encodeURIComponent(folder)}`;
}

/** The match folders listed in a `matches=` parameter. */
export function folderList(params: URLSearchParams): string[] {
  return [...new Set((params.get('matches') ?? '').split(',').filter(Boolean))];
}

export function comparePath(folders: string[]): string {
  return `/matches/compare?matches=${encodeURIComponent(folders.join(','))}`;
}
