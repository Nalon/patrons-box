// Resolve which standard streams to extract from module `data.use` declarations,
// CLI `--use` / `--all`, and recorded extract/index.json metadata.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { standardItems } from './standard-schema.js';
import { extractDir } from '../storage/match-layout.js';

/** Streams required for match summary / roster even when modules omit them. */
export const REQUIRED_SUMMARY_ITEMS = Object.freeze(['match', 'players']);

/** Stable ordered list of every standard stream name. */
export const allStandardItemNames = () => Object.keys(standardItems);

/**
 * Expand a `data.use`-style list (or CLI `--use` tokens) into concrete standard
 * stream names. `"*"` means every standard stream. Non-standard entries
 * (request aliases, `"module.event"` names) are ignored here.
 *
 * When selecting a subset, `match` and `players` are always included so match
 * summary and roster stay available.
 *
 * @param {Iterable<string>|null|undefined} uses
 * @param {{ includeSummary?: boolean }} [opts]
 * @returns {string[]}
 */
export function resolveStandardItems(uses, { includeSummary = true } = {}) {
    const names = [...(uses ?? [])].map((name) => String(name));
    if (names.includes('*')) return allStandardItemNames();

    const selected = new Set();
    for (const name of names) {
        if (Object.hasOwn(standardItems, name)) selected.add(name);
    }
    if (includeSummary) {
        for (const name of REQUIRED_SUMMARY_ITEMS) selected.add(name);
    }
    return allStandardItemNames().filter((name) => selected.has(name));
}

/**
 * Union of active modules' `data.use` entries. If any module lists `"*"`,
 * returns every standard stream; otherwise the declared standard streams
 * (plus summary/roster streams).
 *
 * Accepts module objects shaped like loader entries (`{ manifest }`), bare
 * manifests, or `{ use: string[] }` stubs for tests.
 *
 * @param {Iterable<object>|null|undefined} modules
 * @returns {string[]}
 */
export function collectRequiredStandardItems(modules) {
    const uses = [];
    for (const entry of modules ?? []) {
        const use = entry?.manifest?.data?.use ?? entry?.data?.use ?? entry?.use ?? [];
        if (use.includes('*')) return allStandardItemNames();
        uses.push(...use);
    }
    return resolveStandardItems(uses);
}

function readExtractIndex(matchDir) {
    const file = path.join(extractDir(matchDir), 'index.json');
    if (!existsSync(file)) return null;
    try {
        return JSON.parse(readFileSync(file, 'utf8'));
    } catch {
        return null;
    }
}

/**
 * Which standard streams a stored match actually extracted.
 * Prefers the explicit `standardItems` list on extract/index.json; falls back
 * to `Object.keys(items)` for extracts written before that field existed.
 *
 * @param {string} matchDir
 * @returns {string[]}
 */
export function getExtractedStandardItems(matchDir) {
    const index = readExtractIndex(matchDir);
    if (!index) return [];
    if (Array.isArray(index.standardItems)) {
        return index.standardItems.filter((name) => Object.hasOwn(standardItems, name));
    }
    return Object.keys(index.items ?? {}).filter((name) => Object.hasOwn(standardItems, name));
}

/**
 * Standard streams demanded but missing from the match's extract/index.json.
 *
 * @param {string} matchDir
 * @param {Iterable<string>} demandedItems
 * @returns {string[]}
 */
export function findMissingStandardItems(matchDir, demandedItems) {
    const have = new Set(getExtractedStandardItems(matchDir));
    const wanted = resolveStandardItems(demandedItems, { includeSummary: false });
    return wanted.filter((name) => !have.has(name));
}
