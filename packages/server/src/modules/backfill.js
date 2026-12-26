import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { Worker } from 'node:worker_threads';
import { extractDir, findRecording, matchFolders, publishRequested } from '@patrons-box/core';

const readIndex = (dir) => JSON.parse(readFileSync(path.join(dir, 'index.json'), 'utf8'));
const digest = async (file) => {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    return hash.digest('hex');
};

async function backupMatch(dir, save, requests) {
    mkdirSync(path.join(save, 'requested'), { recursive: true });
    const files = ['index.json', ...requests.flatMap(({ hash }) => [`requested/${hash}.jsonl.zst`, `requested/${hash}.seek.json`])];
    for (const file of files) {
        const src = path.join(dir, file);
        const dst = path.join(save, file);
        if (!existsSync(src)) continue;
        await copyFile(src, dst);
        if (await digest(src) !== await digest(dst)) throw new Error(`Backup verification failed for ${file}`);
    }
}

function parse(recording, work, requests) {
    return new Promise((resolve, reject) => {
        const worker = new Worker(new URL('./backfill-worker.js', import.meta.url), { workerData: { recording, work, requests } });
        worker.once('message', ({ error }) => error ? reject(new Error(error)) : resolve());
        worker.once('error', reject);
        worker.once('exit', (code) => reject(new Error(`Back-fill worker exited with status ${code} before reporting completion`)));
    });
}

const missingRequests = (dir, requests, input) => {
    const complete = new Set(readIndex(dir).requests.filter((row) => row.complete).map(({ hash }) => hash));
    return requests.filter((request) => request.inputs.includes(input) && !complete.has(request.hash));
};

export class Backfill {
    constructor(data, active = () => false) {
        this.data = path.resolve(data);
        this.active = active;
        this.status = new Map();
        this.queue = Promise.resolve();
        this.working = null; // the match folder being prepared
    }

    add(id, requests, inputs, stillWanted = () => true) {
        const status = { state: 'preparing', done: 0, total: 0, failures: [], skipped: 0 };
        this.status.set(id, status);
        this.queue = this.queue.then(async () => {
            await this.run(status, requests, inputs, stillWanted);
            status.state = status.failures.length ? 'error' : 'complete';
        }).catch((error) => {
            status.state = 'error';
            status.failures.push(error.message);
        });
        return this.queue.then(() => status);
    }

    async run(status, requests, inputs, stillWanted) {
        if (!requests.length || !existsSync(this.data)) return;
        const jobs = [];
        for (const match of matchFolders(this.data)) {
            const dir = extractDir(match);
            if (!existsSync(path.join(dir, 'index.json'))) continue;
            const recording = findRecording(match, this.data);
            if (!recording) { status.skipped++; continue; }
            const input = recording.kind === 'demo' ? 'replay' : 'cdn';
            if (inputs.includes(input) && missingRequests(dir, requests, input).length) jobs.push({ match, dir });
        }
        status.total = jobs.length;
        if (!jobs.length) return;
        const backups = path.join(this.data, '_request-backup');
        mkdirSync(backups, { recursive: true });
        status.backup = mkdtempSync(path.join(backups, 'run-'));
        while (jobs.length && stillWanted()) {
            const next = jobs.findIndex(({ match }) => !this.active(match));
            if (next < 0) { await setTimeout(1000, undefined, { ref: false }); continue; }
            const [{ match, dir }] = jobs.splice(next, 1);
            const name = path.basename(match);
            this.working = match;
            try {
                // Look again: a broadcast may have been replaced with its replay since the jobs were listed.
                const recording = findRecording(match, this.data);
                if (!recording) throw new Error('Its recording is no longer there');
                const input = recording.kind === 'demo' ? 'replay' : 'cdn';
                if (!inputs.includes(input)) continue;
                const pending = missingRequests(dir, requests, input);
                if (!pending.length) continue;
                const work = mkdtempSync(path.join(this.data, '_request-work-'));
                try {
                    await backupMatch(dir, path.join(status.backup, name), pending);
                    if (this.active(match)) throw new Error('Match was reopened during backup. Prepare it again when the match has ended.');
                    await parse(recording, work, pending);
                    // A match may have been reopened while its recording was being read.
                    while (this.active(match) && stillWanted()) await setTimeout(1000, undefined, { ref: false });
                    if (!stillWanted()) break;
                    const pendingHashes = new Set(missingRequests(dir, pending, input).map(({ hash }) => hash));
                    const entries = readIndex(extractDir(work)).requests.filter(({ hash }) => pendingHashes.has(hash));
                    if (!entries.length) continue;
                    if (stillWanted()) publishRequested(dir, path.join(extractDir(work), 'requested'), entries);
                } finally {
                    rmSync(work, { recursive: true, force: true });
                }
            } catch (error) {
                if (existsSync(match)) status.failures.push(`${name}: ${error.message}`); // otherwise it was deleted meanwhile
            } finally {
                this.working = null;
                status.done++;
            }
        }
    }
}
