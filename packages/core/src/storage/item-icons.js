// Official Deadlock item and ability icons, served at /item/<id> for overlays and inspection pages.
// The extract stream gives each item/ability its numeric id, not artwork. Icons come from the community
// Deadlock assets API (api.deadlock-api.com — Valve shop / ability art), fetched the first time an id is
// needed and cached in <data>/_item-icons/, so after that they load locally with no internet.
// Nothing about the user or the match is sent: only the public item list and icon files are requested.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const ITEMS_URL = 'https://api.deadlock-api.com/v1/assets/items';
const TIMEOUT_MS = 10000;
const RETRY_MS = 5 * 60 * 1000; // after a failed lookup, try the network again at most this often

const EXT_FOR_TYPE = {
    'image/webp': 'webp',
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/gif': 'gif',
};

const TYPE_FOR_EXT = {
    webp: 'image/webp',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
};

/** Prefer WebP shop art for upgrades, then ability art; fall back to PNG. */
function iconUrl(entry) {
    if (!entry || typeof entry !== 'object') return null;
    const candidates = [
        entry.shop_image_webp,
        entry.image_webp,
        entry.shop_image_small_webp,
        entry.shop_image,
        entry.image,
        entry.shop_image_small,
    ];
    for (const url of candidates) {
        if (typeof url === 'string' && /^https?:\/\//i.test(url)) return url;
    }
    return null;
}

function extFromContentType(contentType, url) {
    const mime = String(contentType ?? '').split(';')[0].trim().toLowerCase();
    if (EXT_FOR_TYPE[mime]) return EXT_FOR_TYPE[mime];
    const match = /\.([a-z0-9]+)(?:\?|$)/i.exec(url ?? '');
    const fromUrl = match?.[1]?.toLowerCase();
    if (fromUrl && TYPE_FOR_EXT[fromUrl]) return fromUrl === 'jpeg' ? 'jpg' : fromUrl;
    return 'png';
}

function contentTypeForExt(ext) {
    return TYPE_FOR_EXT[ext] ?? 'application/octet-stream';
}

/**
 * @typedef {{ bytes: Buffer, contentType: string, ext: string }} ItemIconPayload
 */

export class ItemIcons {
    constructor(dataDir) {
        this.dir = path.join(dataDir, '_item-icons');
        this.indexFile = path.join(this.dir, 'items.json');
        this.index = null; // itemId -> { name, url }
        this.pending = new Map(); // itemId -> Promise<ItemIconPayload|null>
        this.failedAt = 0;
        this.refreshed = false;
    }

    /**
     * Icon bytes for an item or ability id, or null if unknown / not reachable.
     * @param {number|string} itemId
     * @returns {Promise<ItemIconPayload|null>}
     */
    async get(itemId) {
        const id = Number(itemId);
        if (!Number.isInteger(id) || id <= 0) return null;
        const cached = this._readCached(id);
        if (cached) return cached;
        if (!this.pending.has(id)) this.pending.set(id, this._download(id).finally(() => this.pending.delete(id)));
        return this.pending.get(id);
    }

    /** @param {number} id */
    _readCached(id) {
        if (!existsSync(this.dir)) return null;
        for (const ext of ['webp', 'png', 'jpg', 'gif']) {
            const file = path.join(this.dir, `${id}.${ext}`);
            if (existsSync(file)) {
                return { bytes: readFileSync(file), contentType: contentTypeForExt(ext), ext };
            }
        }
        // Tolerate a previously written file whose extension we do not list above.
        try {
            const prefix = `${id}.`;
            const hit = readdirSync(this.dir).find((name) => name.startsWith(prefix));
            if (!hit) return null;
            const ext = path.extname(hit).slice(1).toLowerCase();
            return { bytes: readFileSync(path.join(this.dir, hit)), contentType: contentTypeForExt(ext), ext };
        } catch {
            return null;
        }
    }

    /** @param {number} id */
    async _download(id) {
        if (Date.now() - this.failedAt < RETRY_MS) return null;
        try {
            let entry = (await this._index())[id];
            if (!entry && !this.refreshed) {
                this.refreshed = true;
                await this._refresh();
                entry = this.index[id];
            }
            if (!entry?.url) return null;
            const res = await fetch(entry.url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
            if (!res.ok) throw new Error(`icon ${res.status}`);
            const contentType = res.headers.get('content-type');
            const ext = extFromContentType(contentType, entry.url);
            const bytes = Buffer.from(await res.arrayBuffer());
            mkdirSync(this.dir, { recursive: true });
            writeFileSync(path.join(this.dir, `${id}.${ext}`), bytes);
            return { bytes, contentType: contentTypeForExt(ext), ext };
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
        if (!this.index) await this._refresh();
        return this.index;
    }

    async _refresh() {
        const res = await fetch(ITEMS_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (!res.ok) throw new Error(`item list ${res.status}`);
        const index = {};
        for (const entry of await res.json()) {
            const url = iconUrl(entry);
            if (Number.isInteger(entry?.id) && url) {
                index[entry.id] = { name: entry.name ?? entry.class_name ?? null, url, type: entry.type ?? null };
            }
        }
        mkdirSync(this.dir, { recursive: true });
        writeFileSync(this.indexFile, JSON.stringify(index, null, 1));
        this.index = index;
    }
}
