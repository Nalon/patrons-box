import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { zstdCompressSync } from 'node:zlib';
import { replayFile } from '@patrons-box/core';
import { createModule } from '@patrons-box/server/authoring';
import { freePort, startServer } from '../../packages/cli/lib/inputs.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const publicDir = path.join(repoRoot, 'packages/server/public');
const uiSrc = path.join(repoRoot, 'packages/ui/src');
const readPublic = (...parts) => readFileSync(path.join(publicDir, ...parts), 'utf8');
const readUi = (...parts) => readFileSync(path.join(uiSrc, ...parts), 'utf8');
const fixtureDem = fileURLToPath(new URL('../fixtures/soultest.dem', import.meta.url));

function writeJsonlZst(file, rows) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, zstdCompressSync(Buffer.from(rows.map((row) => JSON.stringify(row)).join('\n') + '\n')));
}

function assertStrictCsp(html) {
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/i);
    assert.doesNotMatch(html, /\son\w+\s*=/i);
    assert.doesNotMatch(html, /<style[\s>]/i);
}

test('Phase B SPA/broadcast markup stays CSP-strict and declares Studio controls', () => {
    assert.ok(existsSync(path.join(publicDir, 'app', 'index.html')), 'run `npm run build` before tests');
    assertStrictCsp(readFileSync(path.join(publicDir, 'app', 'index.html'), 'utf8'));

    const studio = readUi('pages/StudioPage.tsx');
    assert.match(studio, /Lock On-Air/);
    assert.match(studio, /id="active-layers-list"/);
    assert.match(studio, /broadcastSources/);
    assert.match(studio, /positionPayload/);
    assert.match(studio, /position:\s*null|reset \? null/);

    const geometry = readUi('studio/geometry.ts');
    assert.match(geometry, /resizeFromHandle/);
    assert.match(geometry, /snapTransform/);
    assert.match(geometry, /effectiveBox/);

    const layout = readUi('studio/layout.ts');
    assert.match(layout, /computeLayerLayout/);
    assert.match(layout, /normalizeNativeSize/);

    const shell = readUi('layout/AppShell.tsx');
    assert.match(shell, /id="import-queue-drawer"/);

    const matches = readUi('pages/MatchesPage.tsx');
    assert.match(matches, /import-batch|Add match/);

    assert.match(matches, /\/api\/cache\/refresh/);
    assert.match(readUi('pages/MatchPage.tsx'), /\/reextract/);

    const broadcast = readPublic('broadcast.html');
    assertStrictCsp(broadcast);
    assert.match(broadcast, /href="\/static\/broadcast\.css"/);
    assert.match(readPublic('broadcast.css'), /#stage\s*\{/);
    assert.match(readPublic('broadcast.css'), /\.layer iframe/);
    assert.match(readPublic('broadcast.js'), /broadcast-layout\.js/);
    assert.match(readPublic('broadcast-layout.js'), /computeLayerLayout/);

    const css = readUi('styles/studio.css');
    assert.match(css, /\.resize-handle/);
    assert.match(css, /\.snap-guide/);
    assert.match(readUi('styles/pages.css'), /\.import-queue/);
});

test('Phase B studio APIs persist multi-source transforms and expose import/reextract/cache controls', async (t) => {
    assert.ok(existsSync(path.join(publicDir, 'app', 'index.html')), 'run `npm run build` before tests');

    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-ui-b-'));
    let server;
    t.after(async () => { await server?.stop(); rmSync(root, { recursive: true, force: true }); });
    const data = path.join(root, 'data');
    const modules = path.join(root, 'modules');
    mkdirSync(data, { recursive: true });
    mkdirSync(modules, { recursive: true });
    cpSync(fileURLToPath(new URL('../../modules/soul-tracker', import.meta.url)), path.join(modules, 'soul-tracker'), { recursive: true });
    createModule({ author: 'test-author', github: 'https://github.com/test-author/modules', id: 'score-board', root: modules });
    writeFileSync(path.join(root, 'modules.lock.json'), JSON.stringify({
        version: 1, modules: { 'soul-tracker': { enabled: true }, 'score-board': { enabled: true } },
    }));
    // Synthetic stored match for cache/reextract validation without a live extract wait.
    const folder = '888-demo';
    const matchDir = path.join(data, folder);
    mkdirSync(path.join(matchDir, 'extract', 'standard'), { recursive: true });
    writeFileSync(path.join(matchDir, 'meta.json'), JSON.stringify({
        id: '888', kind: 'demo', state: 'closed', startedAt: 10,
        teamNames: { 2: 'Hidden King', 3: 'Archmother' }, matchClock: 100,
    }));
    writeJsonlZst(path.join(matchDir, 'extract', 'standard', 'players.jsonl.zst'), [
        { type: 'player', tick: 1, clock: 0, player: 1, name: 'Rook', team: 2, hero: 31 },
    ]);
    writeFileSync(path.join(matchDir, 'extract', 'index.json'), JSON.stringify({
        version: 1, status: 'ready', input: 'replay',
        items: { players: { records: 1, file: 'standard/players.jsonl.zst' } },
        requests: [],
    }, null, 2));

    const replay = replayFile(data, 888);
    mkdirSync(path.dirname(replay), { recursive: true });
    cpSync(fixtureDem, replay);

    server = await startServer({ port: await freePort(), data, modules, input: { args: [] } });
    const post = async (route, body, status = 200) => {
        const response = await fetch(`${server.base}/api/${route}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
        });
        const result = await response.json();
        assert.equal(response.status, status, result.error);
        return result;
    };

    const multi = await post('settings', {
        broadcastSources: ['/m/score-board/main', '/m/soul-tracker/table'],
    });
    assert.deepEqual(multi.settings.broadcastSources, ['/m/score-board/main', '/m/soul-tracker/table']);
    assert.equal(multi.settings.broadcast, '/m/score-board/main');

    const placed = await post('settings', {
        positionSource: '/m/score-board/main',
        position: { x: 40, y: -20, width: 960, height: 540, scale: 1 },
    });
    assert.deepEqual(placed.settings.sourcePositions['/m/score-board/main'], {
        x: 40, y: -20, width: 960, height: 540, scale: 1,
    });

    const reset = await post('settings', {
        positionSource: '/m/score-board/main',
        position: null,
    });
    assert.equal(reset.settings.sourcePositions['/m/score-board/main'], undefined);

    const resetFlag = await post('settings', {
        positionSource: '/m/soul-tracker/table',
        position: { x: 10, y: 10, width: 800, height: 600 },
    });
    assert.ok(resetFlag.settings.sourcePositions['/m/soul-tracker/table']);
    const cleared = await post('settings', {
        positionSource: '/m/soul-tracker/table',
        position: { reset: true },
    });
    assert.equal(cleared.settings.sourcePositions['/m/soul-tracker/table'], undefined);

    await post('finished-match', { match: 888, mode: 'download' });
    const batch = await fetch(`${server.base}/api/matches/import-batch`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ matches: ['888', '889'], mode: 'final' }),
    });
    assert.equal(batch.status, 202);
    const batchBody = await batch.json();
    assert.equal(batchBody.ok, true);
    assert.ok(batchBody.batchId);

    for (let i = 0; i < 100; i++) {
        const queue = await (await fetch(`${server.base}/api/matches/import-queue`)).json();
        assert.ok(Array.isArray(queue.queue));
        if (!queue.queue.some((row) => !['done', 'error'].includes(row.status))) break;
        await delay(100);
    }

    const refresh = await post('cache/refresh', {});
    assert.equal(refresh.ok, true);
    assert.ok(refresh.cleared);

    const reextract = await fetch(`${server.base}/api/matches/${folder}/reextract`, { method: 'POST' });
    assert.equal(reextract.status, 200, 'the import kept its recording and is not the live match');
    assert.equal((await reextract.json()).ok, true);

    const missing = await fetch(`${server.base}/api/matches/missing-demo/reextract`, { method: 'POST' });
    assert.equal(missing.status, 404);

    const control = await fetch(`${server.base}/control`);
    assert.equal(control.status, 200);
    assert.match(control.headers.get('content-security-policy') ?? '', /script-src 'self'/);
    assert.match(await control.text(), /id="root"/);

    const analytics = await fetch(`${server.base}/analytics`);
    assert.equal(analytics.status, 200);
    assert.match(await analytics.text(), /id="root"/);

    const broadcastPage = await fetch(`${server.base}/broadcast`);
    assert.equal(broadcastPage.status, 200);
    assert.doesNotMatch(await broadcastPage.text(), /<style[\s>]/i);
});
