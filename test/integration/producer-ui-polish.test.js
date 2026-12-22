import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { freePort, startServer } from '../../packages/cli/lib/inputs.mjs';
import { materializeMatchLibrary } from '../fixtures/match-library/materialize.mjs';
import { matchSearchParts, matchesSearch, searchTerms } from '../../packages/ui/src/lib/search.ts';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const uiSrc = path.join(repoRoot, 'packages/ui/src');
const readUi = (...parts) => readFileSync(path.join(uiSrc, ...parts), 'utf8');

function walk(dir) {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (
        entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]
    ));
}

test('match search: every term must hit ids, annotations, teams, roster names or hero IDs', () => {
    const match = {
        id: '151783842', folder: '151783842-demo', kind: 'demo', state: 'finished',
        teamNames: { 2: 'Copper', 3: 'Indigo' }, tags: ['scrim', 'week-3'], series: 'Spring Cup', opponent: 'Rivals',
    };
    const parts = matchSearchParts(match, { players: ['Alpha Carry'], heroes: [12] });
    assert.equal(matchesSearch(parts, searchTerms('')), true);
    assert.equal(matchesSearch(parts, searchTerms('1517')), true);
    assert.equal(matchesSearch(parts, searchTerms('copper SCRIM')), true);
    assert.equal(matchesSearch(parts, searchTerms('alpha carry')), true);
    assert.equal(matchesSearch(parts, searchTerms('hero #12')), true);
    assert.equal(matchesSearch(parts, searchTerms('spring rivals')), true);
    assert.equal(matchesSearch(parts, searchTerms('copper lakers')), false);
});

test('GET /api/matches/search-index lists roster names and hero IDs per stored match', async (t) => {
    const library = materializeMatchLibrary();
    const modules = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-search-modules-'));
    let server;
    t.after(async () => { await server?.stop(); library.cleanup(); rmSync(modules, { recursive: true, force: true }); });
    server = await startServer({ port: await freePort(), data: library.dataDir, modules, input: { args: [] } });
    const { matches } = await server.get('/api/matches/search-index');
    const byFolder = new Map(matches.map((row) => [row.folder, row]));
    assert.deepEqual([...byFolder.keys()].sort(), ['alpha-demo', 'beta-demo']);
    assert.ok(byFolder.get('alpha-demo').players.includes('Alpha Carry'));
    assert.ok(byFolder.get('beta-demo').players.includes('ACarry_alt'));
    assert.deepEqual(byFolder.get('alpha-demo').heroes, [1, 2, 3, 4]);
});

test('producer SPA: split brand, Following switch, pin controls, and no inline styles', () => {
    const shell = readUi('layout/AppShell.tsx');
    assert.match(shell, /className="brand-logo"[\s\S]*onClick=\{onLogoClick\}/);
    assert.match(shell, /<Link to="\/" className="brand-copy"/);
    assert.doesNotMatch(shell, /className="brand"\s*\n?\s*onClick/);
    assert.match(shell, /role="switch"/);
    assert.match(shell, /'stop-follow' : 'follow'/);

    const matches = readUi('pages/MatchesPage.tsx');
    assert.match(matches, /id="match-search"/);
    assert.match(matches, /command\('overlay'/);
    assert.match(matches, /aria-pressed=\{pinned\}/);

    const modules = readUi('pages/ModulesPage.tsx');
    assert.match(modules, /id="module-search"/);
    assert.match(modules, /card-grid module-grid/);

    const banner = readUi('studio/MatchBanner.tsx');
    assert.match(banner, /id="match-banner"/);
    assert.match(banner, /command\('overlay', \{ match: folder \}\)/);
    assert.match(readUi('pages/StudioPage.tsx'), /<MatchBanner \/>/);

    assert.match(matches, /id="match-compare"/);

    for (const file of walk(uiSrc).filter((name) => name.endsWith('.tsx'))) {
        assert.doesNotMatch(readFileSync(file, 'utf8'), /style=\{\{/, `${path.relative(repoRoot, file)} must not use inline styles (CSP style-src 'self')`);
    }
});

test('team tokens stay true Amber / Sapphire in both themes', () => {
    const tokens = readUi('styles/tokens.css');
    const block = (selector) => {
        const start = tokens.indexOf(selector);
        return tokens.slice(start, tokens.indexOf('}', start));
    };
    for (const theme of [block(':root,\n[data-theme="hidden-king"]'), block('[data-theme="archmother"]')]) {
        assert.match(theme, /--team-amber: #ffab40;/);
        assert.match(theme, /--team-sapphire: #70bfff;/);
        assert.match(theme, /--team-sapphire-text: #b4ddff;/);
        assert.match(theme, /--team-sapphire-surface: #173852;/);
        assert.match(theme, /--team-sapphire-field: #101d2b;/);
        assert.match(theme, /--team-sapphire-border: #346c96;/);
    }
});

test('inspection shell forwards page query params (e.g. matches=) into the embedded page', () => {
    const shell = readFileSync(path.join(repoRoot, 'packages/server/public/inspection-shell.js'), 'utf8');
    assert.match(shell, /const carried = new URLSearchParams\(location\.search\)/);
    assert.match(shell, /for \(const \[key, value\] of carried\) url\.searchParams\.append/);
});
