import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { zstdCompressSync } from 'node:zlib';
import { moduleFile, replayFile } from '@patrons-box/core';
import { createModule } from '@patrons-box/server/authoring';
import { freePort, startServer, waitFinished } from '../../packages/cli/lib/inputs.mjs';
import { encodeHistoryCursor } from '../../packages/server/src/modules/library.js';

const publicDir = fileURLToPath(new URL('../../packages/server/public', import.meta.url));
const fixtureDem = fileURLToPath(new URL('../fixtures/soultest.dem', import.meta.url));

function writeJsonlZst(file, rows) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, zstdCompressSync(Buffer.from(rows.map((row) => JSON.stringify(row)).join('\n') + '\n')));
}

async function prepare(t, { multiInspection = false } = {}) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-analytics-lib-'));
    let server;
    t.after(async () => { await server?.stop(); rmSync(root, { recursive: true, force: true }); });
    const data = path.join(root, 'data');
    const modules = path.join(root, 'modules');
    mkdirSync(data, { recursive: true });
    mkdirSync(modules, { recursive: true });

    cpSync(fileURLToPath(new URL('../../modules/soul-tracker', import.meta.url)), path.join(modules, 'soul-tracker'), { recursive: true });
    createModule({ author: 'test-author', github: 'https://github.com/test-author/modules', id: 'score-board', root: modules });
    if (multiInspection) {
        const manifestPath = path.join(modules, 'soul-tracker', 'module.json');
        const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
        manifest.inspection = [
            { id: 'summary', title: 'Summary', page: 'control/inspection-summary.html' },
            { id: 'drops', title: 'Drops', page: 'control/inspection-drops.html' },
        ];
        writeFileSync(manifestPath, JSON.stringify(manifest));
        for (const { title, page } of manifest.inspection) {
            writeFileSync(path.join(modules, 'soul-tracker', page), `<!doctype html><title>${title}</title>`);
        }
    }

    mkdirSync(path.join(modules, 'other-logic', 'control'), { recursive: true });
    writeFileSync(path.join(modules, 'other-logic', 'module.json'), JSON.stringify({
        id: 'other-logic', name: 'Other logic', version: '0.1.0', api: '^1.0.0', author: 'test-author', github: 'https://github.com/test-author/modules', description: 'A module made for this test',
        kind: 'logic', purpose: 'analytics', permissions: ['logic'], server: 'server.js',
        data: { use: ['match', 'players', 'kills'], inputs: ['replay', 'cdn'] },
        sources: [],
        inspection: { title: 'Other', page: 'control/inspection.html' },
    }));
    writeFileSync(path.join(modules, 'other-logic', 'server.js'), 'export default () => {};\n');
    writeFileSync(path.join(modules, 'other-logic', 'control', 'inspection.html'), '<!doctype html><title>Other</title>');

    writeFileSync(path.join(root, 'modules.lock.json'), JSON.stringify({
        version: 1,
        modules: {
            'soul-tracker': { enabled: true },
            'score-board': { enabled: true },
            'other-logic': { enabled: true },
        },
    }));

    const replay = replayFile(data, 401);
    mkdirSync(path.dirname(replay), { recursive: true });
    cpSync(fixtureDem, replay);

    server = await startServer({ port: await freePort(), data, modules, input: { args: [] } });
    const post = async (route, body, status = 200) => {
        const response = await fetch(`${server.base}/api/${route}`, { method: 'POST', body: JSON.stringify(body) });
        const result = await response.json();
        assert.equal(response.status, status, result.error);
        return result;
    };
    await post('finished-match', { match: 401, mode: 'download' });
    await post('open-match', { match: '401-demo', mode: 'final' });
    await waitFinished(server, 15000);

    // Older stored match with optional meta fields + roster for filter tests.
    const older = path.join(data, '300-demo');
    mkdirSync(path.join(older, 'extract', 'standard'), { recursive: true });
    writeFileSync(path.join(older, 'meta.json'), JSON.stringify({
        id: '300', kind: 'demo', state: 'closed', startedAt: 1,
        teamNames: { 2: 'Alpha', 3: 'Beta' },
        tags: ['scrim', 'week-1'], series: 'Week 1', opponent: 'Rivals',
        matchClock: 600,
    }));
    writeJsonlZst(path.join(older, 'extract', 'standard', 'players.jsonl.zst'), [
        { type: 'player', tick: 1, clock: 0, player: 1, name: 'Rook', team: 2, hero: 31 },
        { type: 'player', tick: 2, clock: 0, player: 2, name: 'Vesper', team: 3, hero: 1 },
    ]);
    writeFileSync(path.join(older, 'extract', 'index.json'), JSON.stringify({
        version: 1, status: 'ready', input: 'replay',
        items: { players: { records: 2, file: 'standard/players.jsonl.zst' } },
        requests: [],
    }, null, 2));

    // Enrich the processed match with optional meta (compatible with upcoming PR 1.5a fields).
    const processedMeta = path.join(data, '401-demo', 'meta.json');
    const meta = JSON.parse(readFileSync(processedMeta, 'utf8'));
    meta.tags = ['scrim', 'finals'];
    meta.series = 'Week 3';
    meta.opponent = 'Archons';
    meta.startedAt = Date.now();
    writeFileSync(processedMeta, JSON.stringify(meta, null, 1));

    mkdirSync(path.join(data, '401-demo', 'modules', 'soul-tracker'), { recursive: true });
    writeFileSync(path.join(data, '401-demo', 'modules', 'soul-tracker', 'state.json'), JSON.stringify({ mine: true, tally: 7 }));
    mkdirSync(path.join(data, '401-demo', 'modules', 'other-logic'), { recursive: true });
    writeFileSync(path.join(data, '401-demo', 'modules', 'other-logic', 'state.json'), JSON.stringify({ secret: 'other-module' }));

    // Synthetic match with >2000 kills and no journal (standard extract only) for cursor paging.
    const paging = path.join(data, 'paging-demo');
    mkdirSync(path.join(paging, 'extract', 'standard'), { recursive: true });
    writeFileSync(path.join(paging, 'meta.json'), JSON.stringify({
        id: 'paging', kind: 'demo', state: 'closed', startedAt: 50,
        teamNames: { 2: 'Hidden King', 3: 'Archmother' }, matchClock: 4500,
    }));
    const kills = Array.from({ length: 4500 }, (_, i) => ({
        type: 'kill', tick: 1000 + i, clock: i, killer: 1, victim: 2, souls: 100 + (i % 50),
    }));
    writeJsonlZst(path.join(paging, 'extract', 'standard', 'kills.jsonl.zst'), kills);
    writeFileSync(path.join(paging, 'extract', 'index.json'), JSON.stringify({
        version: 1, status: 'ready', input: 'replay',
        items: { kills: { records: kills.length, file: 'standard/kills.jsonl.zst' } },
        requests: [],
    }, null, 2));

    return { server, post, data, folder: '401-demo', older: '300-demo', paging: 'paging-demo' };
}

async function inspectionToken(server, route, match) {
    const url = `${server.base}${route}${match ? `?match=${encodeURIComponent(match)}` : ''}`;
    const html = await (await fetch(url)).text();
    const encoded = /<meta name="patrons-box-module" content="([\w-]+)">/.exec(html)?.[1];
    assert.ok(encoded, `expected module meta on ${url}`);
    const config = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    assert.equal(config.inspection, true);
    return { ...config, feed: `/api/module/${config.token}` };
}

test('old /analytics links still serve the SPA', async (t) => {
    assert.ok(existsSync(path.join(publicDir, 'app', 'index.html')), 'run `npm run build` before tests');

    const { server } = await prepare(t);
    const page = await fetch(`${server.base}/analytics`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy') ?? '', /script-src 'self'/);
    const html = await page.text();
    assert.match(html, /id="root"/);
    assert.equal((await fetch(`${server.base}/static/control.css`)).status, 200);
    assert.equal((await fetch(`${server.base}/static/control-ui.js`)).status, 200);
});

test('inspection routes work without ?match= and stay compatible with ?match=', async (t) => {
    const { server, folder } = await prepare(t, { multiInspection: true });

    const unbound = await fetch(`${server.base}/m/soul-tracker/inspect-summary`);
    assert.equal(unbound.status, 200);
    const unboundHtml = await unbound.text();
    assert.match(unboundHtml, /<title>Summary<\/title>/);
    const unboundConfig = JSON.parse(Buffer.from(
        /<meta name="patrons-box-module" content="([\w-]+)">/.exec(unboundHtml)[1],
        'base64url',
    ).toString('utf8'));
    assert.equal(unboundConfig.match, null);

    const snap = await server.get(`/api/module/${unboundConfig.token}/snapshot`);
    assert.equal(snap.match, null);
    assert.deepEqual(snap.players, []);

    const pinned = await fetch(`${server.base}/m/soul-tracker/inspect-summary?match=${folder}`);
    assert.equal(pinned.status, 200);
    const pinnedConfig = JSON.parse(Buffer.from(
        /<meta name="patrons-box-module" content="([\w-]+)">/.exec(await pinned.text())[1],
        'base64url',
    ).toString('utf8'));
    assert.equal(pinnedConfig.match, folder);
    const pinnedSnap = await server.get(`/api/module/${pinnedConfig.token}/snapshot?match=${folder}`);
    assert.equal(pinnedSnap.match.id, '401');
    assert.ok(pinnedSnap.players.length);

    const shell = await (await fetch(`${server.base}/m/soul-tracker/inspect`, {
        headers: { 'sec-fetch-dest': 'document' },
    })).text();
    assert.match(shell, /patrons-box-inspection-shell/);
    const shellConfig = JSON.parse(Buffer.from(
        /<meta name="patrons-box-inspection-shell" content="([\w-]+)">/.exec(shell)[1],
        'base64url',
    ).toString('utf8'));
    assert.equal(shellConfig.match, undefined);
    assert.match(readFileSync(path.join(publicDir, 'inspection-shell.js'), 'utf8'), /\/matches\/compare\?matches=/);

    // Single-page module without match still serves raw page.
    const single = await fetch(`${server.base}/m/other-logic/inspect`);
    assert.equal(single.status, 200);
    assert.match(await single.text(), /<title>Other<\/title>/);
});

test('listMatches newest-first ordering and optional meta filters', async (t) => {
    const { server, folder, older } = await prepare(t);
    const { feed } = await inspectionToken(server, '/m/soul-tracker/inspect');

    const all = await server.get(`${feed}/matches`);
    assert.ok(all.matches.length >= 2);
    assert.equal(all.matches[0].folder, folder);
    assert.ok(all.matches.some((row) => row.folder === older));
    for (let i = 1; i < all.matches.length; i++) {
        assert.ok((all.matches[i - 1].startedAt ?? 0) >= (all.matches[i].startedAt ?? 0));
    }

    const tagged = await server.get(`${feed}/matches?tags=scrim&tags=finals`);
    assert.deepEqual(tagged.matches.map((row) => row.folder), [folder]);

    const series = await server.get(`${feed}/matches?series=${encodeURIComponent('Week 1')}`);
    assert.deepEqual(series.matches.map((row) => row.folder), [older]);

    const opponent = await server.get(`${feed}/matches?opponent=Archons`);
    assert.deepEqual(opponent.matches.map((row) => row.folder), [folder]);

    const player = await server.get(`${feed}/matches?player=Rook`);
    assert.ok(player.matches.some((row) => row.folder === older));

    const team = await server.get(`${feed}/matches?team=Alpha`);
    assert.deepEqual(team.matches.map((row) => row.folder), [older]);

    const missingSeries = await server.get(`${feed}/matches?series=Does-Not-Exist`);
    assert.deepEqual(missingSeries.matches, []);
});

test('matchSummary and stateFor with module state isolation', async (t) => {
    const { server, folder, data } = await prepare(t);
    const soul = await inspectionToken(server, '/m/soul-tracker/inspect');
    const other = await inspectionToken(server, '/m/other-logic/inspect');

    const summary = await server.get(`${soul.feed}/match-summary?id=${folder}`);
    assert.equal(summary.folder, folder);
    assert.equal(summary.meta.series, 'Week 3');
    assert.ok(Array.isArray(summary.roster));
    assert.ok(summary.roster.length);

    const soulState = await server.get(`${soul.feed}/state-for?id=${folder}`);
    assert.deepEqual(soulState.state, { mine: true, tally: 7 });

    const otherState = await server.get(`${other.feed}/state-for?id=${folder}`);
    assert.deepEqual(otherState.state, { secret: 'other-module' });
    assert.equal(soulState.state.secret, undefined);
    assert.ok(readFileSync(moduleFile(path.join(data, folder), 'other-logic', 'state.json'), 'utf8').includes('secret'));

    assert.equal((await fetch(`${server.base}${soul.feed}/state-for?id=missing-folder`)).status, 404);
});

test('library scope enforcement: undeclared items, broadcast pages, path traversal', async (t) => {
    const { server, folder } = await prepare(t);
    const inspect = await inspectionToken(server, '/m/soul-tracker/inspect');

    assert.equal((await fetch(`${server.base}${inspect.feed}/history-for?id=${folder}&item=not-a-real-item`)).status, 403);

    const sourceHtml = await (await fetch(`${server.base}/m/score-board/main`)).text();
    const sourceToken = JSON.parse(Buffer.from(
        /<meta name="patrons-box-module" content="([\w-]+)">/.exec(sourceHtml)[1],
        'base64url',
    ).toString('utf8')).token;
    for (const route of [
        '/matches',
        `/match-summary?id=${folder}`,
        `/history-for?id=${folder}&item=kills`,
        `/state-for?id=${folder}`,
    ]) {
        assert.equal((await fetch(`${server.base}/api/module/${sourceToken}${route}`)).status, 403);
    }

    assert.equal((await fetch(`${server.base}${inspect.feed}/match-summary?id=../etc/passwd`)).status, 400);
    assert.equal((await fetch(`${server.base}${inspect.feed}/history-for?id=${encodeURIComponent('..\\secrets')}&item=kills`)).status, 400);
    assert.equal((await fetch(`${server.base}${inspect.feed}/state-for?id=${encodeURIComponent('foo/bar')}`)).status, 400);
});

test('historyFor cursor paging past the 2000-record cap with from/to filters', async (t) => {
    const { server, paging } = await prepare(t);
    const { feed } = await inspectionToken(server, '/m/soul-tracker/inspect');

    const first = await server.get(`${feed}/history-for?id=${paging}&item=kills&limit=2000`);
    assert.equal(first.records.length, 2000);
    assert.equal(first.truncated, true);
    assert.ok(first.nextCursor);
    assert.equal(first.offset, 0);
    assert.equal(first.total, 4500);
    assert.equal(first.records[0].clock, 0);
    assert.equal(first.records.at(-1).clock, 1999);

    const second = await server.get(`${feed}/history-for?id=${paging}&item=kills&limit=2000&cursor=${encodeURIComponent(first.nextCursor)}`);
    assert.equal(second.records.length, 2000);
    assert.equal(second.truncated, true);
    assert.equal(second.offset, 2000);
    assert.equal(second.records[0].clock, 2000);

    const third = await server.get(`${feed}/history-for?id=${paging}&item=kills&limit=2000&cursor=${encodeURIComponent(second.nextCursor)}`);
    assert.equal(third.records.length, 500);
    assert.equal(third.truncated, false);
    assert.equal(third.nextCursor, null);

    const ranged = await server.get(`${feed}/history-for?id=${paging}&item=kills&from=100&to=150&limit=100`);
    assert.equal(ranged.total, 51);
    assert.equal(ranged.records[0].clock, 100);
    assert.equal(ranged.records.at(-1).clock, 150);
    assert.equal(ranged.truncated, false);

    const jumped = await server.get(`${feed}/history-for?id=${paging}&item=kills&limit=3&cursor=${encodeHistoryCursor(10)}`);
    assert.deepEqual(jumped.records.map((row) => row.clock), [10, 11, 12]);
});

test('library APIs stay read-only and isolated from the live broadcast session', async (t) => {
    const { server, folder, post, data } = await prepare(t);
    const { feed } = await inspectionToken(server, '/m/soul-tracker/inspect');

    const before = await server.get(`${feed}/matches`);
    assert.ok(before.matches.every((row) => row.folder !== undefined));
    assert.ok(before.matches.some((row) => row.folder === folder));

    // Open a different match as the live session. Re-apply optional meta on 401 afterwards —
    // session teardown can rewrite meta.json without library-only fields.
    const replay = replayFile(data, 402);
    mkdirSync(path.dirname(replay), { recursive: true });
    cpSync(fixtureDem, replay);
    await post('finished-match', { match: 402, mode: 'download' });
    await post('open-match', { match: '402-demo', mode: 'final' });
    await waitFinished(server, 15000);

    const live = await server.get('/api/matches');
    assert.equal(live.live, '402-demo');

    const metaPath = path.join(data, folder, 'meta.json');
    const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
    writeFileSync(metaPath, JSON.stringify({
        ...meta, tags: ['scrim', 'finals'], series: 'Week 3', opponent: 'Archons',
    }, null, 1));
    writeFileSync(path.join(data, folder, 'modules', 'soul-tracker', 'state.json'), JSON.stringify({ mine: true, tally: 7 }));

    const listed = await server.get(`${feed}/matches`);
    assert.ok(listed.matches.some((row) => row.folder === folder));
    // Library may list the active folder (disk-backed) but never exposes a live flag or session handle.
    assert.ok(listed.matches.every((row) => !('live' in row)));

    const summary = await server.get(`${feed}/match-summary?id=${folder}`);
    assert.equal(summary.folder, folder);
    assert.equal(summary.meta.series, 'Week 3');

    const state = await server.get(`${feed}/state-for?id=${folder}`);
    assert.deepEqual(state.state, { mine: true, tally: 7 });

    // Snapshot without ?match= must not bind to the live session.
    const unbound = await inspectionToken(server, '/m/soul-tracker/inspect');
    const snap = await server.get(`${unbound.feed}/snapshot`);
    assert.equal(snap.match, null);
    assert.notEqual(live.live, null);
});
