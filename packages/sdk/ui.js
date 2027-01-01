import { HEROES, ITEMS } from './name-table.js';
import { buildAt, isBuildAbility, normalizeAbilityTier, apSpentForTier, AP_COST } from './build.js';

export { buildAt, isBuildAbility, normalizeAbilityTier, apSpentForTier, AP_COST };

export const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
export const number = (value) => Number(value).toLocaleString('en-US');
export const compactNumber = (value) => Number(value) >= 1000 ? `${(Number(value) / 1000).toFixed(1).replace(/\.0$/, '')}k` : number(value);
export const clock = (seconds) => seconds == null ? '--:--' : seconds < 0 ? 'Pre-game' : `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
export const heroIcon = (hero) => Number.isInteger(Number(hero)) && Number(hero) > 0 ? `/hero/${Number(hero)}.png` : '';
/** Official item / ability icon URL (`GET /item/<id>`); '' when the id is missing or not a positive integer. */
export const itemIcon = (id) => Number.isInteger(Number(id)) && Number(id) > 0 ? `/item/${Number(id)}` : '';

/** "Mo & Krill" and "mo-krill" → "mo-krill"; "Patron's Healing" → "patrons-healing". */
const slug = (text) => text.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const titled = (text) => text.split(/[_-]+/).filter(Boolean).map((word) => word[0].toUpperCase() + word.slice(1).toLowerCase()).join(' ');

/** A lookup over one name table. Names the table doesn't know are made readable, so a new hero or item never shows as `hero_x`. */
function nameLookup(rows, prefix, noun) {
    let ids;
    let texts;
    // Built on first use: most graphics never look up a name.
    const index = () => {
        ids = new Map(rows.map(([id, className, name]) => [id, name ?? titled(className.replace(prefix, ''))]));
        texts = new Map(rows.map(([id, className]) => [className, ids.get(id)]));
        const named = rows.filter(([, , name]) => name);
        const add = (key, name) => { if (!texts.has(key)) texts.set(key, name); };
        // English names go before short class names: "Vyper" is hero_viper, and a short name must not hide a real one.
        for (const [, , name] of named) add(slug(name), name);
        for (const [, className, name] of named) add(slug(className.replace(prefix, '')), name);
    };
    return (value) => {
        const text = typeof value === 'number' || typeof value === 'string' ? String(value).trim() : '';
        if (!text) return '';
        if (!ids) index();
        if (/^-?\d+$/.test(text)) {
            const id = Number(text);
            // Item IDs are unsigned 32-bit hashes; a signed copy of one is the same item.
            return id === 0 ? '' : ids.get(id < 0 ? id >>> 0 : id) ?? `${noun} ${text}`;
        }
        if (typeof value === 'number') return '';
        const known = texts.get(text.toLowerCase()) ?? texts.get(slug(text));
        if (known) return known;
        const internal = /^[\w-]+$/.test(text) && (text.includes('_') || text === text.toLowerCase());
        return internal ? titled(text.toLowerCase().replace(prefix, '')) || text : text;
    };
}
export const heroName = nameLookup(HEROES, /^hero_/, 'Hero');
export const itemName = nameLookup(ITEMS, /^(?:citadel_)?(?:upgrade|ability|weapon|item)_/, 'Item');

export const soulIcon = () => '/sdk/soul.svg';
export const teamColor = (team) => ({ 2: '#e8a33d', 3: '#4f8fe6' })[team] ?? '#abb5c1';
export const teamName = (team, match) => match?.teamNames?.[team] ?? ({ 2: 'Hidden King', 3: 'Archmother' })[team] ?? `Team ${team}`;

export function theme(value = new URLSearchParams(location.search).get('theme')) {
    if (value && /^[a-z0-9-]+$/i.test(value)) document.body.classList.add(`theme-${value}`);
}

/**
 * "Stats as of 22:05": how current the graphic is, kept up to date in `element`. The broadcast picture and the data can
 * drift apart, so every browser source must show it; ?clock=0 hides it. `at` gives another moment than the match clock,
 * and `label` other words before the time.
 */
export function statsAsOf(client, element, { at = () => client.match?.displayClock, label = 'Stats as of' } = {}) {
    const off = new URLSearchParams(location.search).get('clock') === '0';
    const draw = () => {
        const seconds = at();
        element.hidden = off || seconds == null;
        element.innerHTML = `${escape(label)} <b>${clock(seconds)}</b>`;
    };
    client.on('$match', draw);
    client.on('$reset', draw);
    draw();
    return draw;
}

export function fit(element = document.body.firstElementChild) {
    if (!element || new URLSearchParams(location.search).get('fit') === '0') return () => {};
    const resize = () => {
        element.style.transform = '';
        const scale = Math.min(1, innerWidth / element.scrollWidth, innerHeight / element.scrollHeight);
        element.style.transformOrigin = 'top left';
        if (scale < 1) element.style.transform = `scale(${scale})`;
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    addEventListener('resize', resize);
    resize();
    return () => { observer.disconnect(); removeEventListener('resize', resize); };
}

const POPOVER_PAD = 8;
const POPOVER_GAP = 10;
const HUD_MAIN_SLOTS = 12;
const HUD_HOLIDAY_SLOTS = 4;
const SLOT_CLASS = Object.freeze({
    weapon: 'is-weapon',
    vitality: 'is-vitality',
    spirit: 'is-spirit',
    other: 'is-other',
});

/**
 * Deadlock 6×2 main inventory cell indices (row-major: 0–5 top, 6–11 bottom).
 *
 * Base unlocked at 0:00: `[0,1,2,3,4, 6,7,8,9]` (5 top + 4 bottom).
 * Flex unlock order: bottom-right-inner → top-right → bottom-right-outer.
 */
export const FLEX_SLOT_ORDER = Object.freeze([10, 5, 11]);
export const MAIN_SLOT_ORDER = Object.freeze([0, 1, 2, 3, 4, 6, 7, 8, 9, 10, 5, 11]);

/**
 * Fixed HUD slot count helpers (no overflow rows). Exported for unit tests.
 * @param {unknown} count
 * @param {number} slots
 */
export function hudCapCount(count, slots) {
    return Math.max(0, Math.min(Number(count) || 0, slots));
}

/**
 * Grid cells still locked for a given flex unlock count (`0..3`).
 * @param {unknown} unlockedFlexSlots
 * @returns {Set<number>}
 */
export function lockedFlexCells(unlockedFlexSlots) {
    const flex = Number.isFinite(Number(unlockedFlexSlots))
        ? Math.max(0, Math.min(FLEX_SLOT_ORDER.length, Math.trunc(Number(unlockedFlexSlots))))
        : FLEX_SLOT_ORDER.length;
    return new Set(FLEX_SLOT_ORDER.slice(flex));
}

/** @param {HTMLImageElement} img */
function wireIconFallback(img) {
    const fallback = img.nextElementSibling;
    if (!(fallback instanceof HTMLElement)) return;
    const fail = () => { img.hidden = true; fallback.hidden = false; };
    if (img.complete && img.naturalWidth === 0 && img.getAttribute('src')) fail();
    else img.addEventListener('error', fail, { once: true });
}

/** @param {number|string|null|undefined} id @param {string} name */
function buildIconHtml(id, name) {
    const initial = escape((String(name || '?').trim().charAt(0) || '?').toUpperCase());
    const src = itemIcon(id);
    if (!src) return `<span class="build-icon build-icon-fallback" aria-hidden="true">${initial}</span>`;
    return `<span class="build-icon"><img src="${src}" alt="" decoding="async"><span class="build-icon-fallback" hidden aria-hidden="true">${initial}</span></span>`;
}

/**
 * One filled HUD inventory / active / holiday square (icon + 404 glyph fallback).
 * @param {{ id: number, name: string, slot?: string }} item
 * @param {string} [extraClass]
 */
function buildTileHtml(item, extraClass = '') {
    const slot = SLOT_CLASS[item.slot] || SLOT_CLASS.other;
    const label = escape(item.name || 'Item');
    const initial = escape((String(item.name || '?').trim().charAt(0) || '?').toUpperCase());
    const src = itemIcon(item.id);
    const icon = src
        ? `<span class="build-tile-icon"><img src="${src}" alt="" decoding="async"><span class="build-tile-fallback" hidden aria-hidden="true">${initial}</span></span>`
        : `<span class="build-tile-icon build-tile-fallback" aria-hidden="true">${initial}</span>`;
    const cls = ['build-tile', slot, extraClass].filter(Boolean).join(' ');
    return `<li class="${cls}" title="${label}" aria-label="${label}">${icon}</li>`;
}

/** Empty recessed HUD square. @param {string} [extraClass] */
function emptyTileHtml(extraClass = '') {
    const cls = ['build-tile', 'is-empty', extraClass].filter(Boolean).join(' ');
    return `<li class="${cls}" aria-hidden="true"></li>`;
}

/** Locked flex main slot — same hatched treatment as unused active slots. */
function lockedFlexTileHtml() {
    return '<li class="build-tile is-empty is-locked" title="Locked flex slot" aria-label="Locked flex slot"></li>';
}

/**
 * Exactly `slots` tiles from `items` (slice + empty recesses; never overflow).
 * @param {Array<{ id: number, name: string, slot?: string }>} items
 * @param {number} slots
 * @param {string} [extraClass]
 */
function hudFixedTilesHtml(items, slots, extraClass = '') {
    const list = Array.isArray(items) ? items.slice(0, slots) : [];
    const parts = [];
    for (let i = 0; i < slots; i++) {
        parts.push(i < list.length ? buildTileHtml(list[i], extraClass) : emptyTileHtml(extraClass));
    }
    return parts.join('');
}

/**
 * Strict 6×2 main grid using in-game flex positions + purchase fill order.
 *
 * Items are placed into `MAIN_SLOT_ORDER` so the first 9 stay in base cells and later
 * purchases land in flex cells as they unlock (`FLEX_SLOT_ORDER`: 10 → 5 → 11).
 * DOM order remains row-major `0..11` for the CSS grid.
 *
 * @param {Array<{ id: number, name: string, slot?: string }>} items
 * @param {number} [unlockedFlexSlots=3] Flex slots unlocked (`0..3`). Legacy callers that
 *   passed `unlockedMainSlots` (`9..12`) are still accepted and converted.
 */
export function hudMainTilesHtml(items, unlockedFlexSlots = FLEX_SLOT_ORDER.length) {
    const raw = Number(unlockedFlexSlots);
    let flex = FLEX_SLOT_ORDER.length;
    if (Number.isFinite(raw)) {
        const n = Math.trunc(raw);
        // Legacy: unlockedMainSlots 9..12 → flex 0..3
        flex = n >= 9 && n <= HUD_MAIN_SLOTS
            ? Math.max(0, Math.min(FLEX_SLOT_ORDER.length, n - 9))
            : Math.max(0, Math.min(FLEX_SLOT_ORDER.length, n));
    }
    const locked = lockedFlexCells(flex);
    const capacity = 9 + flex;
    const list = Array.isArray(items) ? items.slice(0, capacity) : [];

    /** @type {Array<object|null>} */
    const cells = Array.from({ length: HUD_MAIN_SLOTS }, () => null);
    for (let k = 0; k < list.length; k++) {
        const cell = MAIN_SLOT_ORDER[k];
        if (locked.has(cell)) break;
        cells[cell] = list[k];
    }

    const parts = [];
    for (let i = 0; i < HUD_MAIN_SLOTS; i++) {
        if (locked.has(i)) parts.push(lockedFlexTileHtml());
        else if (cells[i]) parts.push(buildTileHtml(cells[i]));
        else parts.push(emptyTileHtml());
    }
    return parts.join('');
}

/**
 * Resolve main / holiday / active lists + caps with legacy fallbacks.
 * @param {import('./build.js').buildAt extends Function ? ReturnType<typeof import('./build.js').buildAt> : never} build
 */
export function resolveHudBuild(build) {
    const isHolidayEvent = build.isHolidayEvent === true;
    const mainItems = Array.isArray(build.mainItems)
        ? build.mainItems
        : (Array.isArray(build.orderedItems) ? build.orderedItems : []);
    const holidayItems = Array.isArray(build.holidayItems) ? build.holidayItems : [];
    const activeItems = Array.isArray(build.activeItems) ? build.activeItems : [];
    const maxActiveSlots = build.maxActiveSlots === 5 || build.maxActiveSlots === 4
        ? build.maxActiveSlots
        : (isHolidayEvent ? 5 : 4);
    const unlockedMainSlots = Number.isFinite(Number(build.unlockedMainSlots))
        ? Math.max(0, Math.min(HUD_MAIN_SLOTS, Math.trunc(Number(build.unlockedMainSlots))))
        : HUD_MAIN_SLOTS;
    const unlockedFlexSlots = Number.isFinite(Number(build.unlockedFlexSlots))
        ? Math.max(0, Math.min(3, Math.trunc(Number(build.unlockedFlexSlots))))
        : Math.max(0, unlockedMainSlots - 9);
    return {
        isHolidayEvent, mainItems, holidayItems, activeItems, maxActiveSlots,
        unlockedMainSlots, unlockedFlexSlots,
    };
}

/**
 * Inner HTML for the build popover body (Deadlock HUD + optional Holiday row + abilities).
 * Exported for unit tests.
 * @param {import('./build.js').buildAt extends Function ? ReturnType<typeof import('./build.js').buildAt> : never} build
 */
export function buildBodyHtml(build) {
    if (!build.hasData) return `<p class="build-empty">No item data for this match</p>`;

    const {
        isHolidayEvent, mainItems, holidayItems, activeItems, maxActiveSlots, unlockedFlexSlots,
    } = resolveHudBuild(build);
    const abilities = Array.isArray(build.abilities) ? build.abilities : [];

    // Always render the Deadlock HUD (empty 12-slot main + active recesses) and a 4-slot
    // abilities block — never the old "No items bought yet" short-circuit. Zero-item players
    // still see locked flex hatches, empty active slots, and ability rows (dimmed when locked
    // or missing). Holiday row only on holiday matches.
    const hudClass = isHolidayEvent ? 'build-hud is-holiday' : 'build-hud';
    const activeClass = isHolidayEvent ? 'build-hud-actives is-holiday' : 'build-hud-actives';
    const parts = [];
    parts.push(
        `<section class="${hudClass}" aria-label="Item build">`
        + `<ul class="build-hud-items">${hudMainTilesHtml(mainItems, unlockedFlexSlots)}</ul>`
        + `<div class="build-hud-rule" aria-hidden="true"></div>`
        + `<ul class="${activeClass}">${hudFixedTilesHtml(activeItems, maxActiveSlots, 'is-active')}</ul>`
        + `</section>`,
    );

    if (isHolidayEvent) {
        parts.push(
            `<section class="build-holiday"><h3>Holiday</h3>`
            + `<ul class="build-holiday-items">${hudFixedTilesHtml(holidayItems, HUD_HOLIDAY_SLOTS, 'is-holiday')}</ul>`
            + `</section>`,
        );
    }

    const abilityRows = Array.from({ length: 4 }, (_, i) => {
        const ab = abilities[i];
        if (!ab) {
            return '<li class="is-locked" aria-hidden="true">'
                + '<span class="build-icon build-icon-fallback" aria-hidden="true">—</span>'
                + '<span class="build-item-name">—</span>'
                + '<span class="build-popover-locked">Locked</span></li>';
        }
        // `unlocked === false` → dimmed Locked row (no pips). Omitted/true → full contrast + 0–3 pips.
        const locked = ab.unlocked === false;
        const trailing = locked
            ? '<span class="build-popover-locked">Locked</span>'
            : `<span class="build-pips" data-tier="${ab.tier}" title="T${ab.tier}" aria-label="Upgrade tier ${ab.tier}"><i></i><i></i><i></i></span>`;
        return `<li${locked ? ' class="is-locked"' : ''}>${buildIconHtml(ab.id, ab.name)}<span class="build-item-name">${escape(ab.name)}</span>${trailing}</li>`;
    }).join('');
    parts.push(
        `<section class="build-abilities"><h3>Abilities <span class="build-ap">${escape(String(build.totalApSpent ?? 0))} AP</span></h3>`
        + `<ul>${abilityRows}</ul></section>`,
    );

    return parts.join('');
}

/**
 * Place a fixed popover near an anchor without clipping off-screen. Uses CSSOM only (CSP-safe).
 * @param {HTMLElement} el
 * @param {{ left: number, top: number, right: number, bottom: number, width: number, height: number }} box
 */
function placePopover(el, box) {
    el.hidden = false;
    el.style.left = '0px';
    el.style.top = '0px';
    const { width: pw, height: ph } = el.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    let left = box.right + POPOVER_GAP;
    let top = box.top;
    if (left + pw + POPOVER_PAD > vw) left = box.left - pw - POPOVER_GAP;
    if (left < POPOVER_PAD) left = Math.max(POPOVER_PAD, Math.min(vw - pw - POPOVER_PAD, box.left));
    if (top + ph + POPOVER_PAD > vh) top = Math.max(POPOVER_PAD, vh - ph - POPOVER_PAD);
    if (top < POPOVER_PAD) top = POPOVER_PAD;
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
}

/**
 * Hit-test drawn alive hero portraits in canvas space (for Map Replay).
 * Prefers the closest centre when portraits overlap.
 * @param {Iterable<{ player: number, x: number, y: number, r: number }>} hits
 * @param {number} x canvas X
 * @param {number} y canvas Y
 * @returns {number | null}
 */
export function hitTestHero(hits, x, y) {
    let best = null;
    let bestDist = Infinity;
    for (const hit of hits) {
        if (!hit || !Number.isFinite(hit.x) || !Number.isFinite(hit.y) || !Number.isFinite(hit.r)) continue;
        const dx = x - hit.x;
        const dy = y - hit.y;
        const dist = dx * dx + dy * dy;
        const r = Math.max(0, hit.r);
        if (dist <= r * r && dist < bestDist) {
            bestDist = dist;
            best = Number(hit.player);
        }
    }
    return Number.isInteger(best) && best > 0 ? best : null;
}

/**
 * Shared player-build hover popover for inspection / report pages (not OBS sources).
 * Loads `client.historyAll('items')` and `client.historyAll('game_events')` once per match
 * (caches both; `game_events` soft-fails to null so flex unlocks default open).
 *
 * @param {import('./module.js').ModuleClient} client
 * @returns {{
 *   ready: () => Promise<void>,
 *   show: (player: number|string, options?: {
 *     clock?: number|null,
 *     anchor?: Element|{ left:number, top:number, right:number, bottom:number, width?:number, height?:number }|{ clientX:number, clientY:number },
 *   }) => void,
 *   hide: () => void,
 *   bind: (root: ParentNode, options?: {
 *     selector?: string,
 *     clock?: number|null|((el: HTMLElement) => number|null|undefined),
 *   }) => () => void,
 *   destroy: () => void,
 * }}
 */
export function buildHover(client) {
    /** @type {Array<object>|null} */
    let records = null;
    /**
     * Cached `objectives` for Walker-based flex unlocks.
     * `null` = unavailable / fetch failed.
     * Array (possibly empty) = stream present.
     * @type {Array<object>|null}
     */
    let objectives = null;
    /**
     * Cached `game_events` fallback for flex unlocks when `objectives` is null.
     * `null` = unavailable / fetch failed (buildAt defaults to 3 unlocked flex when
     * both streams are null).
     * Array (possibly empty) = stream present.
     * @type {Array<object>|null}
     */
    let gameEvents = null;
    /** @type {string|null} */
    let cacheKey = null;
    /** @type {Promise<void>|null} */
    let loading = null;
    let shownPlayer = null;
    let shownClock = undefined;
    const pop = document.createElement('div');
    pop.className = 'build-popover';
    pop.hidden = true;
    pop.setAttribute('role', 'tooltip');
    document.body.appendChild(pop);

    const matchKey = () => {
        const id = client.match?.id ?? client.match?.folder ?? '';
        const saved = client.match?.saved ?? '';
        return `${id}|${saved}|${location.search}`;
    };

    const invalidate = () => {
        records = null;
        objectives = null;
        gameEvents = null;
        cacheKey = null;
        loading = null;
        hide();
    };

    const onMatch = () => invalidate();
    client.on?.('$match', onMatch);
    client.on?.('$reset', onMatch);

    /** @param {string} item */
    async function historyAllOrNull(item) {
        try {
            const next = await client.historyAll(item);
            return Array.isArray(next) ? next : [...next];
        } catch {
            return null;
        }
    }

    async function ready() {
        const key = matchKey();
        if (records && cacheKey === key) return;
        if (loading) return loading;
        loading = (async () => {
            const [itemsNext, objectivesNext, eventsNext] = await Promise.all([
                historyAllOrNull('items'),
                historyAllOrNull('objectives'),
                historyAllOrNull('game_events'),
            ]);
            records = itemsNext;
            objectives = objectivesNext;
            gameEvents = eventsNext;
            cacheKey = key;
            loading = null;
        })();
        return loading;
    }

    function hide() {
        shownPlayer = null;
        shownClock = undefined;
        pop.hidden = true;
        pop.replaceChildren();
        pop.removeAttribute('style');
    }

    /**
     * @param {number|string} player
     * @param {{ clock?: number|null, anchor?: any }} [options]
     */
    function show(player, options = {}) {
        const playerId = Number(player);
        if (!Number.isInteger(playerId) || playerId < 1) { hide(); return; }
        const at = options.clock;
        const atFinal = at == null;
        const clockKey = atFinal ? null : Number(at);
        if (shownPlayer === playerId && shownClock === clockKey && !pop.hidden) {
            // Re-place if the anchor moved (e.g. canvas scrub) while the same player stays under the pointer.
            const box = resolveAnchor(options.anchor);
            if (box) placePopover(pop, box);
            return;
        }
        shownPlayer = playerId;
        shownClock = clockKey;

        const paint = () => {
            if (shownPlayer !== playerId || shownClock !== clockKey) return;
            const info = client.players?.get?.(playerId);
            const build = buildAt(records, playerId, atFinal ? null : clockKey, {
                objectives,
                gameEvents,
                team: info?.team ?? null,
                hero: info?.hero ?? null,
            });
            const hero = info?.hero;
            const name = info?.name || `Player ${playerId}`;
            const heroLabel = heroName(hero);
            const title = heroLabel ? `${name} · ${heroLabel}` : name;
            const when = atFinal ? 'Final build' : `Build at ${clock(clockKey)}`;
            const portrait = heroIcon(hero);
            const headIcon = portrait
                ? `<span class="build-hero"><img class="hero" src="${portrait}" alt=""><span class="build-icon-fallback" hidden aria-hidden="true">${escape((heroLabel || name).charAt(0).toUpperCase())}</span></span>`
                : `<span class="build-hero build-icon-fallback" aria-hidden="true">${escape((heroLabel || name).charAt(0).toUpperCase())}</span>`;
            pop.innerHTML = `<header class="build-popover-head">${headIcon}<div><div class="build-popover-name">${escape(title)}</div><div class="build-popover-when">${escape(when)}</div></div></header><div class="build-popover-body">${buildBodyHtml(build)}</div>`;
            for (const img of pop.querySelectorAll('img')) wireIconFallback(/** @type {HTMLImageElement} */ (img));
            const box = resolveAnchor(options.anchor);
            if (box) placePopover(pop, box);
            else { pop.hidden = false; }
        };

        if (records && cacheKey === matchKey()) paint();
        else {
            pop.innerHTML = `<header class="build-popover-head"><div><div class="build-popover-name">${escape(`Player ${playerId}`)}</div><div class="build-popover-when">Loading build…</div></div></header>`;
            const box = resolveAnchor(options.anchor);
            if (box) placePopover(pop, box);
            else pop.hidden = false;
            ready().then(paint);
        }
    }

    /**
     * @param {ParentNode} root
     * @param {{ selector?: string, clock?: number|null|((el: HTMLElement) => number|null|undefined) }} [options]
     */
    function bind(root, options = {}) {
        const selector = options.selector || '[data-player]';
        /** @param {HTMLElement} el */
        const clockFor = (el) => {
            if (typeof options.clock === 'function') return options.clock(el);
            if (options.clock != null) return options.clock;
            const raw = el.getAttribute('data-clock');
            if (raw == null || raw === '') return null;
            const n = Number(raw);
            return Number.isFinite(n) ? n : null;
        };
        /** @param {Event} event */
        const onOver = (event) => {
            const target = /** @type {Element|null} */ (event.target)?.closest?.(selector);
            if (!(target instanceof HTMLElement) || !root.contains(target)) return;
            // Prefer data-player; also accept data-player-id (Map Replay timeline / sheets).
            const player = Number(target.getAttribute('data-player') || target.getAttribute('data-player-id'));
            if (!Number.isInteger(player) || player < 1) return;
            show(player, { clock: clockFor(target), anchor: target });
        };
        /** @param {Event} event */
        const onOut = (event) => {
            const target = /** @type {Element|null} */ (event.target)?.closest?.(selector);
            if (!(target instanceof HTMLElement) || !root.contains(target)) return;
            const next = /** @type {Node|null} */ (/** @type {MouseEvent} */ (event).relatedTarget);
            if (next && target.contains(next)) return;
            // Moving to another trigger: pointerover on the new one will show it.
            if (next instanceof Element) {
                const other = next.closest?.(selector);
                if (other instanceof HTMLElement && root.contains(other)) return;
            }
            hide();
        };
        root.addEventListener('pointerover', onOver);
        root.addEventListener('pointerout', onOut);
        ready();
        return () => {
            root.removeEventListener('pointerover', onOver);
            root.removeEventListener('pointerout', onOut);
        };
    }

    function destroy() {
        hide();
        pop.remove();
        // ModuleClient has no off(); leaving the invalidate listeners is harmless after destroy
        // because hide/ready no-ops once the node is gone — still clear cache.
        records = null;
        gameEvents = null;
        cacheKey = null;
        loading = null;
    }

    return { ready, show, hide, bind, destroy };
}

/** @param {any} anchor */
function resolveAnchor(anchor) {
    if (!anchor) return null;
    if (anchor instanceof Element) return anchor.getBoundingClientRect();
    if (typeof anchor.clientX === 'number' && typeof anchor.clientY === 'number') {
        const x = anchor.clientX;
        const y = anchor.clientY;
        return { left: x, top: y, right: x, bottom: y, width: 0, height: 0 };
    }
    if (typeof anchor.left === 'number' && typeof anchor.top === 'number') {
        const width = anchor.width ?? 0;
        const height = anchor.height ?? 0;
        const right = anchor.right ?? (anchor.left + width);
        const bottom = anchor.bottom ?? (anchor.top + height);
        return { left: anchor.left, top: anchor.top, right, bottom, width, height };
    }
    return null;
}
