import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (file) => readFileSync(new URL(`../../packages/${file}`, import.meta.url), 'utf8');
const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

/** What each selector ends up with: { ':root': { '--well': '#090c10', … }, '[data-theme="hidden-king"]': { … } }. */
function declarations(css) {
    const result = {};
    for (const [, selectors, body] of strip(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (selectors.trim().startsWith('@')) continue;
        for (const selector of selectors.split(',')) {
            const target = result[selector.trim()] ??= {};
            for (const [, name, value] of body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)) target[name] = value.replace(/\s+/g, ' ').trim();
        }
    }
    return result;
}

const sdk = declarations(read('sdk/tokens.css'));
const app = declarations(read('ui/src/styles/tokens.css'));
const themes = [':root', '[data-theme="archmother"]', '[data-theme="hidden-king"]'];

test('tokens.css has the values of the app for both themes', () => {
    assert.deepEqual(Object.keys(sdk).sort(), [...themes].sort());
    for (const theme of themes) {
        const expected = Object.entries(app[theme]).filter(([name]) => !name.startsWith('--halo'));
        assert.ok(expected.length > 20, theme);
        for (const [name, value] of expected) assert.equal(sdk[theme][name], value, `${theme} ${name}`);
    }
});

test('Archmother is the default theme, and Hidden King changes the same tokens', () => {
    const archmother = sdk['[data-theme="archmother"]'];
    const hiddenKing = sdk['[data-theme="hidden-king"]'];
    for (const [name, value] of Object.entries(archmother)) assert.equal(sdk[':root'][name], value, name);
    assert.deepEqual(Object.keys(hiddenKing).sort(), Object.keys(archmother).sort());
    for (const name of ['--chassis', '--panel', '--seam', '--text', '--accent']) assert.notEqual(hiddenKing[name], archmother[name], name);
    for (const name of Object.keys(archmother).filter((key) => key.startsWith('--team-'))) assert.equal(hiddenKing[name], archmother[name], name);
});

test('tokens.css paints nothing, so it is safe on a transparent browser source', () => {
    for (const theme of themes) {
        const painted = Object.keys(sdk[theme]).filter((name) => !name.startsWith('--') && name !== 'color-scheme');
        assert.deepEqual(painted, [], theme);
    }
});

test('the fonts are the app\'s own files, loaded from /sdk/', () => {
    const urls = [...strip(read('sdk/tokens.css')).matchAll(/url\("([^"]+)"\)/g)].map(([, url]) => url);
    assert.ok(urls.length >= 4);
    const files = readdirSync(new URL('../../packages/sdk/fonts/', import.meta.url)).sort();
    assert.deepEqual(urls.map((url) => url.replace(/^fonts\//, '')).sort(), files.filter((file) => file.endsWith('.woff2')));
    assert.ok(files.includes('OFL.txt'));
    for (const file of files) {
        const bytes = (folder) => readFileSync(new URL(`../../packages/${folder}/${file}`, import.meta.url));
        assert.ok(bytes('sdk/fonts').equals(bytes('ui/src/assets/fonts')), file);
    }
});

test('report.css includes tokens.css and uses only variables that exist', () => {
    const css = strip(read('sdk/report.css'));
    assert.match(css, /^\s*@import url\("\.\/tokens\.css"\);/);
    assert.doesNotMatch(css, /https?:|url\("(?!\.\/tokens\.css)/);
    const own = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map(([, name]) => name));
    for (const [, name] of css.matchAll(/var\((--[\w-]+)/g)) assert.ok(own.has(name) || name in sdk[':root'], name);
    // A fixed colour would look wrong in one of the two themes.
    assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|rgba?\(/i);
    // Deadlock HUD popover: 6×2 items + actives (2×2 / holiday 3-col) + Holiday row + locked abilities.
    assert.match(css, /\.build-hud\b/);
    assert.match(css, /\.build-hud-items\b/);
    assert.match(css, /\.build-hud-actives\b/);
    assert.match(css, /\.build-hud\.is-holiday\b/);
    assert.match(css, /\.build-holiday\b/);
    assert.match(css, /\.build-holiday-items\b/);
    assert.match(css, /\.build-tile\b/);
    assert.match(css, /\.build-tile\.is-empty\.is-locked\b/);
    assert.match(css, /\.build-tile\.is-empty\.is-active\b/);
    assert.match(css, /grid-template-columns:\s*repeat\(6,/);
    assert.match(css, /grid-template-columns:\s*repeat\(2,/);
    assert.match(css, /grid-template-columns:\s*repeat\(3,/);
    assert.match(css, /grid-template-columns:\s*repeat\(4,/);
    assert.match(css, /\.build-abilities li\.is-locked\b/);
    assert.match(css, /\.build-popover-locked\b/);
});
