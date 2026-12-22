import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { readManifest } from '../../packages/server/src/modules/loader.js';
import { compareReports, matchReports } from '../../packages/ui/src/lib/reports.ts';
import { matchesFilters, matchFilterValues, NO_FILTERS } from '../../packages/ui/src/lib/search.ts';
import { comparePath, folderList } from '../../packages/ui/src/lib/urls.ts';

const page = (title, path, more) => ({ title, path, enabled: true, ...more });

test('a match lists the enabled reports of modules that read its kind of recording', () => {
    const modules = [
        { name: 'Souls', inputs: ['cdn', 'replay'], inspections: [page('Soul report', '/m/souls/inspect'), page('Hidden', '/m/souls/inspect-2', { enabled: false })] },
        { name: 'Replay only', inputs: ['replay'], inspections: [page('Paths', '/m/paths/inspect')] },
        { name: 'Graphics only' },
    ];
    assert.deepEqual(matchReports(modules, 'demo').map(({ title }) => title), ['Soul report', 'Paths']);
    assert.deepEqual(matchReports(modules, 'broadcast').map(({ title }) => title), ['Soul report']);
});

test('reports with the same title are told apart by module name', () => {
    const modules = ['A', 'B'].map((name) => ({ name, inspections: [page('Summary', `/m/${name}/inspect`)] }));
    assert.deepEqual(matchReports(modules, 'demo').map(({ title }) => title), ['A · Summary', 'B · Summary']);
});

test('only reports that declare compare can compare matches', () => {
    const modules = [{ name: 'Form', inspections: [page('Form', '/m/form/inspect', { compare: true }), page('One match', '/m/form/inspect-one')] }];
    assert.deepEqual(compareReports(modules).map(({ title }) => title), ['Form']);
    const folders = ['401-demo', '300-demo'];
    assert.deepEqual(folderList(new URL(comparePath(folders), 'http://x').searchParams), folders);
});

test('the manifest accepts compare on a single report and in a list, as a boolean only', (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-compare-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const folder = path.join(root, 'form');
    mkdirSync(path.join(folder, 'control'), { recursive: true });
    writeFileSync(path.join(folder, 'control/form.html'), '<!doctype html><title>Form</title>');
    const read = (inspection) => {
        writeFileSync(path.join(folder, 'module.json'), JSON.stringify({
            id: 'form', name: 'Form', version: '1.0.0', api: '^1.0.0', author: 'test-author', github: 'https://github.com/test-author/modules', kind: 'sources',
            data: { use: ['match'], inputs: ['cdn', 'replay'] }, sources: [], inspection,
        }));
        return readManifest(folder);
    };
    const form = { title: 'Form', page: 'control/form.html' };
    assert.doesNotThrow(() => read({ ...form, compare: true }));
    assert.doesNotThrow(() => read([{ id: 'form', ...form, compare: true }]));
    assert.throws(() => read({ ...form, compare: 'yes' }), /compare/);
});

test('match filters offer the stored values and combine', () => {
    const matches = [
        { folder: 'a', tags: ['scrim', 'finals'], series: 'Week 3', opponent: 'Archons' },
        { folder: 'b', tags: ['scrim'], series: null },
    ];
    assert.deepEqual(matchFilterValues(matches), { tag: ['finals', 'scrim'], series: ['Week 3'], opponent: ['Archons'] });
    const found = (filters) => matches.filter((match) => matchesFilters(match, { ...NO_FILTERS, ...filters })).map(({ folder }) => folder);
    assert.deepEqual(found({}), ['a', 'b']);
    assert.deepEqual(found({ tag: 'scrim' }), ['a', 'b']);
    assert.deepEqual(found({ tag: 'scrim', series: 'Week 3' }), ['a']);
});
