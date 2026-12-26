import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { finished } from 'node:stream/promises';
import { test } from 'node:test';
import { eventLogFile, EventLog, findRecording, makeMatchLayout, moduleDir, moduleFile, replayFile, retainReplay } from '@patrons-box/core';

test('match layout keeps the event journal generic and modules under modules/<id>/', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-layout-'));
    try {
        const match = path.join(root, '123-demo');
        makeMatchLayout(match);
        assert.equal(existsSync(path.join(match, 'recording')), true);
        assert.equal(existsSync(path.join(match, 'extract', 'standard')), true);
        assert.equal(existsSync(path.join(match, 'modules', 'soul-tracker')), false);

        const log = new EventLog(match);
        log.write({ type: 'kill', tick: 1 });
        log.close();
        await finished(log.out);
        assert.equal(eventLogFile(match), path.join(match, 'events.jsonl'));
        assert.match(readFileSync(eventLogFile(match), 'utf8'), /"type":"kill"/);

        assert.equal(moduleFile(match, 'score-board', 'state.json'), path.join(match, 'modules', 'score-board', 'state.json'));
        assert.equal(moduleDir(match, 'soul-tracker'), path.join(match, 'modules', 'soul-tracker'));
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('a broadcast folder resolves the cached replay of its own match only', (t) => {
    const data = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-layout-'));
    t.after(() => rmSync(data, { recursive: true, force: true }));
    const file = replayFile(data, 123);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, 'replay');
    for (const folder of ['123_456', '123_456-replay', '123-demo']) {
        retainReplay(path.join(data, folder), data, 123, file);
        assert.deepEqual(findRecording(path.join(data, folder), data), { kind: 'demo', input: file }, folder);
    }
    retainReplay(path.join(data, '124_456'), data, 123, file);
    assert.equal(findRecording(path.join(data, '124_456'), data), null);
});
