import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { replayFile } from '@patrons-box/core';
import { freePort, startServer, waitFinished } from '../../packages/cli/lib/inputs.mjs';

const publicDir = fileURLToPath(new URL('../../packages/server/public', import.meta.url));

test('reports open in a new tab and embed without the shell', () => {
    const uiRoot = fileURLToPath(new URL('../../packages/ui/src', import.meta.url));
    const reports = readFileSync(path.join(uiRoot, 'components/ReportTabs.tsx'), 'utf8');
    assert.match(reports, /Open in new tab/);
    assert.match(reports, /embed=1/);
});

test('inspection shell assets are present and wired', () => {
    const html = readFileSync(path.join(publicDir, 'inspection-shell.html'), 'utf8');
    const js = readFileSync(path.join(publicDir, 'inspection-shell.js'), 'utf8');
    const css = readFileSync(path.join(publicDir, 'inspection-shell.css'), 'utf8');
    assert.match(html, /patrons-box-inspection-shell|<!--CONFIG-->/);
    assert.match(html, /inspection-shell\.js/);
    assert.match(html, /href="\/matches"/);
    assert.doesNotMatch(html, /\/control#inspection/);
    assert.match(js, /shell-tab/);
    assert.match(js, /embed/);
    assert.match(js, /decodeBase64UrlUtf8/);
    assert.match(js, /\/matches\//);
    assert.match(readFileSync(path.join(publicDir, 'control-ui.js'), 'utf8'), /TextDecoder/);
    assert.match(css, /\.shell-tab/);
});

/** Mirror the browser decodeConfig path (base64url → UTF-8 JSON). */
function decodeShellConfig(value) {
    const padded = value.replace(/-/g, '+').replace(/_/g, '/');
    const base64 = padded + '='.repeat((4 - (padded.length % 4)) % 4);
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
}

test('shell config round-trips UTF-8 module and page titles', () => {
    const payload = {
        moduleId: 'resume',
        moduleName: 'Résumé du match — café',
        purpose: 'analytics',
        pages: [
            { id: 'overview', title: 'Vue d’ensemble · résumé', route: 'inspect-overview' },
            { id: 'lanes', title: 'Voies → mid', route: 'inspect-lanes' },
        ],
        current: 'inspect-overview',
        match: '321-demo',
        theme: 'archmother',
    };
    const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
    assert.deepEqual(decodeShellConfig(encoded), payload);
    // Latin-1 atob alone would corrupt multi-byte characters; the UTF-8 path must not.
    const latin1 = JSON.parse(atob(encoded.replace(/-/g, '+').replace(/_/g, '/')
        + '='.repeat((4 - (encoded.length % 4)) % 4)));
    assert.notEqual(latin1.moduleName, payload.moduleName);
});

test('multi-page inspection uses a full-page shell for document navigations', async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-inspect-shell-'));
    let server;
    t.after(async () => { await server?.stop(); rmSync(root, { recursive: true, force: true }); });
    const data = path.join(root, 'data');
    const modules = path.join(root, 'modules');
    mkdirSync(data, { recursive: true });
    mkdirSync(modules, { recursive: true });
    cpSync(fileURLToPath(new URL('../../modules/soul-tracker', import.meta.url)), path.join(modules, 'soul-tracker'), { recursive: true });
    const inspectionManifest = path.join(modules, 'soul-tracker', 'module.json');
    const trackerManifest = JSON.parse(readFileSync(inspectionManifest, 'utf8'));
    trackerManifest.inspection = [
        { id: 'summary', title: 'Test match summary', page: 'control/inspection-fixture.html' },
        { id: 'drops', title: 'Test drops', page: 'control/inspection-drops.html' },
    ];
    writeFileSync(inspectionManifest, JSON.stringify(trackerManifest));
    for (const { title, page } of trackerManifest.inspection) {
        writeFileSync(path.join(modules, 'soul-tracker', page), `<!doctype html><title>${title}</title><p>${title}</p>`);
    }
    writeFileSync(path.join(root, 'modules.lock.json'), JSON.stringify({
        version: 1, modules: { 'soul-tracker': { enabled: true } },
    }));
    const replay = replayFile(data, 321);
    mkdirSync(path.dirname(replay), { recursive: true });
    cpSync(fileURLToPath(new URL('../fixtures/soultest.dem', import.meta.url)), replay);

    server = await startServer({ port: await freePort(), data, modules, input: { args: [] } });
    const post = async (route, body) => {
        const response = await fetch(`${server.base}/api/${route}`, { method: 'POST', body: JSON.stringify(body) });
        const result = await response.json();
        assert.equal(response.status, 200, result.error);
        return result;
    };
    await post('finished-match', { match: 321, mode: 'download' });
    await post('open-match', { match: '321-demo', mode: 'final' });
    await waitFinished(server, 10000);
    const folder = '321-demo';

    const raw = await (await fetch(`${server.base}/m/soul-tracker/inspect-drops?match=${folder}`)).text();
    assert.match(raw, /<title>Test drops<\/title>/);
    assert.doesNotMatch(raw, /patrons-box-inspection-shell/);

    const embedded = await (await fetch(`${server.base}/m/soul-tracker/inspect-drops?match=${folder}&embed=1`, {
        headers: { 'sec-fetch-dest': 'document' },
    })).text();
    assert.match(embedded, /<title>Test drops<\/title>/);
    assert.doesNotMatch(embedded, /patrons-box-inspection-shell/);

    const iframe = await (await fetch(`${server.base}/m/soul-tracker/inspect-summary?match=${folder}`, {
        headers: { 'sec-fetch-dest': 'iframe' },
    })).text();
    assert.match(iframe, /<title>Test match summary<\/title>/);

    const shell = await (await fetch(`${server.base}/m/soul-tracker/inspect-summary?match=${folder}&theme=archmother`, {
        headers: { 'sec-fetch-dest': 'document' },
    })).text();
    assert.match(shell, /patrons-box-inspection-shell/);
    assert.match(shell, /inspection-shell\.js/);
    const config = /<meta name="patrons-box-inspection-shell" content="([\w-]+)">/.exec(shell)[1];
    const decoded = JSON.parse(Buffer.from(config, 'base64url').toString('utf8'));
    assert.equal(decoded.moduleId, 'soul-tracker');
    assert.equal(decoded.current, 'inspect-summary');
    assert.equal(decoded.match, folder);
    assert.deepEqual(decoded.pages.map(({ id, title, route }) => ({ id, title, route })), [
        { id: 'summary', title: 'Test match summary', route: 'inspect-summary' },
        { id: 'drops', title: 'Test drops', route: 'inspect-drops' },
    ]);

    const landing = await (await fetch(`${server.base}/m/soul-tracker/inspect?match=${folder}&page=drops`)).text();
    assert.match(landing, /patrons-box-inspection-shell/);
    const landingConfig = JSON.parse(Buffer.from(
        /<meta name="patrons-box-inspection-shell" content="([\w-]+)">/.exec(landing)[1],
        'base64url',
    ).toString('utf8'));
    assert.equal(landingConfig.current, 'inspect-drops');

    await post('inspection-settings', { id: 'soul-tracker', route: 'inspect-drops', enabled: false });
    const filtered = JSON.parse(Buffer.from(
        /<meta name="patrons-box-inspection-shell" content="([\w-]+)">/.exec(
            await (await fetch(`${server.base}/m/soul-tracker/inspect?match=${folder}`, {
                headers: { 'sec-fetch-dest': 'document' },
            })).text(),
        )[1],
        'base64url',
    ).toString('utf8'));
    assert.deepEqual(filtered.pages.map(({ id }) => id), ['summary']);
});

test('served shell config keeps non-ASCII titles for the browser decoder', async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-inspect-utf8-'));
    let server;
    t.after(async () => { await server?.stop(); rmSync(root, { recursive: true, force: true }); });
    const data = path.join(root, 'data');
    const modules = path.join(root, 'modules');
    mkdirSync(path.join(modules, 'resume'), { recursive: true });
    writeFileSync(path.join(modules, 'resume', 'module.json'), JSON.stringify({
        id: 'resume', name: 'Résumé du match — café', version: '1.0.0', api: '^1.0.0', author: 'test-author', github: 'https://github.com/test-author/modules', description: 'A module made for this test',
        kind: 'logic', purpose: 'analytics', permissions: ['logic'], server: 'server.js',
        data: { use: [], inputs: ['replay', 'cdn'] },
        sources: [],
        inspection: [
            { id: 'overview', title: 'Vue d’ensemble · résumé', page: 'control/overview.html' },
            { id: 'lanes', title: 'Voies → mid', page: 'control/lanes.html' },
        ],
    }));
    writeFileSync(path.join(modules, 'resume', 'server.js'), 'export default () => {};\n');
    mkdirSync(path.join(modules, 'resume', 'control'), { recursive: true });
    writeFileSync(path.join(modules, 'resume', 'control', 'overview.html'), '<!doctype html><title>overview</title>');
    writeFileSync(path.join(modules, 'resume', 'control', 'lanes.html'), '<!doctype html><title>lanes</title>');
    writeFileSync(path.join(root, 'modules.lock.json'), JSON.stringify({
        version: 1, modules: { resume: { enabled: true } },
    }));
    mkdirSync(data, { recursive: true });

    server = await startServer({ port: await freePort(), data, modules, input: { args: [] } });
    const shell = await (await fetch(`${server.base}/m/resume/inspect-overview?match=demo-folder&theme=archmother`, {
        headers: { 'sec-fetch-dest': 'document' },
    })).text();
    const encoded = /<meta name="patrons-box-inspection-shell" content="([\w-]+)">/.exec(shell)[1];
    const decoded = decodeShellConfig(encoded);
    assert.equal(decoded.moduleName, 'Résumé du match — café');
    assert.deepEqual(decoded.pages.map(({ title }) => title), ['Vue d’ensemble · résumé', 'Voies → mid']);
    assert.equal(decoded.match, 'demo-folder');
});

test('a single report opened as a page of its own gets the match picker too', async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-inspect-single-'));
    let server;
    t.after(async () => { await server?.stop(); rmSync(root, { recursive: true, force: true }); });
    const data = path.join(root, 'data');
    const modules = path.join(root, 'modules');
    mkdirSync(path.join(modules, 'ledger'), { recursive: true });
    writeFileSync(path.join(modules, 'ledger', 'module.json'), JSON.stringify({
        id: 'ledger', name: 'Ledger', version: '1.0.0', api: '^1.0.0', author: 'test-author', github: 'https://github.com/test-author/modules', description: 'A module made for this test',
        kind: 'logic', purpose: 'analytics', permissions: ['logic'], server: 'server.js',
        data: { use: [], inputs: ['replay', 'cdn'] },
        sources: [],
        inspection: { title: 'Ledger', page: 'control/inspect.html' },
    }));
    writeFileSync(path.join(modules, 'ledger', 'server.js'), 'export default () => {};\n');
    mkdirSync(path.join(modules, 'ledger', 'control'), { recursive: true });
    writeFileSync(path.join(modules, 'ledger', 'control', 'inspect.html'), '<!doctype html><title>Ledger</title>');
    writeFileSync(path.join(root, 'modules.lock.json'), JSON.stringify({
        version: 1, modules: { ledger: { enabled: true } },
    }));
    mkdirSync(data, { recursive: true });

    server = await startServer({ port: await freePort(), data, modules, input: { args: [] } });
    const page = await (await fetch(`${server.base}/m/ledger/inspect?match=missing`, {
        headers: { 'sec-fetch-dest': 'document' },
    })).text();
    assert.match(page, /patrons-box-inspection-shell/);
    assert.match(page, /id="shell-pick"/);
    const embedded = await (await fetch(`${server.base}/m/ledger/inspect?match=missing&embed=1`, {
        headers: { 'sec-fetch-dest': 'iframe' },
    })).text();
    assert.match(embedded, /<title>Ledger<\/title>/);
    assert.doesNotMatch(embedded, /patrons-box-inspection-shell/);
    assert.equal((await fetch(`${server.base}/m/ledger/inspect`)).status, 200);
});
