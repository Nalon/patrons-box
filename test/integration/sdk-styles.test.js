import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { freePort, startServer } from '../../packages/cli/lib/inputs.mjs';

const bundled = fileURLToPath(new URL('../../modules/', import.meta.url));

test('the server serves the shared styles and fonts to module pages', async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-sdk-styles-'));
    const server = await startServer({ port: await freePort(), data: path.join(root, 'data'), modules: bundled, input: { args: [] } });
    t.after(async () => { await server.stop(); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
    const get = async (route, type) => {
        const response = await fetch(server.base + route);
        assert.equal(response.status, 200, route);
        assert.match(response.headers.get('content-type'), type, route);
        // Module pages run in a sandboxed frame, whose origin is "null".
        assert.equal(response.headers.get('access-control-allow-origin'), 'null', route);
        return response;
    };

    const tokens = await (await get('/sdk/tokens.css', /^text\/css/)).text();
    assert.match(tokens, /:root,\s*\[data-theme="archmother"\] \{[^}]*--chassis: #10151a;/);
    assert.match(tokens, /\[data-theme="hidden-king"\] \{[^}]*--chassis: #151210;/);
    assert.match(await (await get('/sdk/report.css', /^text\/css/)).text(), /@import url\("\.\/tokens\.css"\)/);

    const fonts = [...tokens.matchAll(/url\("([^"]+)"\)/g)].map(([, url]) => new URL(url, `${server.base}/sdk/tokens.css`).pathname);
    assert.ok(fonts.length >= 4);
    for (const font of fonts) {
        const bytes = Buffer.from(await (await get(font, /^font\/woff2/)).arrayBuffer());
        assert.equal(bytes.toString('latin1', 0, 4), 'wOF2', font);
    }

    const page = await fetch(`${server.base}/m/soul-tracker/table`);
    const policy = page.headers.get('content-security-policy');
    for (const directive of ['style-src', 'font-src']) assert.match(policy, new RegExp(`${directive}[^;]* ${server.base}/sdk/`), directive);
});
