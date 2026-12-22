import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { zstdCompressSync } from 'node:zlib';
import {
    LruCache,
    SUMMARY_CACHE_FILE,
    deleteDiskSummaryCache,
    invalidateCaches,
    readDiskSummaryCache,
    readStandardCached,
    streamCache,
    summaryMemoryCache,
    writeDiskSummaryCache,
    summarySourceKey,
} from '../../packages/server/src/modules/cache.js';
import { historyForMatch, rosterFromDir } from '../../packages/server/src/modules/library.js';

test('LruCache evicts by entry count and byte budget', () => {
    const cache = new LruCache({ maxEntries: 3, maxBytes: 10_000 });
    cache.set('a', 'x'.repeat(10), { fingerprint: '1', bytes: 100 });
    cache.set('b', 'x'.repeat(10), { fingerprint: '1', bytes: 100 });
    cache.set('c', 'x'.repeat(10), { fingerprint: '1', bytes: 100 });
    assert.equal(cache.size, 3);
    cache.set('d', 'x'.repeat(10), { fingerprint: '1', bytes: 100 });
    assert.equal(cache.size, 3);
    assert.equal(cache.get('a'), undefined);
    assert.equal(cache.get('b'), 'x'.repeat(10));

    cache.clear();
    const tight = new LruCache({ maxEntries: 8, maxBytes: 5_000 });
    tight.set('big', 'payload', { fingerprint: '1', bytes: 4_000 });
    tight.set('small', 'y', { fingerprint: '1', bytes: 500 });
    // big + small + other exceeds 5_000 → oldest (big) is evicted.
    tight.set('other', 'z', { fingerprint: '1', bytes: 2_000 });
    assert.equal(tight.get('big'), undefined);
    assert.ok(tight.get('small') !== undefined || tight.get('other') !== undefined);
});

test('LruCache invalidates on fingerprint mismatch', () => {
    const cache = new LruCache({ maxEntries: 8, maxBytes: 10_000 });
    cache.set('k', { ok: true }, { fingerprint: '1:10' });
    assert.deepEqual(cache.get('k', '1:10'), { ok: true });
    assert.equal(cache.get('k', '2:10'), undefined);
    assert.equal(cache.size, 0);
});

test('standard stream cache hits, mtime invalidation, and forceRefresh', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-cache-std-'));
    try {
        invalidateCaches();
        const matchDir = path.join(root, 'match');
        const file = path.join(matchDir, 'extract', 'standard', 'kills.jsonl.zst');
        mkdirSync(path.dirname(file), { recursive: true });
        const rows = [{ type: 'kill', tick: 1, clock: 0, killer: 1, victim: 2 }];
        writeFileSync(file, zstdCompressSync(Buffer.from(rows.map((row) => JSON.stringify(row)).join('\n') + '\n')));

        const first = await readStandardCached(matchDir, 'kills');
        assert.equal(first.length, 1);
        const sizeBefore = streamCache.size;
        const second = await readStandardCached(matchDir, 'kills');
        assert.equal(second, first); // same cached array reference
        assert.equal(streamCache.size, sizeBefore);

        await delay(20);
        const updated = [{ type: 'kill', tick: 2, clock: 1, killer: 2, victim: 1 }];
        writeFileSync(file, zstdCompressSync(Buffer.from(updated.map((row) => JSON.stringify(row)).join('\n') + '\n')));
        utimesSync(file, new Date(), new Date());
        const third = await readStandardCached(matchDir, 'kills');
        assert.equal(third[0].tick, 2);

        const forced = await readStandardCached(matchDir, 'kills', { forceRefresh: true });
        assert.equal(forced[0].tick, 2);
        assert.notEqual(forced, third);
    } finally {
        invalidateCaches();
        rmSync(root, { recursive: true, force: true });
    }
});

test('on-disk summary cache round-trip and invalidateCaches', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-cache-sum-'));
    try {
        const matchDir = path.join(root, 'demo');
        mkdirSync(path.join(matchDir, 'extract', 'standard'), { recursive: true });
        writeFileSync(path.join(matchDir, 'meta.json'), JSON.stringify({ id: '1', kind: 'demo', state: 'closed' }));
        writeFileSync(path.join(matchDir, 'extract', 'index.json'), JSON.stringify({ version: 1, items: {}, requests: [] }));
        const players = path.join(matchDir, 'extract', 'standard', 'players.jsonl.zst');
        writeFileSync(players, zstdCompressSync(Buffer.from('{"type":"player","tick":1,"clock":0,"player":1,"name":"A","team":2}\n')));

        const key = await summarySourceKey(matchDir);
        writeDiskSummaryCache(matchDir, key, { folder: 'demo', roster: [{ player: 1 }] });
        assert.deepEqual(readDiskSummaryCache(matchDir, key).folder, 'demo');
        assert.equal(readDiskSummaryCache(matchDir, 'other'), null);

        summaryMemoryCache.set(`sum:${matchDir}`, { folder: 'demo' }, { fingerprint: key });
        streamCache.set(`std:${matchDir}:players`, [], { fingerprint: '1' });
        const cleared = invalidateCaches({ dataDir: root, folder: 'demo' });
        assert.ok(cleared.memory >= 1);
        assert.equal(cleared.disk, 1);
        assert.ok(!path.join(matchDir, SUMMARY_CACHE_FILE) || !readDiskSummaryCache(matchDir, key));
        deleteDiskSummaryCache(matchDir);
    } finally {
        invalidateCaches();
        rmSync(root, { recursive: true, force: true });
    }
});

test('historyForMatch reads standard streams without StoredWorlds Logic replay', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-cache-hist-'));
    try {
        invalidateCaches();
        const matchDir = path.join(root, 'paging');
        mkdirSync(path.join(matchDir, 'extract', 'standard'), { recursive: true });
        writeFileSync(path.join(matchDir, 'meta.json'), JSON.stringify({
            id: 'paging', kind: 'demo', state: 'closed', gameStart: 0,
        }));
        const kills = Array.from({ length: 2505 }, (_, i) => ({
            type: 'kill', tick: i, clock: i, killer: 1, victim: 2,
        }));
        writeFileSync(
            path.join(matchDir, 'extract', 'standard', 'kills.jsonl.zst'),
            zstdCompressSync(Buffer.from(kills.map((row) => JSON.stringify(row)).join('\n') + '\n')),
        );

        let worldGets = 0;
        const worldCache = {
            get() {
                worldGets++;
                throw new Error('StoredWorlds should not run for standard item reads');
            },
        };
        const page = {
            module: {
                manifest: { id: 'test', data: { use: ['kills'], inputs: ['replay', 'cdn'] }, kind: 'sources' },
                requests: new Map(),
                commsApproved: false,
            },
        };
        const match = { dir: matchDir, meta: { kind: 'demo', gameStart: 0 }, id: 'paging', folder: 'paging' };

        const first = await historyForMatch(worldCache, page, match, 'kills', { limit: 2000 });
        assert.equal(first.records.length, 2000);
        assert.equal(first.truncated, true);
        assert.equal(first.total, 2505);
        assert.equal(worldGets, 0);

        const second = await historyForMatch(worldCache, page, match, 'kills', {
            limit: 2000, cursor: first.nextCursor,
        });
        assert.equal(second.records.length, 505);
        assert.equal(second.truncated, false);
        assert.equal(worldGets, 0);

        const roster = await rosterFromDir(matchDir);
        assert.deepEqual(roster, []);
    } finally {
        invalidateCaches();
        rmSync(root, { recursive: true, force: true });
    }
});
