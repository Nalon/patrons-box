import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { zstdDecompressSync } from 'node:zlib';
import { archiveFragments, defaultDataDir, eventLogFile, extractDir, moduleFile, replayFile, standardItems } from '@patrons-box/core';
import { Session } from '@patrons-box/server/session';

const cache = process.env.PATRONS_BOX_TEST_DATA ?? defaultDataDir;
const archive = path.join(cache, '157091040_2056395330');

for (const match of [
    { kind: 'demo', input: replayFile(cache, '151783842'), kills: 72, damage: 59299, currency: 33750, drops: 28, biggest: 1776 },
    { kind: 'archive', input: archive, kills: 73, damage: 64224, currency: 26933, drops: 24, biggest: 1686 },
]) {
    test(`full ${match.kind} ${path.basename(match.input)}`, async (t) => {
        const inputToCheck = match.kind === 'archive' ? archiveFragments(match.input) : match.input;
        assert.ok(inputToCheck && existsSync(inputToCheck), `Missing cached match input: ${match.input}`);
        const dataDir = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-test-'));
        t.after(() => rmSync(dataDir, { recursive: true, force: true }));
        const session = new Session({ kind: match.kind, input: match.input, dataDir, speed: 1e6, retainRecording: false });
        try {
            await session.run();
        } finally {
            await session.stop();
        }

        assert.equal(session.status.state, 'finished', session.status.reason);
        const events = readFileSync(eventLogFile(session.dir), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
        assert.equal(events.filter((event) => event.type === 'kill').length, match.kills);
        assert.equal(events.filter((event) => event.type === 'bag_drop').length, match.drops);
        assert.equal(eventLogFile(session.dir), path.join(session.dir, 'events.jsonl'));
        const saved = JSON.parse(readFileSync(moduleFile(session.dir, 'soul-tracker', 'state.json'), 'utf8'));
        assert.equal(saved.biggest.all.amount, match.biggest);
        assert.equal(saved.biggest.all.outcome, 'stolen');
        const dir = extractDir(session.dir);
        const index = JSON.parse(readFileSync(path.join(dir, 'index.json'), 'utf8'));
        assert.equal(index.status, 'complete');
        assert.deepEqual(Object.keys(index.items), Object.keys(standardItems));
        for (const [name, item] of Object.entries(index.items)) {
            assert.ok(item.records > 0, `${name} is empty`);
            const payload = zstdDecompressSync(readFileSync(path.join(dir, item.file))).toString('utf8');
            assert.equal(payload.trimEnd().split('\n').length, item.records, `${name} record count`);
        }
        for (const name of ['damage', 'currency', 'kills']) assert.equal(index.items[name].records, match[name]);
    });
}
