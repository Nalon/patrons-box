// Auto-purge: deletes stored matches older than a number of days. Off until the producer turns it on.
// What may go is decided in `judge`, for the preview and for a real pass alike; `deleteMatch` does the deleting.
import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { matchFolders } from '@patrons-box/core';
import { assertDeletable, cachedReplayIds, deleteMatch } from './match-deletion.js';

const DAY_MS = 86_400_000;
const INTERVAL_MS = 3_600_000;
const MAX_DAYS = 3650;
export const DEFAULT_AUTO_PURGE = Object.freeze({ enabled: false, days: 7 });

const isDays = (value) => Number.isInteger(value) && value >= 1 && value <= MAX_DAYS;
const invalid = (message) => Object.assign(new Error(message), { status: 400 });
const DAYS_ERROR = `days must be a whole number from 1 to ${MAX_DAYS}`;

/** `settings.autoPurge` as read from settings.json. A setting that makes no sense turns auto-purge off instead of guessing. */
export function savedAutoPurge(saved) {
    const { enabled, days = DEFAULT_AUTO_PURGE.days } = saved ?? {};
    return isDays(days) ? { enabled: enabled === true, days } : { ...DEFAULT_AUTO_PURGE };
}

/** The current setting with a producer's change to `enabled`, `days` or both. Throws a 400 when the change is invalid. */
export function changedAutoPurge(current, change) {
    if (!change || typeof change !== 'object' || Array.isArray(change)) throw invalid('autoPurge must be an object');
    const { enabled = current.enabled, days = current.days } = change;
    if (typeof enabled !== 'boolean') throw invalid('autoPurge.enabled must be true or false');
    if (!isDays(days)) throw invalid(`autoPurge.${DAYS_ERROR}`);
    return { enabled, days };
}

/** The `days` of a query string. Throws a 400 when it is missing or invalid. */
export function daysParam(value) {
    const days = /^\d+$/.test(value ?? '') ? Number(value) : NaN;
    if (!isDays(days)) throw invalid(DAYS_ERROR);
    return days;
}

/** When a match was first opened, or when a replay that was only downloaded arrived, in ms. Null when that is unknown. */
function matchDate(app, folder) {
    const dir = path.join(app.args.data, folder);
    let date = null;
    if (lstatSync(dir, { throwIfNoEntry: false })) {
        try { date = JSON.parse(readFileSync(path.join(dir, 'meta.json'), 'utf8'))?.startedAt; } catch { /* no usable date */ }
        // Date.parse takes almost any text for a date ("match 5" is in 2001), so only ISO dates count.
        if (typeof date === 'string') date = /^\d{4}-\d\d-\d\d(T|$)/.test(date) ? Date.parse(date) : null;
    } else date = app.cachedReplay(folder)?.startedAt;
    return Number.isFinite(date) && date > 0 ? date : null;
}

/** Whether a match is on screen or on air, or something is still reading or writing it. */
function inUse(app, folder) {
    const { session } = app;
    const dir = path.join(app.args.data, folder);
    // A stored broadcast plays into a `-replay` folder of its own, but is read from the fragments in this one.
    const active = [session?.dir, session?.file, session?.gateway?.dir].some((file) => file && (file === dir || file.startsWith(dir + path.sep)));
    if (active || app.overlayMatch === folder || app.importing?.folder === folder || app.deletions.has(folder)) return true;
    if (app.replacing?.has(folder)) return true;
    if ([...app.reextracting].some((running) => running.folder === folder)) return true;
    const waiting = app.importQueue.filter((job) => !['done', 'error'].includes(job.status));
    if (!waiting.length) return false;
    const ids = cachedReplayIds(app.args.data, folder);
    return waiting.some((job) => ids.has(job.matchId));
}

/**
 * Returns a function that says what a pass does with a match: `keep` (not older than `days`), `purge`, or `skip`:
 * it is older or has no usable date, but it stays.
 */
function judge(app, days) {
    const { data } = app.args;
    const cutoff = Date.now() - days * DAY_MS;
    let replaysInUse;
    return (folder) => {
        const date = matchDate(app, folder);
        if (date === null) return 'skip';
        if (date >= cutoff) return 'keep';
        if (inUse(app, folder)) return 'skip';
        if (!lstatSync(path.join(data, folder), { throwIfNoEntry: false })) {
            // Only a download is left, and a deletion keeps that for as long as another match reads it.
            replaysInUse ??= new Set(matchFolders(data).flatMap((dir) => [...cachedReplayIds(data, path.basename(dir))]));
            if ([...cachedReplayIds(data, folder)].some((id) => replaysInUse.has(id))) return 'skip';
        }
        try { assertDeletable(app, folder); } catch { return 'skip'; }
        return 'purge';
    };
}

/**
 * What a pass would delete right now, oldest first. Deletes nothing. `skippedCount` is how many matches stay although
 * they are older, because they are in use, or because their date is unknown.
 * @returns {{ days: number, count: number, folders: string[], skippedCount: number }}
 */
export function purgePreview(app, days) {
    const verdict = judge(app, days);
    const folders = [];
    let skippedCount = 0;
    for (const { folder } of app.listMatches().toReversed()) {
        const result = verdict(folder);
        if (result === 'purge') folders.push(folder);
        else if (result === 'skip') skippedCount++;
    }
    return { days, count: folders.length, folders, skippedCount };
}

/** Resolves once no match is being opened or closed. */
async function sessionSettled(app) {
    for (let change; change !== app.sessionChange;) {
        change = app.sessionChange;
        await Promise.allSettled([change]);
    }
}

/** Runs the passes: at startup, every hour, and when the producer's settings make more matches old enough. */
export class AutoPurge {
    constructor(app) {
        this.app = app;
        this.timer = null;
        this.running = null;
        this.stopped = false;
    }

    get enabled() { return !this.stopped && this.app.settings.autoPurge.enabled === true; }

    start() {
        this.timer = setInterval(() => this.run(), INTERVAL_MS);
        this.timer.unref();
        return this.run();
    }

    /** No more passes. One under way ends after the match it is deleting. */
    stop() {
        this.stopped = true;
        clearInterval(this.timer);
        this.timer = null;
    }

    /** Start a pass, or join the one under way: that one picks up changed settings by itself. Never rejects. */
    async run() {
        if (!this.running && this.enabled) {
            this.running = this.pass()
                .catch((error) => this.app.log(`auto-purge failed: ${error.message}`))
                .finally(() => { this.running = null; });
        }
        await this.running;
    }

    async pass() {
        const { app } = this;
        const tried = new Set();
        const errors = [];
        let deletedCount = 0;
        let plan;
        for (;;) {
            plan = purgePreview(app, app.settings.autoPurge.days);
            const folders = plan.folders.filter((folder) => !tried.has(folder));
            if (!this.enabled || !folders.length) break;
            for (const folder of folders) {
                tried.add(folder);
                // A match being opened right now is not the active one yet, and deleting it would close it again.
                await sessionSettled(app);
                // Earlier deletions took time: the producer may have opened or pinned this one, or changed the setting.
                if (!this.enabled) break;
                if (judge(app, app.settings.autoPurge.days)(folder) !== 'purge') continue;
                try {
                    await deleteMatch(app, folder); // logs how it went
                    deletedCount++;
                } catch (error) {
                    errors.push({ folder, error: error.message });
                }
            }
        }
        app.lastAutoPurge = { at: new Date().toISOString(), deletedCount, skippedCount: plan.skippedCount, errors };
        if (tried.size) app.log(`auto-purge: deleted ${deletedCount}, skipped ${plan.skippedCount}, failed ${errors.length}`);
        app.broadcast('auto-purge', app.lastAutoPurge, 'control');
    }
}
