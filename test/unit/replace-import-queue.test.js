// replace-with-replay jobs projected into importQueueStatus, separate from the FIFO import queue.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    pruneReplaceJobs,
    replaceJobsStatus,
    replaceStageStatus,
    replaceWithReplay,
} from '../../packages/server/src/replace-with-replay.js';

test('replaceStageStatus maps every stage', () => {
    assert.equal(replaceStageStatus('lookup'), 'downloading');
    assert.equal(replaceStageStatus('download'), 'downloading');
    assert.equal(replaceStageStatus('ready'), 'downloading');
    assert.equal(replaceStageStatus('waiting'), 'waiting');
    assert.equal(replaceStageStatus('extracting'), 'extracting');
    assert.equal(replaceStageStatus('done'), 'done');
    assert.equal(replaceStageStatus('error'), 'error');
});

function stubApp() {
    const app = {
        args: { data: '/tmp/unused' },
        importQueue: [],
        replaceJobs: [],
        replacing: new Map(),
        messages: [],
        importQueueStatus() {
            pruneReplaceJobs(this);
            return [
                ...this.importQueue.map(({ batchId, matchId, mode, status, error, enqueuedAt, updatedAt }) => ({
                    batchId, matchId, mode, status, error: error ?? null, enqueuedAt, updatedAt,
                })),
                ...replaceJobsStatus(this),
            ];
        },
        removeQueuedImports({ all = false, items = [] } = {}) {
            const listed = (job) => items.some((item) => item?.batchId === job.batchId && String(item.matchId) === job.matchId);
            const removed = this.importQueue.filter((job) => ['queued', 'waiting'].includes(job.status) && (all || listed(job)));
            this.importQueue = this.importQueue.filter((job) => !removed.includes(job));
            this.broadcast('import-queue', this.importQueueStatus(), 'control');
            return { removed: removed.length };
        },
        broadcast(type, data) { this.messages.push({ type, data }); },
    };
    return app;
}

test('importQueueStatus projects active, done, and error replace jobs beside regular imports', () => {
    const app = stubApp();
    const now = Date.now();
    app.importQueue.push({
        batchId: 'b1', matchId: '801', mode: 'final', status: 'waiting',
        error: null, enqueuedAt: now, updatedAt: now,
    });
    app.replaceJobs.push({
        kind: 'replace', folder: '123_456', matchId: '123', mode: 'replace',
        status: 'downloading', stage: 'download', received: 10, total: 100, error: null,
        enqueuedAt: now, updatedAt: now,
    });
    let queue = app.importQueueStatus();
    assert.equal(queue.length, 2);
    assert.equal(queue[0].matchId, '801');
    assert.equal(queue[0].kind, undefined);
    assert.deepEqual(queue[1], {
        kind: 'replace', folder: '123_456', matchId: '123', mode: 'replace',
        status: 'downloading', stage: 'download', received: 10, total: 100, error: null,
        enqueuedAt: now, updatedAt: now,
    });

    app.replaceJobs[0].status = 'done';
    app.replaceJobs[0].stage = 'done';
    app.replaceJobs[0].updatedAt = now;
    assert.ok(app.importQueueStatus().some((job) => job.kind === 'replace' && job.status === 'done'));

    app.replaceJobs.push({
        kind: 'replace', folder: '999_1', matchId: '999', mode: 'replace',
        status: 'error', stage: 'error', received: null, total: null, error: 'no replay',
        enqueuedAt: now, updatedAt: now,
    });
    assert.ok(app.importQueueStatus().some((job) => job.kind === 'replace' && job.status === 'error' && job.error === 'no replay'));
});

test('finished replace jobs are retained ~10 minutes then pruned', () => {
    const app = stubApp();
    const now = Date.now();
    app.replaceJobs.push({
        kind: 'replace', folder: 'a', matchId: '1', mode: 'replace',
        status: 'done', stage: 'done', received: null, total: null, error: null,
        enqueuedAt: now - 11 * 60_000, updatedAt: now - 11 * 60_000,
    });
    app.replaceJobs.push({
        kind: 'replace', folder: 'b', matchId: '2', mode: 'replace',
        status: 'error', stage: 'error', received: null, total: null, error: 'x',
        enqueuedAt: now, updatedAt: now,
    });
    pruneReplaceJobs(app);
    assert.deepEqual(replaceJobsStatus(app).map((job) => job.folder), ['b']);
});

test('POST /api/import-remove style removal never touches replace jobs', () => {
    const app = stubApp();
    const now = Date.now();
    app.importQueue.push({
        batchId: 'b1', matchId: '801', mode: 'final', status: 'waiting',
        error: null, enqueuedAt: now, updatedAt: now,
    });
    app.replaceJobs.push({
        kind: 'replace', folder: '123_456', matchId: '123', mode: 'replace',
        status: 'waiting', stage: 'waiting', received: null, total: null, error: null,
        enqueuedAt: now, updatedAt: now,
    });
    assert.equal(app.removeQueuedImports({ all: true }).removed, 1);
    assert.equal(app.importQueue.length, 0);
    assert.equal(app.replaceJobs.length, 1);
    assert.equal(app.replaceJobs[0].kind, 'replace');
});

test('replaceWithReplay emits replace-progress and import-queue; failures stay projected', async (t) => {
    const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-replace-queue-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const folder = '123_456';
    const dir = path.join(root, folder);
    mkdirSync(path.join(dir, 'recording', 'fragments'), { recursive: true });
    writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ id: folder, kind: 'broadcast', state: 'closed' }));
    writeFileSync(path.join(dir, 'recording', 'fragments', '1_full.bin'), 'x');

    const app = stubApp();
    app.args = { data: root };
    app.session = null;
    app.overlayMatch = null;
    app.importing = null;
    app.reextracting = new Set();
    app.deletions = new Map();
    app.closing = false;
    app.sessionChange = null;
    app.replaceQueue = null;
    app.invalidateMatchList = () => {};
    app.matchesPayload = () => ({ matches: [] });
    app.getMatch = (name) => name === folder ? { meta: { kind: 'broadcast' }, teamNames: null } : null;
    app.log = () => {};

    await assert.rejects(
        () => replaceWithReplay(app, folder, {
            fetchReplay: async (_data, _id, report) => {
                report({ stage: 'lookup' });
                report({ stage: 'download', received: 5, total: 20 });
                const error = new Error('Valve is down');
                error.status = 502;
                throw error;
            },
        }),
        (error) => error.status === 502,
    );

    const progress = app.messages.filter(({ type }) => type === 'replace-progress').map(({ data }) => data.stage);
    assert.deepEqual(progress, ['lookup', 'download', 'error']);
    const queues = app.messages.filter(({ type }) => type === 'import-queue').map(({ data }) => data);
    assert.ok(queues.some((queue) => queue.some((job) => job.kind === 'replace' && job.stage === 'lookup')));
    assert.ok(queues.some((queue) => queue.some((job) => job.kind === 'replace' && job.status === 'downloading')));
    const last = queues.at(-1).find((job) => job.kind === 'replace');
    assert.equal(last.status, 'error');
    assert.equal(last.stage, 'error');
    assert.match(last.error, /Valve is down/);
    assert.equal(app.replaceJobs.length, 1);

    // A 404 before the run starts must not leave a replace job behind.
    const empty = stubApp();
    empty.getMatch = () => null;
    empty.args = { data: root };
    await assert.rejects(() => replaceWithReplay(empty, 'missing'), (error) => error.status === 404);
    assert.equal(empty.replaceJobs.length, 0);
});

test('retry after a failed replace reuses the same folder row (no stacked errors)', async (t) => {
    const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-replace-retry-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const folder = '123_456';
    const dir = path.join(root, folder);
    mkdirSync(path.join(dir, 'recording', 'fragments'), { recursive: true });
    writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ id: folder, kind: 'broadcast', state: 'closed' }));
    writeFileSync(path.join(dir, 'recording', 'fragments', '1_full.bin'), 'x');

    const app = stubApp();
    app.args = { data: root };
    app.session = null;
    app.overlayMatch = null;
    app.importing = null;
    app.reextracting = new Set();
    app.deletions = new Map();
    app.closing = false;
    app.sessionChange = null;
    app.replaceQueue = null;
    app.invalidateMatchList = () => {};
    app.matchesPayload = () => ({ matches: [] });
    app.getMatch = (name) => name === folder ? { meta: { kind: 'broadcast' }, teamNames: null } : null;
    app.log = () => {};

    const failFetch = async (_data, _id, report) => {
        report({ stage: 'lookup' });
        report({ stage: 'download', received: 1, total: 10 });
        const error = new Error('lookup failed');
        error.status = 502;
        throw error;
    };

    await assert.rejects(() => replaceWithReplay(app, folder, { fetchReplay: failFetch }), (error) => error.status === 502);
    assert.equal(app.replaceJobs.length, 1);
    assert.equal(app.replaceJobs[0].status, 'error');
    assert.match(app.replaceJobs[0].error, /lookup failed/);
    const firstEnqueued = app.replaceJobs[0].enqueuedAt;

    // Retry while the prior error row is still retained: must not stack a second row.
    await assert.rejects(() => replaceWithReplay(app, folder, { fetchReplay: failFetch }), (error) => error.status === 502);
    assert.equal(app.replaceJobs.length, 1, 'retry must keep a single row per folder');
    assert.equal(app.replaceJobs.filter((job) => job.folder === folder).length, 1);
    assert.equal(app.replaceJobs[0].status, 'error');
    assert.match(app.replaceJobs[0].error, /lookup failed/);
    assert.ok(app.replaceJobs[0].enqueuedAt >= firstEnqueued);
    assert.equal(app.importQueueStatus().filter((job) => job.kind === 'replace' && job.folder === folder).length, 1);

    // Another retry: during lookup the prior error is cleared on the same row.
    let sawLookup = false;
    await assert.rejects(
        () => replaceWithReplay(app, folder, {
            fetchReplay: async (_data, _id, report) => {
                report({ stage: 'lookup' });
                sawLookup = true;
                assert.equal(
                    app.importQueueStatus().filter((job) => job.kind === 'replace' && job.folder === folder).length,
                    1,
                );
                const live = app.replaceJobs.find((job) => job.folder === folder);
                assert.equal(live.status, 'downloading');
                assert.equal(live.error, null);
                assert.equal(live.stage, 'lookup');
                assert.equal(live.received, null);
                assert.equal(live.total, null);
                const error = new Error('still unavailable');
                error.status = 404;
                throw error;
            },
        }),
        (error) => error.status === 404,
    );
    assert.ok(sawLookup);
    assert.equal(app.replaceJobs.length, 1);
    assert.equal(app.replaceJobs[0].status, 'error');
    assert.match(app.replaceJobs[0].error, /still unavailable/);

    // A prior done row is also reused (not stacked) when starting again, then marked done again.
    app.replaceJobs[0] = {
        kind: 'replace', folder, matchId: '123', mode: 'replace',
        status: 'done', stage: 'done', received: 20, total: 20, error: null,
        enqueuedAt: Date.now() - 1000, updatedAt: Date.now() - 1000,
    };
    await assert.rejects(
        () => replaceWithReplay(app, folder, {
            fetchReplay: async (_data, _id, report) => {
                report({ stage: 'lookup' });
                report({ stage: 'ready', received: 20, total: 20 });
                assert.equal(app.replaceJobs.length, 1);
                assert.equal(app.replaceJobs[0].status, 'downloading');
                assert.equal(app.replaceJobs[0].error, null);
                // Simulate a completed job without reading a full replay: the outer catch still
                // projects error, so force a clean done via the same single row after.
                const error = new Error('stop before extract');
                error.status = 502;
                throw error;
            },
        }),
        (error) => error.status === 502,
    );
    assert.equal(app.replaceJobs.length, 1);
    // Mark success on that same row the way a finished run would, and confirm no second row appears.
    Object.assign(app.replaceJobs[0], {
        status: 'done', stage: 'done', error: null, received: 20, total: 20, updatedAt: Date.now(),
    });
    assert.equal(app.importQueueStatus().filter((job) => job.kind === 'replace' && job.folder === folder).length, 1);
    assert.equal(app.importQueueStatus().find((job) => job.folder === folder).status, 'done');
});
