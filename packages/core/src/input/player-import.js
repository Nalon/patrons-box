// Pure helpers for "From player" import: attribution tags/notes, match status, preselection.
// No network — the server adapter + preview orchestrator call these after API responses.

export const MAX_IMPORT_TAG_LENGTH = 64;
export const MAX_IMPORT_NOTES_LENGTH = 4000;
export const MAX_IMPORT_TAG_COUNT = 32;
export const PRESELECT_AVAILABLE_NORMAL = 10;

/** Deadlock API game_mode → short producer label. Unknown modes stay "Mode N". */
export function gameModeLabel(gameMode) {
    const mode = Number(gameMode);
    if (mode === 1) return 'Normal';
    if (mode === 4) return 'Street Brawl';
    if (Number.isFinite(mode)) return `Mode ${mode}`;
    return 'Unknown';
}

export function isNormalGameMode(gameMode) {
    return Number(gameMode) === 1;
}

/**
 * Sanitize `imported:<name>-<accountId>` to fit 64 characters.
 * Name keeps word characters, dots and hyphens; empties become `player`.
 */
export function importAttributionTag(personaName, accountId) {
    const id = String(accountId ?? '').trim();
    const prefix = 'imported:';
    const suffix = `-${id}`;
    const budget = Math.max(1, MAX_IMPORT_TAG_LENGTH - prefix.length - suffix.length);
    let name = String(personaName ?? '')
        .normalize('NFKC')
        .replace(/[^\w.-]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-+|-+$/g, '');
    if (!name) name = 'player';
    if (name.length > budget) name = name.slice(0, budget).replace(/-+$/g, '') || 'player';
    const tag = `${prefix}${name}${suffix}`;
    return tag.length <= MAX_IMPORT_TAG_LENGTH ? tag : tag.slice(0, MAX_IMPORT_TAG_LENGTH);
}

export function importAttributionNote(personaName, accountId) {
    const name = String(personaName ?? '').trim() || 'player';
    return `Imported for ${name} (${String(accountId).trim()}).`;
}

/**
 * Append the attribution sentence when missing. Never overwrites; returns null when the
 * append would exceed maxLength (existing notes are preserved unchanged).
 */
export function appendImportNote(existingNotes, line, maxLength = MAX_IMPORT_NOTES_LENGTH) {
    const sentence = String(line ?? '').trim();
    if (!sentence) return existingNotes == null || existingNotes === '' ? null : String(existingNotes);
    const current = existingNotes == null ? '' : String(existingNotes);
    if (current.includes(sentence)) return current === '' ? null : current;
    const next = current.trim() === '' ? sentence : `${current.trimEnd()}\n${sentence}`;
    if (next.length > maxLength) return current === '' ? null : current;
    return next;
}

/**
 * Build the annotation patch for one match. Returns null when nothing can be applied
 * (tag list full and note already present / cannot fit).
 */
export function importAttributionPatch(annotations, { personaName, accountId }) {
    const tag = importAttributionTag(personaName, accountId);
    const noteLine = importAttributionNote(personaName, accountId);
    const tags = Array.isArray(annotations?.tags) ? [...annotations.tags] : [];
    const hasTag = tags.some((entry) => entry === tag);
    const patch = {};
    if (!hasTag && tags.length < MAX_IMPORT_TAG_COUNT && tag.length <= MAX_IMPORT_TAG_LENGTH) {
        patch.addTags = [tag];
    }
    const notes = appendImportNote(annotations?.notes ?? null, noteLine);
    const previous = annotations?.notes == null ? null : String(annotations.notes);
    if (notes !== previous) {
        patch.notes = notes;
    }
    return Object.keys(patch).length ? patch : null;
}

/**
 * Classify one history row for the preview table.
 * @param {{ demoUrl?: string|null, headStatus?: number|null, contentLength?: number|null, alreadyPresent?: boolean }} probe
 */
export function classifyReplayStatus(probe = {}) {
    if (probe.alreadyPresent) {
        return { status: 'already', label: 'Already in Matches', size: null };
    }
    if (probe.demoUrl == null || probe.demoUrl === '') {
        return { status: 'no_link', label: 'No replay link', size: null };
    }
    if (probe.headStatus === 404 || probe.headStatus === 410) {
        return { status: 'expired', label: 'Replay expired', size: null };
    }
    if (probe.headStatus === 200) {
        const size = Number(probe.contentLength);
        return {
            status: 'available',
            label: 'Available',
            size: Number.isFinite(size) && size >= 0 ? size : null,
        };
    }
    if (probe.headStatus === 429) {
        return { status: 'rate_limited', label: 'Rate limited', size: null };
    }
    return { status: 'unavailable', label: 'Unavailable', size: null };
}

/**
 * Latest N available normal-mode matches (history is newest-first).
 * Non-normal modes are listed by the UI but never preselected here.
 */
export function preselectAvailableNormal(matches, limit = PRESELECT_AVAILABLE_NORMAL) {
    const selected = [];
    for (const match of matches) {
        if (selected.length >= limit) break;
        if (!isNormalGameMode(match.gameMode ?? match.game_mode)) continue;
        if ((match.status ?? match.replayStatus) !== 'available') continue;
        selected.push(String(match.matchId ?? match.match_id));
    }
    return selected;
}

/** True when match-history rows show the opted-out sentinel account_id 0. */
export function isOptedOutHistory(history) {
    if (!Array.isArray(history) || history.length === 0) return false;
    return history.every((row) => Number(row?.account_id) === 0);
}
