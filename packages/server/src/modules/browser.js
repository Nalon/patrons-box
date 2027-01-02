import { createReadStream, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inside, inspectionPages, modulePurpose, registry, schema, settingValue } from './loader.js';
import { invalidateCaches, listLibraryMatches, matchSummary, stateForModule } from './library.js';
import { libraryFilterFromSearch } from './library-api.js';
import { storedPool } from './stored.js';
import { declared, historyView, sampleMatch, snapshotView } from './views.js';
import { publicMatchId } from './world.js';

export const sourcePath = (id, source) => `/m/${id}/${source}`;
const sourceAddress = /^\/m\/([a-z0-9-]+)\/([a-z0-9-]+)(?:\?([\w=&%.,+~-]*))?$/;

const sdk = fileURLToPath(new URL('../../../sdk', import.meta.url));
const PUBLIC = fileURLToPath(new URL('../../public', import.meta.url));
const MIME = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp',
    '.woff': 'font/woff', '.woff2': 'font/woff2', '.json': 'application/json; charset=utf-8', '.ts': 'text/plain; charset=utf-8',
};
const CORS = { 'access-control-allow-origin': 'null', 'cache-control': 'no-store' };
const MISS = '<!doctype html><meta charset="utf-8"><p>Module not installed or turned off.</p>';

const failedModule = (id) => registry.errors.some((entry) => entry.id === id);

/**
 * Drop Program routes whose module was removed or disabled, then resync `broadcast`.
 * Routes for a module folder that failed to load stay put so a bad edit does not take it off air.
 * @returns {boolean} whether the Program list changed
 */
export function pruneBroadcastSources(settings) {
    const before = JSON.stringify([settings.broadcast, settings.broadcastSources]);
    const keep = (route) => {
        const address = typeof route === 'string' ? sourceAddress.exec(route) : null;
        return !!address && (!!manifestSource(address[1], address[2]) || failedModule(address[1]));
    };
    const routes = Array.isArray(settings.broadcastSources) && settings.broadcastSources.length
        ? settings.broadcastSources
        : (typeof settings.broadcast === 'string' && settings.broadcast ? [settings.broadcast] : []);
    const seen = new Set();
    settings.broadcastSources = routes.filter((route) => keep(route) && !seen.has(route) && seen.add(route)).slice(0, 32);
    settings.broadcast = settings.broadcastSources[0] ?? '';
    return JSON.stringify([settings.broadcast, settings.broadcastSources]) !== before;
}

export function broadcastChoice(value) {
    if (typeof value !== 'string' || value.length > 4096) throw new Error('invalid broadcast source');
    if (value === '') return value;
    const match = sourceAddress.exec(value);
    if (!match || !(manifestSource(match[1], match[2]) || failedModule(match[1]))) throw new Error('unknown broadcast source');
    return value;
}

/** Validate and normalize `settings.broadcastSources` (array of source routes). */
export function broadcastSourcesChoice(value) {
    if (value == null) return [];
    if (!Array.isArray(value)) throw new Error('broadcastSources must be an array');
    if (value.length > 32) throw new Error('too many broadcast sources');
    const seen = new Set();
    const out = [];
    for (const entry of value) {
        const route = broadcastChoice(entry);
        if (!route || seen.has(route)) continue;
        seen.add(route);
        out.push(route);
    }
    return out;
}

/** Keep `broadcast` and `broadcastSources` in sync (broadcast ↔ first source). */
export function syncBroadcastSettings(settings, { broadcast, broadcastSources } = {}) {
    if (broadcastSources !== undefined) {
        const sources = broadcastSourcesChoice(broadcastSources);
        settings.broadcastSources = sources;
        settings.broadcast = sources[0] ?? '';
        return;
    }
    if (broadcast !== undefined) {
        const choice = broadcastChoice(broadcast);
        settings.broadcast = choice;
        settings.broadcastSources = choice ? [choice] : [];
        return;
    }
    // Ensure both fields exist after load without wiping a `broadcast` value when `broadcastSources` is missing or an empty default array.
    const hasSources = Array.isArray(settings.broadcastSources) && settings.broadcastSources.length > 0;
    if (hasSources) {
        settings.broadcastSources = broadcastSourcesChoice(settings.broadcastSources);
        settings.broadcast = settings.broadcastSources[0] ?? '';
        return;
    }
    const choice = typeof settings.broadcast === 'string' ? settings.broadcast : '';
    settings.broadcast = choice;
    settings.broadcastSources = choice ? [choice] : [];
}

/**
 * Normalize a source transform: `{ x, y, width?, height?, scale?, opacity? }`.
 * Preserves `{ x, y }`-only callers. Pass `null` / `{ reset: true }` to clear.
 */
export function sourcePositionChoice(position) {
    if (position == null || position.reset === true) return null;
    if (typeof position !== 'object' || Array.isArray(position)) throw new Error('Position must be an object');
    const out = {};
    for (const key of ['x', 'y', 'width', 'height', 'scale', 'opacity']) {
        if (!Object.hasOwn(position, key) || position[key] == null || position[key] === '') continue;
        const value = Number(position[key]);
        if (!Number.isFinite(value)) throw new Error(`Position ${key} must be a number`);
        out[key] = key === 'scale' || key === 'opacity' ? value : Math.trunc(value);
    }
    if (!Object.hasOwn(out, 'x') || !Object.hasOwn(out, 'y')) throw new Error('Position requires integer x and y');
    if (!Number.isInteger(out.x) || !Number.isInteger(out.y) || Math.abs(out.x) >= 1920 || Math.abs(out.y) >= 1080) {
        throw new Error('Position must be inside the canvas offset range');
    }
    if (Object.hasOwn(out, 'width')) {
        if (!Number.isInteger(out.width) || out.width < 1 || out.width > 7680) throw new Error('width must be 1–7680');
    }
    if (Object.hasOwn(out, 'height')) {
        if (!Number.isInteger(out.height) || out.height < 1 || out.height > 4320) throw new Error('height must be 1–4320');
    }
    if (Object.hasOwn(out, 'scale')) {
        if (out.scale <= 0 || out.scale > 8) throw new Error('scale must be between 0 (exclusive) and 8');
    }
    if (Object.hasOwn(out, 'opacity')) {
        if (out.opacity < 0 || out.opacity > 1) throw new Error('opacity must be between 0 and 1');
    }
    return out;
}

const manifestSource = (id, source) => registry.modules.get(id)?.manifest.sources.find((entry) => entry.id === source);

function expandSourceRoute(settings, route) {
    if (typeof route !== 'string' || !route) return '';
    const address = sourceAddress.exec(route);
    if (!address || !manifestSource(address[1], address[2])) return '';
    const [choice, id, source, explicit] = address;
    if (explicit) return choice;
    const options = new URLSearchParams(settings.sourceOptions?.[id]?.[source]);
    return `${sourcePath(id, source)}${options.size ? `?${options}` : ''}`;
}

export function programSource(settings) {
    return expandSourceRoute(settings, settings.broadcast);
}

const DEFAULT_SOURCE_SIZE = { width: 1920, height: 1080 };

/**
 * Declared OBS size for every registered module source route (`/m/<id>/<source>`).
 * Uses each source's positive finite `size: [width, height]` from `module.json`, else 1920×1080.
 * @returns {Record<string, { width: number, height: number }>}
 */
export function sourceSizes() {
    const out = Object.create(null);
    for (const { manifest } of registry.modules.values()) {
        for (const source of manifest.sources ?? []) {
            const route = sourcePath(manifest.id, source.id);
            const [rawW, rawH] = Array.isArray(source.size) ? source.size : [];
            const width = Number(rawW);
            const height = Number(rawH);
            out[route] = {
                width: Number.isFinite(width) && width > 0 ? width : DEFAULT_SOURCE_SIZE.width,
                height: Number.isFinite(height) && height > 0 ? height : DEFAULT_SOURCE_SIZE.height,
            };
        }
    }
    return out;
}

/** Every active broadcast source with saved options applied (multi-source program list). */
export function programSources(settings) {
    const routes = Array.isArray(settings.broadcastSources) && settings.broadcastSources.length
        ? settings.broadcastSources
        : (settings.broadcast ? [settings.broadcast] : []);
    const seen = new Set();
    const out = [];
    for (const route of routes) {
        const expanded = expandSourceRoute(settings, route);
        if (!expanded) continue;
        const key = expanded.split('?')[0];
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(expanded);
    }
    return out;
}

/** The saved options of a source as a query string, limited to the options its manifest still declares. */
function savedOptions(settings, id, source) {
    const saved = settings.sourceOptions?.[id]?.[source.id] ?? {};
    return new URLSearchParams((source.options ?? []).flatMap(({ key }) => (Object.hasOwn(saved, key) ? [[key, saved[key]]] : []))).toString();
}

/**
 * Where a `?options=saved` page has to go to carry the options saved in Studio, or null when it already does.
 * The options are in the address, not only in `m.options`, because modules and `ui` helpers also read `location.search`.
 * Other parameters (`demo`, `fit`) are kept; options given by hand give way to the saved ones.
 */
function savedOptionsRedirect(settings, { module, source }, url) {
    const declaredKeys = new Set((source.options ?? []).map(({ key }) => key));
    const query = new URLSearchParams({ options: 'saved' });
    for (const [key, value] of url.searchParams) if (key !== 'options' && !declaredKeys.has(key)) query.append(key, value);
    for (const [key, value] of new URLSearchParams(savedOptions(settings, module.manifest.id, source))) query.append(key, value);
    return query.toString() === url.searchParams.toString() ? null : `${url.pathname}?${query}`;
}

function setSourceOptions(settings, id, source, options) {
    settings.sourceOptions = { ...settings.sourceOptions, [id]: { ...settings.sourceOptions?.[id], [source]: options } };
}

export function saveSourceOptions(settings, { id, source, values }) {
    const definition = manifestSource(id, source);
    if (!definition) throw new Error('unknown broadcast source');
    const options = Object.fromEntries((definition.options ?? []).flatMap(({ key, type, values: choices }) => {
        const value = values?.[key];
        if (value == null || value === '') return [];
        const number = type === 'number' && Number.isFinite(Number(value)) || type === 'player' && /^[1-9]\d*$/.test(value);
        // A number option may list `values` just to label its default ("7 seconds"), so any number is still fine;
        // a player option takes any controller slot ≥ 1 (no fixed max).
        const allowed = number || (choices ? choices.some(([choice]) => choice === value)
            : type === 'number' || type === 'player' ? false : type !== 'boolean' || ['0', '1'].includes(value));
        if (typeof value !== 'string' || value.length > 512 || !allowed) {
            throw new Error(`invalid source option ${key}`);
        }
        return [[key, value]];
    }));
    const route = sourcePath(id, source);
    if (route.length + new URLSearchParams(options).toString().length >= 4096) throw new Error('source options are too long');
    if (programSource(settings).split('?')[0] === route) {
        settings.broadcast = route;
        // Keep the primary slot in broadcastSources aligned with broadcast.
        if (Array.isArray(settings.broadcastSources) && settings.broadcastSources[0]?.split('?')[0] === route) {
            settings.broadcastSources = [route, ...settings.broadcastSources.slice(1)];
        }
    }
    setSourceOptions(settings, id, source, options);
    return options;
}

const defaults = (manifest) => Object.fromEntries((manifest.settings ?? []).map((setting) => [setting.key, setting.default]));

export function moduleSettings(app, manifest) {
    const saved = Object.hasOwn(app.settings.modules ?? {}, manifest.id) ? app.settings.modules[manifest.id] ?? {} : {};
    const effective = defaults(manifest);
    for (const definition of manifest.settings ?? []) {
        const { key } = definition;
        const value = Object.hasOwn(saved, key) ? saved[key] : undefined;
        if (settingValue(definition, value)) effective[key] = value;
    }
    return effective;
}

/** The finished match a page shows instead of the active one, if any. */
function storedMatch(app, page, inspected) {
    if (page.demo) return null;
    const past = page.inspection ? inspected : !page.control && app.overlayMatch ? app.getMatch(app.overlayMatch) : null;
    return past && !past.live ? past : null;
}

/** Sample data or the active match. Stored matches are read in worker threads (stored-pool.js). */
function choose(app, page, inspected) {
    const demo = page.demo === true;
    // Inspection pages only show the selected recording. With no ?match= they stay unbound
    // (library mode) and never follow the live session or overlay pin.
    const past = page.inspection
        ? inspected
        : (!page.control && app.overlayMatch ? app.getMatch(app.overlayMatch) : null);
    if (demo) {
        const match = page.module.demo?.match ?? sampleMatch;
        return { demo, name: 'demo', world: null, match: { ...match, teamNames: past?.teamNames ?? app.session?.teamNames ?? app.settings.teamNames ?? match.teamNames } };
    }
    if (page.inspection && !past) return { world: null, name: null, match: null };
    const session = app.session;
    if (!session) return { world: null, name: null, match: null };
    const sync = session.scheduler.status();
    return {
        world: session.modules, toTick: ['finished', 'ended', 'closed'].includes(session.status.state) ? Infinity : sync.displayTick ?? -Infinity,
        upcoming: () => session.scheduler.upcoming(),
        clock: session.engine.matchClock, name: session.modules.context,
        match: { id: publicMatchId(session.id), displayClock: sync.displayClock, tick: sync.displayTick, speed: sync.speed, state: session.status.state, input: session.modules.input, teamNames: session.teamNames },
    };
}

/** The match folders a report's address asks for: `match=` for one, `matches=` for several. */
function askedMatches(url) {
    const one = url.searchParams.get('match');
    return one ? [one] : [...new Set((url.searchParams.get('matches') ?? '').split(',').filter(Boolean))];
}

/**
 * The matches a report gets. Several (`matches=`) are limited to finished recordings the module can read, and to the
 * first one for a page that shows a single match. One match may also be the active one, and stays as asked.
 */
function reportMatches(app, module, url, allowed) {
    const asked = askedMatches(url);
    if (asked.length < 2) return asked;
    const readable = asked.filter((folder) => {
        const match = app.getMatch(folder);
        return match && !match.live && match.meta.state !== 'downloaded' && module.manifest.data.inputs.includes(match.meta.kind === 'demo' ? 'replay' : 'cdn');
    });
    return allowed === 'many' ? readable : readable.slice(0, 1);
}

/** The same address with its matches written the usual way, or null when they already are. */
function reportRedirect(url, folders) {
    if (url.searchParams.get('match') || !url.searchParams.has('matches')) return null;
    const several = folders.length > 1;
    if (several && url.searchParams.get('matches') === folders.join(',')) return null;
    const next = new URLSearchParams(url.searchParams);
    next.delete('matches');
    if (folders.length) next.set(several ? 'matches' : 'match', folders.join(','));
    return `${url.pathname}?${next}`;
}

function servePage(app, res, host, descriptor, url) {
    const { module, source, token, control, inspection } = descriptor;
    const folders = inspection ? reportMatches(app, module, url, descriptor.matches) : [];
    const moved = inspection && reportRedirect(url, folders);
    if (moved) { res.writeHead(302, { location: moved, 'cache-control': 'no-store' }).end(); return; }
    const follows = !control && !inspection && url.searchParams.get('options') === 'saved';
    const redirect = follows && savedOptionsRedirect(app.settings, descriptor, url);
    if (redirect) { res.writeHead(302, { location: redirect, 'cache-control': 'no-store' }).end(); return; }
    const origin = `http://${host}`;
    const moduleRoot = `${origin}/m/${module.manifest.id}/files/`;
    const network = module.manifest.permissions?.includes('network') ? ' https:' : '';
    const policy = [
        'sandbox allow-scripts', "default-src 'none'", `script-src ${origin}/sdk/ ${moduleRoot}`,
        `style-src ${moduleRoot} ${origin}/sdk/ 'unsafe-inline'`, `img-src ${moduleRoot} ${origin}/hero/ ${origin}/item/ ${origin}/sdk/ data:${network}`,
        `font-src ${moduleRoot} ${origin}/sdk/`,
        `connect-src ${origin}/api/module/${token}/${network}`,
        "form-action 'none'", "base-uri 'none'",
    ].join('; ');
    const config = Buffer.from(JSON.stringify({ token, id: module.manifest.id, source: source.id, options: source.options ?? [], saved: follows ? savedOptions(app.settings, module.manifest.id, source) : undefined, control, inspection, match: inspection ? url.searchParams.get('match') : undefined, matches: folders, demo: !inspection && url.searchParams.get('demo') === '1' })).toString('base64url');
    const html = readFileSync(inside(module.directory, source.page), 'utf8');
    // Chromium gives cross-scheme iframes an opaque canvas. Keep graphics in the OBS canvas's
    // scheme so transparent areas stay transparent, including when a module styles a dark theme.
    const canvas = control || inspection ? '' : '<style>html:root { color-scheme: only light !important; }</style>';
    const meta = `<meta name="patrons-box-module" content="${config}">${canvas}`;
    const body = /<head(?:\s[^>]*)?>/i.test(html) ? html.replace(/<head(?:\s[^>]*)?>/i, `$&${meta}`) : meta + html;
    res.writeHead(200, { 'content-type': MIME['.html'], 'content-security-policy': policy, 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' });
    res.end(body);
}

/**
 * Raw inspection HTML for embedded previews and non-browser fetches.
 * The shell (match picker, and tabs for a multi-page module) is for top-level document navigations
 * (Open in new tab), or when the producer opens `/m/<id>/inspect` for a multi-page module.
 */
function inspectionEmbed(req, url) {
    if (url.searchParams.get('embed') === '1') return true;
    const dest = req.headers['sec-fetch-dest'];
    if (dest === 'iframe') return true;
    if (dest === 'document') return false;
    return true;
}

function serveInspectionShell(app, res, host, { module, pages, current, url }) {
    const origin = `http://${host}`;
    const theme = url.searchParams.get('theme') === 'hidden-king' ? 'hidden-king' : 'archmother';
    const asked = askedMatches(url);
    const selected = reportMatches(app, module, url, 'many');
    const requested = url.searchParams.get('page');
    const active = pages.find(({ route }) => route === current)
        ?? pages.find(({ id, route }) => id === requested || route === requested)
        ?? pages[0];
    const config = Buffer.from(JSON.stringify({
        moduleId: module.manifest.id,
        moduleName: module.manifest.name,
        pages: pages.map(({ id, title, route, matches }) => ({ id, title, route, matches })),
        current: active?.route ?? pages[0]?.route,
        match: selected.length === 1 ? selected[0] : undefined,
        matches: selected,
        left: asked.length - selected.length, // asked for, but this module can't show them together with others
        inputs: module.manifest.data.inputs,
        theme,
    })).toString('base64url');
    const html = readFileSync(path.join(PUBLIC, 'inspection-shell.html'), 'utf8')
        .replace('<!--CONFIG-->', `<meta name="patrons-box-inspection-shell" content="${config}">`);
    const policy = [
        "default-src 'none'",
        `script-src ${origin}/static/`,
        `style-src ${origin}/static/ 'unsafe-inline'`,
        `img-src ${origin}/sdk/ ${origin}/static/ data:`,
        `font-src ${origin}/static/`,
        `frame-src ${origin}/m/`,
        `connect-src ${origin}`,
        "base-uri 'none'",
        "form-action 'none'",
    ].join('; ');
    res.writeHead(200, {
        'content-type': MIME['.html'],
        'content-security-policy': policy,
        'referrer-policy': 'no-referrer',
        'cache-control': 'no-store',
    });
    res.end(html);
}

/** Text the stored-match workers already serialized. */
function sendJson(res, body) {
    res.writeHead(200, { 'content-type': MIME['.json'] });
    res.end(body);
}

function asset(res, directory, name) {
    const file = inside(directory, name);
    const ext = file && path.extname(file);
    if (!file || !MIME[ext] || ['.html', '.svg'].includes(ext) && !/^assets\//.test(name) && directory !== sdk) {
        res.writeHead(404).end();
        return;
    }
    res.writeHead(200, { ...CORS, 'content-type': MIME[ext], 'x-content-type-options': 'nosniff', 'content-security-policy': "sandbox; default-src 'none'" });
    createReadStream(file).pipe(res);
}

export async function routeModules(app, req, res, url, readBody, json) {
    const pathname = url.pathname;
    if (req.method === 'GET' && pathname === '/schema/module.schema.json') { json(res, 200, schema); return true; }
    if (req.method === 'GET' && pathname === '/api/modules') {
        json(res, 200, { modules: [...registry.modules.values()].map(({ manifest }) => {
            const { id, name, version, author, github, description, sources, control, settings, exports, data, kind } = manifest;
            // Inspection pages are on unless the producer turned them off (settings.inspectionsOff[module] lists routes).
            const off = app.settings.inspectionsOff?.[id] ?? [];
            const inspections = inspectionPages(manifest).map(({ title, route, matches }) => ({ title, path: sourcePath(id, route), enabled: !off.includes(route), matches }));
            return { id, name, version, author, github, description, sources, control: !!control, inspections, settings, exports, inputs: data.inputs, kind, purpose: modulePurpose(manifest), values: moduleSettings(app, manifest) };
        }), errors: registry.errors, health: app.session?.modules.health() ?? [] });
        return true;
    }
    const exportRoute = /^\/api\/modules\/([a-z0-9-]+)\/export\/([a-z0-9-]+)$/.exec(pathname);
    if (req.method === 'GET' && exportRoute) {
        const [, id, name] = exportRoute;
        const format = registry.modules.get(id)?.manifest.exports?.find((entry) => entry.id === name);
        const folder = url.searchParams.get('match');
        const match = folder ? app.getMatch(folder) : null;
        const stored = match && !match.live ? match : null;
        const world = stored || folder && !match ? null : app.session?.modules;
        if (!format || !stored && !world) { json(res, 404, { error: 'export or match unavailable' }); return true; }
        const contents = stored ? JSON.parse(await storedPool(app).run(id, 'export', { module: id, name, match: stored, teamNames: stored.teamNames })).contents
            : world.export(id, name, world.state(id), match?.teamNames ?? app.session?.teamNames);
        const types = { csv: 'text/csv', json: 'application/json', txt: 'text/plain' };
        res.writeHead(200, { 'content-type': `${types[format.extension]}; charset=utf-8`, 'content-disposition': `attachment; filename="${id}-${name}.${format.extension}"` });
        res.end(contents);
        return true;
    }
    if (req.method === 'GET' && pathname.startsWith('/sdk/')) { asset(res, sdk, pathname.slice('/sdk/'.length)); return true; }
    const route = /^\/m\/([a-z0-9-]+)\/([a-z0-9-]+)(?:\/(.*))?$/.exec(pathname);
    if (req.method === 'GET' && route) {
        const [, id, source, file] = route;
        const module = registry.modules.get(id);
        if (source === 'files' && module && file && /^(?:sources|control|assets)\//.test(file)) asset(res, module.directory, file);
        else if (!file && module && /^[a-z0-9.-]+(?::\d+)?$/i.test(req.headers.host ?? '')) {
            const off = app.settings.inspectionsOff?.[id] ?? [];
            const declared = inspectionPages(module.manifest);
            // A page that is turned off keeps its address, so it is listed only when opened directly.
            const pages = declared.filter(({ route: name }) => name === source || !off.includes(name));
            const descriptor = module.pages.get(source);
            // Every report opened as a page of its own sits in the shell, which holds the match picker.
            // `/m/<id>/inspect` is the landing of a multi-page module. Embedded previews keep the raw
            // page (?embed=1 or Sec-Fetch-Dest: iframe).
            if (source === 'inspect' && !descriptor && pages.length) {
                serveInspectionShell(app, res, req.headers.host, { module, pages, current: undefined, url });
            } else if (descriptor?.inspection && !inspectionEmbed(req, url)) {
                serveInspectionShell(app, res, req.headers.host, { module, pages, current: source, url });
            } else if (descriptor) servePage(app, res, req.headers.host, descriptor, url);
            else res.writeHead(404, { 'content-type': MIME['.html'], 'content-security-policy': 'sandbox' }).end(MISS);
        }
        else res.writeHead(404, { 'content-type': MIME['.html'], 'content-security-policy': 'sandbox' }).end(MISS);
        return true;
    }
    const feed = /^\/api\/module\/([a-zA-Z0-9_-]+)\/(snapshot|history|command|matches|match-summary|history-for|state-for)$/.exec(pathname);
    if (!feed) return false;
    const descriptor = registry.capabilities.get(feed[1]);
    for (const [key, value] of Object.entries(CORS)) res.setHeader(key, value);
    if (!descriptor) { json(res, 404, { error: 'Module not installed or turned off.', unavailable: true }); return true; }
    const page = { ...descriptor, demo: !descriptor.inspection && url.searchParams.get('demo') === '1' };
    const folder = url.searchParams.get('match');
    const inspected = page.inspection && folder ? app.getMatch(folder) : null;
    // With ?match= omitted, inspection pages run in library mode (empty snapshot + multi-match APIs).
    // With ?match= set, keep the existing unavailable/404 behaviour for missing or unread recordings.
    if (page.inspection && folder && (!inspected || inspected.meta.state === 'downloaded')) {
        json(res, 404, { error: 'Match data is unavailable' });
        return true;
    }
    const manifest = page.module.manifest;
    const libraryAction = ['matches', 'match-summary', 'history-for', 'state-for'].includes(feed[2]);
    if (libraryAction) {
        if (!page.inspection || req.method !== 'GET') {
            json(res, 403, { error: 'library APIs are only available on inspection pages' });
            return true;
        }
        const forceRefresh = url.searchParams.get('refresh') === '1';
        if (feed[2] === 'matches') {
            if (forceRefresh) invalidateCaches({ dataDir: app.args.data });
            json(res, 200, {
                matches: await listLibraryMatches(app, libraryFilterFromSearch(url.searchParams), { forceRefresh }),
            });
            return true;
        }
        if (feed[2] === 'history-for') {
            const item = url.searchParams.get('item');
            if (!declared(registry, page, item)) { json(res, 403, { error: 'item is not declared or permitted' }); return true; }
        }
        const id = url.searchParams.get('id') || url.searchParams.get('match');
        if (!id || /[/\\:]/.test(id) || id.includes('..')) {
            json(res, 400, { error: 'invalid match id' });
            return true;
        }
        const target = app.getMatch(id);
        if (!target || target.meta?.state === 'downloaded') {
            json(res, 404, { error: 'Match data is unavailable' });
            return true;
        }
        if (feed[2] === 'match-summary') {
            const summary = await matchSummary(app, id, { forceRefresh });
            if (!summary) { json(res, 404, { error: 'Match data is unavailable' }); return true; }
            json(res, 200, summary);
            return true;
        }
        if (feed[2] === 'state-for') {
            if (manifest.kind !== 'logic') { json(res, 200, { state: null }); return true; }
            json(res, 200, { state: await stateForModule(app, manifest.id, id, { forceRefresh }) });
            return true;
        }
        try {
            // history-for: standard/requested streams read from cached extracts; module events use StoredWorlds.
            sendJson(res, await storedPool(app).run(manifest.id, 'historyFor', {
                module: manifest.id, source: page.source.id, match: target, item: url.searchParams.get('item'), range: {
                    from: url.searchParams.get('from'),
                    to: url.searchParams.get('to'),
                    cursor: url.searchParams.get('cursor'),
                    limit: url.searchParams.get('limit'),
                    forceRefresh,
                },
            }));
        } catch (error) {
            json(res, error.status ?? 400, { error: error.message });
        }
        return true;
    }
    // A page opened with ?options=saved sends the options it shows; it reloads once Studio has saved others.
    const shown = url.searchParams.get('saved');
    if (feed[2] === 'snapshot' && shown !== null && shown !== savedOptions(app.settings, manifest.id, page.source)) {
        json(res, 200, { reload: true });
        return true;
    }
    const stored = storedMatch(app, page, inspected);
    const storedRead = { module: manifest.id, source: page.source.id, match: stored, query: url.search };
    if (feed[2] === 'command' && req.method === 'POST' && page.control && !page.demo && app.session) {
        const { name, data } = await readBody(req);
        app.session.moduleCommand(manifest.id, name, data);
        json(res, 200, { ok: true });
    } else if (feed[2] === 'snapshot' && req.method === 'GET') {
        const extras = { settings: moduleSettings(app, manifest), preparing: app.moduleManager?.backfill?.status.get(manifest.id)?.state === 'preparing' };
        if (stored) sendJson(res, await storedPool(app).run(manifest.id, 'snapshot', { ...storedRead, extras }));
        else json(res, 200, snapshotView(registry, page, choose(app, page, inspected), url.searchParams, extras));
    } else if (feed[2] === 'history' && req.method === 'GET') {
        const item = url.searchParams.get('item');
        if (!declared(registry, page, item)) { json(res, 403, { error: 'item is not declared or permitted' }); return true; }
        if (stored) { sendJson(res, await storedPool(app).run(manifest.id, 'history', storedRead)); return true; }
        const { status, body } = historyView(page, choose(app, page, inspected), url.searchParams);
        json(res, status, body);
    } else json(res, 403, { error: 'module page cannot perform this action' });
    return true;
}
