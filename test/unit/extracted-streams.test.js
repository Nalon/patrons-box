// extractedStreams LogicApi: empty extract files count as present; missing ones do not.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { zstdCompressSync } from 'node:zlib';
import { StoredWorlds } from '../../packages/server/src/modules/history.js';
import { ModuleWorld } from '../../packages/server/src/modules/world.js';

function scratch(t) {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-extracted-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

const descriptor = (id, use, setup) => ({ manifest: { id, data: { use, inputs: ['replay', 'cdn'] } }, setup });
const registryOf = (...modules) => ({ modules: new Map(modules.map((module) => [module.manifest.id, module])) });

function writeZst(file, rows) {
    mkdirSync(path.dirname(file), { recursive: true });
    const body = rows.length ? `${rows.map((row) => JSON.stringify(row)).join('\n')}\n` : '';
    writeFileSync(file, zstdCompressSync(Buffer.from(body)));
}

test('ModuleWorld notifies extractedStreams after rebuild (live defaults to wanted)', (t) => {
    const seen = [];
    const world = new ModuleWorld(registryOf(descriptor('probe', ['kills', 'objectives'], (mod) => {
        mod.extractedStreams((names) => seen.push([...names].sort()));
        mod.setState({ ok: true });
    })), scratch(t), 'demo');
    assert.deepEqual(seen, []);
    world.rebuild([]);
    assert.deepEqual(seen, [['kills', 'objectives']]);
});

test('StoredWorlds marks empty extract files present and omits absent ones', (t) => {
    const dir = scratch(t);
    mkdirSync(path.join(dir, 'extract', 'standard'), { recursive: true });
    writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({
        id: 'empty-obj', kind: 'demo', state: 'closed', gameStart: 0,
    }));
    writeFileSync(path.join(dir, 'extract', 'index.json'), JSON.stringify({
        version: 1, status: 'ready', input: 'replay',
        standardItems: ['players', 'objectives', 'kills'],
        items: {
            players: { records: 1, file: 'standard/players.jsonl.zst' },
            objectives: { records: 0, file: 'standard/objectives.jsonl.zst' },
            kills: { records: 0, file: 'standard/kills.jsonl.zst' },
        },
        requests: [],
    }));
    writeZst(path.join(dir, 'extract', 'standard', 'players.jsonl.zst'), [
        { type: 'player', tick: 1, clock: 0, player: 1, name: 'A', team: 2, hero: 1, accountId: '1' },
    ]);
    // Empty-but-present objectives + kills.
    writeZst(path.join(dir, 'extract', 'standard', 'objectives.jsonl.zst'), []);
    writeZst(path.join(dir, 'extract', 'standard', 'kills.jsonl.zst'), []);

    /** @type {string[] | null} */
    let extracted = null;
    const worlds = new StoredWorlds(registryOf(descriptor('probe', ['players', 'objectives', 'kills', 'modifiers'], (mod) => {
        mod.extractedStreams((names) => {
            extracted = names;
            mod.setState({ ready: true, extracted: [...names].sort() });
        });
        mod.on('players', () => {});
        mod.reset(() => mod.setState({ ready: false, extracted: [] }));
    })));
    const world = worlds.get({ dir, meta: { kind: 'demo', gameStart: 0 } }, { module: 'probe', forceRefresh: true });
    const state = world.state('probe');
    assert.equal(state?.ready, true);
    assert.ok(extracted.includes('objectives'), 'empty objectives file is present');
    assert.ok(extracted.includes('kills'), 'empty kills file is present');
    assert.ok(extracted.includes('players'));
    assert.equal(extracted.includes('modifiers'), false, 'never-extracted stream stays absent');
    assert.deepEqual(state.extracted, [...extracted].sort());
});
