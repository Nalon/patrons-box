/**
 * Merge a re-extraction's refreshed core fields onto the original match meta
 * without losing provenance or operator annotations.
 *
 * Provenance kept from `oldMeta`: startedAt, input/url/kind paths, and any
 * operator fields (`tags`, `series`, `opponent`, `notes`, …).
 * Refreshed from `sessionMeta`: matchClock, gameStart, clockAnchors, teamNames, players.
 */
export function mergeReextractMeta(oldMeta, sessionMeta, { now = Date.now() } = {}) {
    const { matchClock, gameStart, clockAnchors, teamNames, players } = sessionMeta ?? {};
    return {
        ...sessionMeta,
        ...oldMeta,
        matchClock,
        gameStart,
        clockAnchors,
        teamNames,
        players,
        reextractedAt: new Date(now).toISOString(),
    };
}
