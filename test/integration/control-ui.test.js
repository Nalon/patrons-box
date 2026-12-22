import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { replayFile } from '@patrons-box/core';
import { createModule } from '@patrons-box/server/authoring';
import { freePort, startServer, waitFinished } from '../../packages/cli/lib/inputs.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const publicDir = path.join(repoRoot, 'packages/server/public');
const uiSrc = path.join(repoRoot, 'packages/ui/src');

function readUi(...parts) {
    return readFileSync(path.join(uiSrc, ...parts), 'utf8');
}

function readPublic(...parts) {
    return readFileSync(path.join(publicDir, ...parts), 'utf8');
}

test('producer SPA declares Studio, Matches and Modules', () => {
    const app = readUi('App.tsx');
    assert.match(app, /path="studio"/);
    assert.match(app, /path="matches"/);
    assert.match(app, /path="matches\/compare"/);
    assert.match(app, /path="analytics" element=\{<Navigate to="\/matches" replace \/>\}/);
    assert.match(app, /path="modules"/);
    assert.match(app, /Navigate to=\{`\/matches\//);

    const shell = readUi('layout/AppShell.tsx');
    assert.match(shell, /to="\/"/);
    assert.match(shell, /to="\/matches"/);
    assert.doesNotMatch(shell, /\/analytics/);
    assert.match(shell, /to="\/modules"/);
    assert.match(shell, /id="import-queue-drawer"/);
    assert.doesNotMatch(shell, /record-dialog/);

    const studio = readUi('pages/StudioPage.tsx');
    assert.match(studio, /Lock On-Air/);
    assert.match(studio, /id="active-layers-list"/);
    assert.match(studio, /<SourceOptionsCard/);
    assert.match(studio, /<MatchControls/);
    assert.match(readUi('studio/SourceOptionsCard.tsx'), /command\('source-settings'/);
    const banner = readUi('studio/MatchBanner.tsx');
    assert.match(banner, /id="match-banner-clear"/);
    assert.match(banner, /No active match/);
    assert.doesNotMatch(studio, /record-dialog/);

    const modules = readUi('pages/ModulesPage.tsx');
    assert.match(readUi('components/ModuleDetail.tsx'), /Configure in Studio/);
    assert.match(modules, /'Graphics'/);
    assert.match(modules, /'Reports'/);

    const matches = readUi('pages/MatchesPage.tsx');
    assert.match(matches, /id="match-filters"/);
    assert.match(matches, /Refresh report data/);
    assert.match(readUi('pages/MatchPage.tsx'), /<ReportTabs/);
    const reports = readUi('components/ReportTabs.tsx');
    assert.match(reports, /Open in new tab/);
    assert.match(reports, /embed=1/);

    const css = readPublic('control.css');
    assert.doesNotMatch(css, /--accent:\s*#d0f787/);
    assert.match(css, /\[data-theme="archmother"\]/);
    assert.match(css, /\[data-theme="hidden-king"\]/);

    const ui = readPublic('control-ui.js');
    assert.match(ui, /decodeBase64UrlUtf8/);
    assert.match(ui, /TextDecoder/);
    assert.match(ui, /method, cache: 'no-store'/);
    assert.match(ui, /requestInit/);
});

test('SPA shell routes ship strict CSP and match APIs stay wired', async (t) => {
    assert.ok(existsSync(path.join(publicDir, 'app', 'index.html')), 'run `npm run build` before tests');

    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-control-ui-'));
    let server;
    t.after(async () => { await server?.stop(); rmSync(root, { recursive: true, force: true }); });
    const data = path.join(root, 'data');
    const modules = path.join(root, 'modules');
    mkdirSync(data, { recursive: true });
    mkdirSync(modules, { recursive: true });
    cpSync(fileURLToPath(new URL('../../modules/soul-tracker', import.meta.url)), path.join(modules, 'soul-tracker'), { recursive: true });
    createModule({ author: 'test-author', github: 'https://github.com/test-author/modules', id: 'score-board', root: modules });
    const inspectionManifest = path.join(modules, 'soul-tracker', 'module.json');
    const trackerManifest = JSON.parse(readFileSync(inspectionManifest, 'utf8'));
    trackerManifest.inspection = [
        { id: 'summary', title: 'Test match summary', page: 'control/inspection-fixture.html' },
        { id: 'drops', title: 'Test drops', page: 'control/inspection-drops.html' },
    ];
    writeFileSync(inspectionManifest, JSON.stringify(trackerManifest));
    for (const { title, page } of trackerManifest.inspection) {
        writeFileSync(path.join(modules, 'soul-tracker', page), `<!doctype html><title>${title}</title>`);
    }
    writeFileSync(path.join(root, 'modules.lock.json'), JSON.stringify({
        version: 1, modules: { 'soul-tracker': { enabled: true }, 'score-board': { enabled: true } },
    }));
    const replay = replayFile(data, 777);
    mkdirSync(path.dirname(replay), { recursive: true });
    cpSync(fileURLToPath(new URL('../fixtures/soultest.dem', import.meta.url)), replay);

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

    for (const route of ['/', '/control', '/studio', '/matches', '/analytics', '/modules']) {
        const page = await fetch(`${server.base}${route}`);
        assert.equal(page.status, 200, route);
        assert.match(page.headers.get('content-security-policy') ?? '', /script-src 'self'/);
        assert.match(page.headers.get('content-security-policy') ?? '', /style-src 'self'/);
        assert.match(page.headers.get('content-security-policy') ?? '', /frame-src 'self'/);
        assert.equal(page.headers.get('cache-control'), 'no-cache');
        const html = await page.text();
        assert.match(html, /id="root"/);
        assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/i);
        assert.doesNotMatch(html, /\son\w+\s*=/i);
        assert.doesNotMatch(html, /<style[\s>]/i);
    }

    await post('finished-match', { match: 777, mode: 'download' });
    await post('open-match', { match: '777-demo', mode: 'final' });
    await waitFinished(server, 15000);

    const match = await (await fetch(`${server.base}/api/matches/777-demo`)).json();
    assert.equal(match.folder, '777-demo');
    assert.ok(match.meta);

    const annotateResponse = await fetch(`${server.base}/api/matches/777-demo/annotations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tags: ['scrim'], series: 'Week UI', opponent: 'Rivals', notes: 'workspace' }),
    });
    assert.equal(annotateResponse.status, 200);
    const annotateJson = await annotateResponse.json();
    assert.deepEqual(annotateJson.annotations.tags, ['scrim']);

    await post('source-settings', { id: 'score-board', source: 'main', values: { team: '2', theme: 'light' } });
    const state = await (await fetch(`${server.base}/api/state`)).json();
    assert.deepEqual(state.settings.sourceOptions['score-board'].main, { team: '2', theme: 'light' });
});
