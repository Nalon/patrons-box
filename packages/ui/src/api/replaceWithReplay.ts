import { request } from '@/api/client';
import type { ReplaceWithReplayResult } from '@/api/types';

/** Public match ID used to look up Valve's replay (`123` from `123_456` or `123_456-replay`). */
export function replayMatchId(folderOrId: string): string {
  const match = /^(\d{1,12})/.exec(folderOrId);
  return match?.[1] ?? folderOrId;
}

/**
 * Replace a recorded broadcast/archive with Valve's full replay in the same folder.
 * Resolves when the swap finishes (can take minutes). Progress arrives on WS `replace-progress`.
 */
export function replaceMatchWithReplay(folder: string): Promise<ReplaceWithReplayResult> {
  return request<ReplaceWithReplayResult>(
    `/api/matches/${encodeURIComponent(folder)}/replace-with-replay`,
    undefined,
    { method: 'POST' },
  );
}
