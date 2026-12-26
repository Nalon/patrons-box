// Re-extract a stored match's standard streams with staging + atomic swap.
import { randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { findRecording, makeMatchLayout } from '../storage/match-layout.js';
import { annotationsFromMeta } from '../storage/match-annotations.js';
import { writeJson } from '../storage/standard-store.js';
import { extractRecording, readExtractIndex } from './extract-recording.js';
import { extractReplayInWorker } from './extract-in-worker.js';
import { findMissingStandardItems, getExtractedStandardItems, resolveStandardItems } from './standard-selection.js';
import { mergeReextractMeta } from './merge-reextract-meta.js';

function readJson(file) {
    if (!existsSync(file)) return null;
    return JSON.parse(readFileSync(file, 'utf8'));
}

function resolveItems(opts) {
    if (opts.all === true || opts.items === '*' || opts.standardItems === '*') {
        return resolveStandardItems(['*']);
    }
    const raw = opts.items ?? opts.standardItems;
    if (raw == null) return resolveStandardItems(['*']);
    if (typeof raw === 'string') return resolveStandardItems(raw.split(/[,\s]+/).filter(Boolean));
    return resolveStandardItems(raw);
}

/**
 * Atomically replace `matchDir/extract` with a staged extract directory.
 * On failure, restores the previous extract (when one existed) and rethrows.
 */
export function replaceExtractDir(matchDir, stagedExtractDir) {
    makeMatchLayout(matchDir);
    const target = path.join(matchDir, 'extract');
    const backup = path.join(matchDir, `.extract-previous-${randomUUID()}`);
    const hadTarget = existsSync(target);
    if (hadTarget) renameSync(target, backup);
    try {
        renameSync(stagedExtractDir, target);
    } catch (error) {
        if (existsSync(target)) rmSync(target, { recursive: true, force: true });
        if (hadTarget) renameSync(backup, target);
        throw error;
    }
    if (hadTarget) rmSync(backup, { recursive: true, force: true });
}

/** Finish or undo a swap that the process didn't survive: it leaves the previous extract under its temporary name. */
function recoverExtractDir(matchDir) {
    const previous = readdirSync(matchDir).filter((name) => name.startsWith('.extract-previous-')).map((name) => path.join(matchDir, name))
        .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
    if (!previous.length) return;
    const status = readExtractIndex(matchDir)?.status;
    if (!status || status === 'pending') {
        const target = path.join(matchDir, 'extract');
        rmSync(target, { recursive: true, force: true });
        renameSync(previous.shift(), target);
    } else if (status !== 'complete') return;
    for (const dir of previous) rmSync(dir, { recursive: true, force: true });
}

/**
 * Re-extract a stored match from its retained replay/archive into a staging
 * directory, then atomically swap `extract/` into place. Preserves `meta.json`
 * provenance and operator annotations (`tags`, `series`, `opponent`, `notes`).
 *
 * @param {string} dataDir
 * @param {string} folder match folder name or absolute match directory
 * @param {{ items?: string[]|string, standardItems?: string[]|string, all?: boolean,
 *           force?: boolean, useWorker?: boolean, onProgress?: Function }} [opts]
 */
export async function reextractMatch(dataDir, folder, opts = {}) {
    const matchDir = path.isAbsolute(folder) ? folder : path.join(dataDir, folder);
    if (!existsSync(matchDir)) throw new Error(`Match folder not found: ${folder}`);
    recoverExtractDir(matchDir);

    const items = resolveItems(opts);
    const existing = getExtractedStandardItems(matchDir);
    const missing = findMissingStandardItems(matchDir, items);
    if (!opts.force && existing.length && missing.length === 0) {
        const index = readExtractIndex(matchDir);
        if (index?.status === 'complete') {
            return {
                ok: true,
                skipped: true,
                reason: 'extract already complete for requested streams',
                matchDir,
                items: existing,
                index,
            };
        }
    }

    const recording = findRecording(matchDir, dataDir);
    if (!recording) throw new Error(`No recording retained for ${path.basename(matchDir)}`);

    const metaFile = path.join(matchDir, 'meta.json');
    const startMeta = readJson(metaFile) ?? {};
    const stageRoot = path.join(matchDir, `.staging-${randomUUID()}`);
    const stageMatch = path.join(stageRoot, 'match');
    mkdirSync(stageMatch, { recursive: true });

    const run = opts.useWorker ? extractReplayInWorker : extractRecording;
    try {
        opts.onProgress?.({ stage: 'reextract-start', items, useWorker: !!opts.useWorker });
        const result = await run(recording, stageMatch, {
            items,
            all: opts.all,
            onProgress: opts.onProgress,
            matchId: startMeta.id ?? path.basename(matchDir).replace(/-demo$/, '').replace(/-replay$/, ''),
        });

        // Carry forward any requested-extract index entries from the live match.
        const liveIndex = readExtractIndex(matchDir);
        const stagedIndexPath = path.join(stageMatch, 'extract', 'index.json');
        const stagedIndex = JSON.parse(readFileSync(stagedIndexPath, 'utf8'));
        if (liveIndex?.requests?.length) {
            stagedIndex.requests = liveIndex.requests;
            writeJson(stagedIndexPath, stagedIndex);
        }

        // Preserve requested/ files that selective standard re-extract did not rebuild.
        const liveRequested = path.join(matchDir, 'extract', 'requested');
        const stagedRequested = path.join(stageMatch, 'extract', 'requested');
        if (existsSync(liveRequested)) {
            mkdirSync(stagedRequested, { recursive: true });
            cpSync(liveRequested, stagedRequested, { recursive: true });
        }

        replaceExtractDir(matchDir, path.join(stageMatch, 'extract'));

        // Read again: tags, notes or team names may have been saved while the recording was being read.
        const oldMeta = readJson(metaFile) ?? startMeta;
        const refreshed = {
            matchClock: oldMeta.matchClock ?? null,
            gameStart: oldMeta.gameStart ?? null,
            clockAnchors: oldMeta.clockAnchors ?? null,
            teamNames: oldMeta.teamNames ?? {},
            players: oldMeta.players ?? 0,
        };
        const merged = mergeReextractMeta(oldMeta, refreshed);
        Object.assign(merged, annotationsFromMeta(oldMeta));
        writeJson(metaFile, merged);

        opts.onProgress?.({ stage: 'reextract-complete', items: result.items });
        return {
            ok: true,
            skipped: false,
            matchDir,
            items: result.items,
            index: readExtractIndex(matchDir),
            meta: merged,
            usedWorker: !!opts.useWorker,
        };
    } finally {
        rmSync(stageRoot, { recursive: true, force: true });
    }
}
