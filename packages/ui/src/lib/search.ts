/** Lower-cased, whitespace-separated query terms. Empty query → no terms. */
export function searchTerms(query: string): string[] {
  return String(query ?? '')
    .toLowerCase()
    .split(/\s+/)
    .map((term) => term.trim())
    .filter(Boolean);
}

/** Every term must appear somewhere in the haystack parts (AND across terms, substring within parts). */
export function matchesSearch(parts: Array<unknown>, terms: string[]): boolean {
  if (!terms.length) return true;
  const haystack = parts
    .flat()
    .filter((part) => part != null && part !== '')
    .map((part) => String(part).toLowerCase())
    .join(' \u0000 ');
  return terms.every((term) => haystack.includes(term));
}

export type MatchSearchRow = {
  id?: string | number;
  folder: string;
  kind?: string;
  state?: string;
  live?: boolean;
  teamNames?: { 2?: string; 3?: string };
  tags?: string[];
  series?: string | null;
  opponent?: string | null;
  notes?: string | null;
};

export type MatchRosterIndex = { players?: string[]; heroes?: Array<number | string> };

/** Searchable text for one stored match: ids, labels, annotations, teams, roster names and hero IDs. */
export function matchSearchParts(match: MatchSearchRow, roster?: MatchRosterIndex): unknown[] {
  return [
    match.id,
    match.folder,
    match.kind,
    match.state,
    match.live ? 'live' : '',
    match.teamNames?.[2],
    match.teamNames?.[3],
    match.tags ?? [],
    match.series,
    match.opponent,
    match.notes,
    roster?.players ?? [],
    (roster?.heroes ?? []).map((hero) => `hero #${hero} hero${hero}`),
  ];
}

export type MatchFilters = { tag: string; series: string; opponent: string };

export const NO_FILTERS: MatchFilters = { tag: '', series: '', opponent: '' };

/** What each match filter can be set to: every value the stored matches use, in alphabetical order. */
export function matchFilterValues(matches: MatchSearchRow[]): Record<keyof MatchFilters, string[]> {
  const sorted = (values: Array<string | null | undefined>) => [...new Set(values.filter((value): value is string => !!value))]
    .sort((a, b) => a.localeCompare(b));
  return {
    tag: sorted(matches.flatMap((match) => match.tags ?? [])),
    series: sorted(matches.map((match) => match.series)),
    opponent: sorted(matches.map((match) => match.opponent)),
  };
}

export function matchesFilters(match: MatchSearchRow, filters: MatchFilters): boolean {
  return (!filters.tag || !!match.tags?.includes(filters.tag))
    && (!filters.series || match.series === filters.series)
    && (!filters.opponent || match.opponent === filters.opponent);
}
