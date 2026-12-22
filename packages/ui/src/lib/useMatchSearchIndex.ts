import { useEffect, useMemo, useState } from 'react';
import { getJson } from '@/api/client';
import type { MatchSearchIndexRow } from '@/api/types';

/**
 * Roster names / hero IDs per match folder for client-side search.
 * Refetches only when the set of folders changes, so typing never hits the network.
 */
export function useMatchSearchIndex(folders: string[]): Map<string, MatchSearchIndexRow> {
  const [index, setIndex] = useState<Map<string, MatchSearchIndexRow>>(() => new Map());
  const key = useMemo(() => [...folders].sort().join('\n'), [folders]);

  useEffect(() => {
    if (!key) {
      setIndex(new Map());
      return;
    }
    let cancelled = false;
    void getJson<{ matches: MatchSearchIndexRow[] }>('/api/matches/search-index')
      .then((result) => {
        if (cancelled) return;
        setIndex(new Map((result.matches ?? []).map((row) => [row.folder, row])));
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [key]);

  return index;
}
