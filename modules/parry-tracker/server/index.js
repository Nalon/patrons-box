// @ts-check
// Parry tracker: every time a player is parried, how long they stayed parried, who parried them, and the damage they
// took while parried. Pages work out the amplified share (parried heroes take +25% damage) from the module setting.
//
// How a parry shows in the data: a successful parry puts a modifier on the attacker it parried, whose source ability
// is Parry (abilitySubclass 664285540, citadel_ability_melee_parry) and whose modifierSubclass is 2538815426. Its
// caster is the parrier's hero pawn and it lasts 2.75 s (shorter when the victim dies). The parrier's own Parry
// modifiers (parent === caster) are the parry being raised, not a success, and are ignored. Both inputs carry it.
//
// A parry death: the parried player dies while parried or within DEATH_SECONDS of the parry ending. It counts once
// per parry, for the parry before the death; a player parried again in that time counts for the newer parry only.
//
// Rebuttal (item upgrade_melee_rebuttal): a parry by a player who owns it returns the parried melee's damage at once
// (a damage record named Rebuttal, parrier → parried, in the parry's tick) and gives the parrier a damage buff (modifier
// 455432195 on the parrier, about 6 s). Each parry keeps three damage totals, so pages can split the extra damage
// with the module's percentages: `reflect` (Rebuttal's returned hit, all of it Rebuttal's), `buffed` (the parrier's
// other hits while their Rebuttal buff is on: parry and Rebuttal bonuses multiply) and the rest of `damage` (only the
// parry's bonus). `damage` includes all three.
//
// Logic rather than page-side history: a match has ~60,000 damage records; the tally sent to pages is a few KB.

const PARRY_ABILITY = 664285540;
const PARRIED_MODIFIER = 2538815426;
const PARRIED_SECONDS = 2.75;            // the modifier's duration on replays (CDN records carry no duration)
const TICKS = 64;
const DEATH_SECONDS = 8;                 // a death up to 8 s after the parry ended still counts as a parry death
const REBUTTAL_ITEM = 4204808176;       // upgrade_melee_rebuttal: abilityId of its returned hit
const REBUTTAL_BUFF = 455432195;        // the parrier's damage buff after a Rebuttal parry
const REBUTTAL_BUFF_SECONDS = 6;        // observed; used when no removal arrives
const REFLECT_TICKS = 16;               // a Rebuttal hit within a quarter second of the parry belongs to it
const PUBLISH_TICKS = 16;                // while someone is parried, publish at most 4 times a second

/** @typedef {{ damage: number, reflect: number, buffed: number }} Damage */
/** @typedef {Damage & { count: number, deaths: number }} Tally */
/** @typedef {Tally & { landed: number, caused: number, by: Record<string, Tally> }} PlayerTally */
/** @typedef {{ clock: number | null, killer: number | null, after: number }} Death  after: seconds after the parry ended (0 while parried) */
/** @typedef {{ clock: number | null, tick: number, victim: number, parrier: number | null, seconds: number, damage: number, reflect: number, buffed: number, hits: number, death: Death | null }} Parry */
/** @typedef {{ parrier: number | null, clock: number | null, damage: number }} Active */
/** @typedef {{ players: Record<string, PlayerTally>, parries: Parry[], active: Record<string, Active>, seconds: number, deathSeconds: number }} State  what pages read as m.state */

/** @param {import('/sdk/module.js').LogicApi} mod */
export default function setup(mod) {
    /** @type {Record<string, PlayerTally>} */
    let players = {};
    /** @type {Parry[]} */
    let parries = [];
    /** Parries in progress, by victim: the record above plus when it ends. */
    /** @type {Map<number, { parry: Parry, parent: number, serial: number, endTick: number }>} */
    let open = new Map();
    /** Each player's latest finished parry and its end tick, for deaths in the DEATH_SECONDS after it. */
    /** @type {Map<number, { parry: Parry, endTick: number }>} */
    let last = new Map();
    /** Rebuttal buffs on parriers: player → the modifier and the tick it ends. */
    /** @type {Map<number, { parent: number, serial: number, until: number }>} */
    let buffs = new Map();
    /** Rebuttal hits that came before their parry's record in the same moment, waiting to be matched. */
    /** @type {{ tick: number, attacker: number, victim: number, damage: number }[]} */
    let pendingReflects = [];
    /** Hero pawn handle → player number, learnt from every modifier on a hero (casters are pawn handles). */
    let pawns = new Map();
    let lastPublish = -Infinity;
    let dirty = false;

    const tally = (/** @type {number} */ player) => (players[player] ??= { count: 0, damage: 0, reflect: 0, buffed: 0, deaths: 0, landed: 0, caused: 0, by: {} });

    /**
     * Add a hit to a parry, its victim's tally and the victim's tally against the parrier.
     * @param {{ parry: Parry }} entry @param {number} damage @param {'plain' | 'buffed' | 'reflect'} kind
     */
    const addHit = (entry, damage, kind) => {
        const parry = entry.parry;
        const rows = [parry, tally(parry.victim)];
        if (parry.parrier != null) rows.push(tally(parry.victim).by[parry.parrier]);
        for (const row of rows) {
            row.damage += damage;
            if (kind !== 'plain') row[kind] = (row[kind] ?? 0) + damage;
        }
        parry.hits++;
        dirty = true;
    };
    const buffOn = (/** @type {number} */ player, /** @type {number} */ tick) => {
        const buff = buffs.get(player);
        return !!buff && tick <= buff.until;
    };

    const publish = () => {
        mod.setState(() => {
            /** @type {State['active']} */
            const active = {};
            for (const [victim, entry] of open) active[victim] = { parrier: entry.parry.parrier, clock: entry.parry.clock, damage: entry.parry.damage };
            return { players, parries, active, seconds: PARRIED_SECONDS, deathSeconds: DEATH_SECONDS };
        });
        dirty = false;
    };
    const maybePublish = (/** @type {number} */ tick) => {
        if (!dirty || tick - lastPublish < PUBLISH_TICKS) return;
        lastPublish = tick;
        publish();
    };

    const close = (/** @type {number} */ victim, /** @type {number} */ tick) => {
        const entry = open.get(victim);
        if (!entry) return;
        open.delete(victim);
        last.set(victim, { parry: entry.parry, endTick: Math.min(tick, entry.endTick) });
        entry.parry.seconds = Math.round((Math.min(tick, entry.endTick) - entry.parry.tick) / TICKS * 100) / 100;
        dirty = true;
    };
    /**
     * Close parries whose last tick has passed: after the removal's tick, or the full duration when no removal
     * arrived (CDN streams can miss one). Hits in the removal's own tick still count: when the parried hero dies,
     * the killing blow and the removal share a tick, and the removal can come first.
     */
    const expire = (/** @type {number} */ tick) => {
        let closed = false;
        for (const [victim, entry] of open) if (tick > entry.endTick) { close(victim, entry.endTick); closed = true; }
        if (closed) { lastPublish = tick; publish(); }
    };

    mod.on('modifiers', (record) => {
        expire(record.tick);
        if (Number.isInteger(record.player) && record.parent != null) pawns.set(record.parent, record.player);
        const victim = record.player;
        // Player numbers are usually 1–12, but a match with empty slots can number them up to 14.
        if (!Number.isInteger(victim) || victim < 1) return;

        if (record.modifierSubclass === REBUTTAL_BUFF && record.caster === record.parent && record.type !== 'modifier_removed') {
            buffs.set(victim, { parent: record.parent, serial: record.serialNumber, until: record.tick + REBUTTAL_BUFF_SECONDS * TICKS });
        }
        if (record.type === 'modifier_removed') {
            const buff = buffs.get(victim);
            if (buff && buff.parent === record.parent && buff.serial === record.serialNumber) buff.until = Math.min(buff.until, record.tick);
        }

        if (record.type === 'modifier_added' && record.modifierSubclass === PARRIED_MODIFIER
            && (record.abilitySubclass == null || record.abilitySubclass === PARRY_ABILITY) && record.caster !== record.parent) {
            close(victim, record.tick); // parried again before the last one ended
            const parrier = pawns.get(record.caster) ?? null;
            /** @type {Parry} */
            const parry = { clock: record.clock ?? null, tick: record.tick, victim, parrier, seconds: 0, damage: 0, reflect: 0, buffed: 0, hits: 0, death: null };
            parries.push(parry);
            const seconds = record.duration > 0 ? record.duration : PARRIED_SECONDS;
            const opened = { parry, parent: record.parent, serial: record.serialNumber, endTick: record.tick + Math.round(seconds * TICKS) };
            open.set(victim, opened);
            const entry = tally(victim);
            entry.count++;
            if (parrier != null) {
                (entry.by[parrier] ??= { count: 0, damage: 0, reflect: 0, buffed: 0, deaths: 0 }).count++;
                tally(parrier).landed++;
            }
            // Rebuttal's returned hit can come just before the parry's record.
            pendingReflects = pendingReflects.filter((hit) => {
                if (hit.victim !== victim || hit.attacker !== parrier || Math.abs(hit.tick - record.tick) > REFLECT_TICKS) return true;
                addHit(opened, hit.damage, 'reflect');
                return false;
            });
            mod.emit('parried', { victim, parrier }, record.tick);
            lastPublish = record.tick;
            publish();
            return;
        }

        if (record.type === 'modifier_removed') {
            const entry = open.get(victim);
            if (entry && entry.parent === record.parent && entry.serial === record.serialNumber) {
                entry.endTick = Math.min(entry.endTick, record.tick); // closed by expire() once the tick has passed
            }
        }
    });

    mod.on('damage', (hit) => {
        expire(hit.tick);
        const entry = Number.isInteger(hit.victim) ? open.get(hit.victim) : undefined;
        if (hit.abilityId === REBUTTAL_ITEM && Number.isInteger(hit.attacker) && hit.damage > 0) {
            if (entry && entry.parry.parrier === hit.attacker && Math.abs(hit.tick - entry.parry.tick) <= REFLECT_TICKS) addHit(entry, hit.damage, 'reflect');
            else {
                pendingReflects = pendingReflects.filter((old) => hit.tick - old.tick <= REFLECT_TICKS);
                pendingReflects.push({ tick: hit.tick, attacker: hit.attacker, victim: hit.victim, damage: hit.damage });
            }
        } else if (entry && hit.damage > 0) {
            const parrier = entry.parry.parrier;
            addHit(entry, hit.damage, parrier != null && hit.attacker === parrier && buffOn(parrier, hit.tick) ? 'buffed' : 'plain');
        }
        maybePublish(hit.tick);
    });

    mod.on('kills', (kill) => {
        expire(kill.tick);
        const victim = kill.victim;
        if (!Number.isInteger(victim)) return;
        const live = open.get(victim);
        const entry = live ?? last.get(victim);
        if (!entry || entry.parry.death || kill.tick < entry.parry.tick) return;
        const ended = live ? null : entry.endTick;
        if (ended != null && kill.tick > ended + DEATH_SECONDS * TICKS) return;
        const parry = entry.parry;
        parry.death = { clock: kill.clock ?? null, killer: Number.isInteger(kill.killer) ? kill.killer : null, after: ended == null ? 0 : Math.round((kill.tick - ended) / TICKS * 10) / 10 };
        const t = tally(victim);
        t.deaths++;
        if (parry.parrier != null) {
            t.by[parry.parrier].deaths = (t.by[parry.parrier].deaths ?? 0) + 1;
            tally(parry.parrier).caused++;
        }
        mod.emit('parry_death', { victim, parrier: parry.parrier, killer: parry.death.killer, after: parry.death.after }, kill.tick);
        lastPublish = kill.tick;
        publish();
    });

    // Match records mark the end of the game and phase changes: send whatever the last moment added.
    mod.on('match', (record) => {
        expire(record.tick);
        if (dirty) { lastPublish = record.tick; publish(); }
    });

    mod.reset(() => {
        players = {};
        parries = [];
        open = new Map();
        last = new Map();
        buffs = new Map();
        pendingReflects = [];
        pawns = new Map();
        lastPublish = -Infinity;
        dirty = false;
        publish();
    });

    mod.export('parries', (state) => {
        // Exports cannot read module settings: the CSV uses the default 25% (parry) and 30% (Rebuttal).
        const lines = ['clock,victim,parrier,seconds,hits,damage_taken,parry_part_at_25pct,rebuttal_returned,rebuttal_buffed_hits,rebuttal_total_at_30pct,parry_death,death_clock,killer,death_seconds_after_parry'];
        for (const p of state?.parries ?? []) {
            const reflect = p.reflect ?? 0, buffed = p.buffed ?? 0, plain = p.damage - reflect - buffed;
            const parryPart = plain * 0.25 / 1.25 + buffed * 0.25 / (1.25 * 1.3);
            const rebuttal = reflect + buffed * 0.3 / 1.3;
            lines.push([p.clock == null ? '' : p.clock.toFixed(2), p.victim, p.parrier ?? '', p.seconds, p.hits, Math.round(p.damage), Math.round(parryPart),
                Math.round(reflect), Math.round(buffed), Math.round(rebuttal),
                p.death ? 1 : 0, p.death?.clock == null ? '' : p.death.clock.toFixed(2), p.death?.killer ?? '', p.death ? p.death.after : ''].join(','));
        }
        return `${lines.join('\n')}\n`;
    });

    publish();
}
