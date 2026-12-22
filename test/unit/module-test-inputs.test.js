import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { replayFile } from '@patrons-box/core';
import { testInputs } from '../../packages/cli/lib/inputs.mjs';

function scratch(t) {
    const data = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-inputs-'));
    t.after(() => rmSync(data, { recursive: true, force: true }));
    return data;
}

function recording(data, folder, state, count) {
    const fragments = path.join(data, folder, 'recording', 'fragments');
    mkdirSync(fragments, { recursive: true });
    for (let i = 1; i <= count; i++) writeFileSync(path.join(fragments, `${i}_delta`), '');
    writeFileSync(path.join(data, folder, 'meta.json'), JSON.stringify({ state, matchClock: 1800 }));
}

test('without stored matches both inputs are missing, not errors', (t) => {
    const data = scratch(t);
    for (const folder of [data, path.join(data, 'nothing-here')]) {
        const inputs = testInputs(folder);
        assert.deepEqual(inputs.map(({ kind }) => kind), ['replay', 'cdn']);
        assert.ok(inputs.every(({ missing, error }) => missing && !error));
    }
});

test('the newest replay and the newest full, finished live recording are used', (t) => {
    const data = scratch(t);
    mkdirSync(path.dirname(replayFile(data, 1)), { recursive: true });
    for (const id of [99, 1000, 500]) writeFileSync(replayFile(data, id), '');
    writeFileSync(`${replayFile(data, 2000)}.part`, '');
    recording(data, '100_1', 'ended', 300);
    recording(data, '200_1', 'ended', 300);
    recording(data, '300_1', 'closed', 200);
    recording(data, '400_1', 'live', 300);
    const [replay, cdn] = testInputs(data);
    assert.equal(replay.args[1], replayFile(data, 1000));
    assert.equal(cdn.args[1], path.join(data, '200_1'));
});

test('given files win, and a wrong path is an error', (t) => {
    const data = scratch(t);
    recording(data, '100_1', 'ended', 300);
    recording(data, '200_1', 'ended', 300);
    const [replay, cdn] = testInputs(data, { replay: path.join(data, 'gone.dem'), archive: path.join(data, '100_1') });
    assert.match(replay.error, /no replay at/);
    assert.equal(cdn.args[1], path.join(data, '100_1'));
    assert.match(testInputs(data, { archive: path.join(data, 'gone') })[1].error, /no recorded match/);
});

test('a partial live recording is used, and marked, when it is the only one', (t) => {
    const data = scratch(t);
    recording(data, '100_1', 'closed', 20);
    const cdn = testInputs(data)[1];
    assert.equal(cdn.args[1], path.join(data, '100_1'));
    assert.equal(cdn.partial, true);
});
