import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { inspectionPages, readManifest } from '../../packages/server/src/modules/loader.js';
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

test('only reports for many matches can compare them, when their module reads every recording', () => {
    const modules = [
        { name: 'Form', inspections: [page('Form', '/m/form/inspect', { matches: 'many' }), page('One match', '/m/form/inspect-one', { matches: 'single' }), page('Unsaid', '/m/form/inspect-x')] },
        { name: 'Replays', inputs: ['replay'], inspections: [page('Paths', '/m/paths/inspect', { matches: 'many' })] },
    ];
    const titles = (kinds) => compareReports(modules, kinds).map(({ title }) => title);
    assert.deepEqual(titles(['demo', 'demo']), ['Form', 'Paths']);
    assert.deepEqual(titles(['demo', 'broadcast']), ['Form']);
    const folders = ['401-demo', '300-demo'];
    assert.deepEqual(folderList(new URL(comparePath(folders), 'http://x').searchParams), folders);
});

test('the manifest says how many matches each report shows: one unless declared', (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-compare-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const folder = path.join(root, 'form');
    mkdirSync(path.join(folder, 'control'), { recursive: true });
    writeFileSync(path.join(folder, 'control/form.html'), '<!doctype html><title>Form</title>');
    const read = (inspection) => {
        writeFileSync(path.join(folder, 'module.json'), JSON.stringify({
            id: 'form', name: 'Form', version: '1.0.0', api: '^1.0.0', author: 'test-author', github: 'https://github.com/test-author/modules', description: 'A module made for this test', kind: 'sources',
            data: { use: ['match'], inputs: ['cdn', 'replay'] }, sources: [], inspection,
        }));
        return readManifest(folder);
    };
    const form = { title: 'Form', page: 'control/form.html' };
    const declared = (inspection) => inspectionPages(read(inspection).manifest).map(({ matches }) => matches);
    assert.deepEqual(declared(form), ['single']);
    assert.deepEqual(declared({ ...form, matches: 'many' }), ['many']);
    assert.deepEqual(declared([{ id: 'one', ...form, matches: 'single' }, { id: 'more', ...form, matches: 'many' }]), ['single', 'many']);
    assert.deepEqual(declared({ ...form, compare: true }), ['many'], 'the older way to say many');
    assert.throws(() => read({ ...form, matches: 'some' }), /matches/);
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
