// In-process standard-stream extraction from a retained demo or CDN archive.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import project from '../../../../package.json' with { type: 'json' };
import { Engine } from '../engine/engine.js';
import { ArchivingGateway, archiveGaps, LiveBroadcastAgent } from '../input/cdn.js';
import { openDemo } from '../input/replay.js';
import { archiveFragments, archiveId, makeMatchLayout } from '../storage/match-layout.js';
import { StandardStore, writeJson } from '../storage/standard-store.js';
import { createDetectors } from './create-detectors.js';
import { allStandardItemNames, resolveStandardItems } from './standard-selection.js';
import { StandardExtractor } from './standard-extractor.js';

function resolveItems(opts) {
    if (opts.all === true || opts.items === '*' || opts.standardItems === '*') {
        return allStandardItemNames();
    }
    const raw = opts.items ?? opts.standardItems;
    if (raw == null) return allStandardItemNames();
    if (typeof raw === 'string') return resolveStandardItems(raw.split(/[,\s]+/).filter(Boolean));
    return resolveStandardItems(raw);
}

/**
 * Extract standard streams from a recording into `matchDir/extract/`.
 *
 * @param {{ kind: 'demo'|'archive', input: string }} recording
 * @param {string} matchDir
 * @param {{ items?: string[]|string, standardItems?: string[]|string, all?: boolean,
 *           onProgress?: (info: object) => void, onPressure?: (blocked: boolean) => void,
 *           toolVersion?: string, matchId?: string }} [opts]
 */
export async function extractRecording(recording, matchDir, opts = {}) {
    const items = resolveItems(opts);
    const onProgress = opts.onProgress ?? (() => {});
    makeMatchLayout(matchDir);

    const store = new StandardStore(matchDir, {
        items,
        onPressure: opts.onPressure ?? (() => {}),
    });
    const engine = new Engine(createDetectors());
    const extractor = new StandardExtractor(engine, (item, event) => store.write(item, event), { items });

    let lastTick = 0;
    engine.on('progress', (tick) => {
        if (tick === lastTick) return;
        lastTick = tick;
        onProgress({ stage: 'parsing', tick });
    });

    const matchId = opts.matchId ?? path.basename(matchDir).replace(/-demo$/, '').replace(/-replay$/, '');
    const input = recording.kind === 'demo' ? 'replay' : recording.kind === 'archive' ? 'archive' : 'cdn';
    const details = {
        input,
        matchId,
        gameBuild: null,
        toolVersion: opts.toolVersion ?? project.version,
    };

    try {
        onProgress({ stage: 'start', kind: recording.kind, items });
        if (recording.kind === 'demo') {
            await engine.runDemo(openDemo(recording.input));
        } else if (recording.kind === 'archive') {
            const dir = archiveFragments(recording.input);
            if (!dir) throw new Error(`no CDN full fragment in ${recording.input}`);
            const gateway = new ArchivingGateway({ scheme: 'http', base: 'offline', dir, offline: true });
            details.gaps = archiveGaps(dir);
            let failure = null;
            const agent = new LiveBroadcastAgent(gateway, archiveId(recording.input, dir), {
                onStatus: (s) => { if (s.state === 'error') failure = new Error(s.reason); },
            });
            await engine.runBroadcast(agent.stream());
            if (failure) throw failure; // the agent ends the stream on an error, which looks like a normal end
        } else {
            throw new Error(`unknown recording kind ${recording.kind}`);
        }
        details.gameBuild = extractor.gameBuild;
        await store.finish('complete', details);
        onProgress({ stage: 'complete', items });
        return {
            ok: true,
            matchDir,
            items,
            index: JSON.parse(readFileSync(path.join(matchDir, 'extract', 'index.json'), 'utf8')),
            gameBuild: extractor.gameBuild,
        };
    } catch (error) {
        try { await store.finish('failed', details); } catch { /* report original */ }
        throw error;
    }
}

/** Read a match's extract/index.json when present. */
export function readExtractIndex(matchDir) {
    const file = path.join(matchDir, 'extract', 'index.json');
    if (!existsSync(file)) return null;
    return JSON.parse(readFileSync(file, 'utf8'));
}

export { writeJson };
