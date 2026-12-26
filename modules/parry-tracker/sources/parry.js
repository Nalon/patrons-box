// @ts-check
// Shared by the sources and the report: reading the server's tally and splitting the extra damage.

import { ui } from '/sdk/module.js';

/** The item's name in the game. */
export const REBUTTAL = ui.itemName('upgrade_melee_rebuttal');

const percent = (/** @type {unknown} */ value, /** @type {number} */ fallback) => {
    const p = Number(value);
    return value === 0 ? 0 : Number.isFinite(p) && p > 0 ? p : fallback;
};

/**
 * The module's percentages: the extra damage a parried hero takes (25) and Rebuttal's damage buff (30).
 * @param {Record<string, unknown>} settings m.settings
 */
export function percents(settings) {
    return { parry: percent(settings?.amplify, 25), rebuttal: percent(settings?.rebuttal, 30) };
}

/**
 * Split damage taken while parried into what would have landed anyway, the parry's bonus and Rebuttal's part.
 * - Rebuttal's returned hit (`reflect`) is all Rebuttal's.
 * - The parrier's hits under their Rebuttal buff (`buffed`) took (1 + parry)(1 + rebuttal) of their base, which is
 *   1.25 × 1.3 = 1.625 by default: of 162.5 taken, 100 is the base, 25 the parry's bonus and 37.5 Rebuttal's.
 * - Everyone else's hits took (1 + parry): of 125, 25 is the parry's bonus.
 * @param {{ damage: number, reflect?: number, buffed?: number }} t a tally, a "parried by" row or a parry
 * @param {{ parry: number, rebuttal: number }} pc percents()
 */
export function split(t, pc) {
    const p = pc.parry / 100, r = pc.rebuttal / 100;
    const reflect = t.reflect ?? 0, buffed = t.buffed ?? 0, plain = Math.max(0, t.damage - reflect - buffed);
    const parry = plain * p / (1 + p) + buffed * p / ((1 + p) * (1 + r));
    const rebuttal = reflect + buffed * r / (1 + r);
    return { parry, rebuttal, base: Math.max(0, t.damage - parry - rebuttal) };
}

/**
 * One player's tally, with zeros when they were never parried.
 * @param {any} state m.state
 * @param {number} player
 */
export function tallyOf(state, player) {
    const entry = state?.players?.[player];
    return { count: entry?.count ?? 0, damage: entry?.damage ?? 0, reflect: entry?.reflect ?? 0, buffed: entry?.buffed ?? 0, deaths: entry?.deaths ?? 0, landed: entry?.landed ?? 0, caused: entry?.caused ?? 0, by: entry?.by ?? {} };
}

/**
 * "Parried by" rows for a player, most parries first.
 * @param {any} state
 * @param {number} player
 */
export function parriedBy(state, player) {
    const by = tallyOf(state, player).by;
    const rows = Object.entries(by).map(([parrier, t]) => ({ parrier: Number(parrier), count: t.count, damage: t.damage, reflect: t.reflect ?? 0, buffed: t.buffed ?? 0, deaths: t.deaths ?? 0 }));
    const counted = rows.reduce((sum, row) => sum + row.count, 0);
    const missing = tallyOf(state, player).count - counted; // parrier not known (should be rare)
    if (missing > 0) {
        const all = (state?.parries ?? []).filter((p) => p.victim === player && p.parrier == null);
        const total = (/** @type {string} */ key) => all.reduce((sum, p) => sum + (p[key] ?? 0), 0);
        rows.push({ parrier: 0, count: missing, damage: total('damage'), reflect: total('reflect'), buffed: total('buffed'), deaths: all.filter((p) => p.death).length });
    }
    return rows.sort((a, b) => b.count - a.count || b.damage - a.damage);
}

/** How long after a parry a death still counts as a parry death, in seconds. */
export const deathSeconds = (/** @type {any} */ state) => state?.deathSeconds ?? 8;

/** A short note on a parry's death: "died while parried" or "died 3.2 s after". */
export function deathNote(/** @type {any} */ parry) {
    if (!parry?.death) return '';
    return parry.death.after > 0 ? `died ${parry.death.after.toFixed(1)} s after` : 'died while parried';
}

/** A player's parries, newest first. */
export function parriesOf(/** @type {any} */ state, /** @type {number} */ player) {
    return (state?.parries ?? []).filter((p) => p.victim === player).slice().reverse();
}
