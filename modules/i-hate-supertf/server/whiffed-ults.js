// @ts-check
import { ultWhiffEntry } from './whiffed-ults-config.js';
import { TICK_RATE } from './constants.js';

/**
 * Decide whether an ability cast should be tracked as a hittable ultimate.
 * Only curated included rows count — absent or excluded ids never whiff.
 * @param {{ abilityId?: number|null, kind?: string|null }} info
 */
export function classifyUltCast(info) {
    const entry = ultWhiffEntry(info?.abilityId);
    if (!entry || !entry.include) {
        return { track: false, windowSeconds: 0, entry: entry ?? null, credit: /** @type {'ability'|'caster'} */ ('ability') };
    }
    const windowSeconds = entry.windowSeconds > 0 ? entry.windowSeconds : 0;
    if (!(windowSeconds > 0)) {
        return { track: false, windowSeconds: 0, entry, credit: entry.credit };
    }
    return { track: true, windowSeconds, entry, credit: entry.credit };
}

/**
 * Attribute enemy-hero effects to open ult casts without double-counting.
 * Each effect attaches to at most one cast (earliest still-open cast by the same attacker).
 * Ability-credit casts require effect.abilityId === cast.abilityId; caster-credit casts accept any
 * enemy-hero effect from that caster in-window.
 *
 * @param {Array<{ id: string|number, player: number, abilityId: number, tick: number, endTick: number, hit?: boolean, clock?: number|null, name?: string, windowSeconds?: number, credit?: 'ability'|'caster' }>} casts
 * @param {Array<{ tick: number, attackerPlayer: number, victimPlayer: number, abilityId?: number|null }>} effects  sorted by tick ascending
 * @returns {typeof casts}
 */
export function attributeUltHits(casts, effects) {
    const open = casts.map((cast) => ({ ...cast, hit: cast.hit === true, credit: cast.credit ?? 'ability' }));
    for (const effect of effects) {
        let best = null;
        for (const cast of open) {
            if (cast.hit) continue;
            if (cast.player !== effect.attackerPlayer) continue;
            if (effect.tick < cast.tick || effect.tick > cast.endTick) continue;
            if (cast.credit === 'ability') {
                if (effect.abilityId == null || Number(effect.abilityId) !== Number(cast.abilityId)) continue;
            }
            if (!best || cast.tick < best.tick || (cast.tick === best.tick && Number(cast.id) < Number(best.id))) best = cast;
        }
        if (best) best.hit = true;
    }
    return open;
}

/**
 * Finalize casts whose windows have closed at `tick`.
 * @param {ReturnType<typeof attributeUltHits>} casts
 * @param {number} tick
 */
export function closedWhiffs(casts, tick) {
    return casts.filter((cast) => !cast.hit && tick > cast.endTick);
}

/** @param {number} windowSeconds @param {number} tick */
export function endTickForWindow(windowSeconds, tick) {
    return tick + Math.round(Math.max(0, windowSeconds) * TICK_RATE);
}
