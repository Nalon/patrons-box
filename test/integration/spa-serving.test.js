import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { freePort } from '../../packages/cli/lib/inputs.mjs';
import { startServer } from '../../packages/server/src/http.js';

const STATIC_CSP_SNIPPET = "default-src 'none'";
const SPA_MARKER = '<!--spa-shell-->';

function stubApp(dataDir) {
    return {
        args: { data: dataDir },
        settings: { broadcast: '', broadcastSources: [], teamNames: { 2: 'Amber', 3: 'Sapphire' } },
        session: null,
        overlayMatch: null,
        fetching: null,
        snapshot() {
            return {
                settings: this.settings,
                program: '',
                programs: [],
                sourceSizes: {},
                session: null,
                observer: { following: false },
                history: { matches: [], live: null, overlay: null },
                teamNamesCarried: false,
                fetching: null,
                importQueue: [],
            };
        },
        importQueueStatus() { return []; },
        matchesPayload() { return { matches: [], live: null, overlay: null, importQueue: [] }; },
        getMatch() { return null; },
        listMatches() { return []; },
        saveSettings() {},
    };
}

async function boot({ appDir } = {}) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-spa-'));
    const data = path.join(root, 'data');
    mkdirSync(data, { recursive: true });
    const app = stubApp(data);
    const port = await freePort();
    const server = startServer(app, port, appDir ? { appDir } : { appDir: path.join(root, 'missing-app') });
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 50; i++) {
        try {
            await fetch(`${base}/api/state`);
            break;
        } catch {
            await delay(50);
        }
    }
    return {
        base, root, server,
        async stop() {
            await new Promise((resolve) => server.close(resolve));
            rmSync(root, { recursive: true, force: true });
        },
    };
}

function writeSpaBuild(dir) {
    mkdirSync(path.join(dir, 'assets'), { recursive: true });
    writeFileSync(path.join(dir, 'index.html'), `<!doctype html>${SPA_MARKER}<title>SPA</title><script src="/app/assets/main-abc.js"></script>`);
    writeFileSync(path.join(dir, 'assets', 'main-abc.js'), 'window.__spa=1;');
    writeFileSync(path.join(dir, 'vite.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
}

async function assertSpa(base, route) {
    const response = await fetch(`${base}${route}`);
    const text = await response.text();
    assert.equal(response.status, 200, `${route} status`);
    assert.equal(response.headers.get('cache-control'), 'no-cache', `${route} cache`);
    assert.match(response.headers.get('content-type') ?? '', /text\/html/);
    assert.match(response.headers.get('content-security-policy') ?? '', new RegExp(STATIC_CSP_SNIPPET));
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.match(text, new RegExp(SPA_MARKER));
    return text;
}

test('SPA fallback serves index.html for producer routes when appDir has a build', async (t) => {
    const appDir = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-app-'));
    writeSpaBuild(appDir);
    const { base, stop } = await boot({ appDir });
    t.after(async () => {
        await stop();
        rmSync(appDir, { recursive: true, force: true });
    });

    for (const route of [
        '/',
        '/control',
        '/control?match=foo',
        '/studio',
        '/matches',
        '/matches/12345_1',
        '/analytics',
        '/modules',
        '/modules/soul-tracker',
    ]) {
        await assertSpa(base, route);
    }

    const asset = await fetch(`${base}/app/assets/main-abc.js`);
    assert.equal(asset.status, 200);
    assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.match(asset.headers.get('content-type') ?? '', /javascript/);
    assert.match(await asset.text(), /__spa/);

    const svg = await fetch(`${base}/app/vite.svg`);
    assert.equal(svg.status, 200);
    assert.equal(svg.headers.get('cache-control'), 'no-cache');

    assert.equal((await fetch(`${base}/app/../control.html`)).status, 404);
    assert.equal((await fetch(`${base}/app/missing.js`)).status, 404);
    assert.equal((await fetch(`${base}/not-a-route`)).status, 404);
    assert.equal((await fetch(`${base}/unknown`)).status, 404);

    const api = await fetch(`${base}/api/state`);
    assert.equal(api.status, 200);
    assert.match(api.headers.get('content-type') ?? '', /json/);

    assert.equal((await fetch(`${base}/api/unknown`)).status, 404);

    const broadcast = await fetch(`${base}/broadcast`);
    assert.equal(broadcast.status, 200);
    assert.match(await broadcast.text(), /broadcast\.js/);

    const layout = await fetch(`${base}/static/broadcast-layout.js`);
    assert.equal(layout.status, 200);
    assert.match(await layout.text(), /computeLayerLayout/);

    const sdk = await fetch(`${base}/sdk/module.js`);
    assert.equal(sdk.status, 200);
});

test('missing SPA build returns 503 for producer routes', async (t) => {
    const emptyApp = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-empty-app-'));
    const { base, stop } = await boot({ appDir: emptyApp });
    t.after(async () => {
        await stop();
        rmSync(emptyApp, { recursive: true, force: true });
    });

    for (const route of ['/', '/control', '/studio', '/matches', '/matches/12345_1', '/modules', '/modules/soul-tracker', '/analytics']) {
        const response = await fetch(`${base}${route}`);
        const text = await response.text();
        assert.equal(response.status, 503, route);
        assert.match(text, /npm run build/i);
        assert.doesNotMatch(text, new RegExp(SPA_MARKER));
    }

    assert.equal((await fetch(`${base}/not-a-route`)).status, 404);
    assert.equal((await fetch(`${base}/app/missing.js`)).status, 404);
});
