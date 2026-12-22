import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { defaultDataDir, eventLogFile, moduleFile } from '@patrons-box/core';

const dataDir = process.env.PATRONS_BOX_TEST_DATA ?? defaultDataDir;
const script = fileURLToPath(new URL('../../modules/soul-tracker/test/check-math.mjs', import.meta.url));
const matches = existsSync(dataDir) ? readdirSync(dataDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('_'))
    .map((entry) => path.join(dataDir, entry.name))
    .filter((dir) => existsSync(eventLogFile(dir)) || existsSync(moduleFile(dir, 'soul-tracker', 'state.json'))) : [];

test('stored soul-bag tallies pass check-math', { skip: !matches.length && 'No stored matches' }, async (t) => {
    for (const dir of matches) {
        await t.test(path.basename(dir), () => {
            const report = execFileSync(process.execPath, [script, dir], { encoding: 'utf8' });
            assert.match(report, /^\s+OK\s+both nets add up/m);
        });
    }
});
