import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { freePort, startServer } from '../../packages/cli/lib/inputs.mjs';

const library = fileURLToPath(new URL('../fixtures/match-library/matches', import.meta.url));
const configOf = (html, name) => JSON.parse(Buffer.from(new RegExp(`<meta name="${name}" content="([\\w-]+)">`).exec(html)[1], 'base64url').toString('utf8'));

test('a report only gets as many matches as it declares, and only ones it can read', async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-report-matches-'));
    let server;
    t.after(async () => { await server?.stop(); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
    const data = path.join(root, 'data');
    cpSync(library, data, { recursive: true });
    mkdirSync(path.join(data, '900_1'));
    writeFileSync(path.join(data, '900_1', 'meta.json'), JSON.stringify({ id: '900_1', kind: 'broadcast', state: 'ended' }));
    const folder = path.join(root, 'modules', 'form');
    mkdirSync(path.join(folder, 'control'), { recursive: true });
    for (const name of ['one', 'more']) writeFileSync(path.join(folder, 'control', `${name}.html`), `<!doctype html><title>${name}</title>`);
    writeFileSync(path.join(folder, 'module.json'), JSON.stringify({
        id: 'form', name: 'Form', version: '1.0.0', api: '^1.0.0', author: 'test-author', github: 'https://github.com/test-author/modules', description: 'A module made for this test', kind: 'sources',
        data: { use: ['match', 'players'], inputs: ['replay'] }, sources: [],
        inspection: [{ id: 'one', title: 'One', page: 'control/one.html' }, { id: 'more', title: 'More', page: 'control/more.html', matches: 'many' }],
    }));
    writeFileSync(path.join(root, 'modules.lock.json'), JSON.stringify({ version: 1, modules: { form: { enabled: true } } }));
    server = await startServer({ port: await freePort(), data, modules: path.join(root, 'modules'), input: { args: [] } });

    const open = async (route, dest = 'iframe') => {
        const response = await fetch(`${server.base}/m/form/${route}`, { headers: { 'sec-fetch-dest': dest } });
        assert.equal(response.status, 200);
        const url = new URL(response.url);
        return { html: await response.text(), match: url.searchParams.get('match'), matches: url.searchParams.get('matches'), theme: url.searchParams.get('theme') };
    };
    const selected = ({ html }) => { const { match, matches } = configOf(html, 'patrons-box-module'); return { match, matches }; };
    const both = 'alpha-demo,beta-demo';

    const many = await open(`inspect-more?matches=${both}&embed=1`);
    assert.deepEqual(selected(many), { match: null, matches: ['alpha-demo', 'beta-demo'] });

    const single = await open(`inspect-one?matches=${both}&theme=hidden-king&embed=1`);
    assert.deepEqual(selected(single), { match: 'alpha-demo', matches: ['alpha-demo'] });
    assert.deepEqual([single.match, single.matches, single.theme], ['alpha-demo', null, 'hidden-king'], 'the address says so too');

    // A broadcast this replay-only module can't read, a folder that is gone and a repeated one are left out.
    const mixed = await open('inspect-more?matches=900_1,alpha-demo,gone,alpha-demo,beta-demo&embed=1');
    assert.deepEqual(selected(mixed).matches, ['alpha-demo', 'beta-demo']);
    assert.deepEqual(selected(await open('inspect-more?matches=beta-demo&embed=1')), { match: 'beta-demo', matches: ['beta-demo'] });
    assert.deepEqual(selected(await open('inspect-more?embed=1')).matches, []);

    const shell = configOf((await open(`inspect-one?matches=${both},gone`, 'document')).html, 'patrons-box-inspection-shell');
    assert.deepEqual(shell.matches, ['alpha-demo', 'beta-demo'], 'kept for the tab that shows several');
    assert.equal(shell.left, 1);
    assert.deepEqual(shell.inputs, ['replay']);
    assert.deepEqual(shell.pages.map(({ id, matches }) => [id, matches]), [['one', 'single'], ['more', 'many']]);

    const { modules } = await server.get('/api/modules');
    assert.deepEqual(modules[0].inspections.map(({ matches }) => matches), ['single', 'many']);
});

// compare.js imports the SDK by its served address, so the merge is checked on its own source.
for (const id of ['soul-tracker', 'parry-tracker']) {
    test(`${id}: players are joined by account across matches, or by name where there is none`, async () => {
        const { readFileSync } = await import('node:fs');
        const source = readFileSync(new URL(`../../modules/${id}/control/compare.js`, import.meta.url), 'utf8');
        const body = /export (function mergePlayers[\s\S]*?\n\})\r?\n/.exec(source)[1];
        const { mergePlayers } = await import(`data:text/javascript,${encodeURIComponent(`export ${body}`)}`);
        const rows = mergePlayers([
            { folder: 'a', players: [{ player: 1, name: 'Ann' }, { player: 2, name: 'Bo' }, { player: 3, name: 'Bo' }, { player: 4, name: 'Player 4' }] },
            { folder: 'b', players: [{ player: 7, name: 'Ann' }, { player: 8, name: 'Bo' }, { player: 4, name: 'Player 4' }] },
        ]);
        assert.deepEqual(rows.map((row) => [row.name, [...row.in].map(([folder, { player }]) => folder + player)]), [
            ['Ann', ['a1', 'b7']], ['Bo', ['a2', 'b8']], ['Bo', ['a3']], ['Player 4', ['a4']], ['Player 4', ['b4']],
        ]);
        const known = mergePlayers([
            { folder: 'a', players: [{ player: 1, name: 'Ann', accountId: '11' }, { player: 2, name: 'Bo', accountId: '12' }] },
            { folder: 'b', players: [{ player: 5, name: 'Renamed', accountId: '11' }, { player: 6, name: 'Bo', accountId: '99' }] },
            { folder: 'c', players: [{ player: 3, name: 'Ann' }] }, // read before IDs were saved
        ]);
        assert.deepEqual(known.map((row) => [row.name, [...row.in].map(([folder, { player }]) => folder + player)]), [
            ['Ann', ['a1', 'b5', 'c3']], ['Bo', ['a2']], ['Bo', ['b6']],
        ]);
    });
}
