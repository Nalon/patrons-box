// Hero minimap icons, served at /hero/<heroId>.png for the overlay and control page.
// The broadcast gives each player's hero id, not artwork. Icons come from the community Deadlock assets
// API (api.deadlock-api.com, images are the game's own minimap icons), fetched the first time a hero is
// needed and cached in <data>/_hero-icons/, so after that they load locally with no internet.
// Nothing about the user or the match is sent: only the public hero list and icon files are requested.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const HEROES_URL = 'https://api.deadlock-api.com/v1/assets/heroes';
const TIMEOUT_MS = 10000;
const RETRY_MS = 5 * 60 * 1000; // after a failed lookup, try the network again at most this often

export class HeroIcons {
    constructor(dataDir) {
        this.dir = path.join(dataDir, '_hero-icons');
        this.indexFile = path.join(this.dir, 'heroes.json');
        this.index = null;        // heroId -> { name, url }
        this.pending = new Map(); // heroId -> Promise<Buffer|null>
        this.failedAt = 0;
    }

    /** PNG bytes for a hero id, or null if unknown / not reachable. */
    async get(heroId) {
        const id = Number(heroId);
        if (!Number.isInteger(id) || id <= 0) return null;
        const file = path.join(this.dir, `${id}.png`);
        if (existsSync(file)) return readFileSync(file);
        if (!this.pending.has(id)) this.pending.set(id, this._download(id, file).finally(() => this.pending.delete(id)));
        return this.pending.get(id);
    }

    async _download(id, file) {
        if (Date.now() - this.failedAt < RETRY_MS) return null;
        try {
            let hero = (await this._index())[id];
            if (!hero && !this.refreshed) { this.refreshed = true; await this._refresh(); hero = this.index[id]; } // new hero
            if (!hero?.url) return null;
            const res = await fetch(hero.url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
            if (!res.ok) throw new Error(`icon ${res.status}`);
            const buf = Buffer.from(await res.arrayBuffer());
            mkdirSync(this.dir, { recursive: true });
            writeFileSync(file, buf);
            return buf;
        } catch {
            this.failedAt = Date.now();
            return null;
        }
    }

    async _index() {
        if (this.index) return this.index;
        if (existsSync(this.indexFile)) {
            try { this.index = JSON.parse(readFileSync(this.indexFile, 'utf8')); } catch { /* refetch */ }
        }
        // Refetch when missing, or when a hero is not in the cached list (a new hero since the last fetch).
        if (!this.index) await this._refresh();
        return this.index;
    }

    async _refresh() {
        const res = await fetch(HEROES_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (!res.ok) throw new Error(`hero list ${res.status}`);
        const index = {};
        for (const h of await res.json()) {
            const url = h.images?.minimap_image ?? h.images?.icon_image_small;
            if (h.id && url) index[h.id] = { name: h.name, url };
        }
        mkdirSync(this.dir, { recursive: true });
        writeFileSync(this.indexFile, JSON.stringify(index, null, 1));
        this.index = index;
    }
}
