// A recorded broadcast replaced in place with Valve's replay of the same match.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findRecording, readExtractIndex, replayFile } from '@patrons-box/core';
import { FINAL_SPEED, Session } from '@patrons-box/server/session';
import { startServer, waitFinished } from '../../packages/cli/lib/inputs.mjs';
import { SUMMARY_CACHE_FILE } from '../../packages/server/src/modules/cache.js';
import { replaceWithReplay } from '../../packages/server/src/replace-with-replay.js';
import { writeBroadcastArchive } from '../fixtures/broadcast-archive.mjs';
import { slowModules } from '../fixtures/slow-modules.mjs';

const fixture = fileURLToPath(new URL('../fixtures/soultest.dem', import.meta.url));
const stub = pathToFileURL(fileURLToPath(new URL('../fixtures/stub-replay-fetch.mjs', import.meta.url))).href;
const bundled = fileURLToPath(new URL('../../modules', import.meta.url));
const FOLDER = '123_456';
const TEAMS = { 2: 'Blue Team', 3: 'Orange Team' };
const NOTES = { tags: ['scrim'], series: 'Week 3', opponent: 'Team X', notes: 'joined late' };
const readJson = (...file) => JSON.parse(readFileSync(path.join(...file), 'utf8'));

let templates;
let partial; // a broadcast of which only the first part was recorded, as the app leaves it when the match is closed

before(async () => {
    templates = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-replace-template-'));
    partial = path.join(templates, FOLDER);
    const { last } = writeBroadcastArchive(fixture, partial);
    const fragments = path.join(partial, 'recording', 'fragments');
    for (const name of readdirSync(fragments)) if (parseInt(name, 10) > last / 2) rmSync(path.join(fragments, name));
    const session = new Session({ kind: 'archive', input: partial, dataDir: templates, outputDir: partial, speed: FINAL_SPEED, teamNames: TEAMS });
    await session.run();
    await session.stop();
    writeFileSync(path.join(partial, 'meta.json'), JSON.stringify({
        ...readJson(partial, 'meta.json'), id: FOLDER, kind: 'broadcast', url: `http://127.0.0.1:9/tv/${FOLDER}`, state: 'closed', startedAt: 1000, endedAt: 2000, ...NOTES,
    }));
});
after(() => rmSync(templates, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

async function prepare(t, { modules = bundled, cached = true, setup = () => {} } = {}) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-replace-'));
    const data = path.join(root, 'data');
    const dir = path.join(data, FOLDER);
    cpSync(partial, dir, { recursive: true });
    mkdirSync(path.join(data, '_replays'));
    if (cached) cpSync(fixture, replayFile(data, 123));
    const app = { data, dir, server: null, messages: [] };
    app.answers = (answers) => writeFileSync(path.join(root, 'answers.json'), JSON.stringify(answers));
    app.answers({ lookup: { status: 500 }, replay: { status: 500 } });
    setup(app);

    const env = { NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import ${stub}`.trim(), STUB_REPLAY_FETCH: path.join(root, 'answers.json') };
    const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
    Object.assign(process.env, env);
    try {
        app.server = await startServer({ data, modules, input: { args: [] } });
    } finally {
        for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    const socket = new WebSocket(`${app.server.base.replace('http', 'ws')}/ws?role=control`);
    socket.addEventListener('message', ({ data: text }) => app.messages.push(JSON.parse(text)));
    await new Promise((resolve, reject) => { socket.addEventListener('open', resolve); socket.addEventListener('error', reject); });
    t.after(async () => {
        socket.close();
        await app.server.stop();
        rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    });

    app.request = async (route, body = {}, headers = {}) => {
        const response = await fetch(`${app.server.base}/api/${route}`, { method: 'POST', body: JSON.stringify(body), headers });
        return { status: response.status, body: await response.json() };
    };
    app.post = async (route, body, status = 200) => {
        const reply = await app.request(route, body);
        assert.equal(reply.status, status, JSON.stringify(reply.body));
        return reply.body;
    };
    app.replace = (folder = FOLDER) => app.request(`matches/${folder}/replace-with-replay`);
    app.until = async (check, message) => {
        for (let attempt = 0; attempt < 600; attempt++) {
            const result = await check();
            if (result) return result;
            await delay(20);
        }
        assert.fail(message);
    };
    app.progress = () => app.messages.filter(({ type }) => type === 'replace-progress').map((message) => message.data);
    app.reading = () => app.until(() => stages(data).some((name) => existsSync(path.join(data, name, 'meta.json'))), 'the replay was not being read');
    return app;
}

const stages = (data) => readdirSync(data).filter((name) => name.startsWith('_replace-'));

/** Every file under a folder with a hash of its contents, without the summary the app caches when it reads a match. */
const contents = (dir) => Object.fromEntries(readdirSync(dir, { recursive: true }).sort()
    .filter((file) => statSync(path.join(dir, file)).isFile() && file !== SUMMARY_CACHE_FILE)
    .map((file) => [file, createHash('sha256').update(readFileSync(path.join(dir, file))).digest('hex')]));

/** Refused or failed, with nothing changed and nothing left behind. */
async function assertRefused(app, saved, { status, body }, expected, message) {
    assert.equal(status, expected, JSON.stringify(body));
    assert.deepEqual(Object.keys(body), ['error']);
    assert.match(body.error, message);
    assert.deepEqual(contents(app.dir), saved, 'the recorded broadcast is untouched');
    assert.deepEqual(stages(app.data), []);
}

test('a partial broadcast becomes the full replay in the same folder', async (t) => {
    const app = await prepare(t, {
        setup: ({ data, dir }) => {
            for (const folder of [dir, path.join(dir, 'modules', 'soul-tracker')]) writeFileSync(path.join(folder, 'manual.jsonl'), '{"type":"manual"}\n');
            writeFileSync(path.join(dir, 'casters.txt'), 'kept');
            mkdirSync(path.join(data, '123-demo', 'extract'), { recursive: true });
            writeFileSync(path.join(data, '123-demo', 'meta.json'), JSON.stringify({ id: '123', kind: 'demo', state: 'finished', startedAt: 5, notes: 'mine' }));
            writeFileSync(path.join(data, '123-demo', 'extract', 'index.json'), '{}');
        },
    });
    const partialKills = readExtractIndex(app.dir).items.kills.records;
    const sibling = contents(path.join(app.data, '123-demo'));
    const tallies = async () => {
        const response = await fetch(`${app.server.base}/api/modules/soul-tracker/export/tallies?match=${FOLDER}`);
        assert.equal(response.status, 200);
        return response.text();
    };
    const partialTallies = await tallies();

    const { status, body } = await app.replace();
    assert.equal(status, 200, JSON.stringify(body));
    const { replacedAt, matchClock, players, ...rest } = body;
    assert.deepEqual(rest, { ok: true, folder: FOLDER, matchId: '123', kind: 'demo', replacedFrom: 'broadcast', archivedManualCorrections: true });
    assert.ok(!Number.isNaN(Date.parse(replacedAt)) && matchClock > 0 && players > 0);

    const meta = readJson(app.dir, 'meta.json');
    assert.deepEqual([meta.id, meta.matchId, meta.kind, meta.state, meta.url], ['123', '123', 'demo', 'finished', null]);
    assert.deepEqual([meta.replacedFrom, meta.replacedAt, meta.matchClock, meta.players], ['broadcast', replacedAt, matchClock, players]);
    assert.deepEqual([meta.startedAt, meta.endedAt, meta.teamNames], [1000, 2000, TEAMS]);
    for (const [key, value] of Object.entries(NOTES)) assert.deepEqual(meta[key], value, key);
    assert.ok(meta.clockAnchors.length && meta.matchClock > readJson(partial, 'meta.json').matchClock);

    assert.equal(existsSync(path.join(app.dir, 'recording', 'fragments')), false);
    assert.equal(path.resolve(app.dir, 'recording', readJson(app.dir, 'recording', 'replay.json').file), replayFile(app.data, 123));
    assert.deepEqual(findRecording(app.dir, app.data), { kind: 'demo', input: replayFile(app.data, 123) });
    const index = readExtractIndex(app.dir);
    assert.deepEqual([index.status, index.input], ['complete', 'replay']);
    assert.ok(index.items.kills.records > partialKills, `${index.items.kills.records} kills, ${partialKills} before`);
    assert.ok(readFileSync(path.join(app.dir, 'events.jsonl'), 'utf8').includes('"type":"kill"'));
    assert.ok(readJson(app.dir, 'modules', 'soul-tracker', 'state.json').players.length);

    for (const folder of [app.dir, path.join(app.dir, 'modules', 'soul-tracker')]) {
        assert.equal(existsSync(path.join(folder, 'manual.jsonl')), false);
        assert.equal(readFileSync(path.join(folder, 'manual.before-replace.jsonl'), 'utf8'), '{"type":"manual"}\n');
    }
    assert.equal(readFileSync(path.join(app.dir, 'casters.txt'), 'utf8'), 'kept');
    assert.deepEqual(contents(path.join(app.data, '123-demo')), sibling, 'an imported copy of the same match is untouched');

    // What the control pages hear.
    await app.until(() => app.progress().at(-1)?.stage === 'done', 'no done message');
    assert.deepEqual(app.progress().map(({ stage }) => stage), ['ready', 'extracting', 'done']);
    assert.deepEqual(app.progress().at(-1), { folder: FOLDER, matchId: '123', stage: 'done' });
    const listed = app.messages.findLast(({ type }) => type === 'matches').data.matches.find((row) => row.folder === FOLDER);
    assert.deepEqual([listed.kind, listed.recording, listed.state, listed.replacedFrom], ['demo', 'demo', 'finished', 'broadcast']);

    // Reports, re-extraction and exports use the replay.
    const { matches } = await app.server.get('/api/matches?tags=scrim');
    assert.deepEqual(matches.map((row) => row.folder), [FOLDER]);
    const report = await fetch(`${app.server.base}/m/soul-tracker/inspect?match=${FOLDER}`);
    assert.equal(report.status, 200);
    assert.notEqual(await tallies(), partialTallies, 'nothing answers from before');
    assert.equal((await app.post(`matches/${FOLDER}/reextract`)).index.input, 'replay');
    await app.until(() => stages(app.data).length === 0, 'the old folder was not deleted');
    assert.equal((await app.replace()).status, 400, 'it is a replay now');
});

test('a replaced match without an imported copy is listed once and opens in its own folder', async (t) => {
    const app = await prepare(t);
    const { status, body } = await app.replace();
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.archivedManualCorrections, false);
    const folders = async () => (await app.server.get('/api/matches')).matches.map((row) => row.folder);
    assert.deepEqual(await folders(), [FOLDER]);

    await app.post('open-match', { match: FOLDER, mode: 'final' });
    assert.equal((await waitFinished(app.server, 20_000)).dir, app.dir);
    await app.post('clear-match');
    assert.deepEqual(await folders(), [FOLDER]);
    const meta = readJson(app.dir, 'meta.json');
    assert.deepEqual([meta.startedAt, meta.replacedFrom, meta.notes], [1000, 'broadcast', NOTES.notes]);
});

test('a replay that cannot be fetched or read leaves the broadcast as it was, with a status that says why', async (t) => {
    const app = await prepare(t, { cached: false });
    const saved = contents(app.dir);
    const found = { json: { cluster_id: 1, replay_salt: 2 } };
    const failures = [
        [429, /rate limiting/, { lookup: { status: 429 } }],
        [404, /no replay found/, { lookup: { status: 404 } }],
        [404, /not its replay address/, { lookup: { json: {} } }],
        [502, /could not reach the Deadlock API.*socket hang up/, { lookup: { network: 'socket hang up' } }],
        [502, /HTTP 503/, { lookup: { status: 503 } }],
        [404, /expire/, { lookup: found, replay: { status: 404 } }],
        [502, /Valve's replay server/, { lookup: found, replay: { network: 'connect timeout' } }],
        [500, /./, { lookup: found, replay: { json: 'not a replay' } }],
    ];
    for (const [status, message, answers] of failures) {
        app.answers(answers);
        const reply = await app.replace();
        await assertRefused(app, saved, reply, status, message);
        await app.until(() => app.progress().at(-1)?.stage === 'error', 'no error message');
        assert.deepEqual(app.progress().at(-1), { folder: FOLDER, matchId: '123', stage: 'error', status, error: reply.body.error });
        app.messages.length = 0;
    }

    rmSync(replayFile(app.data, 123));
    app.answers({ lookup: found, replay: { file: fixture } });
    assert.equal((await app.replace()).status, 200, 'trying again works');
    assert.deepEqual(app.progress()[0], { folder: FOLDER, matchId: '123', stage: 'lookup' });
});

test('only a stored broadcast with a match ID can be replaced', async (t) => {
    const app = await prepare(t, {
        setup: ({ data }) => {
            for (const [folder, kind] of [['55-demo', 'demo'], ['scrim-night', 'broadcast']]) {
                mkdirSync(path.join(data, folder));
                writeFileSync(path.join(data, folder, 'meta.json'), JSON.stringify({ id: folder, kind, state: 'finished' }));
            }
        },
    });
    const refused = async (folder, status, message) => {
        const reply = await app.replace(folder);
        assert.equal(reply.status, status, folder);
        assert.match(reply.body.error, message);
    };
    await refused('55-demo', 400, /Only a recorded broadcast/);
    await refused('scrim-night', 400, /no match ID/);
    await refused('..%2F123_456', 400, /invalid match id/);
    await refused('_replays', 400, /invalid match id/);
    await refused('999_1', 404, /unknown match/);
    await refused('123-demo', 404, /unknown match/); // downloaded only: there is no folder
    const foreign = await app.request(`matches/${FOLDER}/replace-with-replay`, {}, { origin: 'http://elsewhere.example' });
    assert.equal(foreign.status, 403);
});

test('a match in use is not replaced', async (t) => {
    const app = await prepare(t, { modules: slowModules(t, 1000) });
    const saved = contents(app.dir);

    await app.post('overlay', { match: FOLDER });
    await assertRefused(app, saved, await app.replace(), 409, /pinned/);
    await app.post('overlay', { match: null });

    await app.post('finished-match', { match: 123 });
    await assertRefused(app, saved, await app.replace(), 409, /being imported/);
    await app.until(async () => {
        const job = (await app.server.get('/api/matches/import-queue')).queue.find((row) => row.matchId === '123' && !row.kind);
        return job?.status === 'done';
    }, 'the import did not finish');

    const reextracted = app.post(`matches/${FOLDER}/reextract`);
    await app.until(() => readdirSync(app.dir).some((name) => name.startsWith('.staging-')), 're-extraction did not start');
    const refused = await app.replace();
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, /re-extracted/);
    await reextracted;

    // Reconnecting records into the folder, and waits here because nothing answers at its address.
    await app.post('open-match', { match: FOLDER, mode: 'resume' });
    const live = await app.replace();
    assert.equal(live.status, 409);
    assert.match(live.body.error, /open in Studio/);
    await app.post('clear-match');
    assert.ok(existsSync(path.join(app.dir, 'recording', 'fragments')));

    const both = await Promise.all([app.replace(), app.replace()]);
    assert.deepEqual(both.map(({ status }) => status).sort(), [200, 409]);
    assert.match(both.find(({ status }) => status === 409).body.error, /already being replaced/);
});

test('a match put to use while its replay is read keeps its broadcast', async (t) => {
    const app = await prepare(t, { modules: slowModules(t, 1000) });
    const saved = contents(app.dir);
    const reply = app.replace();
    await app.reading();
    await app.post('overlay', { match: FOLDER });
    await assertRefused(app, saved, await reply, 409, /pinned/);
});

test('two recordings of one match can be replaced at the same time, one read after the other', async (t) => {
    const app = await prepare(t, { setup: ({ data }) => cpSync(partial, path.join(data, '123_789'), { recursive: true }) });
    const replies = await Promise.all([app.replace(), app.replace('123_789')]);
    assert.deepEqual(replies.map(({ status, body }) => [status, body.folder]), [[200, FOLDER], [200, '123_789']]);
    const second = app.progress().filter(({ folder }) => folder === '123_789').map(({ stage }) => stage);
    assert.deepEqual(second.slice(0, 3), ['ready', 'waiting', 'extracting']);
});

test('a match being prepared for a module is not replaced', async (t) => {
    const data = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-replace-'));
    t.after(() => rmSync(data, { recursive: true, force: true }));
    mkdirSync(path.join(data, FOLDER));
    const app = {
        args: { data }, session: null, overlayMatch: null, importing: null, importQueue: [], replacing: new Map(), reextracting: new Set(),
        getMatch: () => ({ meta: { kind: 'broadcast' } }), moduleManager: { backfill: { working: path.join(data, FOLDER) } },
    };
    await assert.rejects(replaceWithReplay(app, FOLDER, { fetchReplay: () => assert.fail('nothing is fetched') }), { status: 409, message: /prepared for a module/ });
});

test('what is saved with the match while its replay is read is kept, and the app keeps answering', async (t) => {
    const app = await prepare(t, { modules: slowModules(t, 1500) });
    const reply = app.replace();
    await app.reading();
    await app.post(`matches/${FOLDER}/annotations`, { notes: 'saved meanwhile', addTags: ['final'] });
    await app.post('match-teams', { match: FOLDER, teamNames: { 2: 'Renamed' } });
    const started = performance.now();
    assert.equal((await fetch(`${app.server.base}/broadcast`)).status, 200);
    assert.ok(performance.now() - started < 1000, 'reading does not block the app');
    assert.ok(existsSync(path.join(app.dir, 'recording', 'fragments')), 'still the broadcast');

    const { status, body } = await reply;
    assert.equal(status, 200, JSON.stringify(body));
    const meta = readJson(app.dir, 'meta.json');
    assert.deepEqual([meta.notes, meta.tags, meta.series], ['saved meanwhile', ['scrim', 'final'], NOTES.series]);
    assert.deepEqual(meta.teamNames, { 2: 'Renamed', 3: TEAMS[3] });
});

test('a start cleans up after a run that was killed, and puts back a folder killed halfway through its swap', async (t) => {
    const saved = contents(partial);
    const app = await prepare(t, {
        setup: ({ data, dir }) => {
            cpSync(dir, path.join(data, '_replace-123_456-aB3dE6.previous'), { recursive: true });
            cpSync(dir, path.join(data, '_replace-123_456-aB3dE6'), { recursive: true });
            rmSync(dir, { recursive: true });
            // A finished swap whose old folder was not deleted yet.
            cpSync(partial, path.join(data, '777_8'), { recursive: true });
            cpSync(partial, path.join(data, '_replace-777_8-Zz9Yy8.previous'), { recursive: true });
        },
    });
    await app.until(() => stages(app.data).length === 0, 'the leftovers were not deleted');
    assert.deepEqual(contents(app.dir), saved);
    assert.deepEqual(contents(path.join(app.data, '777_8')), saved);
});

test('closing the app while a replay is read leaves the broadcast as it was', { skip: process.platform === 'win32' && 'Windows ends the process without a signal' }, async (t) => {
    const app = await prepare(t, { modules: slowModules(t, 1000) });
    const saved = contents(app.dir);
    const reply = app.replace().catch(() => null);
    await app.reading();
    await app.server.stop();
    await reply;
    assert.deepEqual(contents(app.dir), saved);
    assert.deepEqual(stages(app.data), []);
});
