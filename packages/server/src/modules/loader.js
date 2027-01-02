import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Ajv from 'ajv';
import semver from 'semver';
import { collectRequiredStandardItems, resolveStandardItems, standardItems } from '@patrons-box/core';
import { isComms } from '@patrons-box/core/catalogue';
import { checksum, folderFiles, readLock, stageFiles } from './package-files.js';
import { describeRequest } from './request-reference.js';
import schema from './module.schema.json' with { type: 'json' };

export { collectRequiredStandardItems, resolveStandardItems };

const bundledRoot = path.resolve(fileURLToPath(new URL('../../../../modules', import.meta.url)));
export const modulesRoot = path.resolve(process.env.PATRONS_BOX_MODULES_DIR ?? bundledRoot);
/** App SDK package root. Logic may import `@patrons-box/sdk/…`; see ensureLogicSdk. */
const sdkPackage = path.resolve(fileURLToPath(new URL('../../../sdk', import.meta.url)));
export { schema };

/**
 * Make `@patrons-box/sdk` resolve for Logic loaded from any modules root (bundled, imported,
 * or a temp copy used by tests). Node walks up from the entry file looking for
 * `node_modules/@patrons-box/sdk`; a link under the modules root covers both
 * `<root>/<id>/server/…` and staged `<root>/.logic/<id>-<digest>/…` entries.
 */
export function ensureLogicSdk(root) {
    const link = path.join(root, 'node_modules', '@patrons-box', 'sdk');
    try {
        if (realpathSync(link) === realpathSync(sdkPackage)) return;
    } catch {
        // Missing or broken link: create below.
    }
    mkdirSync(path.dirname(link), { recursive: true });
    rmSync(link, { recursive: true, force: true });
    symlinkSync(sdkPackage, link, 'dir');
}

// "inspection" is one page (served at /m/<module>/inspect) or a list of pages with IDs (each at /m/<module>/inspect-<id>).
// "matches" says how many matches a page can show: "single" unless declared ("compare": true is the older way to say "many").
const inspectionPage = (entry, route) => ({ ...entry, route, matches: entry.matches ?? (entry.compare ? 'many' : 'single') });
export const inspectionPages = (manifest) => !manifest.inspection ? []
    : Array.isArray(manifest.inspection) ? manifest.inspection.map((entry) => inspectionPage(entry, `inspect-${entry.id}`))
        : [inspectionPage(manifest.inspection, 'inspect')];

/** Infer purpose from sources and inspection when the manifest omits `purpose`. */
export function inferredPurpose(manifest) {
    const hasSources = (manifest.sources?.length ?? 0) > 0;
    const hasInspection = inspectionPages(manifest).length > 0;
    if (hasSources && hasInspection) return 'both';
    if (hasInspection) return 'analytics';
    return 'broadcast';
}

/** Declared purpose when set, otherwise inferred from sources and inspection pages. */
export function modulePurpose(manifest) {
    return manifest.purpose ?? inferredPurpose(manifest);
}

const validate = new Ajv({ allErrors: true, ownProperties: true }).compile(schema);
const own = (object, key) => Object.hasOwn(object, key);
const { minLength: descriptionMin, maxLength: descriptionMax } = schema.properties.description;

export function inside(directory, name) {
    if (typeof name !== 'string' || !name || name.includes('\\') || path.isAbsolute(name) || name.includes(':') || name.split('/').some((part) => !part || part === '.' || part === '..')) return null;
    const target = path.resolve(directory, name);
    if (!existsSync(target)) return null;
    const file = realpathSync(target);
    const relative = path.relative(directory, file);
    return relative && !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative) && statSync(file).isFile() ? file : null;
}

export function settingValue(definition, value) {
    switch (definition.type) {
        case 'number': return typeof value === 'number' && Number.isFinite(value);
        case 'text': return typeof value === 'string';
        case 'boolean': return typeof value === 'boolean';
        case 'team': return value === null || value === 2 || value === 3;
        case 'player': return value === null || Number.isInteger(value) && value >= 1 && value <= 12;
        case 'clock': return value === null || typeof value === 'number' && Number.isFinite(value) && value >= 0;
    }
}

function unique(rows, key) {
    if (new Set(rows.map((row) => row[key])).size !== rows.length) throw new Error(`duplicate ${key}`);
}

export function readManifest(directory, { requireDirectoryId = true } = {}) {
    const manifestFile = inside(directory, 'module.json');
    if (!manifestFile) throw new Error('missing module.json');
    const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
    if (!validate(manifest)) {
        const empty = validate.errors.some((error) => error.keyword === 'anyOf'
            && (error.schemaPath === '#/allOf/1/anyOf' || error.params?.passingSchemas === null));
        if (empty && !(manifest.sources?.length > 0) && !manifest.inspection) {
            throw new Error('A module must declare at least one browser source or one inspection page');
        }
        throw new Error(validate.errors.map((error) => `${error.dataPath || 'manifest'} ${error.message}`).join('; '));
    }
    // The schema counts surrounding spaces, so "          " passes it. Counted in code points, as the schema does.
    if ([...manifest.description.trim()].length < descriptionMin) {
        throw new Error(`description must be ${descriptionMin} to ${descriptionMax} characters, not counting spaces at the start and end`);
    }
    if (requireDirectoryId && path.basename(directory) !== manifest.id) throw new Error('manifest ID must match the directory');
    if (!semver.satisfies('1.0.0', manifest.api)) throw new Error('unsupported module API version');
    if (!semver.valid(manifest.version)) throw new Error('invalid module version');
    const definitions = manifest.data.request ?? [];
    unique(definitions, 'as');
    const requests = new Map(definitions.map((request) => [request.as, describeRequest(request)]));
    if ([...requests.keys()].some((name) => own(standardItems, name))) throw new Error('Request alias conflicts with a standard item');
    if ([...requests.values()].some((request) => request.comms) && !manifest.permissions?.includes('comms')) throw new Error('A communications request requires the comms permission');
    if (manifest.data.use.some((item) => {
        if (item === '*') return false;
        return !requests.has(item) && (isComms(item) || !own(standardItems, item) && !item.includes('.'));
    })) throw new Error('unknown or restricted data item');
    unique(manifest.sources, 'id');
    unique(manifest.settings ?? [], 'key');
    unique(manifest.exports ?? [], 'id');
    const inspections = inspectionPages(manifest);
    unique(inspections, 'id');
    const hasSources = manifest.sources.length > 0;
    const hasInspection = inspections.length > 0;
    if (!hasSources && !hasInspection) throw new Error('A module must declare at least one browser source or one inspection page');
    if (own(manifest, 'purpose')) {
        const expected = inferredPurpose(manifest);
        if (manifest.purpose !== expected) {
            throw new Error(`purpose "${manifest.purpose}" does not match the module's sources and inspection pages (expected "${expected}")`);
        }
    }
    // Multi-page modules use bare /m/<id>/inspect as the full-page tab shell landing route.
    const reserved = new Set(['control', 'files', ...inspections.map(({ route }) => route)]);
    if (inspections.length > 1) reserved.add('inspect');
    for (const source of manifest.sources) {
        if (reserved.has(source.id)) throw new Error('reserved source ID');
        unique(source.options ?? [], 'key');
        // ?options=saved makes a page follow the options saved in Studio.
        if (source.options?.some(({ key }) => key === 'options')) throw new Error('reserved option key "options"');
    }
    for (const setting of manifest.settings ?? []) if (!settingValue(setting, setting.default)) throw new Error(`invalid default for ${setting.key}`);
    for (const page of [...manifest.sources.map((source) => source.page), manifest.control, ...inspections.map(({ page }) => page)].filter(Boolean)) {
        if (!page.endsWith('.html') || !inside(directory, page)) throw new Error(`invalid module page ${page}`);
    }
    if (manifest.kind === 'logic' && (!/\.m?js$/.test(manifest.server) || !inside(directory, manifest.server))) throw new Error('invalid Logic entry point');
    if (manifest.demo) {
        const file = inside(directory, manifest.demo);
        if (!file || !file.endsWith('.json')) throw new Error('invalid demo data file');
        JSON.parse(readFileSync(file, 'utf8'));
    }
    return { manifest, requests };
}

// A cheap signature of a local (not imported) module's files, so edits reload it: paths, sizes and times.
function localStamp(directory) {
    const parts = [];
    const visit = (base, prefix) => {
        for (const entry of readdirSync(base, { withFileTypes: true })) {
            if (entry.name === '.git' || entry.name === 'node_modules') continue;
            const file = path.join(base, entry.name);
            if (entry.isDirectory()) visit(file, `${prefix}${entry.name}/`);
            else if (entry.isFile()) { const info = statSync(file); parts.push(`${prefix}${entry.name}:${info.size}:${info.mtimeMs}`); }
        }
    };
    visit(directory, '');
    return parts.sort().join('|');
}

function logicEntry(root, directory, manifest, digest) {
    if (!digest) return inside(directory, manifest.server);
    const cache = path.join(root, '.logic');
    mkdirSync(cache, { recursive: true });
    const runtime = path.join(cache, manifest.id + '-' + digest);
    if (!existsSync(runtime)) {
        const stage = mkdtempSync(path.join(cache, '.stage-'));
        try {
            stageFiles(stage, folderFiles(directory));
            if (checksum(folderFiles(stage)) !== digest) throw new Error('Logic package changed after review');
            renameSync(stage, runtime);
        } finally {
            rmSync(stage, { recursive: true, force: true });
        }
    }
    if (checksum(folderFiles(runtime)) !== digest) throw new Error('The Logic package copy no longer matches its reviewed checksum');
    return inside(realpathSync(runtime), manifest.server);
}

export async function loadModules(root = modulesRoot, previous, { enableForRun = [] } = {}) {
    const modules = new Map();
    const capabilities = new Map();
    const errors = [];
    const lock = readLock(root).modules;
    if (!existsSync(root)) return { modules, capabilities, errors, lock };
    ensureLogicSdk(root);
    for (const folder of readdirSync(root, { withFileTypes: true })) {
        if (!folder.isDirectory() || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(folder.name)) continue;
        try {
            const directory = realpathSync(path.join(root, folder.name));
            const saved = Object.hasOwn(lock, folder.name) ? lock[folder.name] : null;
            // No lock entry (including a newly dropped folder): enabled. Explicit disable/remove wins.
            const enabled = saved ? saved.enabled === true && !saved.removed : true;
            if (!enabled && !enableForRun.includes(folder.name)) continue;
            const reviewed = !saved?.removed && (saved?.imported || saved?.commsApproved);
            const digest = reviewed ? checksum(folderFiles(directory)) : null;
            if (reviewed && digest !== saved.checksum) throw new Error('Reviewed package changed. Use the CLI to review the updated package.');
            const commsApproved = !!digest && saved?.commsApproved === true;
            const stamp = digest ?? localStamp(directory);
            const existing = previous?.modules.get(folder.name);
            if (existing?.directory === directory && existing.stamp === stamp && existing.commsApproved === commsApproved) {
                modules.set(folder.name, existing);
                for (const page of existing.pages.values()) capabilities.set(page.token, page);
                continue;
            }
            const { manifest, requests } = readManifest(directory);
            const module = { directory, manifest, requests, digest, stamp, commsApproved, pages: new Map() };
            if (manifest.kind === 'logic') {
                const entry = logicEntry(root, directory, manifest, saved?.imported ? digest : null);
                if (!entry || !/\.m?js$/.test(entry)) throw new Error('invalid Logic entry point');
                // A local module's entry is imported fresh after each edit (module dev). Files it imports are cached.
                const url = pathToFileURL(entry);
                if (!digest) url.search = `v=${createHash('sha1').update(stamp).digest('hex').slice(0, 12)}`;
                const { default: setup } = await import(url.href);
                if (typeof setup !== 'function') throw new Error('Logic entry must export setup as default');
                module.setup = setup;
            }
            if (manifest.demo) {
                const file = inside(directory, manifest.demo);
                if (!file || !file.endsWith('.json')) throw new Error('invalid demo data file');
                module.demo = JSON.parse(readFileSync(file, 'utf8'));
            }
            const add = (source, control, inspection = false, matches = undefined) => {
                const token = randomBytes(24).toString('base64url');
                const page = { module, source, token, control, inspection, matches };
                module.pages.set(source.id, page);
                capabilities.set(token, page);
            };
            for (const source of manifest.sources) add(source, false);
            if (manifest.control) add({ id: 'control', page: manifest.control }, true);
            for (const { route, page, matches } of inspectionPages(manifest)) add({ id: route, page }, false, true, matches);
            modules.set(manifest.id, module);
        } catch (error) {
            errors.push({ id: folder.name, error: error.message });
        }
    }
    return { modules, capabilities, errors, lock };
}

export const registry = await loadModules();
registry.revision = 0;

export async function refreshModules(previewModule) {
    Object.assign(registry, await loadModules(modulesRoot, registry, { enableForRun: previewModule ? [previewModule] : [] }), { revision: registry.revision + 1 });
}
