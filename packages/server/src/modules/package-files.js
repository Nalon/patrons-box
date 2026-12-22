import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';
import yazl from 'yazl';
import { writeJson } from '@patrons-box/core';

export const packageLimit = 32 * 1024 * 1024;
const expandedLimit = 64 * 1024 * 1024;
const maxFiles = 2000;
const skipped = new Set(['.git', 'node_modules']);
const deviceName = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i;

function checkName(name) {
    if (name.length > 240 || name.split('/').some((part) => !part || /^\.{1,2}$/.test(part) ||
        [...part].some((character) => character.charCodeAt(0) < 32) || /[<>:"\\|?*]/.test(part) ||
        /[ .]$/.test(part) || deviceName.test(part) || skipped.has(part.toLowerCase()))) {
        throw new Error(`Unsafe package path ${JSON.stringify(name)}`);
    }
}

function collect() {
    const files = new Map();
    const paths = new Set();
    let bytes = 0;
    return {
        files,
        reserve(name, size) {
            checkName(name);
            const folded = name.toLowerCase();
            if (paths.has(folded)) throw new Error(`Duplicate package path ${name}`);
            paths.add(folded);
            bytes += size;
            if (bytes > expandedLimit || paths.size > maxFiles) throw new Error('Unpacked module exceeds the package limit');
        },
    };
}

export function folderFiles(folder) {
    const { files, reserve } = collect();
    const visit = (base, prefix) => {
        for (const entry of readdirSync(base, { withFileTypes: true })) {
            if (skipped.has(entry.name.toLowerCase())) continue;
            const file = path.join(base, entry.name);
            const name = prefix + entry.name;
            checkName(name);
            if (entry.isDirectory()) visit(file, name + '/');
            else if (entry.isFile()) {
                reserve(name, lstatSync(file).size);
                files.set(name, readFileSync(file));
            } else throw new Error(`Unsupported package entry ${name}`);
        }
    };
    visit(folder, '');
    return files;
}

export async function readPackage(body) {
    if (body.length > packageLimit) throw new Error('ZIP exceeds the package limit');
    const zip = await yauzl.fromBufferPromise(body, { strictFileNames: true, validateEntrySizes: true });
    const { files, reserve } = collect();
    try {
        if (zip.entryCount > maxFiles) throw new Error('ZIP contains too many entries');
        for await (const entry of zip.eachEntry()) {
            const name = entry.fileName;
            const kind = (entry.externalFileAttributes >>> 16) & 0o170000;
            if (kind && kind !== 0o100000 && kind !== 0o040000 || entry.isEncrypted()) throw new Error('ZIP contains unsupported entries');
            checkName(name.replace(/\/$/, ''));
            if (name.endsWith('/')) continue;
            reserve(name, entry.uncompressedSize);
            const stream = await zip.openReadStreamPromise(entry);
            files.set(name, await boundedBody(stream, entry.uncompressedSize));
        }
    } finally {
        zip.close();
    }
    if (files.has('module.json')) return files;
    const root = [...files.keys()].filter((name) => /^[^/]+\/module\.json$/.test(name));
    if (root.length !== 1) throw new Error('Package must contain one module.json at its root');
    const prefix = root[0].split('/')[0] + '/';
    if ([...files.keys()].some((name) => !name.startsWith(prefix))) throw new Error('ZIP contains files outside the module folder');
    return new Map([...files].map(([name, body]) => [name.slice(prefix.length), body]));
}

export async function boundedBody(stream, limit = packageLimit) {
    const chunks = [];
    let bytes = 0;
    for await (const chunk of stream ?? []) {
        bytes += chunk.length;
        if (bytes > limit) throw new Error('Package exceeds the size limit');
        chunks.push(chunk);
    }
    return Buffer.concat(chunks, bytes);
}

export function checksum(files) {
    const hash = createHash('sha256');
    for (const name of [...files.keys()].sort()) {
        const content = files.get(name);
        hash.update(JSON.stringify([name, content.length]) + '\n');
        hash.update(content);
    }
    return hash.digest('hex');
}

export function stageFiles(directory, files) {
    for (const [name, body] of files) {
        const target = path.join(directory, ...name.split('/'));
        mkdirSync(path.dirname(target), { recursive: true });
        writeFileSync(target, body, { flag: 'wx' });
    }
}

export async function packFiles(files, target) {
    const zip = new yazl.ZipFile();
    const output = pipeline(zip.outputStream, createWriteStream(target, { flags: 'wx' }));
    for (const name of [...files.keys()].sort()) zip.addBuffer(files.get(name), name, { mtime: new Date('2000-01-01T00:00:00Z') });
    zip.end();
    await output;
}

export const lockPath = (root) => path.join(path.dirname(root), 'modules.lock.json');
const blankLock = () => ({ version: 1, modules: {} });

export function readLock(root) {
    const file = lockPath(root);
    if (!existsSync(file)) return blankLock();
    const lock = JSON.parse(readFileSync(file, 'utf8'));
    if (lock.version !== 1 || !lock.modules || typeof lock.modules !== 'object' || Array.isArray(lock.modules)) throw new Error('Invalid module lockfile');
    return lock;
}

export function writeLock(root, entries) {
    writeJson(lockPath(root), { version: 1, modules: entries });
}
