import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const manifest = (id) => JSON.parse(read(`modules/${id}/module.json`));
const sizeOf = (id, source) => manifest(id).sources.find((item) => item.id === source).size;

test('soul-tracker card views fill exactly their declared source size', () => {
    const match = /const DESIGN_SIZE = (\{[^}]+\});/.exec(read('modules/soul-tracker/sources/overlay.js'));
    assert.ok(match, 'DESIGN_SIZE not found in overlay.js');
    const design = Function(`return ${match[1]}`)();
    for (const [view, size] of Object.entries(design)) {
        assert.deepEqual(sizeOf('soul-tracker', view), size, `${view}: module.json size must equal DESIGN_SIZE`);
    }
    assert.deepEqual(sizeOf('soul-tracker', 'biggest'), [480, 270]);
});
