import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
    normalizeTags, readMatchAnnotations, readMatchMeta, updateMatchAnnotations,
} from '@patrons-box/core';

function scratchMatch(meta) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-annotations-'));
    const matchDir = path.join(root, '123-demo');
    mkdirSync(matchDir, { recursive: true });
    writeFileSync(path.join(matchDir, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`);
    return { root, matchDir };
}

test('normalizeTags trims, drops empties, and dedupes', () => {
    assert.deepEqual(normalizeTags([' scrim ', '', 'scrim', 'playoffs', ' scrim']), ['scrim', 'playoffs']);
    assert.deepEqual(normalizeTags('a, b,,c'), ['a', 'b', 'c']);
    assert.deepEqual(normalizeTags(null), []);
});

test('readMatchAnnotations defaults legacy meta.json without annotation fields', () => {
    const { root, matchDir } = scratchMatch({
        id: '123',
        kind: 'demo',
        state: 'finished',
        teamNames: { 2: 'A', 3: 'B' },
        players: 12,
        matchClock: 600,
    });
    try {
        assert.deepEqual(readMatchAnnotations(matchDir), {
            tags: [],
            series: null,
            opponent: null,
            notes: null,
        });
        const meta = readMatchMeta(matchDir);
        assert.equal(meta.id, '123');
        assert.deepEqual(meta.tags, []);
        assert.equal(meta.series, null);
        assert.equal(meta.teamNames[2], 'A');
        assert.equal(meta.players, 12);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('updateMatchAnnotations add/remove/replace tags and clear fields atomically', () => {
    const { root, matchDir } = scratchMatch({
        id: '123',
        kind: 'demo',
        state: 'finished',
        teamNames: { 2: 'Keep', 3: 'Me' },
        customField: { nested: true },
        tags: ['old'],
        series: 'Week 1',
        opponent: 'Team X',
        notes: 'scratch',
    });
    try {
        const afterAdd = updateMatchAnnotations(matchDir, {
            addTags: ['scrim', ' old ', 'playoffs'],
            series: 'Week 3 Scrim Block',
            opponent: 'Team Y',
            notes: 'finals prep',
        });
        assert.deepEqual(afterAdd.tags, ['old', 'scrim', 'playoffs']);
        assert.equal(afterAdd.series, 'Week 3 Scrim Block');
        assert.equal(afterAdd.opponent, 'Team Y');
        assert.equal(afterAdd.notes, 'finals prep');

        const afterRemove = updateMatchAnnotations(matchDir, { removeTags: ['OLD', 'missing'] });
        assert.deepEqual(afterRemove.tags, ['scrim', 'playoffs']);

        const afterSet = updateMatchAnnotations(matchDir, { tags: ['bo3', 'scrim'] });
        assert.deepEqual(afterSet.tags, ['bo3', 'scrim']);

        const cleared = updateMatchAnnotations(matchDir, {
            clearSeries: true,
            clearOpponent: true,
            clearNotes: true,
        });
        assert.equal(cleared.series, null);
        assert.equal(cleared.opponent, null);
        assert.equal(cleared.notes, null);

        const raw = JSON.parse(readFileSync(path.join(matchDir, 'meta.json'), 'utf8'));
        assert.equal(raw.id, '123');
        assert.deepEqual(raw.teamNames, { 2: 'Keep', 3: 'Me' });
        assert.deepEqual(raw.customField, { nested: true });
        assert.deepEqual(raw.tags, ['bo3', 'scrim']);
        assert.equal(raw.series, null);
        assert.equal(raw.opponent, null);
        assert.equal(raw.notes, null);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
