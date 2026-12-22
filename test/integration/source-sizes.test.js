import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createModule } from '@patrons-box/server/authoring';
import { freePort, startServer } from '../../packages/cli/lib/inputs.mjs';

async function prepare(t) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-source-sizes-'));
    const data = path.join(root, 'data');
    const modules = path.join(root, 'modules');
    mkdirSync(data, { recursive: true });
    mkdirSync(modules, { recursive: true });
    cpSync(fileURLToPath(new URL('../../modules/soul-tracker', import.meta.url)), path.join(modules, 'soul-tracker'), { recursive: true });
    createModule({ author: 'test-author', github: 'https://github.com/test-author/modules', id: 'score-board', root: modules });
    writeFileSync(path.join(root, 'modules.lock.json'), JSON.stringify({
        version: 1,
        modules: { 'score-board': { enabled: true }, 'soul-tracker': { enabled: true } },
    }));
    const server = await startServer({ port: await freePort(), data, modules, input: { args: [] } });
    t.after(async () => {
        await server.stop();
        rmSync(root, { recursive: true, force: true });
    });
    return server;
}

function assertScoreBoardSize(sizes) {
    assert.deepEqual(sizes['/m/score-board/main'], { width: 480, height: 520 });
}

function assertSoulTableSize(sizes) {
    assert.deepEqual(sizes['/m/soul-tracker/table'], { width: 780, height: 726 });
}

test('GET /api/state includes sourceSizes from module manifests', async (t) => {
    const server = await prepare(t);
    const state = await server.get('/api/state');
    assert.equal(typeof state.sourceSizes, 'object');
    assertScoreBoardSize(state.sourceSizes);
    assertSoulTableSize(state.sourceSizes);
    // Declared sizes only — routes always have positive finite dimensions (schema-required size).
    for (const [route, size] of Object.entries(state.sourceSizes)) {
        assert.match(route, /^\/m\/[a-z0-9-]+\/[a-z0-9-]+$/);
        assert.ok(Number.isFinite(size.width) && size.width > 0, route);
        assert.ok(Number.isFinite(size.height) && size.height > 0, route);
    }
});

async function readHello(base, role) {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(`${base.replace('http', 'ws')}/ws?role=${role}`);
        const timer = setTimeout(() => {
            ws.close();
            reject(new Error(`timed out waiting for hello (${role})`));
        }, 5000);
        ws.addEventListener('message', (event) => {
            try {
                const msg = JSON.parse(event.data);
                if (msg.type !== 'hello') return;
                clearTimeout(timer);
                ws.close();
                resolve(msg.data);
            } catch (error) {
                clearTimeout(timer);
                reject(error);
            }
        });
        ws.addEventListener('error', (error) => {
            clearTimeout(timer);
            reject(error);
        });
    });
}

test('WS hello includes sourceSizes for overlay and control roles', async (t) => {
    const server = await prepare(t);
    for (const role of ['overlay', 'control']) {
        const hello = await readHello(server.base, role);
        assert.equal(typeof hello.sourceSizes, 'object', role);
        assertScoreBoardSize(hello.sourceSizes);
        assertSoulTableSize(hello.sourceSizes);
        if (role === 'control') assert.ok(hello.history);
        if (role === 'overlay') assert.equal(hello.history, undefined);
    }
});
