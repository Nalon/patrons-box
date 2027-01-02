// @ts-check
/** Unspent souls on death at or above this count toward "died holding unspent souls". */
export const UNSPENT_SOULS_THRESHOLD = 1000;

/** Lash Death Slam ability id (damage.abilityId). Label the stat "Hit by Death Slam", never "grabbed". */
export const DEATH_SLAM_ABILITY = 397010810;

/** Distinct Death Slam landings: merge damage rows for the same victim + attacker within this many ticks (one cast). */
export const DEATH_SLAM_DEDUP_TICKS = 48; // 0.75 s at 64 Hz

/** Counterspell shop item. */
export const COUNTERSPELL_ITEM = 1414025773;

/** Counterspell success buff on the defender. */
export const COUNTERSPELL_SUCCESS_MODIFIER = 3903891080;

export const TICK_RATE = 64;

/** Default tracked Steam account (Supertf). */
export const DEFAULT_ACCOUNT = '85809870';
export const DEFAULT_STEAM_ID64 = '76561198046075598';

/**
 * Classify a null-killer death from the last damage row's attackerUnit.
 * @param {string | null | undefined} attackerUnit
 * @returns {'trooper' | 'neutral' | 'objective' | 'unknown'}
 */
export function classifyNullKiller(attackerUnit) {
    const unit = String(attackerUnit ?? '');
    if (!unit) return 'unknown';
    if (/TrooperNeutral|Neutral_/i.test(unit)) return 'neutral';
    if (/TrooperBoss|Trooper(?!Neutral)/i.test(unit)) return 'trooper';
    if (/Boss_Tier|Patron|Guardian|Idol|Sinner|MidBoss|NPC_Boss|Objective/i.test(unit)) return 'objective';
    if (/Trooper/i.test(unit)) return 'trooper';
    return 'unknown';
}
