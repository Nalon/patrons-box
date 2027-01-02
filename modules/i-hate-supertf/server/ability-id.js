// @ts-check
import { ITEMS } from '@patrons-box/sdk/name-table.js';

/** @type {Map<string, number>|null} */
let byClass = null;
/** @type {Map<string, number>|null} */
let byName = null;

function tables() {
    if (!byClass) {
        byClass = new Map();
        byName = new Map();
        for (const [id, className, name] of ITEMS) {
            if (className) byClass.set(String(className).toLowerCase(), id);
            if (name) byName.set(String(name).toLowerCase(), id);
        }
    }
    return { byClass, byName };
}

/**
 * Resolve an abilities_used row to an ability id.
 * @param {{ ability?: string, data?: Record<string, unknown> }} record
 * @returns {number|null}
 */
export function abilityIdFromRecord(record) {
    const data = record?.data ?? {};
    const raw = data.abilityId ?? data.abilityIdInterrupted;
    if (raw != null && Number.isFinite(Number(raw)) && Number(raw) !== 0) {
        const n = Number(raw);
        return n < 0 ? n >>> 0 : Math.trunc(n);
    }
    const className = typeof data.abilityName === 'string' ? data.abilityName : null;
    const { byClass, byName } = tables();
    if (className) {
        const id = byClass.get(className.toLowerCase());
        if (id != null) return id;
    }
    if (typeof record?.ability === 'string' && record.ability) {
        const id = byName.get(record.ability.toLowerCase());
        if (id != null) return id;
    }
    return null;
}
