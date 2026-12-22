import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { zstdCompressSync } from 'node:zlib';
import { filterStoredMatches } from '@patrons-box/core';

test('filterStoredMatches filters by tag, series, opponent and player', (t) => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-stored-'));
    t.after(() => rmSync(dataDir, { recursive: true, force: true }));
    const add = (folder, annotations, roster) => {
        const standard = path.join(dataDir, folder, 'extract', 'standard');
        mkdirSync(standard, { recursive: true });
        writeFileSync(path.join(standard, 'players.jsonl.zst'), zstdCompressSync(roster.map((row) => JSON.stringify(row)).join('\n') + '\n'));
        return { folder, tags: [], series: null, opponent: null, ...annotations };
    };
    const matches = [
        add('m1', { tags: ['scrim', 'Playoffs'], series: 'Week 3', opponent: 'Team X' }, [
            { type: 'player', player: 1, name: 'White Monster', accountId: '99' }, { type: 'player', player: 2, name: 'Monster Two' },
        ]),
        add('m2', { tags: ['pub'], series: 'Week 1', opponent: 'Team Y' }, [{ type: 'player', player: 3, name: 'Stranger' }]),
        add('m3', {}, [{ type: 'player', player: 1, name: 'Renamed', accountId: '99' }]),
    ];
    const folders = (filter) => filterStoredMatches(matches, filter, { dataDir }).map((match) => match.folder);
    assert.deepEqual(folders({}), ['m1', 'm2', 'm3']);
    assert.deepEqual(folders({ tags: ['SCRIM', 'playoffs'] }), ['m1']);
    assert.deepEqual(folders({ tags: ['scrim', 'pub'] }), []);
    assert.deepEqual(folders({ series: 'week 3', opponent: 'team x' }), ['m1']);
    assert.deepEqual(folders({ player: ' white monster ' }), ['m1']);
    assert.deepEqual(folders({ player: '99' }), ['m1', 'm3'], 'account id');
    assert.deepEqual(folders({ player: '3' }), ['m2'], 'controller slot');
    assert.deepEqual(folders({ player: 'strang' }), ['m2'], 'unique partial name');
    assert.deepEqual(folders({ player: 'monster' }), [], 'ambiguous partial name');
});
