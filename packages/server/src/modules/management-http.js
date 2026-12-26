import path from 'node:path';
import { unwatchFile, watch, watchFile } from 'node:fs';
import { Backfill } from './backfill.js';
import { pruneBroadcastSources } from './browser.js';
import { modulesRoot, refreshModules, registry } from './loader.js';
import { ModuleManager, validId } from './manager.js';
import { lockPath } from './package-files.js';

export function moduleManagement(app) {
    const backfill = new Backfill(app.args?.data ?? '.', (dir) => app.importing && path.resolve(app.importing.dir) === dir ||
        app.replacing?.has(path.basename(dir)) ||
        app.session && path.resolve(app.session.dir) === dir &&
        (!['ended', 'finished', 'closed', 'error'].includes(app.session.status.state) || !app.session.requested.closed));
    const manager = new ModuleManager({
        registry, backfill,
        reload: async () => {
            await refreshModules(app.args?.dev);
            // A module enabled, restored or edited mid-match must not start its tallies from zero.
            if (app.session?.refreshModules(registry)) app.session.rebuildModules();
            app.importing?.refreshModules();
            for (const { reading } of app.replacing?.values() ?? []) reading?.refreshModules();
            if (pruneBroadcastSources(app.settings)) app.saveSettings();
            app.helloAll?.();
        },
    });
    const file = lockPath(modulesRoot);
    const options = { persistent: false, interval: 1000 };
    let timer;
    let watcher;
    const changed = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
            manager.serialize(() => manager.reload()).catch((error) => console.error(`Module refresh failed: ${error.message}`));
        }, 250);
        timer.unref();
    };
    function watchDirectory() {
        if (watcher) return;
        try {
            watcher = watch(modulesRoot, { recursive: true, persistent: false }, (_event, name) => {
                if (!name || validId(name.split(/[/\\]/)[0])) changed();
            });
            watcher.on('error', () => { watcher?.close(); watcher = null; changed(); });
        } catch (error) {
            if (error.code !== 'ENOENT' && error.code !== 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM') throw error;
        }
    }
    const directoryChanged = (current, previous) => {
        if (current.ino !== previous.ino || current.birthtimeMs !== previous.birthtimeMs) {
            watcher?.close();
            watcher = null;
            watchDirectory();
        }
        changed();
    };
    watchDirectory();
    watchFile(modulesRoot, options, directoryChanged);
    watchFile(file, options, changed);
    manager.close = () => {
        clearTimeout(timer);
        watcher?.close();
        unwatchFile(modulesRoot, directoryChanged);
        unwatchFile(file, changed);
    };
    return manager;
}

export async function routeManagement(manager, req, res, pathname, readBody, json, allowed) {
    const prefix = '/api/module-manager/';
    if (!pathname.startsWith(prefix)) return false;
    const route = pathname.slice(prefix.length);
    if (!allowed) { json(res, 403, { error: 'Use the local producer control page' }); return true; }
    if (req.method === 'GET' && route === 'list') {
        res.setHeader('cache-control', 'no-store');
        json(res, 200, { modules: manager.rows() });
    } else if (req.method === 'POST' && route === 'action') {
        const { id, action, prepare } = await readBody(req);
        if (action === 'prepare' && prepare === true) {
            manager.prepare(id);
            json(res, 202, { id });
        } else if (action === 'enable' || action === 'disable') json(res, 200, await manager.toggle(id, action));
        else json(res, 400, { error: 'Add or remove module folders directly in the modules directory' });
    } else json(res, 404, { error: 'Unknown module management action' });
    return true;
}
