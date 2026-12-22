// Runs stored-match reads (Logic replay, history, exports, rosters) in a few worker threads.
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import { invalidationListeners } from './cache.js';

const SIZE = Math.max(1, Math.min(3, availableParallelism() - 1));
/** A worker that answers nothing for this long is stuck in a module: replace it. */
const STUCK_MS = 120_000;

export class StoredPool {
    /** @param {{ revision?: number }} registry */
    constructor(registry, { size = SIZE, stuckMs = STUCK_MS, previewModule } = {}) {
        this.registry = registry;
        this.stuckMs = stuckMs;
        this.previewModule = previewModule;
        this.slots = Array.from({ length: size }, () => ({ worker: null, pending: new Map(), timer: null }));
        this.assigned = new Map(); // module (or 'library') -> slot: its cached matches live in that worker
        this.nextId = 0;
        this.forward = (request) => {
            for (const { worker } of this.slots) worker?.postMessage({ invalidate: request });
        };
        invalidationListeners.add(this.forward);
    }

    slotFor(key) {
        if (!this.assigned.has(key)) {
            const load = (slot) => [...this.assigned.values()].filter((entry) => entry === slot).length;
            this.assigned.set(key, this.slots.reduce((best, slot) => load(slot) < load(best) ? slot : best));
        }
        return this.assigned.get(key);
    }

    start(slot) {
        const worker = new Worker(new URL('./stored-worker.js', import.meta.url), { workerData: { previewModule: this.previewModule } });
        slot.worker = worker;
        worker.on('message', ({ id, body, error, status }) => {
            const request = slot.pending.get(id);
            if (!request) return;
            slot.pending.delete(id);
            this.watch(slot);
            if (error === undefined) request.resolve(body);
            else request.reject(Object.assign(new Error(error), { status: status ?? 500 }));
        });
        worker.on('error', (error) => this.drop(slot, worker, `Reading the stored match failed: ${error.message}`));
        worker.on('exit', () => this.drop(slot, worker, 'Reading the stored match stopped unexpectedly'));
        worker.unref(); // never keeps the app from closing
    }

    /** Forget a dead or stuck worker. The next request starts a new one. */
    drop(slot, worker, message) {
        if (slot.worker !== worker) return;
        slot.worker = null;
        clearTimeout(slot.timer);
        const requests = [...slot.pending.values()];
        slot.pending.clear();
        void worker.terminate();
        for (const { reject } of requests) reject(Object.assign(new Error(message), { status: 503 }));
    }

    watch(slot) {
        clearTimeout(slot.timer);
        if (!slot.pending.size) return;
        slot.timer = setTimeout(() => this.drop(slot, slot.worker, 'A module took too long to read this match'), this.stuckMs);
        slot.timer.unref();
    }

    /** Resolves with the result as JSON text. `key` keeps related reads on the worker that already cached them. */
    run(key, op, payload) {
        const slot = this.slotFor(key);
        if (!slot.worker) this.start(slot);
        const id = ++this.nextId;
        return new Promise((resolve, reject) => {
            slot.pending.set(id, { resolve, reject });
            if (slot.pending.size === 1) this.watch(slot);
            try {
                slot.worker.postMessage({ id, op, payload, revision: this.registry.revision ?? 0 });
            } catch (error) {
                slot.pending.delete(id);
                reject(error);
            }
        });
    }

    close() {
        invalidationListeners.delete(this.forward);
        for (const slot of this.slots) if (slot.worker) this.drop(slot, slot.worker, 'The app is closing');
    }
}
