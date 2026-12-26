import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createModule } from '@patrons-box/server/authoring';
import { checkModule } from '@patrons-box/server/check';
import { loadModules, readManifest } from '@patrons-box/server/modules';

function scratch(t) {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-authoring-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

test('sources, logic and analytics templates create modules that pass the checks and load', async (t) => {
    const root = scratch(t);
    const sources = createModule({ author: 'test-author', github: 'https://github.com/test-author/modules', id: 'score-board', root });
    const logic = createModule({ author: 'test-author', github: 'https://github.com/test-author/modules', id: 'buy-tally', kind: 'logic', name: 'Buy tally', root });
    const analytics = createModule({ author: 'test-author', github: 'https://github.com/test-author/modules', id: 'spend-review', kind: 'analytics', name: 'Spend review', root });
    assert.match(sources.prompt, /npm run module -- test score-board --modules/);
    assert.equal(JSON.parse(readFileSync(path.join(logic.dir, 'module.json'), 'utf8')).name, 'Buy tally');
    assert.equal(JSON.parse(readFileSync(path.join(analytics.dir, 'module.json'), 'utf8')).purpose, 'analytics');
    for (const created of [sources, logic, analytics]) {
        const result = await checkModule(created.dir);
        assert.deepEqual(result.errors, [], created.id);
        assert.deepEqual(result.warnings, [], created.id);
    }
    const registry = await loadModules(root);
    assert.equal(registry.modules.size, 3);
    assert.deepEqual(registry.errors, []);
    assert.deepEqual([...registry.modules.keys()].sort(), ['buy-tally', 'score-board', 'spend-review']);
    assert.equal(typeof registry.modules.get('buy-tally').setup, 'function');
    assert.equal(registry.modules.get('spend-review').manifest.sources.length, 0);
    assert.ok(registry.modules.get('spend-review').pages.has('inspect'));
    assert.throws(() => createModule({ author: 'test-author', github: 'https://github.com/test-author/modules', id: 'score-board', root }), /already exists/);
    assert.throws(() => createModule({ author: 'test-author', github: 'https://github.com/test-author/modules', id: 'Bad_ID', root }), /lower-case/);
    assert.throws(() => createModule({ author: 'test-author', github: 'https://github.com/test-author/modules', id: 'other', kind: 'widget', root }), /sources, logic or analytics/);
});

test('every module needs an author (a GitHub username) and a GitHub link', async (t) => {
    const root = scratch(t);
    const github = 'https://github.com/Nalon/patrons-box';
    assert.throws(() => createModule({ id: 'no-author', github, root }), /needs an author/);
    assert.throws(() => createModule({ id: 'name-author', author: 'Not a username', github, root }), /GitHub username/);
    assert.throws(() => createModule({ id: 'no-github', author: 'Nalon', root }), /GitHub link/);
    assert.throws(() => createModule({ id: 'bad-github', author: 'Nalon', github: 'https://example.com/x/y', root }), /GitHub link/);
    const { dir } = createModule({ id: 'credited', author: '@Nalon', github: `${github}/tree/main/modules/credited/`, root });
    const manifest = JSON.parse(readFileSync(path.join(dir, 'module.json'), 'utf8'));
    assert.equal(manifest.author, 'Nalon');
    assert.equal(manifest.github, `${github}/tree/main/modules/credited`);
    assert.deepEqual((await checkModule(dir)).errors, []);

    for (const [key, value] of [['author', undefined], ['author', ''], ['author', 'Two words'], ['github', undefined], ['github', 'Nalon'], ['github', 'http://github.com/a/b']]) {
        const changed = { ...manifest, [key]: value };
        if (value === undefined) delete changed[key];
        writeFileSync(path.join(dir, 'module.json'), JSON.stringify(changed, null, 2));
        const { ok, errors } = await checkModule(dir);
        assert.equal(ok, false, `${key}=${value}`);
        assert.match(errors.join('\n'), new RegExp(key), `${key}=${value}`);
    }
});

test('every module needs a description of 10 to 250 characters', async (t) => {
    const root = scratch(t);
    const { dir } = createModule({ author: 'test-author', github: 'https://github.com/test-author/modules', id: 'described', root });
    const file = path.join(dir, 'module.json');
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    const write = (description) => writeFileSync(file, JSON.stringify({ ...manifest, description }, null, 2));

    for (const [name, description, message] of [
        ['missing', undefined, /should have required property 'description'/],
        ['not text', 12345678901, /description should be string/],
        ['empty', '', /description should NOT be shorter than 10 characters/],
        ['9 characters', 'a'.repeat(9), /description should NOT be shorter than 10 characters/],
        ['only spaces', ' '.repeat(10), /description must be 10 to 250 characters/],
        ['only line breaks and tabs', '\n\t'.repeat(10), /description must be 10 to 250 characters/],
        ['short with spaces around it', '   abc   ', /description should NOT be shorter than 10 characters/],
        ['short with enough spaces around it to reach 10', '   short   ', /description must be 10 to 250 characters/],
        ['9 characters with spaces around them', `  ${'a'.repeat(9)}  `, /description must be 10 to 250 characters/],
        ['251 characters', 'a'.repeat(251), /description should NOT be longer than 250 characters/],
    ]) {
        write(description);
        assert.throws(() => readManifest(dir), message, name);
        const { ok, errors } = await checkModule(dir);
        assert.equal(ok, false, name);
        assert.match(errors.join('\n'), message, name);
    }
    const { modules, errors } = await loadModules(root);
    assert.equal(modules.size, 0);
    assert.deepEqual(errors.map(({ id }) => id), ['described']);

    for (const description of ['a'.repeat(10), 'a'.repeat(250), `  ${'a'.repeat(10)}  `, 'Shows the latest kill.']) {
        write(description);
        assert.equal(readManifest(dir).manifest.description, description);
        assert.deepEqual((await checkModule(dir)).errors, []);
    }
});

test('the checks explain paths the tool would not serve', async (t) => {
    const root = scratch(t);
    const { dir } = createModule({ author: 'test-author', github: 'https://github.com/test-author/modules', id: 'broken', kind: 'logic', root });
    const page = path.join(dir, 'sources', 'main.html');
    writeFileSync(page, readFileSync(page, 'utf8')
        .replace('./files/sources/main.css', 'main.css')
        .replace('</body>', '<script>alert(1)</script><img src="https://example.com/x.png"><img src="./files/assets/missing.png"></body>'));
    writeFileSync(path.join(dir, 'server', 'index.js'), `import _ from 'lodash';\n${readFileSync(path.join(dir, 'server', 'index.js'), 'utf8')}`);
    const { ok, errors } = await checkModule(dir);
    assert.equal(ok, false);
    const text = errors.join('\n');
    assert.match(text, /main\.css resolves to \/m\/broken\/main\.css.*\.\/files\/sources\/main\.css/);
    assert.match(text, /inline <script>/);
    assert.match(text, /example\.com.*network/);
    assert.match(text, /assets\/missing\.png, which does not exist/);
    assert.match(text, /server\/index\.js: imports "lodash", a package name/);
});

test('the checks require the "Stats as of" clock on every browser source', async (t) => {
    const root = scratch(t);
    for (const kind of ['sources', 'logic']) {
        const { dir } = createModule({ author: 'test-author', github: 'https://github.com/test-author/modules', id: `clock-${kind}`, kind, root });
        assert.deepEqual((await checkModule(dir)).errors, []);
        const script = path.join(dir, 'sources', 'main.js');
        writeFileSync(script, readFileSync(script, 'utf8').replace(/^ui\.statsAsOf.*$/m, ''));
        const { ok, errors } = await checkModule(dir);
        assert.equal(ok, false);
        assert.match(errors.join('\n'), /sources\/main\.html: has no "Stats as of" clock/);
    }
});

test('the checks require a non-empty README.md', async (t) => {
    const root = scratch(t);
    const { dir } = createModule({ author: 'test-author', github: 'https://github.com/test-author/modules', id: 'readme-gate', root });
    const readme = path.join(dir, 'README.md');

    rmSync(readme);
    const missing = await checkModule(dir);
    assert.equal(missing.ok, false);
    assert.match(missing.errors.join('\n'), /has no README\.md/);

    writeFileSync(readme, '   \n\t  \n');
    const empty = await checkModule(dir);
    assert.equal(empty.ok, false);
    assert.match(empty.errors.join('\n'), /README\.md: is empty/);

    writeFileSync(readme, '# Readme gate\n\nPurpose, routes, data, and develop commands.\n');
    const ok = await checkModule(dir);
    assert.equal(ok.ok, true);
    assert.deepEqual(ok.errors, []);
});
