import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import semver from 'semver';
import { checkModule } from './check.js';
import { modulesRoot, modulePurpose, readManifest } from './loader.js';
import { boundedBody, checksum, folderFiles, packFiles, packageLimit, readLock, readPackage, stageFiles, writeLock } from './package-files.js';

export const validId = (id) => typeof id === 'string' && id.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id);
const lifetime = 15 * 60 * 1000;
const organizers = 'May show team communications. Get organizer approval before enabling.';
const warning = 'This module runs code on this computer. Only import modules from people you trust.';

async function remoteFiles(source) {
    let url = new URL(source);
    if (url.hostname === 'github.com' && /^\/[^/]+\/[^/]+\/?$/.test(url.pathname)) {
        url.pathname = url.pathname.replace(/(?:\.git)?\/?$/, '/archive/HEAD.zip');
    }
    for (let redirects = 0; redirects <= 5; redirects++) {
        if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Module URLs must use HTTPS without credentials');
        const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(60_000) });
        const next = response.headers.get('location');
        if (response.status >= 300 && response.status < 400 && next) {
            await response.body?.cancel();
            url = new URL(next, url);
            continue;
        }
        if (!response.ok || Number(response.headers.get('content-length')) > packageLimit) {
            await response.body?.cancel();
            throw new Error(`Cannot download package (HTTP ${response.status} or size limit)`);
        }
        return readPackage(await boundedBody(response.body));
    }
    throw new Error('Too many module download redirects');
}

function readSource(source) {
    if (Buffer.isBuffer(source)) return readPackage(source);
    if (typeof source !== 'string' || !source.trim()) throw new Error('Choose a ZIP, folder or URL');
    if (/^[a-z]+:\/\//i.test(source)) return remoteFiles(source);
    const file = path.resolve(source);
    const info = lstatSync(file);
    if (info.isDirectory()) return folderFiles(file);
    if (!info.isFile() || info.size > packageLimit) throw new Error('Choose a ZIP file within the package size limit');
    return readPackage(readFileSync(file));
}

function incrementalCost(requests, installed, inputs) {
    const seen = new Map();
    for (const module of installed.values()) {
        for (const request of module.requests.values()) {
            if (request.comms && !module.commsApproved) continue;
            for (const input of module.manifest.data.inputs) {
                if (!seen.has(input)) seen.set(input, new Set());
                seen.get(input).add(request.hash);
            }
        }
    }
    return requests.map((request) => ({
        ...request,
        additional: Object.fromEntries(inputs.filter((input) => request.inputs.includes(input)).map((input) => {
            if (!seen.has(input)) seen.set(input, new Set());
            const used = seen.get(input);
            const cost = used.has(request.hash) ? { bytes: 0, measured: true, shared: true } : request.size[input];
            used.add(request.hash);
            return [input, cost];
        })),
    }));
}

export class ModuleManager {
    constructor({ root = modulesRoot, registry, reload = async () => {}, backfill } = {}) {
        this.root = path.resolve(root);
        this.registry = registry;
        this.reload = reload;
        this.backfill = backfill;
        this.pending = new Map();
        this.mutations = Promise.resolve();
    }

    async inspect(source) {
        const files = await readSource(source);
        const digest = checksum(files);
        mkdirSync(this.root, { recursive: true });
        const stage = mkdtempSync(path.join(this.root, '.inspect-'));
        try {
            const directory = realpathSync(stage);
            stageFiles(directory, files);
            const { manifest, requests } = readManifest(directory, { requireDirectoryId: false });
            const id = manifest.id;
            const installed = this.registry.modules.get(id);
            const state = readLock(this.root).modules;
            const saved = Object.hasOwn(state, id) ? state[id] : null;
            if (existsSync(path.join(this.root, id)) && !saved?.imported) throw new Error('This ID is already used by a bundled or locally authored module');
            if (saved?.imported && !saved.removed && semver.lt(manifest.version, saved.version)) throw new Error('Choose the same version or a newer one');
            const review = {
                id, name: manifest.name, author: manifest.author ?? null, github: manifest.github ?? null, description: manifest.description, version: manifest.version, kind: manifest.kind,
                purpose: modulePurpose(manifest),
                use: manifest.data.use, inputs: manifest.data.inputs, permissions: manifest.permissions ?? [],
                sources: manifest.sources.map(({ id, title, size }) => ({ id, title, size })),
                checksum: digest, update: !!(installed || saved?.imported && !saved.removed),
                requests: incrementalCost([...requests.values()], this.registry.modules, manifest.data.inputs),
                warnings: [manifest.kind === 'logic' && warning, manifest.permissions?.includes('comms') && organizers].filter(Boolean),
            };
            const token = randomUUID();
            while (this.pending.size >= 4) this.discard(this.pending.keys().next().value);
            const timeout = setTimeout(() => this.discard(token), lifetime).unref();
            this.pending.set(token, { directory, manifest, requests, review, timeout });
            return { ...review, token };
        } catch (error) {
            rmSync(stage, { recursive: true, force: true });
            throw error;
        }
    }

    discard(token) {
        const entry = this.pending.get(token);
        if (!entry) return;
        this.pending.delete(token);
        clearTimeout(entry.timeout);
        rmSync(entry.directory, { recursive: true, force: true });
    }

    serialize(mutate) {
        const handoff = this.mutations.then(mutate);
        this.mutations = handoff.catch(() => {});
        return handoff;
    }

    async install({ token, checksum: approved, commsApproved = false, prepare = false }) {
        return this.serialize(async () => {
            const entry = this.pending.get(token);
            if (!entry || approved !== entry.review.checksum) throw new Error('Review the package and confirm its checksum');
            const { manifest, directory, requests } = entry;
            const current = readLock(this.root).modules;
            const saved = Object.hasOwn(current, manifest.id) ? current[manifest.id] : null;
            const target = path.join(this.root, manifest.id);
            if (existsSync(target) && !saved?.imported) throw new Error('This ID is used by a bundled or locally authored module');
            if (saved?.imported && !saved.removed && semver.lt(manifest.version, saved.version)) throw new Error('Choose the same version or a newer one');
            if (checksum(folderFiles(directory)) !== approved) throw new Error('Package changed after review');
            const comms = commsApproved === true && manifest.permissions?.includes('comms') === true;
            // Fresh installs and reinstalls after remove start enabled; preserve an explicit disable on upgrade.
            const next = { version: manifest.version, checksum: approved, enabled: saved && !saved.removed ? saved.enabled === true : true, imported: true, commsApproved: comms };
            await this.changeFiles(manifest.id, current, next, directory);
            this.discard(token);
            if (prepare === true && next.enabled) this.prepare(manifest.id);
            return { id: manifest.id, requests: requests.size, enabled: next.enabled };
        });
    }

    async changeFiles(id, current, entry, incoming) {
        const target = path.join(this.root, id);
        const keep = path.join(this.root, '.retired');
        const retired = `${id}-${randomUUID()}`;
        const previous = path.join(keep, retired);
        const move = (incoming || entry.removed) && existsSync(target);
        if (move) { mkdirSync(keep, { recursive: true }); renameSync(target, previous); }
        let put = false;
        try {
            if (incoming) { renameSync(incoming, target); put = true; }
            writeLock(this.root, { ...current, [id]: entry.removed && move ? { ...entry, retired } : entry });
            await this.reload();
            if (entry.enabled && this.registry.errors.some((row) => row.id === id)) throw new Error(this.registry.errors.find((row) => row.id === id).error);
        } catch (error) {
            if (put) renameSync(target, incoming);
            if (move) renameSync(previous, target);
            writeLock(this.root, current);
            await this.reload();
            throw error;
        }
    }

    toggle(id, action) {
        if (!validId(id) || !['enable', 'disable', 'remove'].includes(action)) throw new Error('Unknown module action');
        return this.serialize(async () => {
            const dir = path.join(this.root, id);
            const current = readLock(this.root).modules;
            const saved = Object.hasOwn(current, id) ? current[id] : null;
            const restore = action === 'enable' && saved?.removed && !saved.imported;
            const archived = restore && !existsSync(dir) && /^[a-z0-9-]+$/.test(saved.retired ?? '')
                ? path.join(this.root, '.retired', saved.retired) : null;
            const removeMissing = action === 'remove' && saved && !saved.removed;
            if (!existsSync(dir) && !removeMissing && !(archived && existsSync(archived))) {
                throw new Error('Module is not installed');
            }
            const base = saved ?? { version: readManifest(realpathSync(dir)).manifest.version, checksum: checksum(folderFiles(dir)), imported: false, commsApproved: false };
            const next = { ...base, enabled: action === 'enable', removed: action === 'remove' };
            if (restore) delete next.retired;
            await this.changeFiles(id, current, next, archived);
            return { id, enabled: action === 'enable' };
        });
    }

    prepare(id) {
        const module = this.registry.modules.get(id);
        if (!module) throw new Error('Enable the module before preparing past matches');
        const requests = [...module.requests.values()].filter((request) => !request.comms || module.commsApproved);
        return this.backfill?.add(id, [...new Map(requests.map((row) => [row.hash, row])).values()], module.manifest.data.inputs,
            () => this.registry.modules.get(id) === module);
    }

    rows() {
        if (!existsSync(this.root)) return [];
        return readdirSync(this.root, { withFileTypes: true }).filter((entry) => entry.isDirectory() && validId(entry.name)).map(({ name: id }) => {
            const saved = Object.hasOwn(this.registry.lock, id) ? this.registry.lock[id] : null;
            const module = this.registry.modules.get(id);
            let manifest = module?.manifest;
            if (!manifest) {
                const directory = path.join(this.root, id);
                try {
                    if (lstatSync(directory, { throwIfNoEntry: false })?.isDirectory()) ({ manifest } = readManifest(realpathSync(directory)));
                } catch { /* An invalid package can still be removed from the installed list. */ }
            }
            return { id, name: manifest?.name ?? id, version: manifest?.version ?? saved?.version, kind: manifest?.kind,
                author: manifest?.author, github: manifest?.github, description: manifest?.description,
                purpose: manifest ? modulePurpose(manifest) : undefined, enabled: !!module,
                sources: manifest?.sources.map(({ id, title, size }) => ({ id, title, size })) ?? [], control: !!manifest?.control,
                requests: module?.requests.size ?? 0, comms: manifest?.permissions?.includes('comms') ?? false,
                commsApproved: module?.commsApproved ?? false, backfill: this.backfill?.status.get(id) ?? null };
        });
    }

    async pack(id, output) {
        if (!validId(id)) throw new Error('Invalid module ID');
        const dir = realpathSync(path.join(this.root, id));
        const check = await checkModule(dir);
        if (!check.ok) throw new Error(`Fix these before packing:\n- ${check.errors.join('\n- ')}`);
        const { manifest } = readManifest(dir);
        const digest = checksum(folderFiles(dir));
        const target = path.resolve(output ?? `${id}-${manifest.version}.zip`);
        const relative = path.relative(dir, target);
        if (!relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)) throw new Error('Write the ZIP outside the module folder');
        const files = folderFiles(dir);
        if (checksum(files) !== digest) throw new Error('Module changed while packing');
        await packFiles(files, target);
        if (existsSync(target) && lstatSync(target).size > packageLimit) {
            rmSync(target);
            throw new Error('Packed module exceeds the ZIP size limit');
        }
        return { target, checksum: digest };
    }
}
