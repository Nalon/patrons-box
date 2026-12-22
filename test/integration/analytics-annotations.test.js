import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { zstdCompressSync } from 'node:zlib';
import { replayFile } from '@patrons-box/core';
import { createModule } from '@patrons-box/server/authoring';
import { freePort, startServer, waitFinished } from '../../packages/cli/lib/inputs.mjs';

const publicDir = fileURLToPath(new URL('../../packages/server/public', import.meta.url));
const fixtureDem = fileURLToPath(new URL('../fixtures/soultest.dem', import.meta.url));

function writeJsonlZst(file, rows) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, zstdCompressSync(Buffer.from(rows.map((row) => JSON.stringify(row)).join('\n') + '\n')));
}

async function prepare(t) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-annotations-api-'));
    let server;
    t.after(async () => { await server?.stop(); rmSync(root, { recursive: true, force: true }); });
    const data = path.join(root, 'data');
    const modules = path.join(root, 'modules');
    mkdirSync(data, { recursive: true });
    mkdirSync(modules, { recursive: true });

    cpSync(fileURLToPath(new URL('../../modules/soul-tracker', import.meta.url)), path.join(modules, 'soul-tracker'), { recursive: true });
    createModule({ author: 'test-author', github: 'https://github.com/test-author/modules', id: 'score-board', root: modules });
    writeFileSync(path.join(root, 'modules.lock.json'), JSON.stringify({
        version: 1,
        modules: { 'soul-tracker': { enabled: true }, 'score-board': { enabled: true } },
    }));

    const replay = replayFile(data, 501);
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
    await post('finished-match', { match: 501, mode: 'download' });
    await post('open-match', { match: '501-demo', mode: 'final' });
    await waitFinished(server, 15000);

    const older = path.join(data, '300-demo');
    mkdirSync(path.join(older, 'extract', 'standard'), { recursive: true });
    writeFileSync(path.join(older, 'meta.json'), JSON.stringify({
        id: '300', kind: 'demo', state: 'closed', startedAt: 1,
        teamNames: { 2: 'Alpha', 3: 'Beta' },
        tags: ['scrim', 'week-1'], series: 'Week 1', opponent: 'Rivals', notes: 'legacy note',
        matchClock: 600,
    }));
    writeJsonlZst(path.join(older, 'extract', 'standard', 'players.jsonl.zst'), [
        { type: 'player', tick: 1, clock: 0, player: 1, name: 'NewNick', team: 2, hero: 31, accountId: '99' },
        { type: 'player', tick: 2, clock: 0, player: 2, name: 'Vesper', team: 3, hero: 1 },
    ]);
    writeFileSync(path.join(older, 'extract', 'index.json'), JSON.stringify({
        version: 1, status: 'ready', input: 'replay',
        items: { players: { records: 2, file: 'standard/players.jsonl.zst' } },
        requests: [],
    }, null, 2));

    const processedMeta = path.join(data, '501-demo', 'meta.json');
    const meta = JSON.parse(readFileSync(processedMeta, 'utf8'));
    meta.tags = ['scrim'];
    meta.series = 'Week 3';
    meta.opponent = 'Archons';
    meta.startedAt = Date.now();
    writeFileSync(processedMeta, JSON.stringify(meta, null, 1));

    return { server, post, data, folder: '501-demo', older: '300-demo' };
}

async function jsonFetch(server, pathName, { method = 'GET', body, status = 200 } = {}) {
    const response = await fetch(`${server.base}${pathName}`, body === undefined ? undefined : {
        method,
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify(body),
    });
    const result = await response.json().catch(() => ({}));
    assert.equal(response.status, status, result.error ?? JSON.stringify(result));
    return result;
}

async function inspectionToken(server) {
    const html = await (await fetch(`${server.base}/m/soul-tracker/inspect`)).text();
    const encoded = /<meta name="patrons-box-module" content="([\w-]+)">/.exec(html)?.[1];
    assert.ok(encoded);
    const config = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    return `/api/module/${config.token}`;
}

test('match filters and the details editor ship in the producer UI', () => {
    const uiRoot = fileURLToPath(new URL('../../packages/ui/src', import.meta.url));
    assert.match(readFileSync(path.join(uiRoot, 'pages/MatchesPage.tsx'), 'utf8'), /id="match-filters"/);
    assert.match(readFileSync(path.join(uiRoot, 'components/MatchDetailsDialog.tsx'), 'utf8'), /\/annotations/);
    const client = readFileSync(path.join(uiRoot, 'api/client.ts'), 'utf8');
    assert.match(client, /cache: 'no-store'/);
    assert.match(readFileSync(path.join(publicDir, 'control-ui.js'), 'utf8'), /method, cache: 'no-store'/);
});

test('annotation API updates meta.json and rejects unsafe match ids', async (t) => {
    const { server, folder, data } = await prepare(t);

    const page = await fetch(`${server.base}/analytics`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy') ?? '', /script-src 'self'/);

    const updated = await jsonFetch(server, `/api/matches/${folder}/annotations`, {
        method: 'POST',
        body: {
            tags: ['scrim', 'finals'],
            series: 'Week 3 Finals',
            opponent: 'Archons',
            notes: 'coach review',
        },
    });
    assert.deepEqual(updated.annotations.tags, ['scrim', 'finals']);
    assert.equal(updated.annotations.series, 'Week 3 Finals');
    assert.equal(updated.annotations.notes, 'coach review');

    const meta = JSON.parse(readFileSync(path.join(data, folder, 'meta.json'), 'utf8'));
    assert.deepEqual(meta.tags, ['scrim', 'finals']);
    assert.equal(meta.notes, 'coach review');

    for (const bad of ['../etc/passwd', 'foo/bar', '..\\secrets', '_hidden']) {
        await jsonFetch(server, `/api/matches/${encodeURIComponent(bad)}/annotations`, {
            method: 'POST',
            body: { tags: ['x'] },
            status: 400,
        });
    }
    await jsonFetch(server, '/api/matches/missing-demo/annotations', {
        method: 'POST',
        body: { tags: ['x'] },
        status: 404,
    });
});

test('filtered match listing works on /api/matches and listMatches', async (t) => {
    const { server, folder, older } = await prepare(t);

    const byTag = await jsonFetch(server, '/api/matches?tag=scrim');
    assert.ok(byTag.matches.some((row) => row.folder === folder));
    assert.ok(byTag.matches.some((row) => row.folder === older));

    const bySeries = await jsonFetch(server, `/api/matches?series=${encodeURIComponent('Week 1')}`);
    assert.deepEqual(bySeries.matches.map((row) => row.folder).filter((name) => name === older || name === folder), [older]);

    const byName = await jsonFetch(server, '/api/matches?player=newnick');
    assert.ok(byName.matches.some((row) => row.folder === older));

    const byAccount = await jsonFetch(server, '/api/matches?player=99');
    assert.ok(byAccount.matches.some((row) => row.folder === older));

    const feed = await inspectionToken(server);
    const sdkName = await jsonFetch(server, `${feed}/matches?player=NewNick`);
    assert.ok(sdkName.matches.some((row) => row.folder === older));

    const sdkMissing = await jsonFetch(server, `${feed}/matches?player=Nobody`);
    assert.equal(sdkMissing.matches.length, 0);
});
