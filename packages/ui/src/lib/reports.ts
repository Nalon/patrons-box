/** Module reports (a module's `inspection` pages). Kept free of runtime imports so `node --test` can load it. */

type ReportModule = {
  name: string;
  inputs?: string[];
  inspections?: Array<{ title: string; path: string; enabled?: boolean; compare?: boolean }>;
};

export type Report = { path: string; title: string };

function toReports(pages: Array<{ module: string; title: string; path: string }>): Report[] {
  const uses = new Map<string, number>();
  for (const { title } of pages) uses.set(title, (uses.get(title) ?? 0) + 1);
  // Two modules may pick the same title; only then does the tab need the module's name too.
  return pages.map(({ module, title, path }) => ({ path, title: (uses.get(title) ?? 0) > 1 ? `${module} · ${title}` : title }));
}

const shownPages = (mod: ReportModule) => (mod.inspections ?? [])
  .filter((page) => page.enabled !== false)
  .map((page) => ({ module: mod.name, title: page.title, path: page.path, compare: page.compare === true }));

/** Reports for one match, from the modules that can read its kind of recording. */
export function matchReports(modules: ReportModule[], kind: string): Report[] {
  const input = kind === 'demo' ? 'replay' : 'cdn';
  return toReports(modules.filter((mod) => !mod.inputs?.length || mod.inputs.includes(input)).flatMap(shownPages));
}

/** Reports that can compare several matches (`"compare": true` in the module's inspection page). */
export function compareReports(modules: ReportModule[]): Report[] {
  return toReports(modules.flatMap(shownPages).filter((page) => page.compare));
}
