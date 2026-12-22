// Copy the committed match library into a temp --data directory.
// Sources are plain .jsonl for review; the app reads extract/standard/<item>.jsonl.zst.
import {
    cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { zstdCompressSync } from 'node:zlib';

const fixtureRoot = import.meta.dirname;

function writeJsonlZst(destFile, sourceText) {
    const normalized = sourceText.endsWith('\n') ? sourceText : `${sourceText}\n`;
    mkdirSync(path.dirname(destFile), { recursive: true });
    writeFileSync(destFile, zstdCompressSync(normalized));
}

function materializeMatch(srcMatchDir, destMatchDir) {
    mkdirSync(destMatchDir, { recursive: true });
    cpSync(path.join(srcMatchDir, 'meta.json'), path.join(destMatchDir, 'meta.json'));
    const extractSrc = path.join(srcMatchDir, 'extract');
    const extractDest = path.join(destMatchDir, 'extract');
    mkdirSync(path.join(extractDest, 'standard'), { recursive: true });
    cpSync(path.join(extractSrc, 'index.json'), path.join(extractDest, 'index.json'));

    const standardSrc = path.join(extractSrc, 'standard');
    for (const name of readdirSync(standardSrc)) {
        if (!name.endsWith('.jsonl')) continue;
        const text = readFileSync(path.join(standardSrc, name), 'utf8');
        writeJsonlZst(path.join(extractDest, 'standard', `${name}.zst`), text);
    }
}

/**
 * Copy the match library into a fresh temp data directory.
 * @returns {{ dataDir: string, cleanup: () => void }}
 */
export function materializeMatchLibrary() {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-library-'));
    const matchesSrc = path.join(fixtureRoot, 'matches');
    for (const folder of readdirSync(matchesSrc)) {
        const src = path.join(matchesSrc, folder);
        if (!existsSync(path.join(src, 'meta.json'))) continue;
        materializeMatch(src, path.join(dataDir, folder));
    }
    return {
        dataDir,
        cleanup() {
            rmSync(dataDir, { recursive: true, force: true });
        },
    };
}
