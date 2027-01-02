// Single-match inspect vs multi-match stateFor(forceRefresh) share StoredWorlds numbers;
// module listMatches carries the same coverage object as /api/matches.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { zstdCompressSync } from 'node:zlib';
import { moduleFile } from '@patrons-box/core';
import { startServer } from '../../packages/cli/lib/inputs.mjs';

const modules = fileURLToPath(new URL('../../modules', import.meta.url));
const ACCOUNT = '85809870';

function writeZst(file, rows) {
    mkdirSync(path.dirname(file), { recursive: true });
    const body = rows.length ? `${rows.map((row) => JSON.stringify(row)).join('\n')}\n` : '';
    writeFileSync(file, zstdCompressSync(Buffer.from(body)));
}

function writeBroadcast(dataDir, folder, { meta, index, fragments, lastSync, events }) {
    const dir = path.join(dataDir, folder);
    mkdirSync(path.join(dir, 'extract'), { recursive: true });
    writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta));
    writeFileSync(path.join(dir, 'extract', 'index.json'), JSON.stringify(index));
    if (events) writeFileSync(path.join(dir, 'events.jsonl'), events);
    if (fragments) {
        const frag = path.join(dir, 'recording', 'fragments');
        mkdirSync(frag, { recursive: true });
        for (const name of fragments) writeFileSync(path.join(frag, name), 'x');
    }
    if (lastSync) {
        mkdirSync(path.join(dir, 'recording'), { recursive: true });
        writeFileSync(path.join(dir, 'recording', 'last_sync.json'), JSON.stringify(lastSync));
    }
}

function writeHateMatch(dataDir, folder, { urnEvents = false, staleState = false } = {}) {
    const dir = path.join(dataDir, folder);
    mkdirSync(path.join(dir, 'extract', 'standard'), { recursive: true });
    writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({
        id: folder.replace(/-demo$/, ''), kind: 'demo', state: 'closed', startedAt: Date.now(),
        teamNames: { 2: 'Hidden King', 3: 'Archmother' }, matchClock: 600, gameStart: 0,
    }));
    const players = [
        { type: 'player', tick: 1, clock: 0, player: 1, name: 'Supertf', team: 2, hero: 1, accountId: ACCOUNT },
        { type: 'player', tick: 2, clock: 0, player: 7, name: 'Rival', team: 3, hero: 2, accountId: '111' },
    ];
    const objectives = urnEvents
        ? [{ type: 'urn_drop', tick: 100, clock: 10, previousCarrier: 1, carrierDied: true, team: 2 }]
        : [];
    writeZst(path.join(dir, 'extract', 'standard', 'players.jsonl.zst'), players);
    writeZst(path.join(dir, 'extract', 'standard', 'objectives.jsonl.zst'), objectives);
    writeZst(path.join(dir, 'extract', 'standard', 'kills.jsonl.zst'), []);
    writeZst(path.join(dir, 'extract', 'standard', 'modifiers.jsonl.zst'), []);
    writeZst(path.join(dir, 'extract', 'standard', 'soul_bags.jsonl.zst'), []);
    writeZst(path.join(dir, 'extract', 'standard', 'abilities_used.jsonl.zst'), []);
    writeZst(path.join(dir, 'extract', 'standard', 'damage.jsonl.zst'), []);
    writeZst(path.join(dir, 'extract', 'standard', 'items.jsonl.zst'), []);
    writeZst(path.join(dir, 'extract', 'standard', 'match.jsonl.zst'), [
        { type: 'game_over', tick: 1000, clock: 100, winningTeam: 3 },
    ]);
    writeFileSync(path.join(dir, 'extract', 'index.json'), JSON.stringify({
        version: 1, status: 'ready', input: 'replay',
        standardItems: [
            'players', 'objectives', 'kills', 'modifiers', 'soul_bags',
            'abilities_used', 'damage', 'items', 'match',
        ],
        items: {},
        requests: [],
    }));
    if (staleState) {
        mkdirSync(path.join(dir, 'modules', 'i-hate-supertf'), { recursive: true });
        writeFileSync(moduleFile(dir, 'i-hate-supertf', 'state.json'), JSON.stringify({
            accounts: { [`a:${ACCOUNT}`]: { accountId: ACCOUNT, urnDrops: 99, available: {}, timesParried: 0 } },
            streams: { objectives: true },
            trackingFrom: null,
            winningTeam: 2,
            roster: [],
            stale: true,
        }));
    }
    return dir;
}

async function inspectionFeed(server, route, match) {
    const url = `${server.base}${route}${match ? `?match=${encodeURIComponent(match)}` : ''}`;
    const html = await (await fetch(url)).text();
    const encoded = /<meta name="patrons-box-module" content="([\w-]+)">/.exec(html)?.[1];
    assert.ok(encoded, `expected module meta on ${url}`);
    const config = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    return { ...config, feed: `/api/module/${config.token}` };
}

test('single-match snapshot and multi-match stateFor(forceRefresh) agree despite stale state.json', async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-hate-id-'));
    let server;
    t.after(async () => { await server?.stop(); rmSync(root, { recursive: true, force: true }); });
    const data = path.join(root, 'data');
    mkdirSync(data, { recursive: true });
    writeHateMatch(data, 'alpha-demo', { urnEvents: true, staleState: true });
    writeHateMatch(data, 'beta-demo', { urnEvents: false, staleState: true });
    writeHateMatch(data, 'gamma-demo', { urnEvents: false, staleState: false });

    server = await startServer({ data, modules, input: { args: [] } });
    const { feed } = await inspectionFeed(server, '/m/i-hate-supertf/inspect', 'alpha-demo');

    const snap = await (await fetch(`${server.base}${feed}/snapshot?match=alpha-demo`)).json();
    const alone = snap.state;
    assert.ok(alone?.accounts?.[`a:${ACCOUNT}`], 'single-match inspect has account row');
    assert.equal(alone.accounts[`a:${ACCOUNT}`].urnDrops, 1);
    assert.notEqual(alone.stale, true);

    const multi = await (await fetch(`${server.base}${feed}/state-for?id=alpha-demo&refresh=1`)).json();
    assert.deepEqual(
        multi.state?.accounts?.[`a:${ACCOUNT}`]?.urnDrops,
        alone.accounts[`a:${ACCOUNT}`].urnDrops,
    );
    assert.deepEqual(multi.state?.streams, alone.streams);
    assert.equal(multi.state?.stale, undefined);

    // Saved file without refresh would still be the planted stale copy.
    const stale = await (await fetch(`${server.base}${feed}/state-for?id=alpha-demo`)).json();
    assert.equal(stale.state?.stale, true);
    assert.equal(stale.state?.accounts?.[`a:${ACCOUNT}`]?.urnDrops, 99);

    // Empty objectives extract → urnDrops 0 and available, not unavailable.
    const empty = await (await fetch(`${server.base}${feed}/state-for?id=beta-demo&refresh=1`)).json();
    const emptyRow = empty.state?.accounts?.[`a:${ACCOUNT}`];
    assert.equal(empty.state?.streams?.objectives, true);
    assert.equal(emptyRow?.available?.objectives, true);
    assert.equal(emptyRow?.urnDrops, 0);
});

test('module listMatches passes the same coverage as /api/matches', async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-hate-cov-'));
    let server;
    t.after(async () => { await server?.stop(); rmSync(root, { recursive: true, force: true }); });
    const data = path.join(root, 'data');
    mkdirSync(path.join(data, '_replays'), { recursive: true });

    writeBroadcast(data, 'late_start', {
        meta: { id: 'late_start', kind: 'broadcast', state: 'ended', matchClock: 800, startedAt: 10 },
        index: { version: 1, status: 'complete', gaps: [] },
        fragments: ['100_full.bin', '100_delta.bin', '101_delta.bin'],
        lastSync: { signup_fragment: 0 },
        events: '{"type":"x","clock":300}\n',
    });
    writeBroadcast(data, 'clean', {
        meta: { id: 'clean', kind: 'broadcast', state: 'ended', matchClock: 900, startedAt: 7 },
        index: { version: 1, status: 'complete', gaps: [] },
        fragments: ['1_full.bin', '1_delta.bin', '2_delta.bin'],
        lastSync: { signup_fragment: 0 },
        events: '{"type":"x","clock":1}\n',
    });
    writeHateMatch(data, 'alpha-demo');

    server = await startServer({ data, modules, input: { args: [] } });
    const api = await (await fetch(`${server.base}/api/matches`)).json();
    const apiByFolder = Object.fromEntries(api.matches.map((row) => [row.folder, row]));

    const { feed } = await inspectionFeed(server, '/m/i-hate-supertf/inspect');
    const listed = await (await fetch(`${server.base}${feed}/matches`)).json();
    const libByFolder = Object.fromEntries(listed.matches.map((row) => [row.folder, row]));

    assert.deepEqual(libByFolder.late_start.coverage, apiByFolder.late_start.coverage);
    assert.equal(libByFolder.late_start.coverage.partial, true);
    assert.ok(libByFolder.late_start.coverage.reasons.includes('late-start'));
    assert.deepEqual(libByFolder.clean.coverage, apiByFolder.clean.coverage);
    assert.equal(libByFolder.clean.coverage.partial, false);
    assert.equal(libByFolder['alpha-demo'].coverage, undefined);
});
