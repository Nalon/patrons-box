// `npm run reextract`: what it copies first, and what is left after a run that failed or was cut off.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { extractRecording, findRecording, makeMatchLayout, reextractMatch, retainReplay, writeJson } from '@patrons-box/core';
import { MatchBackup } from '../../packages/cli/lib/reextract-backup.mjs';

const fixture = fileURLToPath(new URL('../fixtures/soultest.dem', import.meta.url));
const script = fileURLToPath(new URL('../../packages/cli/reextract.mjs', import.meta.url));

/** A data folder with matches that were read before, with fewer streams than a re-extract writes. */
async function prepare(t, ids) {
    const data = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-reextract-backup-'));
    t.after(() => rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
    for (const id of ids) {
        const dir = path.join(data, `${id}-demo`);
        makeMatchLayout(dir);
        retainReplay(dir, data, id, fixture);
        await extractRecording(findRecording(dir, data), dir, { items: ['kills'] });
        writeJson(path.join(dir, 'meta.json'), { id, kind: 'demo', state: 'finished', startedAt: 42, tags: ['scrim'], notes: `Notes of ${id}`, teamNames: { 2: 'Us', 3: 'Them' } });
    }
    return data;
}

/** Contents of extract/ and meta.json by path. */
function contents(dir) {
    const files = ['meta.json', ...readdirSync(path.join(dir, 'extract'), { recursive: true }).map((file) => path.join('extract', file))];
    return Object.fromEntries(files.filter((file) => statSync(path.join(dir, file)).isFile()).sort().map((file) => [file, readFileSync(path.join(dir, file)).toString('base64')]));
}

function reextract(data, folders = []) {
    const child = spawn(process.execPath, [script, '--data', data, ...folders], { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    return { child, exited: new Promise((resolve) => child.once('close', (code) => resolve({ code, output }))) };
}

function onlyRun(data) {
    const runs = readdirSync(path.join(data, '_reextract-backup'));
    assert.equal(runs.length, 1);
    return path.join(data, '_reextract-backup', runs[0]);
}

const leftovers = (dir) => readdirSync(dir).filter((name) => name.startsWith('.'));

test('reextract copies extract/ and meta.json before it replaces them', async (t) => {
    const data = await prepare(t, ['501']);
    const match = path.join(data, '501-demo');
    const before = contents(match);

    const { code, output } = await reextract(data).exited;
    assert.equal(code, 0, output);
    const run = onlyRun(data);
    assert.ok(output.includes(run), 'it says where the backup is');
    assert.deepEqual(readdirSync(run), ['501-demo']);
    assert.deepEqual(contents(path.join(run, '501-demo')), before);

    const index = JSON.parse(readFileSync(path.join(match, 'extract', 'index.json'), 'utf8'));
    assert.equal(index.status, 'complete');
    assert.ok(index.standardItems.includes('damage'), 'the match itself was rebuilt');
    const meta = JSON.parse(readFileSync(path.join(match, 'meta.json'), 'utf8'));
    assert.deepEqual([meta.tags, meta.notes, meta.startedAt], [['scrim'], 'Notes of 501', 42]);
    assert.deepEqual(leftovers(match), []);
});

test('a match that cannot be re-extracted stays as it was, and the others are still done', async (t) => {
    const data = await prepare(t, ['501', '502', '503']);
    const [broken, good, unrecorded] = ['501-demo', '502-demo', '503-demo'].map((name) => path.join(data, name));
    const recording = findRecording(broken, data).input;
    rmSync(recording);
    writeFileSync(recording, 'not a replay');
    rmSync(path.join(unrecorded, 'recording'), { recursive: true });
    const before = [contents(broken), contents(unrecorded)];

    const { code, output } = await reextract(data).exited;
    assert.equal(code, 1);
    assert.match(output, /501-demo: /);
    assert.match(output, /503-demo: No recording retained/);
    assert.deepEqual([contents(broken), contents(unrecorded)], before);
    assert.deepEqual(contents(path.join(onlyRun(data), '501-demo')), before[0]);
    assert.deepEqual(leftovers(broken), []);
    assert.ok(JSON.parse(readFileSync(path.join(good, 'extract', 'index.json'), 'utf8')).standardItems.includes('damage'));
});

test('interrupting reextract keeps the match', { skip: process.platform === 'win32' && 'Windows ends the process without a signal' }, async (t) => {
    const data = await prepare(t, ['501', '502']);
    const matches = ['501-demo', '502-demo'].map((name) => path.join(data, name));
    const before = matches.map(contents);
    const { child, exited } = reextract(data);
    while (!leftovers(matches[0]).length && child.exitCode === null) await delay(2);
    child.kill('SIGINT');
    const { code, output } = await exited;
    assert.equal(code, 130, output);
    assert.deepEqual(matches.map(contents), before);
    assert.deepEqual(matches.flatMap(leftovers), []);
    assert.deepEqual(contents(path.join(onlyRun(data), '501-demo')), before[0]);
});

test('a backup puts back only what the match lost', async (t) => {
    const data = await prepare(t, ['501']);
    const match = path.join(data, '501-demo');
    const before = contents(match);
    const backup = new MatchBackup(match, path.join(data, '_reextract-backup', 'run-test'));
    assert.deepEqual(backup.restoreMissing(), []);

    rmSync(path.join(match, 'extract'), { recursive: true });
    mkdirSync(path.join(match, 'extract', 'standard'), { recursive: true }); // cut off while it was written
    rmSync(path.join(match, 'meta.json'));
    assert.deepEqual(backup.restoreMissing(), ['extract', 'meta.json']);
    assert.deepEqual(contents(match), before);
});

test('reextractMatch recovers an extract from a swap that was cut off', async (t) => {
    const data = await prepare(t, ['501']);
    const match = path.join(data, '501-demo');
    const before = contents(match);
    const previous = path.join(match, '.extract-previous-test');

    // Killed between the two renames, then opened by the app, which adds an empty index.
    renameSync(path.join(match, 'extract'), previous);
    makeMatchLayout(match);
    rmSync(path.join(match, 'recording'), { recursive: true });
    await assert.rejects(reextractMatch(data, '501-demo'), /No recording retained/);
    assert.deepEqual(contents(match), before);
    assert.equal(existsSync(previous), false);

    // Killed after the swap: the new extract is complete, so the old one goes.
    cpSync(path.join(match, 'extract'), previous, { recursive: true });
    await assert.rejects(reextractMatch(data, '501-demo'), /No recording retained/);
    assert.deepEqual(contents(match), before);
    assert.equal(existsSync(previous), false);
});
