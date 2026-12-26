import { request } from '@/api/client';

export type DeletedMatch = { ok: true; deleted: string; deletedCachedReplay: boolean };

/** Delete a stored match for good. Rejects with the server's own message when it refuses or can't. */
export async function deleteMatch(folder: string): Promise<DeletedMatch> {
  try {
    return await request<DeletedMatch>(`/api/matches/${encodeURIComponent(folder)}`, undefined, { method: 'DELETE' });
  } catch (error) {
    // fetch() rejects with a TypeError when no answer came, and its wording differs per browser.
    if (error instanceof TypeError) throw new Error('Could not reach the Patron’s Box app. Check that it is still running, then try again.', { cause: error });
    throw error;
  }
}
