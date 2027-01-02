// Static checks for a module folder, shared by `module test`, `module pack` and the control page.
// They answer "will this load and will every file it refers to be served?" without running anything.
import { existsSync } from 'node:fs';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { init, parse as parseImports } from 'es-module-lexer';
import { parse as parseHtml } from 'parse5';
import { inspectionPages, readManifest, registry } from './loader.js';
import { folderFiles } from './package-files.js';

const sdk = fileURLToPath(new URL('../../../sdk', import.meta.url));
const SERVED = /^(?:sources|control|assets)\//;
const TYPES = new Set(['.html', '.js', '.mjs', '.css', '.svg', '.png', '.webp', '.woff', '.woff2', '.json']);
const ORIGIN = 'http://module.invalid';
const builtins = new Set(builtinModules);
const referenceAttributes = { script: ['src'], link: ['href'], img: ['src', 'srcset'], source: ['src', 'srcset'], audio: ['src'], video: ['src', 'poster'], iframe: ['src'], image: ['href', 'xlink:href'], use: ['href', 'xlink:href'] };
const cssUrls = /url\(\s*(['"]?)([^'")]+)\1\s*\)|@import\s+(['"])([^'"]+)\3/g;

function* walk(node) {
    yield node;
    for (const child of node.childNodes ?? []) yield* walk(child);
    if (node.content) yield* walk(node.content);
}

// Every browser source must show how current it is ("Stats as of 22:05"): the picture and the data can drift apart.
const STATS_AS_OF = /\bstatsAsOf\s*\(|Stats as of/;

const text = (node) => (node.childNodes ?? []).map((child) => child.value ?? '').join('');

export async function checkModule(directory, { requireDirectoryId = true } = {}) {
    await init;
    const errors = [];
    const warnings = [];
    const add = (list, file, message) => list.push(file ? `${file}: ${message}` : message);
    let manifest;
    let requests = new Map();
    try {
        ({ manifest, requests } = readManifest(directory, { requireDirectoryId }));
    } catch (error) {
        add(errors, 'module.json', error.message);
        return { ok: false, errors, warnings, manifest: null, requests };
    }
    let files;
    try { files = folderFiles(directory); } catch (error) {
        add(errors, null, error.message);
        return { ok: false, errors, warnings, manifest, requests };
    }
    const network = manifest.permissions?.includes('network');
    const id = manifest.id;
    const filesRoot = `/m/${id}/files/`;

    // Where a reference made from `from` (a served URL) ends up, and whether the tool serves it.
    function resolve(file, reference, from, { script = false } = {}) {
        const value = reference.trim();
        if (!value || value.startsWith('#') || /^(?:data|blob|about|javascript|mailto):/i.test(value)) return;
        if (/^(?:https?:)?\/\//i.test(value)) {
            if (network) add(warnings, file, `loads ${value} from another website (allowed by the network permission)`);
            else add(errors, file, `loads ${value} from another website. Copy the file into the module, or add the "network" permission`);
            return;
        }
        if (value.startsWith('/')) {
            const route = value.split(/[?#]/)[0];
            if (route.startsWith('/sdk/')) {
                if (!existsSync(path.join(sdk, route.slice(5)))) add(errors, file, `${value} is not part of the SDK`);
            } else if (!route.startsWith('/hero/') && !route.startsWith('/item/')) add(errors, file, `${value} is an absolute path. Use a path relative to the page, e.g. ./files/sources/name.js`);
            return;
        }
        if (script && !value.startsWith('.')) {
            add(errors, file, `imports "${value}", a package name. Modules have no dependencies: copy the code into the module and import it with a relative path`);
            return;
        }
        const target = new URL(value, ORIGIN + from).pathname;
        if (!target.startsWith(filesRoot)) {
            add(errors, file, `${value} resolves to ${target}, which the tool does not serve. Files are served under ./files/ next to the page: write ./files/${guess(value)}`);
            return;
        }
        const name = decodeURIComponent(target.slice(filesRoot.length));
        if (!SERVED.test(name)) add(errors, file, `${value} points to ${name}; only files in sources/, control/ and assets/ are served`);
        else if (!files.has(name)) add(errors, file, `${value} points to ${name}, which does not exist`);
        else if (!TYPES.has(path.extname(name).toLowerCase())) add(errors, file, `${name} has a file type the tool does not serve. Use ${[...TYPES].join(', ')}`);
        else if (['.html', '.svg'].includes(path.extname(name).toLowerCase()) && !name.startsWith('assets/')) add(errors, file, `${name}: HTML and SVG files are only served from assets/`);
        return name;
    }

    function guess(value) {
        const bare = value.replace(/^\.?\//, '');
        return SERVED.test(bare) ? bare : `sources/${bare}`;
    }

    function scanScript(file, source, from) {
        let imports;
        try { [imports] = parseImports(source); } catch (error) {
            add(errors, file, `cannot be parsed as an ES module (${error.message})`);
            return;
        }
        for (const { specifier, type } of imports) {
            if (specifier === undefined || type === 'import.meta') continue;
            resolve(file, specifier, from, { script: true });
        }
    }

    function scanCss(file, source, from) {
        for (const match of source.matchAll(cssUrls)) resolve(file, match[2] ?? match[4], from);
    }

    const pages = new Map(manifest.sources.map((source) => [source.page, `/m/${id}/${source.id}`]));
    if (manifest.control) pages.set(manifest.control, `/m/${id}/control`);
    for (const { route, page, title, compare } of inspectionPages(manifest)) {
        pages.set(page, `/m/${id}/${route}`);
        if (compare !== undefined) add(warnings, 'module.json', `report "${title}" uses "compare", which "matches" replaces: write "matches": "${compare ? 'many' : 'single'}"`);
    }
    for (const [name, data] of files) {
        const extension = path.extname(name).toLowerCase();
        const page = pages.get(name);
        if (!page && !SERVED.test(name)) continue;
        const from = page ?? filesRoot + name;
        const source = () => data.toString('utf8');
        if (extension === '.html' && (page || name.startsWith('assets/'))) {
            const document = parseHtml(source());
            let sdkUsed = false;
            let statsAsOf = false;
            for (const node of walk(document)) {
                const attributes = Object.fromEntries((node.attrs ?? []).map(({ name: key, value }) => [key, value]));
                for (const key of referenceAttributes[node.tagName] ?? []) {
                    if (!attributes[key]) continue;
                    const values = key === 'srcset' ? attributes[key].split(',').map((entry) => entry.trim().split(/\s+/)[0]) : [attributes[key]];
                    for (const value of values) {
                        const resolved = resolve(name, value, from, { script: node.tagName === 'script' });
                        if (node.tagName === 'script' && resolved && attributes.type !== 'module') add(warnings, name, `${value} is not loaded with type="module"`);
                    }
                }
                if (node.tagName === 'script' && !attributes.src && text(node).trim() && !/json/i.test(attributes.type ?? '')) {
                    // The page's Content Security Policy only runs script files, so inline code never executes.
                    add(errors, name, 'has an inline <script>. Inline scripts are blocked: move the code to a .js file and load it with <script type="module" src="./files/…">');
                }
                if (node.tagName === 'script' && attributes.src) {
                    const script = resolveName(attributes.src, from, filesRoot);
                    sdkUsed ||= scriptMatches(files, script, /\/sdk\/module\.js/);
                    statsAsOf ||= scriptMatches(files, script, STATS_AS_OF);
                }
                if (node.tagName === 'style') scanCss(name, text(node), from);
                if (attributes.style) scanCss(name, attributes.style, from);
                if (node.tagName === 'meta' && /content-security-policy/i.test(attributes['http-equiv'] ?? '')) add(warnings, name, 'sets its own Content-Security-Policy; the tool already sets one');
            }
            if (page && !sdkUsed) add(warnings, name, 'does not import /sdk/module.js, so it cannot receive match data');
            if (!statsAsOf && manifest.sources.some((entry) => entry.page === name)) {
                add(errors, name, 'has no "Stats as of" clock, which every browser source must show. Add an element for it and call ui.statsAsOf(m, element)');
            }
        } else if (['.js', '.mjs'].includes(extension)) {
            scanScript(name, source(), from);
        } else if (extension === '.css') {
            scanCss(name, source(), from);
        }
    }

    if (manifest.kind === 'logic') checkLogic(files, manifest.server, errors);
    if (!manifest.data.inputs.includes('cdn') || !manifest.data.inputs.includes('replay')) {
        add(warnings, 'module.json', `data.inputs is ${JSON.stringify(manifest.data.inputs)}. Modules must work on both cdn and replay unless they use data only one input has; the producer sees a warning`);
    }
    for (const item of manifest.data.use) {
        const owner = item.includes('.') ? item.split('.')[0] : null;
        if (owner && owner !== id && !registry.modules.has(owner)) add(warnings, 'module.json', `uses ${item}, but module ${owner} is not installed`);
    }
    for (const request of requests.values()) for (const warning of request.warnings) add(warnings, 'module.json', `request ${request.as}: ${warning}`);
    const readme = files.get('README.md');
    if (!readme) {
        add(errors, null, 'has no README.md. Add a complete README.md covering purpose/surface (broadcast / analytics / both), routes/options/exports, data requirements (data.use / data.request / data.inputs), and develop/test commands');
    } else if (!readme.toString('utf8').trim()) {
        add(errors, 'README.md', 'is empty. Write a complete README covering purpose/surface (broadcast / analytics / both), routes/options/exports, data requirements (data.use / data.request / data.inputs), and develop/test commands');
    }
    if (!manifest.demo) add(warnings, 'module.json', 'has no "demo" data file, so ?demo=1 previews show the built-in sample match');
    return { ok: errors.length === 0, errors, warnings, manifest, requests, files: [...files.keys()] };
}

function resolveName(value, from, filesRoot) {
    if (/^(?:[a-z]+:)?\/\//i.test(value) || value.startsWith('/')) return null;
    const target = new URL(value, ORIGIN + from).pathname;
    return target.startsWith(filesRoot) ? decodeURIComponent(target.slice(filesRoot.length)) : null;
}

/** Whether a page script, or a module file it imports, contains `pattern`. */
function scriptMatches(files, name, pattern, seen = new Set()) {
    if (!name || seen.has(name) || !files.has(name)) return false;
    seen.add(name);
    const source = files.get(name).toString('utf8');
    if (pattern.test(source)) return true;
    try {
        const [imports] = parseImports(source);
        return imports.some(({ specifier }) => specifier?.startsWith('.') && scriptMatches(files, path.posix.join(path.posix.dirname(name), specifier), pattern, seen));
    } catch { return false; }
}

function checkLogic(files, entry, errors, seen = new Set()) {
    if (seen.has(entry)) return;
    seen.add(entry);
    const data = files.get(entry);
    if (!data) { errors.push(`${entry}: does not exist`); return; }
    let imports;
    try { [imports] = parseImports(data.toString('utf8')); } catch (error) {
        errors.push(`${entry}: cannot be parsed as an ES module (${error.message})`);
        return;
    }
    for (const { specifier } of imports) {
        if (specifier === undefined) continue;
        if (specifier.startsWith('node:') || builtins.has(specifier)) continue;
        // Trusted Logic may import shared helpers from the app SDK workspace package only.
        if (specifier === '@patrons-box/sdk' || specifier.startsWith('@patrons-box/sdk/')) continue;
        if (!specifier.startsWith('.')) { errors.push(`${entry}: imports "${specifier}", a package name. Logic scripts have no dependencies: copy the code into the module, or import from @patrons-box/sdk/…`); continue; }
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(entry), specifier));
        if (target.startsWith('../')) { errors.push(`${entry}: imports ${specifier}, outside the module folder`); continue; }
        if (/\.m?js$/.test(target)) checkLogic(files, target, errors, seen);
        else if (!files.has(target)) errors.push(`${entry}: imports ${specifier}, which does not exist`);
    }
}
