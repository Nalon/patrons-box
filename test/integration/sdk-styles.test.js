import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createModule } from '@patrons-box/server/authoring';
import { checkModule } from '@patrons-box/server/check';
import { freePort, startServer } from '../../packages/cli/lib/inputs.mjs';

const bundled = fileURLToPath(new URL('../../modules/', import.meta.url));

/** Every page a module declares, as [kind, file]. */
function pagesOf(dir) {
    const manifest = JSON.parse(readFileSync(path.join(dir, 'module.json'), 'utf8'));
    const reports = [manifest.inspection ?? []].flat();
    return [
        ...manifest.sources.map(({ page }) => ['source', page]),
        ...reports.map(({ page }) => ['report', page]),
        ...(manifest.control ? [['control', manifest.control.page ?? manifest.control]] : []),
    ].map(([kind, page]) => [kind, path.join(dir, page)]);
}

async function assertSharedStyles(dir) {
    const { errors, warnings } = await checkModule(dir);
    assert.deepEqual(errors, [], dir);
    assert.deepEqual(warnings, [], dir);
    const pages = pagesOf(dir);
    assert.ok(pages.length, dir);
    for (const [kind, file] of pages) {
        const html = readFileSync(file, 'utf8');
        const sheets = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(([, href]) => href);
        // First, so the module's own rules win. A source must not load report.css: it paints a page background.
        assert.equal(sheets[0], kind === 'source' ? '/sdk/tokens.css' : '/sdk/report.css', file);
        if (kind === 'source') assert.ok(!sheets.includes('/sdk/report.css'), file);
        // Reports and control pages follow the app's theme.
        if (kind !== 'source') assert.match(readFileSync(file.replace(/\.html$/, '.js'), 'utf8'), /dataset\.theme/, file);
    }
}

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
    assert.match(await page.text(), /href="\/sdk\/tokens\.css"/);
});

test('the bundled modules use the shared styles', async () => {
    for (const id of ['soul-tracker', 'parry-tracker', 'dynamic-map']) await assertSharedStyles(path.join(bundled, id));
});

test('new modules use the shared styles', async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-sdk-templates-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    for (const kind of ['sources', 'logic', 'analytics']) {
        const { dir } = createModule({ author: 'test-author', github: 'https://github.com/test-author/modules', id: `styled-${kind}`, kind, root });
        await assertSharedStyles(dir);
    }
});
