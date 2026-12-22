// HTTP helpers for match annotations and library filters.
// Reuses @patrons-box/core storage helpers with strict path/ID sanitization.
import {
    annotationsFromMeta,
    normalizeOptionalString,
    normalizeTags,
    updateMatchAnnotations,
} from '@patrons-box/core';

const MAX_TAG_LENGTH = 64;
const MAX_TAG_COUNT = 32;
const MAX_LABEL_LENGTH = 120;
const MAX_NOTES_LENGTH = 4000;

/** Reject path traversal / control characters in match folder ids. */
export function assertSafeMatchId(id) {
    const folder = String(id ?? '').trim();
    if (!folder
        || /[/\\:]/.test(folder)
        || folder.includes('..')
        || /[. ]$/.test(folder)
        || folder.startsWith('_')
        || [...folder].some((character) => character < ' ' || character === '\u007f')) {
        const error = new Error('invalid match id');
        error.status = 400;
        throw error;
    }
    return folder;
}

function httpError(status, message) {
    const error = new Error(message);
    error.status = status;
    throw error;
}

function boundOptionalString(value, { max, field }) {
    if (value == null) return null;
    if (typeof value !== 'string' && typeof value !== 'number') {
        httpError(400, `${field} must be a string`);
    }
    const text = String(value);
    if (text.length > max) httpError(400, `${field} must be at most ${max} characters`);
    return normalizeOptionalString(text);
}

function boundTags(value) {
    const tags = normalizeTags(value);
    if (tags.length > MAX_TAG_COUNT) httpError(400, `at most ${MAX_TAG_COUNT} tags allowed`);
    for (const tag of tags) {
        if (tag.length > MAX_TAG_LENGTH) httpError(400, `each tag must be at most ${MAX_TAG_LENGTH} characters`);
    }
    return tags;
}

/** Parse library filter query params shared by /api/matches and module listMatches. */
export function libraryFilterFromSearch(searchParams) {
    const tags = searchParams.getAll('tags')
        .flatMap((value) => value.split(','))
        .map((value) => value.trim())
        .filter(Boolean);
    const tag = searchParams.get('tag');
    if (tag != null && String(tag).trim()) tags.push(String(tag).trim());
    return {
        tags: tags.length ? [...new Set(tags)] : undefined,
        series: searchParams.get('series') || undefined,
        opponent: searchParams.get('opponent') || undefined,
        player: searchParams.get('player') || undefined,
        team: searchParams.get('team') || undefined,
    };
}

export function updateAnnotationsPayload(app, folder, body = {}) {
    const matchId = assertSafeMatchId(folder);
    const match = app.getMatch(matchId);
    if (!match || match.meta?.state === 'downloaded') {
        httpError(404, 'unknown match');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        httpError(400, 'annotations body must be an object');
    }

    const patch = {};
    if (Object.hasOwn(body, 'tags') && body.tags != null) patch.tags = boundTags(body.tags);
    if (body.addTags != null) patch.addTags = boundTags(body.addTags);
    if (body.removeTags != null) patch.removeTags = boundTags(body.removeTags);

    if (Object.hasOwn(body, 'series')) {
        patch.series = boundOptionalString(body.series, { max: MAX_LABEL_LENGTH, field: 'series' });
    }
    if (Object.hasOwn(body, 'opponent')) {
        patch.opponent = boundOptionalString(body.opponent, { max: MAX_LABEL_LENGTH, field: 'opponent' });
    }
    if (Object.hasOwn(body, 'notes')) {
        patch.notes = boundOptionalString(body.notes, { max: MAX_NOTES_LENGTH, field: 'notes' });
    }
    if (body.clearSeries === true) patch.clearSeries = true;
    if (body.clearOpponent === true) patch.clearOpponent = true;
    if (body.clearNotes === true) patch.clearNotes = true;

    if (!Object.keys(patch).length) {
        httpError(400, 'no annotation fields to update');
    }

    try {
        const annotations = updateMatchAnnotations(match.dir, patch);
        // Keep a live session's in-memory meta in sync when this folder is active.
        if (match.live && app.session?.meta) {
            Object.assign(app.session.meta, annotations);
        }
        return {
            folder: match.folder,
            id: match.id,
            annotations,
        };
    } catch (error) {
        if (/No meta\.json|Invalid meta\.json/.test(error.message)) {
            httpError(404, 'match has no meta.json');
        }
        throw error;
    }
}

export function annotationsForMatch(match) {
    return annotationsFromMeta(match?.meta ?? {});
}
