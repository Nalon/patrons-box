// @ts-check
import { DEFAULT_ULT_HIT_WINDOW_SECONDS, ultWhiffEntry } from './whiffed-ults-config.js';
import { TICK_RATE } from './constants.js';

/**
 * Decide whether an ability cast should be tracked as a hittable ultimate.
 * @param {{ abilityId?: number|null, kind?: string|null }} info
 */
export function classifyUltCast(info) {
    const entry = ultWhiffEntry(info?.abilityId);
    if (!entry) {
        // Unknown ultimate id: only track when the caller already classified kind as ultimate.
        if (info?.kind === 'ultimate' && info?.abilityId != null) {
            return { track: true, windowSeconds: DEFAULT_ULT_HIT_WINDOW_SECONDS, entry: null, uncertain: true };
        }
        return { track: false, windowSeconds: 0, entry: null, uncertain: false };
    }
    if (!entry.include) return { track: false, windowSeconds: 0, entry, uncertain: /Uncertain:/i.test(entry.reason) };
    const windowSeconds = entry.windowSeconds > 0 ? entry.windowSeconds : DEFAULT_ULT_HIT_WINDOW_SECONDS;
    return { track: true, windowSeconds, entry, uncertain: /Uncertain:/i.test(entry.reason) };
}

/**
 * Attribute enemy-hero effects to open ult casts without double-counting.
 * Each effect attaches to at most one cast (earliest still-open cast by the same attacker).
 *
 * @param {Array<{ id: string|number, player: number, abilityId: number, tick: number, endTick: number, hit?: boolean, clock?: number|null, name?: string, windowSeconds?: number }>} casts
 * @param {Array<{ tick: number, attackerPlayer: number, victimPlayer: number }>} effects  sorted by tick ascending
 * @returns {typeof casts}
 */
export function attributeUltHits(casts, effects) {
    const open = casts.map((cast) => ({ ...cast, hit: cast.hit === true }));
    for (const effect of effects) {
        let best = null;
        for (const cast of open) {
            if (cast.hit) continue;
            if (cast.player !== effect.attackerPlayer) continue;
            if (effect.tick < cast.tick || effect.tick > cast.endTick) continue;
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
