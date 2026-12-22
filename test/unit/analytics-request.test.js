import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const clientPath = fileURLToPath(new URL('../../packages/ui/src/api/client.ts', import.meta.url));

test('SPA requestInit keeps method when body is omitted (DELETE-safe)', () => {
    const source = readFileSync(clientPath, 'utf8');
    assert.match(source, /export function requestInit/);
    assert.match(source, /cache: 'no-store'/);
    assert.match(source, /body === undefined/);
    assert.match(source, /content-type': 'application\/json/);
});

test('control-ui requestInit stays DELETE-safe for inspection shell helpers', () => {
    const source = readFileSync(
        path.join(path.dirname(clientPath), '../../../server/public/control-ui.js'),
        'utf8',
    );
    assert.match(source, /function requestInit/);
    assert.match(source, /method, cache: 'no-store'/);
});
