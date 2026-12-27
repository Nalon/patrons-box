import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ItemIcons } from '../../packages/core/src/storage/item-icons.js';
import { startServer } from '../../packages/server/src/http.js';

const PNG_BYTES = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
);
const WEBP_BYTES = Buffer.from([
    0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    0x56, 0x50, 0x38, 0x20, 0x0e, 0x00, 0x00, 0x00, 0x10, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
]);

function stubFetch(handlers) {
    const original = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
        const url = String(input);
        for (const handler of handlers) {
            const result = await handler(url, init);
            if (result !== undefined) return result;
        }
        throw new Error(`unexpected fetch ${url}`);
    };
    return () => { globalThis.fetch = original; };
}

function jsonResponse(body) {
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

function bytesResponse(bytes, contentType) {
    return new Response(bytes, { status: 200, headers: { 'content-type': contentType } });
}

test('ItemIcons caches WebP and PNG by detected Content-Type / extension', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-item-icons-'));
    const restore = stubFetch([
        (url) => {
            if (url.includes('/v1/assets/items')) {
                return jsonResponse([
                    { id: 101, name: 'Webp Item', type: 'upgrade', shop_image_webp: 'https://cdn.example/item-101.webp' },
                    { id: 202, name: 'Png Ability', type: 'ability', image: 'https://cdn.example/ability-202.png' },
                ]);
            }
        },
        (url) => {
            if (url.endsWith('item-101.webp')) return bytesResponse(WEBP_BYTES, 'image/webp');
            if (url.endsWith('ability-202.png')) return bytesResponse(PNG_BYTES, 'image/png');
        },
    ]);
    try {
        const icons = new ItemIcons(root);
        const webp = await icons.get(101);
        assert.ok(webp);
        assert.equal(webp.contentType, 'image/webp');
        assert.equal(webp.ext, 'webp');
        assert.ok(existsSync(path.join(root, '_item-icons', '101.webp')));
        assert.deepEqual(webp.bytes, WEBP_BYTES);

        const png = await icons.get(202);
        assert.ok(png);
        assert.equal(png.contentType, 'image/png');
        assert.equal(png.ext, 'png');
        assert.ok(existsSync(path.join(root, '_item-icons', '202.png')));

        // Second call hits disk; no network.
        const restore2 = stubFetch([() => { throw new Error('network should not run'); }]);
        try {
            const again = await icons.get(101);
            assert.equal(again.contentType, 'image/webp');
            assert.deepEqual(again.bytes, WEBP_BYTES);
        } finally {
            restore2();
        }

        const index = JSON.parse(readFileSync(path.join(root, '_item-icons', 'items.json'), 'utf8'));
        assert.equal(index[101].url, 'https://cdn.example/item-101.webp');
        assert.equal(index[202].url, 'https://cdn.example/ability-202.png');
    } finally {
        restore();
        rmSync(root, { recursive: true, force: true });
    }
});

test('ItemIcons returns null for invalid ids and graceful null on network failure', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-item-icons-'));
    const restore = stubFetch([
        () => { throw new Error('offline'); },
    ]);
    try {
        const icons = new ItemIcons(root);
        assert.equal(await icons.get(0), null);
        assert.equal(await icons.get(-3), null);
        assert.equal(await icons.get('nope'), null);
        assert.equal(await icons.get(999), null);
    } finally {
        restore();
        rmSync(root, { recursive: true, force: true });
    }
});

function stubApp(dataDir, itemIcons) {
    return {
        args: { data: dataDir },
        settings: { broadcast: '', broadcastSources: [], teamNames: { 2: 'Amber', 3: 'Sapphire' } },
        session: null,
        overlayMatch: null,
        fetching: null,
        itemIcons,
        heroIcons: { get: async () => null },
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

test('GET /item/<id> returns Content-Type + Cache-Control, 404 when missing/invalid', async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-item-route-'));
    const data = path.join(root, 'data');
    mkdirSync(data, { recursive: true });
    const icons = {
        async get(id) {
            if (Number(id) === 4242) return { bytes: WEBP_BYTES, contentType: 'image/webp', ext: 'webp' };
            return null;
        },
    };

    const app = stubApp(data, icons);
    const server = startServer(app, 0, { appDir: path.join(root, 'missing-app') });
    await once(server, 'listening');
    const base = `http://127.0.0.1:${server.address().port}`;
    t.after(async () => {
        await new Promise((resolve) => server.close(resolve));
        rmSync(root, { recursive: true, force: true });
    });

    const ok = await fetch(`${base}/item/4242`);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('content-type'), 'image/webp');
    assert.equal(ok.headers.get('cache-control'), 'max-age=86400');
    assert.deepEqual(Buffer.from(await ok.arrayBuffer()), WEBP_BYTES);

    const missing = await fetch(`${base}/item/999999`);
    assert.equal(missing.status, 404);

    const invalid = await fetch(`${base}/item/not-a-number`);
    assert.equal(invalid.status, 404);
});
