import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { finished } from 'node:stream/promises';
import { test } from 'node:test';
import { eventLogFile, EventLog, makeMatchLayout, moduleDir, moduleFile } from '@patrons-box/core';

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
