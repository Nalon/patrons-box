import { cpSync, existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { replayFile } from '../input/replay.js';

export const recordingDir = (match) => path.join(match, 'recording');
export const extractDir = (match) => path.join(match, 'extract');
export const moduleDir = (match, id) => path.join(match, 'modules', id);
export const moduleFile = (match, id, name) => path.join(moduleDir(match, id), name);

/** Detected-event journal for tools and rebuilds. Not owned by any module. */
export const eventLogFile = (match) => path.join(match, 'events.jsonl');

export function archiveFragments(input) {
    const dir = path.resolve(input);
    return [path.join(recordingDir(dir), 'fragments'), path.join(dir, 'fragments'), dir]
        .find((candidate) => existsSync(candidate) && readdirSync(candidate).some((file) => /^\d+_full\.bin$/.test(file)));
}

export function archiveId(input, fragments) {
    const dir = path.resolve(input);
    if (dir !== fragments) return path.basename(dir).replace(/-replay$/, '');
    const parent = path.dirname(dir);
    if (path.basename(dir) !== 'fragments') return path.basename(dir).replace(/-replay$/, '');
    return path.basename(path.basename(parent) === 'recording' ? path.dirname(parent) : parent).replace(/-replay$/, '');
}

export function makeMatchLayout(match) {
    for (const dir of [recordingDir(match), path.join(extractDir(match), 'standard'), path.join(extractDir(match), 'requested')]) {
        mkdirSync(dir, { recursive: true });
    }
    const index = path.join(extractDir(match), 'index.json');
    if (!existsSync(index)) writeFileSync(index, JSON.stringify({ version: 1, status: 'pending', items: {}, requests: [] }, null, 2) + '\n');
}

export function retainReplay(match, data, id, input, { move = false } = {}) {
    const recording = recordingDir(match);
    mkdirSync(recording, { recursive: true });
    const cached = replayFile(data, id);
    if (path.resolve(input) === path.resolve(cached)) {
        writeFileSync(path.join(recording, 'replay.json'), JSON.stringify({ file: path.relative(recording, cached) }, null, 2) + '\n');
        return cached;
    }
    const target = path.join(recording, path.basename(input));
    if (path.resolve(input) === target) return target;
    // Imported recordings need their own retained copy. The original path can disappear.
    if (move) {
        if (existsSync(target)) throw new Error('A recording already exists at the upload destination');
        renameSync(input, target);
    } else if (!existsSync(target)) cpSync(input, target, { force: false, errorOnExist: true });
    writeFileSync(path.join(recording, 'replay.json'), JSON.stringify({ file: path.basename(target) }, null, 2) + '\n');
    return target;
}

export function retainArchive(match, fragments) {
    const target = path.join(recordingDir(match), 'fragments');
    if (path.resolve(fragments) === target) return;
    mkdirSync(target, { recursive: true });
    for (const entry of readdirSync(fragments, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const from = path.join(fragments, entry.name);
        const to = path.join(target, entry.name);
        if (existsSync(to)) continue;
        try { linkSync(from, to); } catch { cpSync(from, to, { force: false, errorOnExist: true }); }
    }
}

export function findRecording(match, data) {
    const fragments = archiveFragments(match);
    if (fragments) return { kind: 'archive', input: match };
    const descriptor = path.join(recordingDir(match), 'replay.json');
    const name = path.basename(match);
    if (existsSync(descriptor)) {
        const { file } = JSON.parse(readFileSync(descriptor, 'utf8'));
        const candidate = path.resolve(path.dirname(descriptor), file);
        // A broadcast replaced with Valve's replay keeps its folder name: <matchId>_<key>, or <matchId>_<key>-replay.
        const cached = [name.replace(/-demo$/, ''), /^(\d+)_\d+(-replay)?$/.exec(name)?.[1]].filter(Boolean).map((id) => replayFile(data, id));
        if ((path.dirname(candidate) === path.dirname(descriptor) || cached.includes(candidate)) && existsSync(candidate)) {
            return { kind: 'demo', input: candidate };
        }
    }
    const cached = replayFile(data, name.replace(/-demo$/, ''));
    if (name.endsWith('-demo') && existsSync(cached)) return { kind: 'demo', input: cached };
    return null;
}

export function matchFolders(data) {
    return readdirSync(data, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith('_'))
        .map((entry) => path.join(data, entry.name));
}
