// Auto-purge against the real app: settings, preview, what is deleted, and a clean shutdown.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { replayFile } from '@patrons-box/core';
import { mainScript, startServer } from '../../packages/cli/lib/inputs.mjs';

const DAY = 86_400_000;
const ago = (days) => Date.now() - days * DAY;
const fixture = fileURLToPath(new URL('../fixtures/soultest.dem', import.meta.url));
// Downloads in the app never get an answer, so no test reaches the network.
const OFFLINE = `--import=data:text/javascript,${encodeURIComponent('globalThis.fetch = () => new Promise(() => {});')}`;

/** The app on a scratch data folder. Matches and downloads can be aged with `startedAt` / mtime. */
async function boot(t, { settings, matches = [], replays = [], offline = false } = {}) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-purge-'));
    const data = path.join(root, 'data');
    const modules = path.join(root, 'modules');
    mkdirSync(modules, { recursive: true });
    mkdirSync(path.join(data, '_replays'), { recursive: true });
    if (settings) writeFileSync(path.join(data, 'settings.json'), JSON.stringify(settings));
    for (const { folder, days, meta = {} } of matches) {
        mkdirSync(path.join(data, folder, 'recording'), { recursive: true });
        writeFileSync(path.join(data, folder, 'meta.json'), JSON.stringify({
            id: folder, kind: 'demo', state: 'finished', startedAt: ago(days), ...meta,
        }));
    }
    for (const { id, days, contents } of replays) {
        writeFileSync(replayFile(data, id), contents ?? 'replay');
        utimesSync(replayFile(data, id), ago(days) / 1000, ago(days) / 1000);
    }
    const app = { root, data, server: null, messages: [] };
    t.after(async () => {
        app.socket?.close();
        await app.server?.stop();
        rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    });

    const options = process.env.NODE_OPTIONS;
    if (offline) process.env.NODE_OPTIONS = `${options ?? ''} ${OFFLINE}`.trim();
    try {
        app.server = await startServer({ data, modules, input: { args: [] } });
    } finally {
        if (options === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = options;
    }

    app.socket = new WebSocket(`${app.server.base.replace('http', 'ws')}/ws?role=control`);
    app.socket.addEventListener('message', ({ data: text }) => app.messages.push(JSON.parse(text)));
    await new Promise((resolve, reject) => { app.socket.addEventListener('open', resolve); app.socket.addEventListener('error', reject); });
    app.post = async (route, body = {}) => {
        const response = await fetch(`${app.server.base}/api/${route}`, { method: 'POST', body: JSON.stringify(body) });
        return { status: response.status, body: await response.json() };
    };
    app.get = (route) => app.server.get(route);
    app.preview = async (days) => {
        const response = await fetch(`${app.server.base}/api/matches/purge-preview?days=${encodeURIComponent(days)}`);
        return { status: response.status, body: await response.json() };
    };
    app.folders = async () => (await app.get('/api/matches')).matches.map(({ folder }) => folder).sort();
    app.until = async (check, message) => {
        for (let attempt = 0; attempt < 200; attempt++) {
            const result = await check();
            if (result) return result;
            await delay(50);
        }
        assert.fail(message);
    };
    app.purged = (since) => app.until(async () => {
        const state = await app.get('/api/state');
        if (!state.lastAutoPurge) return null;
        if (since != null && state.lastAutoPurge.at === since) return null;
        return state;
    }, 'auto-purge did not finish a pass');
    await app.until(() => app.messages.find(({ type }) => type === 'hello'), 'no hello');
    return app;
}

test('auto-purge is off by default and deletes nothing on startup', async (t) => {
    const app = await boot(t, {
        matches: [{ folder: '1_1', days: 100 }],
        replays: [{ id: 2, days: 100 }],
    });
    const hello = app.messages.find(({ type }) => type === 'hello')?.data;
    assert.deepEqual(hello.settings.autoPurge, { enabled: false, days: 7 });
    assert.equal(hello.lastAutoPurge, null);
    const state = await app.get('/api/state');
    assert.deepEqual(state.settings.autoPurge, { enabled: false, days: 7 });
    assert.equal(state.lastAutoPurge, null);
    await delay(300);
    assert.equal((await app.get('/api/state')).lastAutoPurge, null);
    assert.deepEqual(await app.folders(), ['1_1', '2-demo']);
    assert.ok(existsSync(path.join(app.data, '1_1')));
    assert.ok(existsSync(replayFile(app.data, 2)));
});

test('enabling with a custom days deletes older matches and downloads, and keeps newer ones', async (t) => {
    const app = await boot(t, {
        matches: [
            { folder: 'old_1', days: 10, meta: { updatedAt: Date.now() } },
            { folder: 'new_1', days: 2, meta: { updatedAt: 1 } },
            { folder: '3-demo', days: 10 },
        ],
        replays: [{ id: 3, days: 1 }, { id: 4, days: 10 }],
    });
    const preview = await app.preview(7);
    assert.equal(preview.status, 200);
    assert.deepEqual([...preview.body.folders].sort(), ['3-demo', '4-demo', 'old_1']);
    assert.deepEqual([preview.body.days, preview.body.count, preview.body.skippedCount], [7, 3, 0]);
    assert.deepEqual(await app.folders(), ['3-demo', '4-demo', 'new_1', 'old_1'], 'preview deletes nothing');

    const from = app.messages.length;
    assert.equal((await app.post('settings', { autoPurge: { enabled: true, days: 7 } })).status, 200);
    const state = await app.purged();
    assert.deepEqual(state.settings.autoPurge, { enabled: true, days: 7 });
    assert.deepEqual(await app.folders(), ['new_1']);
    assert.ok(!existsSync(path.join(app.data, 'old_1')));
    assert.ok(!existsSync(replayFile(app.data, 4)));
    assert.ok(existsSync(path.join(app.data, 'new_1')));
    assert.deepEqual([state.lastAutoPurge.deletedCount, state.lastAutoPurge.skippedCount, state.lastAutoPurge.errors], [3, 0, []]);
    assert.equal(new Date(state.lastAutoPurge.at).toISOString(), state.lastAutoPurge.at);
    const hello = app.messages.slice(from).find(({ type }) => type === 'hello')?.data;
    assert.deepEqual(hello.settings.autoPurge, { enabled: true, days: 7 });
    assert.deepEqual(app.messages.slice(from).find(({ type }) => type === 'auto-purge')?.data, state.lastAutoPurge);
});

test('bad days are refused on settings and on the preview', async (t) => {
    const app = await boot(t, { matches: [{ folder: '1_1', days: 100 }] });
    for (const days of [0, -1, 1.5, 'abc', 3651, null, true, {}, [7]]) {
        const response = await app.post('settings', { autoPurge: { enabled: true, days } });
        assert.equal(response.status, 400, String(days));
        assert.match(response.body.error, /autoPurge\.days|autoPurge must be/);
    }
    for (const enabled of ['true', 1, null]) {
        const response = await app.post('settings', { autoPurge: { enabled, days: 7 } });
        assert.equal(response.status, 400, String(enabled));
        assert.match(response.body.error, /autoPurge\.enabled/);
    }
    assert.equal((await app.post('settings', { autoPurge: true })).status, 400);
    for (const days of ['', '0', '-1', '1.5', 'abc', '3651', 'NaN', '1e2', '0x10', ' 7']) {
        const response = await app.preview(days);
        assert.equal(response.status, 400, days);
        assert.match(response.body.error, /days must be/);
    }
    assert.equal((await fetch(`${app.server.base}/api/matches/purge-preview`)).status, 400);
    assert.deepEqual((await app.get('/api/state')).settings.autoPurge, { enabled: false, days: 7 });
    assert.deepEqual(await app.folders(), ['1_1']);
});

test('active, pinned, downloading and queued matches are skipped even when old', async (t) => {
    const app = await boot(t, {
        offline: true,
        matches: [
            { folder: 'pinned_1', days: 100 },
            { folder: 'free_1', days: 100 },
            // Folder already there so the hung download / active match stay listed as old.
            { folder: '802-demo', days: 100 },
            { folder: '901-demo', days: 100 },
        ],
        replays: [{ id: 901, days: 100, contents: readFileSync(fixture) }],
    });
    // Point the stored match at the downloaded replay so Studio can open it.
    writeFileSync(path.join(app.data, '901-demo', 'recording', 'replay.json'), JSON.stringify({
        file: path.join('..', '..', '_replays', '901.dem.compressed'),
    }));
    assert.equal((await app.post('open-match', { match: '901-demo' })).status, 200);
    await app.until(async () => (await app.get('/api/state')).session?.id === '901', 'active match did not open');
    assert.equal((await app.post('overlay', { match: 'pinned_1' })).status, 200);
    await app.post('matches/import-batch', { matches: ['802', '803'] });
    await app.until(async () => {
        const queue = (await app.get('/api/matches/import-queue')).queue;
        return queue.some((job) => job.matchId === '802' && job.status === 'downloading')
            && queue.some((job) => job.matchId === '803' && job.status === 'queued');
    }, 'import queue did not start');

    const preview = await app.preview(7);
    assert.equal(preview.status, 200);
    assert.deepEqual(preview.body.folders, ['free_1']);
    assert.ok(preview.body.skippedCount >= 3, JSON.stringify(preview.body));

    const from = app.messages.length;
    assert.equal((await app.post('settings', { autoPurge: { enabled: true, days: 7 } })).status, 200);
    await app.purged();
    const folders = await app.folders();
    assert.ok(folders.includes('pinned_1'), 'pinned match stayed');
    assert.ok(folders.includes('901-demo'), 'active match stayed');
    assert.ok(folders.includes('802-demo'), 'downloading match stayed');
    assert.ok(!folders.includes('free_1'), 'free old match was purged');
    assert.ok(app.messages.slice(from).some(({ type }) => type === 'auto-purge'));
});

test('matches with missing or unparseable startedAt are skipped', async (t) => {
    const app = await boot(t, {
        settings: { autoPurge: { enabled: true, days: 1 } },
        matches: [
            { folder: 'bad_1', days: 0, meta: { startedAt: 'yesterday' } },
            { folder: 'bad_2', days: 0, meta: { startedAt: null } },
            { folder: 'bad_3', days: 0, meta: { startedAt: 'match 5' } },
            { folder: 'ok_1', days: 100 },
        ],
    });
    const state = await app.purged();
    assert.ok(state.lastAutoPurge.skippedCount >= 3);
    const folders = await app.folders();
    assert.ok(folders.includes('bad_1'));
    assert.ok(folders.includes('bad_2'));
    assert.ok(folders.includes('bad_3'));
    assert.ok(!folders.includes('ok_1'));
});

test('lowering days while enabled triggers a pass; raising days does not', async (t) => {
    const app = await boot(t, {
        settings: { autoPurge: { enabled: true, days: 30 } },
        matches: [{ folder: 'mid_1', days: 10 }],
    });
    const first = await app.purged();
    assert.deepEqual(await app.folders(), ['mid_1']);
    assert.equal(first.lastAutoPurge.deletedCount, 0);

    assert.equal((await app.post('settings', { autoPurge: { days: 60 } })).status, 200);
    await delay(200);
    assert.equal((await app.get('/api/state')).lastAutoPurge.at, first.lastAutoPurge.at);
    assert.deepEqual(await app.folders(), ['mid_1']);

    assert.equal((await app.post('settings', { autoPurge: { days: 7 } })).status, 200);
    await app.purged(first.lastAutoPurge.at);
    assert.deepEqual(await app.folders(), []);
});

test('the hourly timer is cleared on shutdown so the process can exit', async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-purge-exit-'));
    const data = path.join(root, 'data');
    const modules = path.join(root, 'modules');
    mkdirSync(modules, { recursive: true });
    mkdirSync(data, { recursive: true });
    writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ autoPurge: { enabled: true, days: 7 } }));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const child = spawn(process.execPath, [mainScript, '--port', '0', '--data', data, '--no-log'], {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, PATRONS_BOX_MODULES_DIR: modules },
    });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    const started = Date.now();
    let base;
    while (!base) {
        if (child.exitCode !== null) assert.fail(`server exited early:\n${output}`);
        if (Date.now() - started > 30_000) { child.kill(); assert.fail(`server did not start:\n${output}`); }
        const match = /control: +(http:\/\/127\.0\.0\.1:\d+)\/control/.exec(output);
        if (match) {
            try { if (await fetch(`${match[1]}/api/state`)) base = match[1]; } catch { /* not ready */ }
        }
        if (!base) await delay(50);
    }
    child.kill('SIGTERM');
    const [code] = await Promise.race([
        once(child, 'exit'),
        delay(5_000).then(() => { child.kill('SIGKILL'); return ['timeout']; }),
    ]);
    assert.notEqual(code, 'timeout', 'process stayed alive after SIGTERM (timer not unref/cleared?)');
});
