import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { eventLogFile, extractDir, getExtractedStandardItems, MatchClock, standardItems } from '@patrons-box/core';
import { fileFingerprintSync, readStandardCachedSync, standardStreamPath, storedWorldCache } from './cache.js';
import { dataItem, ModuleWorld, readLines, readManual } from './world.js';

const modified = (file) => statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;

// Changes when a module is edited, re-enabled or re-approved, without discarding other modules' cached matches.
const versions = new WeakMap();
let nextVersion = 0;
const versionOf = (module) => {
    if (!versions.has(module)) versions.set(module, ++nextVersion);
    return versions.get(module);
};

/** The registry limited to one module and the modules whose events it reads, directly or through another module. */
export function moduleClosure(registry, id) {
    const wanted = new Set();
    const visit = (name) => {
        const module = registry.modules.get(name);
        if (!module || wanted.has(name)) return;
        wanted.add(name);
        for (const item of module.manifest.data.use) if (item.includes('.')) visit(item.split('.')[0]);
    };
    visit(id);
    return { modules: new Map([...registry.modules].filter(([name]) => wanted.has(name))) };
}

export class StoredWorlds {
    constructor(registry) {
        this.registry = registry;
    }

    /** A finished match replayed through `module` and its dependencies, or through every module without one. */
    get(match, { forceRefresh = false, module } = {}) {
        const dir = match.dir;
        const registry = module ? moduleClosure(this.registry, module) : this.registry;
        const journal = eventLogFile(dir);
        const indexFile = path.join(extractDir(dir), 'index.json');
        const fingerprint = [
            [...registry.modules].map(([id, entry]) => `${id}:${versionOf(entry)}`).join(','),
            fileFingerprintSync(indexFile),
            fileFingerprintSync(journal),
            // Include standard extract fingerprints so re-extraction invalidates even if index mtime is unchanged.
            ...[...Object.keys(standardItems)].map((name) => fileFingerprintSync(path.join(extractDir(dir), 'standard', `${name}.jsonl.zst`))),
        ].join('/');
        const key = `world:${dir}:${module ?? '*'}`;
        if (!forceRefresh) {
            const hit = storedWorldCache.get(key, fingerprint);
            if (hit !== undefined) return hit;
        } else {
            storedWorldCache.delete(key);
        }

        const clock = MatchClock.from({ gameStart: match.meta.gameStart, anchors: match.meta.clockAnchors });
        const world = new ModuleWorld(registry, dir, match.meta.kind, (tick) => clock.clockOf(tick));
        // Streams listed in the extract (or present as .jsonl.zst) exist even when they have zero rows.
        const present = new Set(getExtractedStandardItems(dir));
        for (const name of Object.keys(standardItems)) {
            if (existsSync(standardStreamPath(dir, name))) present.add(name);
        }
        world.setExtractedStreams([...present]);
        const events = existsSync(journal) ? readLines(journal) : [];
        // The event journal preserves the original order of equal-tick bag, roster and kill events.
        const fromJournal = new Set(events.map(dataItem));
        for (const name of world.wanted) {
            if (!Object.hasOwn(standardItems, name)) continue;
            for (const record of readStandardCachedSync(dir, name, { forceRefresh })) {
                if (fromJournal.has(name) && dataItem(record) === name) continue;
                events.push({ tick: record.tick, item: name, record });
            }
        }
        for (const id of world.logic.keys()) events.push(...readManual(dir, id));
        events.sort((a, b) => a.tick - b.tick);
        world.rebuild(events, Infinity);
        // Rough byte estimate: events + history lists dominate memory.
        world.__cacheBytes = Math.max(256 * 1024, events.length * 256);
        storedWorldCache.set(key, world, { fingerprint, bytes: world.__cacheBytes });
        return world;
    }
}

// Re-export for tests that previously poked at the tiny Map.
export { storedWorldCache as worldLru };
export { modified };
