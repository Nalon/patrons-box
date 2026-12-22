import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaultDataDir } from '@patrons-box/core';

const { positionals: [action, target], values } = parseArgs({
    allowPositionals: true,
    options: {
        data: { type: 'string' }, modules: { type: 'string' }, output: { type: 'string' },
        yes: { type: 'boolean' }, 'approve-comms': { type: 'boolean' }, 'back-fill': { type: 'boolean' },
        kind: { type: 'string' }, name: { type: 'string' }, author: { type: 'string' }, github: { type: 'string' }, port: { type: 'string' }, update: { type: 'boolean' },
        'no-screenshots': { type: 'boolean' }, replay: { type: 'string' }, archive: { type: 'string' },
        match: { type: 'string' }, speed: { type: 'string' }, final: { type: 'boolean' },
    },
});

if (values.modules) process.env.PATRONS_BOX_MODULES_DIR = values.modules;
const { modulesRoot, registry, refreshModules } = await import('@patrons-box/server/modules');
const data = path.resolve(values.data ?? defaultDataDir);
const { ModuleManager } = await import('@patrons-box/server/module-manager');
const { Backfill } = await import('@patrons-box/server/backfill');
const manager = new ModuleManager({ registry, reload: refreshModules, backfill: new Backfill(values.data ?? defaultDataDir) });

const usage = `Usage: npm run module -- <command>
  new <id> [--kind sources|logic|analytics] [--name "Display name"] [--author <GitHub username>] [--github <repo URL>]   create a working module from a template
      (every module needs both; --author defaults to git config github.user, --github to this repo's GitHub folder for the module)
  dev <id> [--match <stored match folder>] [--speed 4] [--final] [--port 8790]   run it against a stored match, reloading on changes
  test <id> [--update] [--no-screenshots] [--replay <file>] [--archive <folder>]   check, run on your newest stored matches, screenshot
  pack <id> [--output <file.zip>]                       validate and make <id>-<version>.zip
  inspect|add|update <zip|folder|https URL> [--yes]     review or install a package
  list | enable <id> | disable <id> | remove <id> | prepare <id> --back-fill
Options: --data <dir> (default data/)  --modules <dir> (default modules/)`;

try {
    if (action === 'new' && target) {
        const { createModule } = await import('@patrons-box/server/authoring');
        const created = createModule({ id: target, kind: values.kind ?? 'sources', name: values.name, author: values.author ?? git('config', 'github.user'), github: values.github ?? hostedAt(target) });
        console.log(`Created ${path.relative(process.cwd(), created.dir) || created.dir} (${created.kind}) by ${created.author}, hosted at ${created.github}.`);
        if (created.kind === 'analytics') {
            console.log(`  Preview:  npm run module -- dev ${created.id}, then open a match in Matches or /m/${created.id}/inspect`);
        } else {
            console.log(`  Preview with demo data:  npm run module -- dev ${created.id}, then open the source with ?demo=1`);
        }
        console.log(`  Test it:                 npm run module -- test ${created.id}`);
        console.log(`\nA prompt you can give a coding agent:\n\n${created.prompt}`);
    } else if (action === 'test' && target) {
        const { testModule } = await import('./lib/module-test.mjs');
        const report = await testModule({
            id: target, modulesRoot, data, port: values.port ? Number(values.port) : undefined, update: values.update,
            screenshots: !values['no-screenshots'], replay: values.replay, archive: values.archive,
        });
        if (!report.ok) process.exitCode = 1;
    } else if (action === 'dev' && target) {
        await dev(target);
    } else if (action === 'pack' && target) {
        const built = await manager.pack(target, values.output);
        console.log(built.target);
        console.log(`SHA-256 ${built.checksum}`);
    } else if (['inspect', 'add', 'update'].includes(action) && target) {
        const { token, ...review } = await manager.inspect(target);
        try {
            console.log(JSON.stringify(review, null, 2));
            if (action !== 'inspect') {
                const approved = values.yes || await confirm();
                if (!approved) throw new Error('Install confirmation required. Review the package and confirm interactively or use --yes.');
                const installed = await manager.install({ token, checksum: review.checksum, commsApproved: values['approve-comms'] });
                console.log(`Installed ${installed.id} ${review.version}${installed.enabled ? '' : ' (turned off)'}`);
                if (values['back-fill'] && installed.enabled) await prepare(installed.id);
            }
        } finally {
            manager.discard(token);
        }
    } else if (action === 'prepare' && target && values['back-fill']) {
        await prepare(target);
    } else if (['enable', 'disable', 'remove'].includes(action) && target) {
        if (action === 'remove' && !values.yes && !await confirm('Remove the module and keep its saved data?')) throw new Error('Removal confirmation required');
        await manager.toggle(target, action);
        console.log(`${target} ${action === 'remove' ? 'removed' : action === 'enable' ? 'enabled' : 'disabled'}`);
    } else if (action === 'list') {
        console.log(JSON.stringify(manager.rows(), null, 2));
    } else {
        throw new Error(usage);
    }
} catch (error) {
    process.exitCode = 1;
    console.error(error.message);
}

async function confirm(question = 'Install this exact SHA-256 package?') {
    if (!process.stdin.isTTY) return false;
    const input = createInterface({ input: process.stdin, output: process.stdout });
    try { return /^y(?:es)?$/i.test((await input.question(`${question} [y/N] `)).trim()); }
    finally { input.close(); }
}

async function dev(id) {
    const { seedIcons, startServer, storedInput, testInputs } = await import('./lib/inputs.mjs');
    let input;
    if (values.match) {
        input = storedInput(data, values.match);
        if (!input) throw new Error(`No stored recording in ${path.join(data, values.match)}. Use a match folder that has recording/fragments or a retained replay`);
    } else if (values.archive || values.replay) {
        input = values.archive ? storedInput(path.dirname(path.resolve(values.archive)), path.basename(values.archive)) : { kind: 'replay', args: ['--demo', path.resolve(values.replay)], label: values.replay };
    } else {
        input = testInputs(data).reverse().find((candidate) => !candidate.missing);
        if (!input) throw new Error('No stored match found. Download one with: npm start -- --match <match ID>, or pass --match <stored match folder> (a folder in data/ with a recording)');
    }
    const scratch = path.join(os.tmpdir(), 'patrons-box-dev');
    mkdirSync(scratch, { recursive: true });
    seedIcons(data, scratch);
    const port = Number(values.port ?? 8790);
    console.log(`Playing the ${input.label} at ${values.final ? 'full speed' : `${values.speed ?? 1}x`} on http://127.0.0.1:${port}/control (Ctrl+C to stop).`);
    console.log(`Edits to modules/${id}/ reload the module and rebuild its state; open pages refresh themselves.`);
    const server = await startServer({
        port, data: scratch, input, modules: modulesRoot, stdio: 'inherit',
        extra: ['--dev', id, ...(values.final ? ['--final'] : ['--speed', String(Number(values.speed ?? 1) || 1)])],
    });
    process.on('SIGINT', () => server.stop().then(() => process.exit(0)));
    await server.exited;
}

async function prepare(id) {
    const status = await manager.prepare(id);
    console.log(JSON.stringify(status, null, 2));
    if (status.state === 'error') process.exitCode = 1;
}

/** Output of a git command for `module new` defaults, or undefined. */
function git(...args) {
    try {
        return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || undefined;
    } catch {
        return undefined;
    }
}

/** The default --github link: the new module's folder in this checkout's GitHub origin, on its default branch. */
function hostedAt(id) {
    const origin = git('remote', 'get-url', 'origin')?.match(/github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?$/);
    const top = git('rev-parse', '--show-toplevel');
    if (!origin || !top) return undefined;
    const branch = git('symbolic-ref', '--short', 'refs/remotes/origin/HEAD')?.replace(/^origin\//, '') ?? git('branch', '--show-current');
    const folder = path.relative(top, path.join(modulesRoot, id)).split(path.sep).join('/');
    if (!branch || folder.startsWith('..') || path.isAbsolute(folder)) return `https://github.com/${origin[1]}/${origin[2]}`;
    return `https://github.com/${origin[1]}/${origin[2]}/tree/${branch}/${folder}`;
}
