import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** A modules folder with one module that takes `ms` over its first kill, so a test can act while a match is being read. */
export function slowModules(t, ms) {
    const modules = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-slow-modules-'));
    t.after(() => rmSync(modules, { recursive: true, force: true }));
    const folder = path.join(modules, 'slow-lab');
    mkdirSync(path.join(folder, 'server'), { recursive: true });
    mkdirSync(path.join(folder, 'control'));
    writeFileSync(path.join(folder, 'control', 'page.html'), '<!doctype html><title>Slow lab</title>');
    writeFileSync(path.join(folder, 'server', 'index.js'), `export default function setup(mod) {
        let kills = 0;
        mod.on('kills', () => {
            const end = performance.now() + (kills ? 0 : ${ms});
            while (performance.now() < end);
            mod.setState({ kills: ++kills });
        });
    }\n`);
    writeFileSync(path.join(folder, 'module.json'), JSON.stringify({
        id: 'slow-lab', name: 'Slow lab', version: '1.0.0', api: '^1.0.0', author: 'test-author', github: 'https://github.com/test-author/modules', description: 'A module made for this test', kind: 'logic', permissions: ['logic'], server: 'server/index.js',
        data: { use: ['kills'], inputs: ['replay', 'cdn'] }, sources: [], inspection: { title: 'Slow', page: 'control/page.html' },
    }));
    return modules;
}
