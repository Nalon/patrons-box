import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { startServer } from '../../packages/cli/lib/inputs.mjs';

test('servers started together each get their own port, and a taken port is an error', async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-ports-'));
    const servers = [];
    t.after(async () => { await Promise.all(servers.map((server) => server.stop())); rmSync(root, { recursive: true, force: true }); });
    const start = async (name, port) => {
        const server = await startServer({ port, data: path.join(root, name), modules: path.join(root, 'modules'), input: { args: [] } });
        servers.push(server);
        return server;
    };

    await Promise.all(['a', 'b', 'c'].map((name) => start(name)));
    assert.equal(new Set(servers.map(({ base }) => base)).size, 3);
    for (const { base } of servers) assert.doesNotMatch(base, /:0$/);

    // The server that has the port answers there, and must not pass for the one that failed to start.
    await assert.rejects(start('d', Number(new URL(servers[0].base).port)), /EADDRINUSE/);
});
