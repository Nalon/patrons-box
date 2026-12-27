import { HEROES, ITEMS } from './name-table.js';

export { buildAt, isBuildAbility, normalizeAbilityTier, apSpentForTier, AP_COST } from './build.js';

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
