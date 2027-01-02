// @ts-check
// Soul-bag tallies: one consumer of the event engine. Applies *released* (clock-synced) events,
// so the numbers match what the observer's picture shows.
// Shared at `/sdk/bag-stats.js` / `@patrons-box/sdk/bag-stats.js` so Logic modules (soul-tracker,
// i-hate-supertf, …) reuse one implementation. BAG_EXPIRE_MIN_SECONDS / PLAYER_TEAMS / TICK_RATE
// must stay aligned with @patrons-box/core.
const BAG_EXPIRE_MIN_SECONDS = 170;
const PLAYER_TEAMS = [2, 3];
const TICK_RATE = 64;

// A drop and the kill that caused it share a tick in every recording; allow a little slack.
const KILL_DROP_TICKS = 16;
// Bump when the counting rules change, so saved matches are recounted from their event log when loaded.
// 2: a bag only counts as expired if it timed out (BAG_EXPIRE_MIN_SECONDS); removed early = still on ground.
// 3: a bag dropped before tracking began counts as dropped once it is picked up or expires.
const RULES = 3;

// Souls and the number of bags behind each sum (*Bags).
//   lostToEnemy  own drops the enemy picked up        expired  own drops nobody picked up (bag timed out)
//   onGround     own drops still lying there (not picked up, not expired yet)
// Derived in snapshot(): lost = lostToEnemy + expired + onGround (the overlay's Lost column), net = picked - dropped.
// A dropped bag counts as lost straight away; it leaves Lost only if the dropper's own team picks it up
// (then it is the picker's Recovered). Per team: dropped = lost + recovered (own team's bags); net = stolen - lost.
const blank = () => ({ dropped: 0, droppedBags: 0, picked: 0, pickedBags: 0, stolen: 0, stolenBags: 0, recovered: 0, recoveredBags: 0, lostToEnemy: 0, lostToEnemyBags: 0, expired: 0, expiredBags: 0, onGround: 0, onGroundBags: 0 });
const derive = (r) => Object.assign(r, {
    lost: r.lostToEnemy + r.expired + (r.onGround ?? 0),
    lostBags: r.lostToEnemyBags + r.expiredBags + (r.onGroundBags ?? 0),
    net: r.picked - r.dropped,
});

export class BagStats {
    constructor() {
        this.players = new Map();   // controller -> { player, name, team, hero, ...counters }
        this.drops = [];            // every tracked drop: { bag, tick, amount, dropper, clock, outcome, picker, killers }, outcome
                                    // onGround|stolen|recovered|picked|expired|unclaimed (removed by the game before timing out, e.g. game over; still counted on the ground)
        this.deaths = new Map();    // victim -> their last kill { tick, killers: [final blow, ...assisters], souls }, to say who caused a drop
        this.trackingFrom = null;   // match clock of the first data seen (late join indicator)
        this.version = 0;
    }

    /** Zero every tally, keeping the roster. */
    _zero() {
        for (const p of this.players.values()) Object.assign(p, blank());
        this.drops = [];
    }

    /** Recompute everything from a list of released events (used after a backward clock sync). */
    rebuild(events) {
        const version = this.version;
        this.players = new Map();
        this.drops = [];
        this.deaths = new Map();
        this.trackingFrom = null;
        for (const e of events) this.apply(e);
        this.version = version + 1;
    }

    _p(id) {
        if (id == null) return null;
        let p = this.players.get(id);
        if (!p) { p = { player: id, name: `Player ${id}`, team: null, hero: 0, ...blank() }; this.players.set(id, p); }
        return p;
    }

    apply(e) {
        if (this.trackingFrom === null && e.clock != null) this.trackingFrom = e.clock;
        switch (e.type) {
            case 'player': Object.assign(this._p(e.player), { name: e.name, team: e.team, hero: e.hero }); break;
            case 'bag_drop': {
                const d = this._p(e.dropper);
                if (d) { d.dropped += e.amount; d.droppedBags += 1; d.onGround += e.amount; d.onGroundBags += 1; }
                const death = this.deaths.get(e.dropper);
                const byKill = death && Math.abs(e.tick - death.tick) <= KILL_DROP_TICKS ? death : null;
                this.drops.push({
                    bag: e.bag, tick: e.tick, amount: e.amount, dropper: e.dropper ?? null, clock: e.clock ?? null,
                    outcome: 'onGround', picker: null, dropperNetWorth: e.dropperNetWorth ?? null,
                    killers: byKill?.killers ?? null, killSouls: byKill?.souls ?? null, netWorth: byKill?.netWorth ?? null,
                });
                break;
            }
            case 'bag_claim': {
                if (e.preexisting) this._lateDrop(e);
                const p = this._p(e.picker);
                if (p) {
                    p.picked += e.amount; p.pickedBags += 1;
                    if (e.outcome === 'stolen') { p.stolen += e.amount; p.stolenBags += 1; }
                    if (e.outcome === 'recovered') { p.recovered += e.amount; p.recoveredBags += 1; }
                }
                if (e.outcome === 'stolen') { const d = this._p(e.dropper); if (d) { d.lostToEnemy += e.amount; d.lostToEnemyBags += 1; } }
                if (!e.preexisting) { this._offGround(e); this._settle(e, e.outcome === 'recovered' ? 'recovered' : e.outcome === 'stolen' ? 'stolen' : 'picked', e.picker, e.pickerNetWorth); }
                break;
            }
            case 'bag_expire': {
                // Only a bag that really timed out is expired. One the game removed sooner (e.g. at game over)
                // stays on the ground: unclaimed, still part of Lost. (Bags dropped before tracking: age unknown.)
                if (!e.preexisting) {
                    const drop = this._open(e.bag);
                    if (drop && e.tick != null && drop.tick != null && e.tick - drop.tick < BAG_EXPIRE_MIN_SECONDS * TICK_RATE) { drop.outcome = 'unclaimed'; this.version++; return true; }
                }
                if (e.preexisting) this._lateDrop(e);
                const d = this._p(e.dropper);
                if (d) { d.expired += e.amount; d.expiredBags += 1; }
                if (!e.preexisting) { this._offGround(e); this._settle(e, 'expired', null); }
                break;
            }
            // The bag drops on the tick of the death (logged right after the kill). Remember the kill; if a drop
            // somehow came first, give it to that drop. Changes nothing shown unless it completes a drop.
            case 'kill': {
                const killers = [e.killer, ...(e.assisters ?? [])].filter((c, i, a) => c != null && a.indexOf(c) === i);
                this.deaths.set(e.victim, { tick: e.tick, killers, souls: e.souls ?? null, netWorth: e.netWorth ?? null });
                const d = this.drops.findLast((x) => x.dropper === e.victim && x.killers == null && Math.abs(x.tick - e.tick) <= KILL_DROP_TICKS);
                if (!d) return false;
                d.killers = killers;
                d.killSouls = e.souls ?? null;
                d.netWorth = e.netWorth ?? null;
                break;
            }
            // Producer actions (scheduler.manual): kept across rewinds, replayed in order on rebuild.
            case 'tally_reset': this._zero(); break;
            case 'tally_correction': { const p = this._p(e.player); if (p) p[e.field] += e.delta; break; }
            default: return false;
        }
        this.version++;
        return true;
    }

    /** Count the drop of a bag that was already lying there when tracking began, so Dropped and Net agree with Lost. */
    _lateDrop(e) {
        const d = this._p(e.dropper);
        if (d) { d.dropped += e.amount; d.droppedBags += 1; }
    }

    /** A tracked bag left the ground (picked up or expired). Never below zero (e.g. dropped before a tally reset). */
    _offGround(e) {
        const d = e.dropper == null ? null : this.players.get(e.dropper);
        if (!d || d.onGroundBags === 0) return;
        d.onGround = Math.max(0, d.onGround - e.amount);
        d.onGroundBags -= 1;
    }

    /** The newest still-open tracked drop with this bag id (ids are reused once a bag is gone). */
    _open(bag) {
        for (let i = this.drops.length - 1; i >= 0; i--) {
            const d = this.drops[i];
            if (d.bag === bag && d.outcome === 'onGround') return d;
        }
        return null;
    }

    /** Record what happened to a tracked drop. */
    _settle(e, outcome, picker, pickerNetWorth = null) {
        const d = this._open(e.bag);
        if (d) { d.outcome = outcome; d.picker = picker ?? null; d.pickerNetWorth = pickerNetWorth ?? null; }
    }

    /**
     * Biggest tracked drop, overall and per dropper's team (ties: the earlier one), with names and heroes
     * for the overlay: { all, 2, 3 }, each null when there is none. killers = everyone credited with the
     * kill that dropped it (final blow first, then assisters; [] if unknown); killSouls = the kill's value as the
     * in-game kill feed shows it (null if unknown, e.g. recorded before this was tracked).
     * dropper.netWorth = just before the drop (falling back to the linked kill for older events).
     * picker.netWorth = just before the pickup; killers[i].netWorth = just before the kill (null if unknown).
     */
    _biggest(players) {
        const who = (id) => { const p = id == null ? null : players.find((x) => x.player === id); return p ? { player: id, name: p.name, team: p.team, hero: p.hero } : { player: id ?? null, name: id == null ? null : `Player ${id}`, team: null, hero: 0 }; };
        const out = { all: null };
        for (const t of PLAYER_TEAMS) out[t] = null;
        for (const d of this.drops) {
            const worth = (id) => d.netWorth?.[id] ?? null;
            const dropper = { ...who(d.dropper), netWorth: d.dropperNetWorth ?? worth(d.dropper) };
            const rec = { amount: d.amount, clock: d.clock, outcome: d.outcome, dropper, picker: d.picker == null ? null : { ...who(d.picker), netWorth: d.pickerNetWorth ?? null }, killers: (d.killers ?? []).map((id) => ({ ...who(id), netWorth: worth(id) })), killSouls: d.killSouls ?? null };
            if (!out.all || d.amount > out.all.amount) out.all = rec;
            if (dropper.team in out && (!out[dropper.team] || d.amount > out[dropper.team].amount)) out[dropper.team] = rec;
        }
        return out;
    }

    static checkCorrection(fieldName) {
        if (!(fieldName in blank())) throw new Error(`unknown field ${fieldName}`);
    }

    snapshot() {
        const players = [...this.players.values()].filter((p) => PLAYER_TEAMS.includes(p.team)).map((p) => derive({ ...p }));
        const teams = {};
        for (const t of PLAYER_TEAMS) {
            const ps = players.filter((p) => p.team === t);
            teams[t] = ps.reduce((a, p) => { for (const k of Object.keys(blank())) a[k] += p[k]; return a; }, blank());
            derive(teams[t]);
        }
        return { rules: RULES, players, teams, biggest: this._biggest(players), trackingFrom: this.trackingFrom, version: this.version };
    }

    csv(teamNames = {}) { return BagStats.csvFrom(this.snapshot(), teamNames); }

    /** CSV from a saved snapshot (state.json), so past matches export the same way. */
    static csvFrom(snapshot, teamNames = {}) {
        const rows = [['player', 'name', 'team', 'teamName', 'dropped', 'droppedBags', 'picked', 'pickedBags', 'stolen', 'stolenBags', 'recovered', 'recoveredBags', 'lostToEnemy', 'lostToEnemyBags', 'expired', 'expiredBags', 'lost', 'lostBags', 'onGround', 'onGroundBags', 'net']];
        for (const p of snapshot?.players ?? []) rows.push([p.player, p.name, p.team, teamNames[p.team] ?? '', p.dropped, p.droppedBags, p.picked, p.pickedBags, p.stolen, p.stolenBags ?? '', p.recovered, p.recoveredBags ?? '', p.lostToEnemy, p.lostToEnemyBags ?? '', p.expired ?? '', p.expiredBags ?? '', p.lost ?? '', p.lostBags ?? '', p.onGround ?? '', p.onGroundBags ?? '', p.net]);
        return rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    }
}
