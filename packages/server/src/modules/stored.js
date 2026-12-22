// The app's one pool of stored-match workers, started on first use.
import { registry } from './loader.js';
import { StoredPool } from './stored-pool.js';

let pool;

/** @param {{ args?: { dev?: string } }} [app] */
export function storedPool(app) {
    return pool ??= new StoredPool(registry, { previewModule: app?.args?.dev });
}
