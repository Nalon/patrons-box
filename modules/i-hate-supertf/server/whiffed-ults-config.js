// @ts-check
/**
 * Whiffed-ult windows for I Hate Supertf.
 * Each entry: ability id, English name, hero, windowSeconds, include (true = count as a hittable ult), reason.
 * A Deadlock expert will review this table. Entries whose reason starts with "Uncertain:" need a second look.
 */
/** @typedef {{ id: number, name: string, hero: string, windowSeconds: number, include: boolean, reason: string }} UltWhiffEntry */

/** @type {readonly UltWhiffEntry[]} */
export const ULT_WHIFF_CONFIG = Object.freeze([
    {"id":509856396,"name":"Seismic Impact","hero":"Abrams","windowSeconds":4,"include":true,"reason":"Abrams Seismic Impact: leap then slam; impact after travel."},
    {"id":494112189,"name":"Itani Lo Sahn","hero":"Apollo","windowSeconds":4,"include":true,"reason":"Apollo Itani Lo Sahn: fencing finisher that must connect."},
    {"id":299875845,"name":"Feed The Birds","hero":"Baba","windowSeconds":5,"include":true,"reason":"Baba Feed The Birds: bird attack that should reach enemies."},
    {"id":3832675871,"name":"Hyper Beam","hero":"Bebop","windowSeconds":8,"include":true,"reason":"Bebop Hyper Beam: channeled beam that must stay on enemies."},
    {"id":3762861984,"name":"Chain Gang","hero":"Billy","windowSeconds":5,"include":true,"reason":"Billy Chain Gang: tether that must attach to an enemy."},
    {"id":1815345037,"name":"Boho Ridebroom","hero":"Boho","windowSeconds":0,"include":false,"reason":"Uncertain: Boho broom ride: mobility ult;.  English name missing; treated as travel, not a hit."},
    {"id":3232290270,"name":"Bomber Ult","hero":"Bomber","windowSeconds":4,"include":true,"reason":"Uncertain: Bomber ultimate:.  English name missing; assumed explosive hit."},
    {"id":599532073,"name":"Cadence Ability Crescendo","hero":"Cadence","windowSeconds":5,"include":true,"reason":"Uncertain: Cadence Crescendo: performance ult that should connect with enemies..  English name missing."},
    {"id":2054144742,"name":"Return to Shadows","hero":"Calico","windowSeconds":0,"include":false,"reason":"Calico Return to Shadows: mobility / disengage; not primarily an enemy-hit ult."},
    {"id":2590796390,"name":"Shining Wonder","hero":"Celeste","windowSeconds":4,"include":true,"reason":"Celeste Shining Wonder: orb that should strike an enemy."},
    {"id":1026127931,"name":"Close The Deal","hero":"Deadman Danny","windowSeconds":4,"include":true,"reason":"Deadman Danny Close The Deal: finisher that must hit an enemy."},
    {"id":1168182161,"name":"Eternal Night","hero":"Drifter","windowSeconds":7,"include":true,"reason":"Drifter Eternal Night: lingering darkness field that should affect enemies."},
    {"id":2510227556,"name":"Druid Ult","hero":"Druid","windowSeconds":4,"include":true,"reason":"Uncertain: Druid ultimate:.  English name missing; default hittable window."},
    {"id":249410288,"name":"Singularity","hero":"Dynamo","windowSeconds":6,"include":true,"reason":"Dynamo Singularity: pulls and damages enemies in a lingering field."},
    {"id":3632058121,"name":"Fortuna Ult","hero":"Fortuna","windowSeconds":4,"include":true,"reason":"Uncertain: Fortuna ultimate:.  English name missing; default hittable window."},
    {"id":2561043068,"name":"Graf Ult","hero":"Graf","windowSeconds":4,"include":true,"reason":"Uncertain: Graf ultimate:.  English name missing; default hittable window."},
    {"id":4110547059,"name":"Borrowed Decree","hero":"Graves","windowSeconds":4,"include":true,"reason":"Graves Borrowed Decree: decree that should apply to an enemy."},
    {"id":3242902780,"name":"Guided Owl","hero":"Grey Talon","windowSeconds":6,"include":true,"reason":"Grey Talon Guided Owl: guided projectile; lingering control time."},
    {"id":731943444,"name":"Bullet Dance","hero":"Haze","windowSeconds":7,"include":true,"reason":"Haze Bullet Dance: sustained gun dance that must land bullets on enemies."},
    {"id":3190606822,"name":"Spirit Lasso","hero":"Holliday","windowSeconds":5,"include":true,"reason":"Holliday Spirit Lasso: projectile grab; allow travel and latch window."},
    {"id":1142270357,"name":"Concussive Combustion","hero":"Infernus","windowSeconds":3,"include":true,"reason":"Infernus Concussive Combustion: exploding afterburn bomb; short fuse after cast."},
    {"id":1247583368,"name":"Air Drop","hero":"Ivy","windowSeconds":5,"include":true,"reason":"Uncertain: Ivy Air Drop: lifts allies then drops; can still deliver an enemy hit on landing.  may be cast as pure mobility."},
    {"id":488392205,"name":"Kali Trappers Bolo","hero":"Kali","windowSeconds":4,"include":true,"reason":"Uncertain: Kali Trapper's Bolo: bolo projectile that must tag an enemy..  English name missing in item table."},
    {"id":3826390464,"name":"Frozen Shelter","hero":"Kelvin","windowSeconds":0,"include":false,"reason":"Kelvin Frozen Shelter: self/team ice dome; not an enemy-hit ultimate."},
    {"id":1307289689,"name":"Soul Exchange","hero":"Lady Geist","windowSeconds":3,"include":true,"reason":"Lady Geist Soul Exchange: targeted health swap that must connect with an enemy hero."},
    {"id":397010810,"name":"Death Slam","hero":"Lash","windowSeconds":5,"include":true,"reason":"Lash Death Slam: vertical grab then slam; delayed impact after lift."},
    {"id":3503044146,"name":"Heavy Barrage","hero":"McGinnis","windowSeconds":8,"include":true,"reason":"McGinnis Heavy Barrage: multi-rocket volley over several seconds."},
    {"id":3379486147,"name":"Nox Nostra","hero":"Mina","windowSeconds":5,"include":true,"reason":"Mina Nox Nostra: bat swarm that must reach enemies."},
    {"id":2604653402,"name":"Traveler","hero":"Mirage","windowSeconds":0,"include":false,"reason":"Mirage Traveler: long-range teleport / mobility; cannot \"hit\" an enemy as its purpose."},
    {"id":1917840730,"name":"Combo","hero":"Mo & Krill","windowSeconds":6,"include":true,"reason":"Mo & Krill Combo: grab-and-slam combo that must connect."},
    {"id":3427093887,"name":"Lurking Terrors","hero":"Nurse Harrow","windowSeconds":5,"include":true,"reason":"Nurse Harrow Lurking Terrors: fear effect that must hit enemies."},
    {"id":463497510,"name":"Opera Ult","hero":"Opera","windowSeconds":4,"include":true,"reason":"Uncertain: Opera ultimate:.  English name missing; default hittable window."},
    {"id":1841901343,"name":"Rallying Charge","hero":"Paige","windowSeconds":4,"include":true,"reason":"Paige Rallying Charge: charge that should collide with enemies."},
    {"id":2917891787,"name":"Paradoxical Swap","hero":"Paradox","windowSeconds":3,"include":true,"reason":"Paradox Paradoxical Swap: swaps with an enemy; fails if nobody is hit."},
    {"id":2954330093,"name":"Affliction","hero":"Pocket","windowSeconds":6,"include":true,"reason":"Pocket Affliction: lingering affliction applied to enemies."},
    {"id":1627989937,"name":"Rule, Ratannia!","hero":"Rat King","windowSeconds":0,"include":false,"reason":"Rat King Rule, Ratannia!: banner / support standard; not primarily an enemy-hit ult."},
    {"id":1101238302,"name":"Revelation","hero":"Raven","windowSeconds":4,"include":true,"reason":"Raven Revelation: reveal/strike that should register on an enemy hero."},
    {"id":2396527575,"name":"Naptime","hero":"Rem","windowSeconds":4,"include":true,"reason":"Rem Naptime: crowd-control ult that should land on an enemy."},
    {"id":363299194,"name":"Rutger Pulse","hero":"Rutger","windowSeconds":4,"include":true,"reason":"Uncertain: Rutger Pulse: pulse blast around caster;.  English name missing."},
    {"id":2061574352,"name":"Storm Cloud","hero":"Seven","windowSeconds":8,"include":true,"reason":"Seven Storm Cloud: lingering storm field that damages enemies over several seconds."},
    {"id":2824729668,"name":"Shieldguy Ult","hero":"Shield Guy","windowSeconds":4,"include":true,"reason":"Uncertain: Shield Guy ultimate:.  English name missing; assumed contact ult."},
    {"id":1835738020,"name":"Killing Blow","hero":"Shiv","windowSeconds":3,"include":true,"reason":"Shiv Killing Blow: execute dash; must reach an enemy."},
    {"id":515791019,"name":"Lycan Curse","hero":"Silver","windowSeconds":6,"include":true,"reason":"Silver Lycan Curse: transformation with a follow-up fight window."},
    {"id":191022746,"name":"Audience Participation","hero":"Sinclair","windowSeconds":0,"include":false,"reason":"Sinclair Audience Participation: copies another ult; outcome depends on the copied ability, not a fixed enemy hit of its own."},
    {"id":1389230689,"name":"Develop Queen","hero":"Solomon","windowSeconds":4,"include":true,"reason":"Solomon Develop Queen: piece that should engage an enemy."},
    {"id":1048488396,"name":"Swan Ult","hero":"Swan","windowSeconds":4,"include":true,"reason":"Uncertain: Swan ultimate:.  English name missing; default hittable window."},
    {"id":3908497730,"name":"Yakuza Setting Sun","hero":"The Boss","windowSeconds":4,"include":true,"reason":"Uncertain: The Boss Setting Sun:.  limited public detail; treated as a hittable finisher."},
    {"id":1703045691,"name":"Hotel Guest","hero":"The Doorman","windowSeconds":0,"include":false,"reason":"The Doorman Hotel Guest: support / lodging utility; not an enemy-hit ultimate."},
    {"id":2563620507,"name":"Thumper Ability 4","hero":"Thumper","windowSeconds":4,"include":true,"reason":"Uncertain: Thumper ultimate:.  hero/ability still lightly documented; default hittable window."},
    {"id":2876116869,"name":"Crawling Plague","hero":"Trapper","windowSeconds":5,"include":true,"reason":"Trapper Crawling Plague: area plague that should tag enemies."},
    {"id":916959628,"name":"Vandal Overflow","hero":"Vandal","windowSeconds":5,"include":true,"reason":"Uncertain: Vandal Overflow:.  English name missing; treated as AoE hit."},
    {"id":2918874166,"name":"Ira Domini","hero":"Venator","windowSeconds":5,"include":true,"reason":"Uncertain: Venator Ira Domini: weapon-swap ult;.  may include self buffs alongside hits."},
    {"id":3493884851,"name":"Shocking Reanimation","hero":"Victor","windowSeconds":0,"include":false,"reason":"Victor Shocking Reanimation: self revive / rebirth; not an enemy-hit ultimate."},
    {"id":775377419,"name":"Assassinate","hero":"Vindicta","windowSeconds":4,"include":true,"reason":"Vindicta Assassinate: scoped shot; allow aim/travel time."},
    {"id":2516700978,"name":"Abstract Landscape","hero":"Violet","windowSeconds":5,"include":true,"reason":"Violet Abstract Landscape: area creation that should tag enemies in the grove."},
    {"id":4206531918,"name":"Goo Ball","hero":"Viscous","windowSeconds":6,"include":true,"reason":"Viscous Goo Ball: rolling ball that must collide with enemies."},
    {"id":1594727071,"name":"Petrifying Bola","hero":"Vyper","windowSeconds":4,"include":true,"reason":"Vyper Petrifying Bola: projectile that must land on an enemy."},
    {"id":2702908623,"name":"Last Stand","hero":"Warden","windowSeconds":5,"include":true,"reason":"Warden Last Stand: empowered fight window that should produce enemy damage."},
    {"id":2981692841,"name":"Telekinesis","hero":"Wraith","windowSeconds":3,"include":true,"reason":"Wraith Telekinesis: lifts/throws an enemy; must acquire a target."},
    {"id":3426178920,"name":"Overload","hero":"Wrecker","windowSeconds":4,"include":true,"reason":"Wrecker Overload: suction / dump that should affect nearby enemies."},
    {"id":3319782965,"name":"Shadow Transformation","hero":"Yamato","windowSeconds":6,"include":true,"reason":"Yamato Shadow Transformation: transformation with follow-up strikes over a short window."},
]);

/** @type {ReadonlyMap<number, UltWhiffEntry>} */
export const ULT_WHIFF_BY_ID = new Map(ULT_WHIFF_CONFIG.map((entry) => [entry.id, entry]));

/** Default hit window (seconds) when an included ult has no better estimate. */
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
