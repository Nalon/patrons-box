// @ts-check
/**
 * Shared successful-parry detection for Logic scripts and unit tests.
 *
 * A successful parry puts modifier subclass 2538815426 on the attacker that was
 * parried. Its source ability is Parry (664285540). The parrier raising their own
 * Parry has `caster === parent` and is ignored.
 */

/** Ability subclass for citadel_ability_melee_parry. */
export const PARRY_ABILITY = 664285540;

/** Modifier subclass applied to a successfully parried hero. */
export const PARRIED_MODIFIER = 2538815426;

/**
 * Whether a `modifiers` record is a successful hero parry (victim is `record.player`).
 * @param {object | null | undefined} record
 * @returns {boolean}
 */
export function isSuccessfulParry(record) {
    if (!record || record.type !== 'modifier_added') return false;
    if (record.modifierSubclass !== PARRIED_MODIFIER) return false;
    if (record.abilitySubclass != null && record.abilitySubclass !== PARRY_ABILITY) return false;
    if (record.caster === record.parent) return false;
    return true;
}
