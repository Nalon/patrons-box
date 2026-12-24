// npm run module -- test <id>: the module author's feedback loop (docs/module-guide.md, "Test").
//   1. static checks (manifest, files, paths, data items and requests)
//   2. runs the module on a stored replay and a recorded live (CDN) match through the real server, skipping an input nobody has
//   3. reports load and Logic errors, records delivered, events and state, extra extraction size
//   4. compares with test/expect.json, and saves screenshots of every source (live and demo data) and inspection page
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { checkModule } from '@patrons-box/server/check';
import { inspectionPages } from '@patrons-box/server/modules';
import { launchBrowser } from './headless.mjs';
import { freePort, seedIcons, startServer, testInputs, waitFinished } from './inputs.mjs';

const mb = (bytes) => `${(bytes / 1e6).toFixed(bytes < 1e5 ? 3 : 2)} MB`;
const readJson = (file, fallback = null) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; } };
const short = (value, length = 600) => { const text = JSON.stringify(value); return text && text.length > length ? `${text.slice(0, length)}…` : text; };

function within(actual, expected) {
    if (typeof expected === 'number') return actual === expected;
    if (Array.isArray(expected)) return (expected[0] == null || actual >= expected[0]) && (expected[1] == null || actual <= expected[1]);
    return true;
}

// Every key in `expected` must equal the same key in `actual`; objects compare recursively, arrays exactly.
function partialEqual(actual, expected, at = 'state') {
    if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
        if (!actual || typeof actual !== 'object') return [`${at} is ${short(actual, 80)}, expected an object`];
        return Object.entries(expected).flatMap(([key, value]) => partialEqual(actual[key], value, `${at}.${key}`));
    }
    return JSON.stringify(actual) === JSON.stringify(expected) ? [] : [`${at} is ${short(actual, 80)}, expected ${short(expected, 80)}`];
}

function compare(result, expected) {
    if (!expected) return [];
    const failures = [];
    for (const [section, counts] of [['records', result.records], ['events', result.events]]) {
        for (const [item, spec] of Object.entries(expected[section] ?? {})) {
            const actual = counts[item] ?? 0;
            if (!within(actual, spec)) failures.push(`${section}.${item} is ${actual}, expected ${JSON.stringify(spec)}`);
        }
    }
    if (expected.state) failures.push(...partialEqual(result.state, expected.state));
    return failures;
}

async function runInput({ input, id, manifest, requests, work, data, modules, port, browser, demo }) {
    const result = { input: input.kind, label: input.label, ok: true, problems: [], records: {}, events: {}, state: null, extraction: {}, screenshots: [] };
    const fail = (message) => { result.ok = false; result.problems.push(message); };
    const scratch = path.join(work, 'data');
    mkdirSync(scratch, { recursive: true });
    for (const entry of readdirSync(scratch)) if (!entry.startsWith('_')) rmSync(path.join(scratch, entry), { recursive: true, force: true });
    seedIcons(data, scratch);
    const started = Date.now();
    const server = await startServer({ port, data: scratch, input, modules, extra: ['--final', '--dev', id] });
    try {
        const session = await waitFinished(server);
        result.seconds = Math.round((Date.now() - started) / 1000);
        const listing = await server.get('/api/modules');
        const loadError = listing.errors.find((entry) => entry.id === id);
        if (loadError) fail(`The module did not load: ${loadError.error}`);
        const health = listing.health.find((entry) => entry.id === id);
        if (health?.errors) fail(`The server script threw ${health.errors} time(s)${health.disabled ? ' and was switched off for this match' : ''}: ${health.messages.join(' || ')}`);
        if (health?.slow) result.problems.push(`warning: ${health.slow} server script call(s) took over 50 ms`);
        if (!manifest.data.inputs.includes(input.kind)) result.problems.push(`warning: the manifest does not list ${input.kind} in data.inputs, so the module is off for this input`);

        // What the module received, made and costs.
        const index = readJson(path.join(session.dir, 'extract', 'index.json'), { items: {}, requests: [] });
        for (const item of manifest.data.use) if (index.items[item]) result.records[item] = index.items[item].records;
        for (const request of requests.values()) {
            const row = index.requests?.find((entry) => entry.hash === request.hash);
            result.records[request.as] = row?.records ?? 0;
            result.extraction[request.as] = row?.bytes ?? 0;
        }
        const empty = Object.keys(result.records).filter((item) => !result.records[item]);
        if (empty.length) result.problems.push(`warning: nothing recorded for ${empty.join(', ')} in this match. Normal if it did not happen; after a game patch, check that the game still sends it`);
        result.extractionTotal = Object.values(result.extraction).reduce((sum, bytes) => sum + bytes, 0);
        const moduleDir = path.join(session.dir, 'modules', id);
        result.state = readJson(path.join(moduleDir, 'state.json'));
        for (const event of readJson(path.join(moduleDir, 'module-events.json'), [])) result.events[event.item] = (result.events[event.item] ?? 0) + 1;

        // Screenshots: every source on this input's data, then demo data once. Inspection pages show this
        // recording as Match details does (about 800 px wide); they have no demo mode. Analytics-only
        // modules (sources: []) still screenshot their inspection page and optional control panel.
        const pages = [...manifest.sources.map((source) => ({ id: source.id, size: source.size }))];
        if (manifest.control) pages.push({ id: 'control', size: [480, 240] });
        const inspect = `?match=${encodeURIComponent(path.basename(session.dir))}&theme=archmother&embed=1`;
        // A report that shows several matches also has to draw two: this recording twice, since a test runs on one.
        const reports = inspectionPages(manifest);
        const copies = browser && reports.some(({ matches }) => matches === 'many') ? ['a', 'b'].map((name) => `${path.basename(session.dir)}-${name}`) : [];
        for (const name of copies) cpSync(session.dir, path.join(scratch, name), { recursive: true, filter: (file) => path.basename(file) !== 'recording' });
        const shots = [...pages.map((page) => ({ ...page, query: '', name: `${input.kind}-${page.id}` })),
            ...reports.map(({ route }) => ({ id: route, size: [800, 600], query: inspect, name: `${input.kind}-${route}` })),
            ...reports.filter(({ matches }) => copies.length && matches === 'many').map(({ route }) => ({ id: route, size: [800, 600], query: `?matches=${copies.map(encodeURIComponent).join(',')}&theme=archmother&embed=1`, name: `${input.kind}-${route}-several` })),
            ...(demo ? pages.filter((page) => page.id !== 'control').map((page) => ({ ...page, query: '?demo=1', name: `demo-${page.id}` })) : [])];
        if (browser) {
            mkdirSync(path.join(work, 'screenshots'), { recursive: true });
            for (const shot of shots) {
                const file = path.join(work, 'screenshots', `${shot.name}.png`);
                const { problems } = await browser.screenshot(`${server.base}/m/${id}/${shot.id}${shot.query}`, { width: shot.size[0], height: shot.size[1], file });
                result.screenshots.push(file);
                for (const problem of problems) fail(`${shot.name}: ${problem}`);
            }
        }
    } catch (error) {
        fail(error.message);
    } finally {
        await server.stop();
    }
    return result;
}

export async function testModule({ id, modulesRoot, data, port, update = false, screenshots = true, replay, archive, log = console.log }) {
    const dir = path.join(modulesRoot, id);
    if (!existsSync(dir)) throw new Error(`No module folder ${dir}. Create one with: npm run module -- new ${id}`);
    const work = path.join(modulesRoot, '.test-output', id);
    mkdirSync(work, { recursive: true });
    rmSync(path.join(work, 'screenshots'), { recursive: true, force: true });
    const report = { module: id, ok: true, checks: null, inputs: [] };

    log(`Checking ${id}…`);
    const check = await checkModule(dir);
    report.checks = { errors: check.errors, warnings: check.warnings };
    for (const error of check.errors) log(`  ✖ ${error}`);
    for (const warning of check.warnings) log(`  ⚠ ${warning}`);
    if (!check.ok) {
        report.ok = false;
        writeFileSync(path.join(work, 'report.json'), JSON.stringify(report, null, 2));
        log(`\nFAILED: fix the errors above, then run the test again. Report: ${path.join(work, 'report.json')}`);
        return report;
    }
    log(`  ✔ manifest, files and paths${check.warnings.length ? ` (${check.warnings.length} warning(s))` : ''}`);
    const { manifest, requests } = check;
    for (const request of requests.values()) {
        log(`  request ${request.as}: about ${['replay', 'cdn'].filter((input) => request.size[input]?.bytes != null).map((input) => `${mb(request.size[input].bytes)} per match on ${input}`).join(', ') || 'size unknown'} (reference estimate)`);
    }

    const expectFile = path.join(dir, 'test', 'expect.json');
    const expected = readJson(expectFile);
    let browser = null;
    if (screenshots) {
        try { browser = await launchBrowser(); } catch (error) { log(`  ⚠ ${error.message}; screenshots skipped`); }
    }
    try {
        let first = true;
        for (const input of testInputs(data, { replay, archive })) {
            if (input.error) {
                report.ok = false;
                report.inputs.push({ input: input.kind, ok: false, problems: [input.error] });
                log(`\n✖ ${input.kind}: ${input.error}`);
                continue;
            }
            if (input.missing) {
                report.inputs.push({ input: input.kind, ok: true, skipped: true, problems: [`skipped: ${input.missing}`] });
                log(`\n⊘ ${input.kind}: skipped, ${input.missing}`);
                continue;
            }
            log(`\nRunning on the ${input.label} (all at once; about half a minute)…`);
            const result = await runInput({ input, id, manifest, requests, work, data, modules: modulesRoot, port: port ?? await freePort(), browser, demo: first });
            first = false;
            // With --update the expectations are being rewritten from this run, so the old ones are not checked.
            const failures = update ? [] : compare(result, expected?.[input.kind]);
            for (const failure of failures) {
                // A few minutes of a match can miss anything, so they prove nothing about the module.
                if (input.partial) result.problems.push(`warning: expect.json: ${failure} (not counted: this recording holds only part of a match)`);
                else { result.ok = false; result.problems.push(`expect.json: ${failure}`); }
            }
            report.ok &&= result.ok;
            report.inputs.push(result);
            print(result, log);
        }
    } finally {
        await browser?.close();
    }

    if (update) {
        // An input that was skipped keeps its expectations.
        const next = { ...expected };
        for (const result of report.inputs.filter((entry) => entry.records)) {
            // Only "at least one": the next run may be on another match.
            const seen = (counts) => Object.fromEntries(Object.entries(counts).filter(([, count]) => count).map(([item]) => [item, [1, null]]));
            const records = seen(result.records);
            const events = seen(result.events);
            next[result.input] = { records, ...(Object.keys(events).length ? { events } : {}) };
        }
        mkdirSync(path.dirname(expectFile), { recursive: true });
        writeFileSync(expectFile, `${JSON.stringify(next, null, 2).replace(/\[\s+([^\s,[\]]+),\s+([^\s,[\]]+)\s+\]/g, '[$1, $2]')}\n`);
        log(`\nWrote ${expectFile} from these results: at least one of every record and event seen. Remove the ones a normal match can go without.`);
    }
    writeFileSync(path.join(work, 'report.json'), JSON.stringify(report, null, 2));
    if (report.ok && report.inputs.every((entry) => entry.skipped)) log('\n⚠ Only the files were checked: there was no match to run the module on.');
    log(`\n${report.ok ? 'PASSED' : 'FAILED'}. Report: ${path.join(work, 'report.json')}`);
    return report;
}

function print(result, log) {
    log(`${result.ok ? '✔' : '✖'} ${result.label}${result.seconds != null ? ` (${result.seconds} s)` : ''}`);
    for (const problem of result.problems) log(`  ${problem.startsWith('warning:') ? '⚠' : '✖'} ${problem.replace(/^warning: /, '')}`);
    const records = Object.entries(result.records).map(([item, count]) => `${item} ${count}`).join(', ');
    if (records) log(`  records: ${records}`);
    const events = Object.entries(result.events).map(([item, count]) => `${item} ${count}`).join(', ');
    if (events) log(`  module events: ${events}`);
    if (result.state != null) log(`  state: ${short(result.state)}`);
    if (Object.keys(result.extraction).length) log(`  extra extraction: ${Object.entries(result.extraction).map(([name, bytes]) => `${name} ${mb(bytes)}`).join(', ')} (total ${mb(result.extractionTotal)})`);
    for (const file of result.screenshots) log(`  screenshot: ${file}`);
}
