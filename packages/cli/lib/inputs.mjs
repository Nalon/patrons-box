// Turning stored matches into server inputs, and running the server on one (module test and module dev).
import { spawn } from 'node:child_process';
import { cpSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { replayFile } from '@patrons-box/core';

export const mainScript = fileURLToPath(new URL('../../server/src/main.js', import.meta.url));
/** Live recordings with fewer fragments (3 s each, so 15 minutes) are partial: joined late or stopped early, they miss whole phases of a match. */
const FULL_RECORDING_FRAGMENTS = 300;

/** The server arguments for a stored match folder (CDN recording or retained replay), or null. */
export function storedInput(data, folder) {
    const dir = path.resolve(data, folder);
    if (!existsSync(dir)) return null;
    for (const fragments of [path.join(dir, 'recording', 'fragments'), path.join(dir, 'fragments')]) {
        const count = existsSync(fragments) ? new Set(readdirSync(fragments).map((name) => /^\d+/.exec(name)?.[0])).size : 0;
        if (count) return { kind: 'cdn', args: ['--archive', dir], label: `CDN recording ${path.basename(dir)}`, partial: count < FULL_RECORDING_FRAGMENTS };
    }
    const recording = path.join(dir, 'recording');
    if (existsSync(path.join(recording, 'replay.json'))) {
        const file = path.resolve(recording, JSON.parse(readFileSync(path.join(recording, 'replay.json'), 'utf8')).file);
        if (existsSync(file)) return { kind: 'replay', args: ['--demo', file], label: `replay ${path.basename(file)}` };
    }
    const dem = existsSync(recording) ? readdirSync(recording).find((name) => /\.dem(?:\.\w+)?$/i.test(name)) : null;
    if (dem) return { kind: 'replay', args: ['--demo', path.join(recording, dem)], label: `replay ${dem}` };
    return null;
}

const matchId = (name) => Number(/^\d+/.exec(name)?.[0] ?? 0);

/** The newest stored replay and live recording in a data folder (null when there is none). Match IDs only go up. */
function newestStored(data) {
    const candidates = { replay: [], cdn: [] };
    if (existsSync(data)) {
        for (const { name } of readdirSync(data, { withFileTypes: true }).filter((entry) => entry.isDirectory() && /^\d/.test(entry.name))) {
            const input = storedInput(data, name);
            if (!input) continue;
            let meta = {};
            try { meta = JSON.parse(readFileSync(path.join(data, name, 'meta.json'), 'utf8')); } catch { /* no details */ }
            // A live recording in any other state is still being written.
            if (input.kind === 'cdn' && meta.state && !['closed', 'ended', 'finished'].includes(meta.state)) continue;
            candidates[input.kind].push({ id: matchId(name), full: !input.partial, input });
        }
    }
    const downloads = path.dirname(replayFile(data, 1));
    for (const name of existsSync(downloads) ? readdirSync(downloads) : []) {
        if (/^\d+\.dem\.compressed$/.test(name)) candidates.replay.push({ id: matchId(name), full: true, input: { kind: 'replay', args: ['--demo', path.join(downloads, name)], label: `replay ${name}` } });
    }
    const newest = (list) => list.sort((a, b) => b.full - a.full || b.id - a.id)[0]?.input ?? null;
    return { replay: newest(candidates.replay), cdn: newest(candidates.cdn) };
}

/**
 * One replay and one live (CDN) recording to run a module on: the given files, or else the newest stored matches.
 * An input nobody has is `missing` and gets skipped; a given file that does not work is an `error`.
 */
export function testInputs(data, { replay, archive } = {}) {
    const stored = newestStored(data);
    const file = replay && path.resolve(replay);
    const folder = archive && path.resolve(archive);
    return [
        file
            ? existsSync(file) ? { kind: 'replay', args: ['--demo', file], label: `replay ${path.basename(file)}` } : { kind: 'replay', error: `There is no replay at ${file}` }
            : stored.replay ?? { kind: 'replay', missing: 'no stored replay. Download one with: npm start -- --match <match ID>, or pass --replay <file>' },
        folder
            ? storedInput(path.dirname(folder), path.basename(folder)) ?? { kind: 'cdn', error: `There is no recorded match in ${folder}` }
            : stored.cdn ?? { kind: 'cdn', missing: 'no recorded live match. Follow a live match in the app to record one, or pass --archive <folder>' },
    ];
}

/** Copy the hero portraits once, so screenshots don't download them. */
export function seedIcons(fromData, toData) {
    const icons = path.join(fromData, '_hero-icons');
    const target = path.join(toData, '_hero-icons');
    if (existsSync(icons) && !existsSync(target)) cpSync(icons, target, { recursive: true });
}

/** How long a server may take to start: seconds normally, more when many start at once. */
const START_TIMEOUT = 60_000;

/**
 * Start the server as a child process. Resolves once it answers HTTP. Without a `port` the server takes a free one
 * itself: picking one here first would leave a moment for another process to take it. `stdio: 'inherit'` needs a port.
 */
export async function startServer({ port = 0, data, input, modules, extra = [], stdio = 'pipe', observe = false }) {
    const child = spawn(process.execPath, [mainScript, '--port', String(port), '--data', data, ...(observe ? [] : ['--no-log']), '--no-retain', ...input.args, ...extra], {
        stdio: stdio === 'inherit' ? 'inherit' : ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, ...(modules ? { PATRONS_BOX_MODULES_DIR: modules } : {}) },
    });
    let output = '';
    child.stdout?.on('data', (chunk) => { output = (output + chunk).slice(-20_000); });
    child.stderr?.on('data', (chunk) => { output = (output + chunk).slice(-20_000); });
    const exited = new Promise((resolve) => child.once('exit', resolve));
    // The address the child itself printed, so a server that already had the port is never mistaken for it.
    const address = () => child.stdout ? /control: +(http:\/\/127\.0\.0\.1:\d+)\/control/.exec(output)?.[1] : `http://127.0.0.1:${port}`;
    const started = Date.now();
    let base;
    while (!base) {
        if (child.exitCode !== null) throw new Error(`The server exited:\n${output}`);
        if (Date.now() - started > START_TIMEOUT) {
            child.kill();
            throw new Error(`The server did not start in ${START_TIMEOUT / 1000} seconds:\n${output}`);
        }
        const candidate = address();
        try { if (candidate && await fetch(`${candidate}/api/state`)) base = candidate; } catch { /* not listening yet */ }
        if (!base) await delay(100);
    }
    return {
        base, child, exited, output: () => output,
        get: async (route) => (await fetch(base + route)).json(),
        async stop() { if (child.exitCode === null) { child.kill(); await exited; } },
    };
}

/** Wait until the server's match has been read to the end. */
export async function waitFinished(server, timeout = 15 * 60_000) {
    const started = Date.now();
    for (;;) {
        const state = await server.get('/api/state');
        const status = state.session?.status;
        if (['finished', 'ended'].includes(status?.state)) return state.session;
        if (status?.state === 'error') throw new Error(`Reading the match failed: ${status.reason}`);
        if (server.child.exitCode !== null) throw new Error(`The server exited:\n${server.output()}`);
        if (Date.now() - started > timeout) throw new Error('Timed out reading the match');
        await delay(500);
    }
}
