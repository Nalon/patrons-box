// @ts-check
/**
 * Whiffed-ult windows for I Hate Supertf.
 *
 * Validated against deadlock.wiki through 2026-12-25 (RangerGPT expert review).
 * Timing of ImportantAbilityUsed relative to cast delay is unverified; windows cover
 * the full ability (cast through lingering effects), not only the impact frame.
 *
 * Each entry: ability id, English name, hero, windowSeconds, include, credit, reason.
 * - include: false → never counted as a whiff (support / mobility / self ults, or unattributable).
 * - credit: "ability" → only damage/modifiers whose abilityId (or modifier abilitySubclass)
 *   matches this ult. "caster" → any enemy-hero effect by the caster (fallback when the
 *   ult's own abilityId is not present on follow-up hits). Documented per row.
 * Ultimates absent from this table never count as whiffs.
 */
/** @typedef {'ability' | 'caster'} UltCreditMode */
/**
 * @typedef {{
 *   id: number,
 *   name: string,
 *   hero: string,
 *   windowSeconds: number,
 *   include: boolean,
 *   credit: UltCreditMode,
 *   reason: string,
 * }} UltWhiffEntry
 */

/** @type {readonly UltWhiffEntry[]} */
export const ULT_WHIFF_CONFIG = Object.freeze([
    { id: 509856396, name: 'Seismic Impact', hero: 'Abrams', windowSeconds: 4, include: true, credit: 'ability', reason: 'Leap then slam; impact after travel. Credit slam damage/modifiers from this ability.' },
    { id: 494112189, name: 'Itani Lo Sahn', hero: 'Apollo', windowSeconds: 6, include: true, credit: 'ability', reason: 'Fencing finisher; lunge can be held. Conservative 6s window covering a held cast through connect.' },
    { id: 299875845, name: 'Feed The Birds', hero: 'Baba', windowSeconds: 10, include: true, credit: 'ability', reason: 'Bird attack that should reach enemies; 10s covers flight and peck.' },
    { id: 3832675871, name: 'Hyper Beam', hero: 'Bebop', windowSeconds: 12, include: true, credit: 'ability', reason: 'Channeled beam; 12s covers a full sustained channel.' },
    { id: 3762861984, name: 'Chain Gang', hero: 'Billy', windowSeconds: 5, include: true, credit: 'ability', reason: 'Tether that must attach to an enemy.' },
    { id: 2054144742, name: 'Return to Shadows', hero: 'Calico', windowSeconds: 0, include: false, credit: 'ability', reason: 'Mobility / disengage; not primarily an enemy-hit ult.' },
    { id: 2590796390, name: 'Shining Wonder', hero: 'Celeste', windowSeconds: 8, include: true, credit: 'ability', reason: 'Orb that can be held then lingers. Conservative 8s window for hold plus linger.' },
    { id: 1026127931, name: 'Close The Deal', hero: 'Deadman Danny', windowSeconds: 4, include: true, credit: 'ability', reason: 'Finisher that must hit an enemy.' },
    { id: 1168182161, name: 'Eternal Night', hero: 'Drifter', windowSeconds: 7, include: true, credit: 'ability', reason: 'Lingering darkness field that should affect enemies.' },
    { id: 249410288, name: 'Singularity', hero: 'Dynamo', windowSeconds: 6, include: true, credit: 'ability', reason: 'Pulls and damages enemies in a lingering field.' },
    { id: 4110547059, name: 'Borrowed Decree', hero: 'Graves', windowSeconds: 0, include: false, credit: 'ability', reason: 'Excluded: ghoul follow-up damage is not reliably attributed to the caster or this ult abilityId, so long windows would hide real whiffs.' },
    { id: 3242902780, name: 'Guided Owl', hero: 'Grey Talon', windowSeconds: 22, include: true, credit: 'ability', reason: 'Guided projectile with long travel/control time; 22s covers a full flight.' },
    { id: 731943444, name: 'Bullet Dance', hero: 'Haze', windowSeconds: 7, include: true, credit: 'caster', reason: 'Sustained gun dance. Follow-up bullets often lack the ult abilityId, so credit any enemy-hero hit by the caster in-window (caster fallback).' },
    { id: 3190606822, name: 'Spirit Lasso', hero: 'Holliday', windowSeconds: 5, include: true, credit: 'ability', reason: 'Projectile grab; allow travel and latch window.' },
    { id: 1142270357, name: 'Concussive Combustion', hero: 'Infernus', windowSeconds: 5, include: true, credit: 'ability', reason: 'Exploding afterburn bomb; 5s fuse after cast.' },
    { id: 1247583368, name: 'Air Drop', hero: 'Ivy', windowSeconds: 0, include: false, credit: 'ability', reason: 'Transport ult (ally lift/drop); excluded so support casts are not counted as whiffs.' },
    { id: 3826390464, name: 'Frozen Shelter', hero: 'Kelvin', windowSeconds: 0, include: false, credit: 'ability', reason: 'Self/team ice dome; not an enemy-hit ultimate.' },
    { id: 1307289689, name: 'Soul Exchange', hero: 'Lady Geist', windowSeconds: 3, include: true, credit: 'ability', reason: 'Targeted health swap that must connect with an enemy hero.' },
    { id: 397010810, name: 'Death Slam', hero: 'Lash', windowSeconds: 5, include: true, credit: 'ability', reason: 'Vertical lift then slam; delayed impact. Landing damage can hit the lifted target and others in the zone (including shield-absorbed).' },
    { id: 3503044146, name: 'Heavy Barrage', hero: 'McGinnis', windowSeconds: 17, include: true, credit: 'ability', reason: 'Multi-rocket volley over several seconds; 17s covers the full barrage.' },
    { id: 3379486147, name: 'Nox Nostra', hero: 'Mina', windowSeconds: 5, include: true, credit: 'ability', reason: 'Bat swarm that must reach enemies.' },
    { id: 2604653402, name: 'Traveler', hero: 'Mirage', windowSeconds: 0, include: false, credit: 'ability', reason: 'Long-range teleport / mobility; cannot hit an enemy as its purpose.' },
    { id: 1917840730, name: 'Combo', hero: 'Mo & Krill', windowSeconds: 6, include: true, credit: 'ability', reason: 'Grab-and-slam combo that must connect.' },
    { id: 3427093887, name: 'Lurking Terrors', hero: 'Nurse Harrow', windowSeconds: 12, include: true, credit: 'ability', reason: 'Fear effect over a lingering window; 12s covers the full terror.' },
    { id: 1841901343, name: 'Rallying Charge', hero: 'Paige', windowSeconds: 0, include: false, credit: 'ability', reason: 'Also heals allies; support casts should not count as whiffs.' },
    { id: 2917891787, name: 'Paradoxical Swap', hero: 'Paradox', windowSeconds: 3, include: true, credit: 'ability', reason: 'Swaps with an enemy; fails if nobody is hit.' },
    { id: 2954330093, name: 'Affliction', hero: 'Pocket', windowSeconds: 6, include: true, credit: 'ability', reason: 'Lingering affliction applied to enemies.' },
    { id: 1627989937, name: 'Rule, Ratannia!', hero: 'Rat King', windowSeconds: 5, include: true, credit: 'ability', reason: 'Slam damages, knocks up, and slows enemies; included as an offensive banner slam.' },
    { id: 2396527575, name: 'Naptime', hero: 'Rem', windowSeconds: 4, include: true, credit: 'ability', reason: 'Crowd-control ult that should land on an enemy.' },
    { id: 2061574352, name: 'Storm Cloud', hero: 'Seven', windowSeconds: 15, include: true, credit: 'ability', reason: 'Lingering storm field; 15s covers the full cloud.' },
    { id: 1835738020, name: 'Killing Blow', hero: 'Shiv', windowSeconds: 3, include: true, credit: 'ability', reason: 'Execute dash; must reach an enemy.' },
    { id: 515791019, name: 'Lycan Curse', hero: 'Silver', windowSeconds: 0, include: false, credit: 'ability', reason: 'Self-transform; can trigger automatically; no distinct enemy-hit of its own for whiff purposes.' },
    { id: 191022746, name: 'Audience Participation', hero: 'Sinclair', windowSeconds: 0, include: false, credit: 'ability', reason: 'Copies another ult; outcome depends on the copied ability, not a fixed hit of its own.' },
    { id: 1389230689, name: 'Develop Queen', hero: 'Solomon', windowSeconds: 4, include: true, credit: 'ability', reason: 'Piece that should engage an enemy.' },
    { id: 1703045691, name: 'Hotel Guest', hero: 'The Doorman', windowSeconds: 3, include: true, credit: 'ability', reason: 'Offensive targeted ult; short connect window.' },
    { id: 2918874166, name: 'Ira Domini', hero: 'Venator', windowSeconds: 16, include: true, credit: 'ability', reason: 'Weapon-swap ult lasting ~16s. Count only Ira Domini\'s own shots (abilityId), never ordinary gunfire.' },
    { id: 3493884851, name: 'Shocking Reanimation', hero: 'Victor', windowSeconds: 0, include: false, credit: 'ability', reason: 'Self revive / rebirth; not an enemy-hit ultimate.' },
    { id: 775377419, name: 'Assassinate', hero: 'Vindicta', windowSeconds: 4, include: true, credit: 'ability', reason: 'Scoped shot; allow aim/travel time.' },
    { id: 2516700978, name: 'Abstract Landscape', hero: 'Violet', windowSeconds: 12, include: true, credit: 'ability', reason: 'Area creation; 12s covers grove linger that should tag enemies.' },
    { id: 4206531918, name: 'Goo Ball', hero: 'Viscous', windowSeconds: 20, include: true, credit: 'ability', reason: 'Rolling ball; 20s covers a long roll. Also used for travel — false-positive risk if a travel cast grazes someone.' },
    { id: 1594727071, name: 'Petrifying Bola', hero: 'Vyper', windowSeconds: 4, include: true, credit: 'ability', reason: 'Projectile that must land on an enemy.' },
    { id: 2702908623, name: 'Last Stand', hero: 'Warden', windowSeconds: 13, include: true, credit: 'caster', reason: 'Empowered fight window (~13s). Follow-up weapon hits often lack the ult abilityId, so credit any enemy-hero hit by the caster in-window (caster fallback).' },
    { id: 2981692841, name: 'Telekinesis', hero: 'Wraith', windowSeconds: 3, include: true, credit: 'ability', reason: 'Lifts/throws an enemy; must acquire a target.' },
    { id: 3319782965, name: 'Shadow Transformation', hero: 'Yamato', windowSeconds: 0, include: false, credit: 'ability', reason: 'Self-transform with no hit of its own; excluded.' },
]);

/** Ability ids removed as unplayable / not in the live roster (do not re-add without review). */
export const REMOVED_ULT_IDS = Object.freeze([
    1815345037, // Boho
    3232290270, // Bomber
    599532073, // Cadence
    2510227556, // Druid
    3632058121, // Fortuna
    2561043068, // Graf
    488392205, // Kali
    463497510, // Opera
    1101238302, // Raven
    363299194, // Rutger
    2824729668, // Shield Guy
    1048488396, // Swan
    3908497730, // The Boss
    2563620507, // Thumper
    2876116869, // Trapper
    916959628, // Vandal
    3426178920, // Wrecker
]);

/** @type {ReadonlyMap<number, UltWhiffEntry>} */
export const ULT_WHIFF_BY_ID = new Map(ULT_WHIFF_CONFIG.map((entry) => [entry.id, entry]));

/** Default hit window (seconds) when an included ult has no better estimate — unused for absent ids. */
export const DEFAULT_ULT_HIT_WINDOW_SECONDS = 3;

/**
 * @param {number|null|undefined} abilityId
 * @returns {UltWhiffEntry | null}
 */
export function ultWhiffEntry(abilityId) {
    if (abilityId == null || abilityId === '') return null;
    const n = Number(abilityId);
    if (!Number.isFinite(n)) return null;
    const key = n < 0 ? n >>> 0 : Math.trunc(n);
    return ULT_WHIFF_BY_ID.get(key) ?? null;
}
