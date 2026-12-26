// The copies `npm run reextract` keeps of what it replaces: a match's extract/ folder and meta.json.
import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';

const PARTS = ['extract', 'meta.json'];
/** What must exist for a part to count as present. An extract without its index can't be read. */
const presentAs = (part) => (part === 'extract' ? path.join('extract', 'index.json') : part);

const stagingFolders = (matchDir) => readdirSync(matchDir).filter((name) => name.startsWith('.staging-'));

/** Copies one match before it is re-extracted, and puts back what a failed or interrupted run took away. */
export class MatchBackup {
    /**
     * @param {string} matchDir
     * @param {string} runDir where this run keeps its copies, one folder per match
     */
    constructor(matchDir, runDir) {
        this.matchDir = matchDir;
        this.dir = path.join(runDir, path.basename(matchDir));
        this.staging = new Set(stagingFolders(matchDir)); // left by an earlier run, or used by the app
        // Renamed when complete, so a folder with the match's name always holds the whole copy.
        const partial = `${this.dir}.partial`;
        mkdirSync(partial, { recursive: true });
        for (const part of PARTS) {
            const source = path.join(matchDir, part);
            if (existsSync(source)) cpSync(source, path.join(partial, part), { recursive: true, preserveTimestamps: true });
        }
        renameSync(partial, this.dir);
    }

    /** Copies back each part the match no longer has. Returns their names. */
    restoreMissing() {
        const missing = PARTS.filter((part) => !existsSync(path.join(this.matchDir, presentAs(part))) && existsSync(path.join(this.dir, presentAs(part))));
        for (const part of missing) {
            rmSync(path.join(this.matchDir, part), { recursive: true, force: true });
            cpSync(path.join(this.dir, part), path.join(this.matchDir, part), { recursive: true, preserveTimestamps: true });
        }
        return missing;
    }

    /** Removes the unfinished extract of an interrupted run. */
    removeStaging() {
        for (const name of stagingFolders(this.matchDir)) {
            if (!this.staging.has(name)) rmSync(path.join(this.matchDir, name), { recursive: true, force: true, maxRetries: 3 });
        }
    }
}
