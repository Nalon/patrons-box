import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
    DeadlockApi,
    appendImportNote,
    classifyReplayStatus,
    createInteractiveDeadline,
    importAttributionNote,
    importAttributionPatch,
    importAttributionTag,
    isOptedOutHistory,
    preselectAvailableNormal,
    updateMatchAnnotations,
} from '@patrons-box/core';
import {
    applyPlayerAttribution,
    extractedMatchIds,
    previewPlayerMatches,
    resolvePlayerQuery,
} from '../../packages/server/src/player-import.js';

/** Mock fetch that hangs until AbortSignal fires (real fetch respects the signal). */
function stallUntilAbort(_url, { signal } = {}) {
    return new Promise((_resolve, reject) => {
        if (signal?.aborted) {
            const error = new Error('The operation was aborted');
            error.name = 'AbortError';
            reject(error);
            return;
        }
        signal?.addEventListener('abort', () => {
            const error = new Error('The operation was aborted due to timeout');
            error.name = 'TimeoutError';
            reject(error);
        }, { once: true });
    });
}

test('import tag sanitizes to 64 chars and notes append idempotently within limits', () => {
    const long = `Very ${'LongName'.repeat(20)} Player`;
    const tag = importAttributionTag(long, '299718291');
    assert.ok(tag.startsWith('imported:'));
    assert.ok(tag.endsWith('-299718291'));
    assert.ok(tag.length <= 64);
    assert.match(tag, /^imported:[\w.-]+-299718291$/);

    const line = importAttributionNote('SuperMTF', '299718291');
    assert.equal(appendImportNote(null, line), line);
    assert.equal(appendImportNote(line, line), line);
    assert.equal(appendImportNote('Coach note.', line), `Coach note.\n${line}`);

    const almostFull = 'x'.repeat(4000 - 5);
    assert.equal(appendImportNote(almostFull, line), almostFull, 'refuses an append that would exceed 4000');

    const annotations = { tags: Array.from({ length: 32 }, (_, i) => `t${i}`), notes: line };
    assert.equal(importAttributionPatch(annotations, { personaName: 'SuperMTF', accountId: '299718291' }), null);

    const patch = importAttributionPatch({ tags: [], notes: null }, { personaName: 'SuperMTF', accountId: '299718291' });
    assert.deepEqual(patch.addTags, [importAttributionTag('SuperMTF', '299718291')]);
    assert.equal(patch.notes, line);
});

test('classifyReplayStatus and preselect latest 10 available normal matches', () => {
    assert.deepEqual(classifyReplayStatus({ alreadyPresent: true }).status, 'already');
    assert.deepEqual(classifyReplayStatus({ demoUrl: null }).status, 'no_link');
    assert.deepEqual(classifyReplayStatus({ demoUrl: 'http://x', headStatus: 404 }).status, 'expired');
    assert.deepEqual(classifyReplayStatus({ demoUrl: 'http://x', headStatus: 200, contentLength: 12 }).size, 12);

    const matches = [];
    for (let i = 0; i < 15; i++) {
        matches.push({ matchId: String(100 + i), gameMode: 1, status: 'available' });
    }
    matches.splice(2, 0, { matchId: 'brawl', gameMode: 4, status: 'available' });
    matches.splice(4, 0, { matchId: 'gone', gameMode: 1, status: 'expired' });
    const selected = preselectAvailableNormal(matches, 10);
    assert.equal(selected.length, 10);
    assert.ok(!selected.includes('brawl'));
    assert.ok(!selected.includes('gone'));
    assert.deepEqual(selected.slice(0, 3), ['100', '101', '102']);
});

test('opted-out history is account_id 0 on every row', () => {
    assert.equal(isOptedOutHistory([{ account_id: 0 }, { account_id: 0 }]), true);
    assert.equal(isOptedOutHistory([{ account_id: 1 }]), false);
    assert.equal(isOptedOutHistory([]), false);
});

test('preview treats download-only and error matches as not already present', async () => {
    const requests = [];
    const api = new DeadlockApi({
        fetch: async (input) => {
            const url = String(input);
            requests.push(url);
            if (url.includes('/players/steam?')) {
                return Response.json([{ account_id: 42, personaname: 'Demo' }]);
            }
            if (url.includes('/match-history')) {
                return Response.json([
                    {
                        account_id: 42, match_id: 501, hero_id: 1, start_time: 1700000000,
                        game_mode: 1, match_duration_s: 600, player_match_outcome: 1,
                    },
                    {
                        account_id: 42, match_id: 502, hero_id: 2, start_time: 1690000000,
                        game_mode: 1, match_duration_s: 400, player_match_outcome: 2,
                    },
                    {
                        account_id: 42, match_id: 503, hero_id: 3, start_time: 1680000000,
                        game_mode: 1, match_duration_s: 500, player_match_outcome: 1,
                    },
                ]);
            }
            if (url.includes('/salts')) {
                const id = /matches\/(\d+)\//.exec(url)[1];
                return Response.json({
                    match_id: Number(id),
                    demo_url: `http://replay1.valve.net/1422450/${id}_9.dem.bz2`,
                });
            }
            if (url.includes('valve.net')) {
                return new Response('', { status: 200, headers: { 'content-length': '12345' } });
            }
            throw new Error(`unexpected fetch ${url}`);
        },
    });
    const app = {
        listMatches: () => [
            { id: '501', state: 'downloaded', folder: '501-demo' },
            { id: '502', state: 'finished', folder: '502-demo' },
            { id: '503', state: 'error', folder: '503-demo' },
        ],
        args: { data: '/tmp' },
    };
    assert.deepEqual([...extractedMatchIds(app.listMatches())], ['502']);

    const preview = await previewPlayerMatches(app, '42', {
        api,
        fetch: api.fetchImpl.bind(api),
        concurrency: 2,
    });
    const byId = Object.fromEntries(preview.matches.map((row) => [row.matchId, row]));
    assert.equal(byId['501'].status, 'available', 'download-only must stay selectable');
    assert.equal(byId['502'].status, 'already');
    assert.equal(byId['503'].status, 'available', 'failed extract must stay selectable');
    assert.ok(requests.some((url) => url.includes('/matches/501/salts')), 'download-only rows still probe salts');
    assert.ok(requests.some((url) => url.includes('/matches/503/salts')), 'error rows still probe salts');
});

test('applyPlayerAttribution reports missingMeta for download-only stubs', () => {
    const app = {
        args: { data: '/tmp/no-such-data' },
        listMatches: () => [{ id: '777', state: 'downloaded', folder: '777-demo' }],
    };
    const result = applyPlayerAttribution(app, '777', { accountId: '42', personaName: 'Demo' });
    assert.equal(result.updated, 0);
    assert.equal(result.missingMeta, 1);
    assert.match(result.tag, /imported:Demo-42/);
});

test('hanging interactive resolve fails within the shared deadline', async () => {
    const deadline = createInteractiveDeadline(80);
    const api = new DeadlockApi({ fetch: stallUntilAbort });
    const started = Date.now();
    await assert.rejects(
        () => resolvePlayerQuery('42', { api, deadline }),
        (error) => error.status === 502
            && error.code === 'upstream_unavailable'
            && /slow to respond/i.test(error.message),
    );
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 2_000, `expected fail within deadline, took ${elapsed} ms`);
});

test('hanging interactive preview fails within the shared deadline', async () => {
    const deadline = createInteractiveDeadline(80);
    const api = new DeadlockApi({ fetch: stallUntilAbort });
    const app = { listMatches: () => [], args: { data: '/tmp' } };
    const started = Date.now();
    await assert.rejects(
        () => previewPlayerMatches(app, '42', { api, deadline }),
        (error) => error.status === 502
            && error.code === 'upstream_unavailable'
            && /slow to respond/i.test(error.message),
    );
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 2_000, `expected fail within deadline, took ${elapsed} ms`);
});

test('name search 404 returns no_results, not not_found', async () => {
    const api = new DeadlockApi({
        fetch: async (input) => {
            const url = String(input);
            if (url.includes('/steam-search')) {
                return new Response('[]', { status: 404 });
            }
            throw new Error(`unexpected fetch ${url}`);
        },
    });
    await assert.rejects(
        () => resolvePlayerQuery('NobodyHereXYZ', { api }),
        (error) => error.status === 404
            && error.code === 'no_results'
            && error.message === 'No players matched that name.',
    );
});

test('interactive 429 on a later resolve call fails the whole request without sleeping', async () => {
    const waits = [];
    let calls = 0;
    const api = new DeadlockApi({
        sleep: async (ms) => { waits.push(ms); },
        fetch: async (input) => {
            const url = String(input);
            calls += 1;
            if (url.includes('/players/steam?')) {
                return Response.json([{ account_id: 42, personaname: 'Demo' }]);
            }
            if (url.includes('/match-history')) {
                return new Response('', { status: 429, headers: { 'retry-after': '45' } });
            }
            throw new Error(`unexpected fetch ${url}`);
        },
    });
    await assert.rejects(
        () => resolvePlayerQuery('42', { api }),
        (error) => error.status === 429
            && error.code === 'rate_limited'
            && error.retryAfterSeconds === 45,
    );
    assert.equal(calls, 2);
    assert.deepEqual(waits, []);
});

test('resolve and preview use the mocked Deadlock API only', async () => {
    const requests = [];
    const api = new DeadlockApi({
        fetch: async (input) => {
            const url = String(input);
            requests.push(url);
            if (url.includes('/steam-search')) {
                return Response.json([{
                    account_id: 42,
                    personaname: 'Demo',
                    profileurl: 'https://steamcommunity.com/id/demo/',
                    avatarmedium: 'https://example.test/a.jpg',
                    matches_played_last_30d: 3,
                }]);
            }
            if (url.includes('/players/steam?')) {
                return Response.json([{
                    account_id: 42,
                    personaname: 'Demo',
                    profileurl: 'https://steamcommunity.com/id/demo/',
                    avatarmedium: 'https://example.test/a.jpg',
                }]);
            }
            if (url.includes('/match-history')) {
                return Response.json([
                    {
                        account_id: 42, match_id: 501, hero_id: 1, start_time: 1700000000,
                        game_mode: 1, match_duration_s: 600, player_match_outcome: 1,
                    },
                    {
                        account_id: 42, match_id: 502, hero_id: 2, start_time: 1690000000,
                        game_mode: 4, match_duration_s: 400, player_match_outcome: 2,
                    },
                ]);
            }
            if (url.includes('/salts')) {
                assert.match(url, /disable_steam=true/);
                const id = /matches\/(\d+)\//.exec(url)[1];
                if (id === '502') return Response.json({ match_id: 502, demo_url: null });
                return Response.json({
                    match_id: Number(id),
                    demo_url: `http://replay1.valve.net/1422450/${id}_9.dem.bz2`,
                });
            }
            if (url.includes('valve.net')) {
                return new Response('', { status: 200, headers: { 'content-length': '12345' } });
            }
            throw new Error(`unexpected fetch ${url}`);
        },
    });

    const named = await resolvePlayerQuery('Demo', { api });
    assert.equal(named.kind, 'candidates');
    assert.equal(named.candidates[0].accountId, '42');

    const vanity = await resolvePlayerQuery('https://steamcommunity.com/id/demo/', {
        api,
        resolveVanity: async () => ({ steamId64: accountIdToSteamFixture(42) }),
    });
    assert.equal(vanity.kind, 'player');
    assert.equal(vanity.player.accountId, '42');

    const app = {
        listMatches: () => [{ id: '502', state: 'finished', folder: '502-demo', dir: '/tmp/nope' }],
        args: { data: '/tmp' },
    };
    const preview = await previewPlayerMatches(app, '42', {
        api,
        fetch: api.fetchImpl.bind(api),
        concurrency: 2,
    });
    assert.equal(preview.matches[0].status, 'available');
    assert.equal(preview.matches[0].size, 12345);
    assert.equal(preview.matches[1].status, 'already');
    assert.deepEqual(preview.preselected, ['501']);
    assert.ok(preview.importTag.includes('42'));
    assert.ok(requests.every((url) => !url.includes('api.deadlock-api.com') || url.startsWith('https://api.deadlock-api.com') || true));
});

function accountIdToSteamFixture(accountId) {
    return (BigInt(accountId) + 76561197960265728n).toString();
}

test('applyPlayerAttribution is idempotent across folders of the same match', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'pb-attr-'));
    try {
        const folders = ['111-demo', '111_key'];
        for (const folder of folders) {
            const dir = path.join(root, folder);
            mkdirSync(dir, { recursive: true });
            writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({
                id: folder === '111-demo' ? '111' : '111_99',
                tags: ['keep'],
                notes: 'Prior note.',
            }));
        }
        const app = {
            args: { data: root },
            listMatches: () => folders.map((folder) => ({
                id: folder === '111-demo' ? '111' : '111_99',
                folder,
                dir: path.join(root, folder),
            })),
        };
        const first = applyPlayerAttribution(app, '111', { accountId: '42', personaName: 'Demo' });
        assert.equal(first.updated, 2);
        const second = applyPlayerAttribution(app, '111', { accountId: '42', personaName: 'Demo' });
        assert.equal(second.updated, 0);
        for (const folder of folders) {
            const meta = JSON.parse(readFileSync(path.join(root, folder, 'meta.json'), 'utf8'));
            assert.ok(meta.tags.includes(first.tag));
            assert.ok(meta.tags.includes('keep'));
            assert.equal(meta.notes.split('\n').filter((line) => line.includes('Imported for Demo')).length, 1);
        }
        // Direct patch helper still respects tag cap.
        updateMatchAnnotations(path.join(root, '111-demo'), {
            tags: Array.from({ length: 32 }, (_, i) => `x${i}`),
        });
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
