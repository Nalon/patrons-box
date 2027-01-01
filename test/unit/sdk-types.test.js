import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createModule } from '../../packages/server/src/modules/authoring.js';

const compiler = createRequire(import.meta.url).resolve('typescript/bin/tsc');
const types = fileURLToPath(new URL('../../packages/sdk/module.d.ts', import.meta.url));

/** Type-check files the way a module's jsconfig.json does. Returns the compiler's errors. */
async function check(t, files, { strict = true, directory = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-types-')) } = {}) {
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    for (const [name, text] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(directory, name)), { recursive: true });
        writeFileSync(path.join(directory, name), text);
    }
    writeFileSync(path.join(directory, 'tsconfig.json'), JSON.stringify({
        compilerOptions: {
            allowJs: true, checkJs: true, noEmit: true, strict, target: 'es2022', module: 'esnext', moduleResolution: 'bundler',
            lib: ['es2022', 'dom'], types: [], paths: { '/sdk/module.js': [types] },
        },
        include: ['**/*.ts', '**/*.js'],
    }));
    return new Promise((resolve) => {
        execFile(process.execPath, [compiler, '--noEmit', '-p', directory], { cwd: directory }, (error, stdout, stderr) => resolve(error ? stdout + stderr || error.message : ''));
    });
}

const SAME = 'type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;\nconst same = <A, B>(_: Same<A, B>) => {};\n';

test('connect<State>() types m.state, m.stateFor() and what listens to them', async (t) => {
    assert.equal(await check(t, {
        'typed.ts': `import { connect, ui, type HistoryPage, type KillsRecord, type ModuleClient } from '/sdk/module.js';
${SAME}
interface State { players: Record<string, { kills: number }>; total: number }
const m = await connect<State>();
same<typeof m, ModuleClient<State>>(true);
same<typeof m.state, State | null>(true);
const other = await m.stateFor('300-demo', { forceRefresh: true });
same<typeof other, State | null>(true);
const kills: number = (await m.stateFor('300-demo'))?.players['1']?.kills ?? 0;
m.on('$state', (state) => same<typeof state, State | null>(true));
m.on('$reset', (client) => same<typeof client, ModuleClient<State>>(true));
ui.statsAsOf(m, document.body);
const build = ui.buildAt([], 1, 121);
same<typeof build.hasData, boolean>(true);
same<typeof build.totalApSpent, number>(true);
same<typeof build.items.weapon, import('/sdk/module.js').BuildItem[]>(true);
same<typeof build.orderedItems, import('/sdk/module.js').BuildItem[]>(true);
same<typeof build.mainItems, import('/sdk/module.js').BuildItem[]>(true);
same<typeof build.holidayItems, import('/sdk/module.js').BuildItem[]>(true);
same<typeof build.activeItems, import('/sdk/module.js').BuildItem[]>(true);
same<typeof build.isHolidayEvent, boolean>(true);
same<typeof build.maxActiveSlots, 4 | 5>(true);
same<typeof build.unlockedFlexSlots, number>(true);
same<typeof build.unlockedMainSlots, number>(true);
const withFlex = ui.buildAt([], 1, 121, { gameEvents: [], team: 2 });
same<typeof withFlex.unlockedFlexSlots, number>(true);
const withObjectives = ui.buildAt([], 1, 121, { objectives: [], team: 2 });
same<typeof withObjectives.unlockedFlexSlots, number>(true);
const withBoth = ui.buildAt([], 1, 121, { objectives: [], gameEvents: [], team: 2 });
same<typeof withBoth.unlockedMainSlots, number>(true);
const withHero = ui.buildAt([], 1, 121, { hero: 2, team: 2 });
same<typeof withHero.abilities, import('/sdk/module.js').BuildAbility[]>(true);
same<typeof build.abilities, import('/sdk/module.js').BuildAbility[]>(true);
const sampleItem: import('/sdk/module.js').BuildItem = {
    id: 1, name: 'Test', slot: 'weapon', tier: 1, cost: 800, active: false, holiday: false,
};
same<typeof sampleItem.active, boolean>(true);
same<typeof sampleItem.holiday, boolean>(true);
const sampleAbility: import('/sdk/module.js').BuildAbility = { id: 1, name: 'Test', unlocked: false, tier: 0, apSpent: 0 };
same<typeof sampleAbility.unlocked, boolean>(true);
const icon: string = ui.itemIcon(1548066885);
same<typeof icon, string>(true);
const named: string = ui.itemName(1548066885);
same<typeof named, string>(true);
const hover = ui.buildHover(m);
hover.show(1, { clock: null });
hover.hide();
const hit: number | null = ui.hitTestHero([{ player: 1, x: 10, y: 10, r: 5 }], 10, 10);
same<typeof hit, number | null>(true);
// @ts-expect-error a field the state does not have
m.state?.missing;
// @ts-expect-error null until the match has a state
m.state.total;
// @ts-expect-error not an option
m.stateFor('300-demo', { refresh: true });

const all = await m.historyAll('kills', { from: 0, to: 600, after: 'cursor', limit: 500, maxPages: 10, forceRefresh: true });
same<typeof all, KillsRecord[]>(true);
const elsewhere = await m.historyForAll('300-demo', 'kills');
same<typeof elsewhere, KillsRecord[]>(true);
const page = await m.historyPage('kills', { cursor: 'cursor' });
same<typeof page, HistoryPage<KillsRecord>>(true);
const drops = await m.historyAll('soul-tracker.drop');
drops[0].tick.toFixed();
export { kills };
`,
        'untyped.ts': `import { connect, type ModuleClient } from '/sdk/module.js';
${SAME}
const m = await connect();
same<typeof m, ModuleClient>(true);
same<typeof m.state, unknown>(true);
same<Awaited<ReturnType<typeof m.stateFor>>, unknown>(true);
// @ts-expect-error unknown has to be narrowed first
m.state.total;
export {};
`,
        'page.js': `import { connect } from '/sdk/module.js';
/** @typedef {{ total: number }} State */
/** @type {import('/sdk/module.js').ModuleClient<State>} */
const m = await connect();
/** @type {number | undefined} */
export const total = m.state?.total;
/** @type {number | undefined} */
export const other = (await m.stateFor('300-demo'))?.total;
// @ts-expect-error a field the state does not have
m.state?.missing;

/** A helper written before the client took a type. @param {import('/sdk/module.js').ModuleClient} client */
export const old = (client) => client.state?.anything.at.all;
old(m);
`,
    }), '');
});

test('the check notices a wrong type', async (t) => {
    const errors = await check(t, { 'wrong.ts': "import { connect } from '/sdk/module.js';\nconst m = await connect<{ total: number }>();\nexport const total: string = m.state!.total;\n" });
    assert.match(errors, /wrong\.ts\(3,14\): error TS2322: Type 'number' is not assignable to type 'string'/);
});

test('new modules type-check as scaffolded', async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-types-'));
    for (const kind of ['sources', 'logic', 'analytics']) createModule({ id: `new-${kind}`, kind, author: 'test-author', github: 'https://github.com/test-author/modules', root });
    assert.equal(await check(t, {}, { strict: false, directory: root }), '');
});
