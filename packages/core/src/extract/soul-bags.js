// Soul bag detector (docs/broadcast-stream.md, section 5).
// Emits:
//   bag_drop   { bag, amount, dropper, dropperNetWorth }        at the drop tick
//              dropperNetWorth = the dropper's net worth just before the drop (null if unknown)
//   bag_claim  { bag, amount, dropper, picker, outcome, confirmed, preexisting, pickerNetWorth, signal, matchedPicker }
//              at the claim tick. pickerNetWorth = the picker's net worth just before the pickup (null if unknown)
//              signal = "message": picker (and owner, when the drop didn't name one) from the game's SoulBagPickup
//              message, which arrives on the tick the bag disappears; "souls": inferred from soul changes (streams
//              without the message). matchedPicker = the soul-change picker when it disagrees with the message.
//              outcome: "stolen" | "recovered" | "unknown"
//   bag_expire { bag, amount, dropper }                        bag vanished with no matching soul gain
import { BAG_MATCH_LOOKBACK, BAG_MATCH_WINDOW, BASELINE_TICKS, DROP_TOLERANCE_FRACTION, DROP_TOLERANCE_MIN, CLASSES, CURRENCY_SOURCE_DEATH_LOSS, CURRENCY_SOURCE_SOUL_BAG, FIELDS, PLAYER_TEAMS } from '../config.js';
import { field } from '../engine/engine.js';
import { slotPlayer } from './items.js';
import { NetWorthHistory } from './net-worth.js';

export class SoulBagDetector {
    constructor() {
        this.gold = new Map();     // controller index -> last m_iGold
        this.deltas = [];          // { tick, ctrl, delta }
        this.currency = [];        // CurrencyChanged source 36: { tick, slot, delta }
        this.deathLoss = [];       // CurrencyChanged source 9 (souls lost on death): { tick, ctrl, delta }
        this.pickups = [];         // SoulBagPickup messages: { tick, picker, owner, amount, used }
        this.bags = new Map();     // "index:serial" -> bag record
        this.worth = new NetWorthHistory();
    }

    onMessage(mp, ctx) {
        if (mp.type?.code === 'k_EUserMsg_SoulBagPickup') {
            // Handles: the low 14 bits are the hero pawn's entity index.
            const d = mp.data;
            const ctrl = (h) => (Number.isInteger(h) ? ctx.controllerOfPawn(h & 0x3fff) : null);
            if (d.killfeedGold > 0) this.pickups.push({ tick: ctx.tick, picker: ctrl(d.pickupPlayer), owner: ctrl(d.victimPlayer), amount: d.killfeedGold, used: false });
            return;
        }
        if (mp.type?.code !== 'k_EUserMsg_CurrencyChanged') return;
        const d = mp.data;
        if (d.currencySource === CURRENCY_SOURCE_SOUL_BAG && d.delta > 0) {
            this.currency.push({ tick: ctx.tick, slot: d.userid, delta: d.delta });
        }
        if (d.currencySource === CURRENCY_SOURCE_DEATH_LOSS && d.currencyType === 0 && d.delta < 0) {
            const ctrl = slotPlayer(d.userid);
            if (ctrl != null) this.deathLoss.push({ tick: ctx.tick, ctrl, delta: d.delta });
        }
    }

    onPacket(ctx) {
        const tick = ctx.tick;
        this._trackGold(ctx, tick);
        this.worth.track(ctx);
        this._trackBags(ctx, tick);
        this._resolve(ctx, tick);
        const horizon = tick - 4 * BAG_MATCH_WINDOW;
        while (this.deltas.length && this.deltas[0].tick < horizon) this.deltas.shift();
        while (this.currency.length && this.currency[0].tick < horizon) this.currency.shift();
        while (this.deathLoss.length && this.deathLoss[0].tick < horizon) this.deathLoss.shift();
        while (this.pickups.length && this.pickups[0].tick < horizon) this.pickups.shift();
    }

    _trackGold(ctx, tick) {
        for (const c of ctx.demo.getEntitiesByClassName(CLASSES.controller)) {
            if (!PLAYER_TEAMS.includes(field(c, FIELDS.team))) continue;
            const g = field(c, FIELDS.gold);
            const old = this.gold.get(c.index);
            if (old !== undefined && g !== old) this.deltas.push({ tick, ctrl: c.index, delta: g - old });
            this.gold.set(c.index, g);
        }
    }

    _trackBags(ctx, tick) {
        const seen = new Set();
        const baseline = ctx.firstEntityTick === null || tick - ctx.firstEntityTick < BASELINE_TICKS;
        for (const b of ctx.demo.getEntitiesByClassName(CLASSES.soulBag)) {
            const key = `${b.index}:${b.serial}`;
            seen.add(key);
            const active = !!field(b, FIELDS.bagActive);
            let bag = this.bags.get(key);
            if (!bag) {
                bag = { key, active: false, phase: 'idle' };
                this.bags.set(key, bag);
                if (baseline) {
                    // Already in the world when we connected: not a new drop. Still track its claim.
                    bag.active = active;
                    if (active) Object.assign(bag, { phase: 'dropped', reward: field(b, FIELDS.bagReward), dropTick: tick, dropper: null, dropEmitted: true, preexisting: true });
                    continue;
                }
            }
            if (!bag.active && active) {
                // Pooled bag switched on (or a new bag entity): a drop.
                Object.assign(bag, { phase: 'dropped', reward: field(b, FIELDS.bagReward), dropTick: tick, dropper: undefined, dropEmitted: false, preexisting: false, claimTick: null, message: null });
            } else if (bag.active && !active && bag.phase === 'dropped') {
                bag.phase = 'claimed';
                bag.claimTick = tick;
            }
            bag.active = active;
        }
        for (const bag of this.bags.values()) {
            if (!seen.has(bag.key) && bag.active) {
                bag.active = false;
                if (bag.phase === 'dropped') { bag.phase = 'claimed'; bag.claimTick = tick; }
            }
        }
    }

    _closest(fromTick, predicate) {
        let best = null;
        for (const d of this.deltas) {
            if (d.tick < fromTick - BAG_MATCH_LOOKBACK || d.tick > fromTick + BAG_MATCH_WINDOW) continue;
            if (!predicate(d)) continue;
            if (!best || Math.abs(d.tick - fromTick) < Math.abs(best.tick - fromTick)) best = d;
        }
        return best;
    }

    /**
     * The dropper: the player whose souls fell by the bag's amount around the drop. Exact match first.
     * Otherwise the closest fall within DROP_TOLERANCE: the game can merge the drop with passive soul
     * income in one update (seen: a 894-soul bag, the victim's souls fell by 892 = -894 + 2).
     * Between the two: the game's own death-loss message (CurrencyChanged source 9, -bag amount), which matched
     * every drop of replays 151783842 and 156813247 and CDN 157091040, and named the dropper where m_iGold
     * didn't (156813247: an 818 bag at 16:39 whose victim's souls changed by more than the tolerance).
     */
    _dropper(bag) {
        const exact = this._closest(bag.dropTick, (x) => x.delta === -bag.reward);
        if (exact) return exact;
        const lost = this.deathLoss.filter((x) => x.delta === -bag.reward && x.tick >= bag.dropTick - BAG_MATCH_LOOKBACK && x.tick <= bag.dropTick + BAG_MATCH_WINDOW)
            .sort((a, b) => Math.abs(a.tick - bag.dropTick) - Math.abs(b.tick - bag.dropTick))[0];
        if (lost) return lost;
        const tol = Math.max(DROP_TOLERANCE_MIN, Math.round(bag.reward * DROP_TOLERANCE_FRACTION));
        let best = null;
        for (const d of this.deltas) {
            if (d.delta >= 0 || d.tick < bag.dropTick - BAG_MATCH_LOOKBACK || d.tick > bag.dropTick + BAG_MATCH_WINDOW) continue;
            const off = Math.abs(-d.delta - bag.reward);
            if (off > tol) continue;
            if (!best || off < best.off || (off === best.off && Math.abs(d.tick - bag.dropTick) < Math.abs(best.d.tick - bag.dropTick))) best = { d, off };
        }
        return best?.d ?? null;
    }

    _confirmed(ctrl, amount, fromTick) {
        // CurrencyChanged.userid is the player slot; in broadcasts slot = controller index - 1.
        return this.currency.some((c) => c.slot === ctrl - 1 && c.delta === amount && Math.abs(c.tick - fromTick) <= BAG_MATCH_WINDOW);
    }

    _emitDrop(ctx, bag, delta) {
        bag.dropEmitted = true;
        const dropperNetWorth = delta ? this.worth.before(delta.ctrl, Math.min(delta.tick, bag.dropTick)) : null;
        ctx.emit('bag_drop', { bag: bag.key, amount: bag.reward, dropper: bag.dropper ?? null, dropperNetWorth }, bag.dropTick);
    }

    /** The game's SoulBagPickup for this bag: same amount, on (or right around) the tick it disappeared. */
    _pickupMessage(bag) {
        if (bag.message) return bag.message;
        const found = this.pickups.find((m) => !m.used && m.amount === bag.reward && Math.abs(m.tick - bag.claimTick) <= BAG_MATCH_LOOKBACK
            && (bag.dropper == null || m.owner == null || m.owner === bag.dropper)) ?? null;
        if (found) { found.used = true; bag.message = found; }
        return found;
    }

    _resolve(ctx, tick) {
        for (const bag of this.bags.values()) {
            if (bag.phase === 'idle' || bag.phase === 'done') continue;
            const message = bag.phase === 'claimed' ? this._pickupMessage(bag) : null;
            if (!bag.dropEmitted) {
                let d = this._dropper(bag);
                if (!d && message?.owner != null) d = { ctrl: message.owner, tick: bag.dropTick };
                if (d) bag.dropper = d.ctrl;
                if (d || tick > bag.dropTick + BAG_MATCH_WINDOW || bag.phase === 'claimed') this._emitDrop(ctx, bag, d);
            }
            if (bag.phase !== 'claimed') continue;
            const exact = this.deltas.filter((x) => x.delta === bag.reward && x.tick >= bag.claimTick - BAG_MATCH_LOOKBACK && x.tick <= bag.claimTick + BAG_MATCH_WINDOW);
            let pick = exact.find((x) => this._confirmed(x.ctrl, bag.reward, bag.claimTick)) ?? this._closest(bag.claimTick, (x) => x.delta === bag.reward);
            if (!pick && tick > bag.claimTick + BAG_MATCH_WINDOW / 2) pick = this._closest(bag.claimTick, (x) => x.delta > bag.reward);
            if (message?.picker != null) {
                if (bag.dropper == null && message.owner != null) bag.dropper = message.owner;
                pick = { ctrl: message.picker, tick: bag.claimTick, signal: 'message', matched: pick?.ctrl ?? null };
            }
            if (pick) {
                const picker = pick.ctrl;
                const dropperTeam = bag.dropper != null ? ctx.player(bag.dropper)?.team : null;
                const pickerTeam = ctx.player(picker)?.team;
                const outcome = dropperTeam == null || pickerTeam == null ? 'unknown' : dropperTeam === pickerTeam ? 'recovered' : 'stolen';
                ctx.emit('bag_claim', {
                    bag: bag.key, amount: bag.reward, dropper: bag.dropper ?? null, picker, outcome,
                    confirmed: this._confirmed(picker, bag.reward, bag.claimTick), preexisting: !!bag.preexisting,
                    pickerNetWorth: this.worth.before(picker, Math.min(pick.tick, bag.claimTick)),
                    signal: pick.signal ?? 'souls',
                    ...(pick.signal && pick.matched != null && pick.matched !== picker ? { matchedPicker: pick.matched } : {}),
                }, bag.claimTick);
                bag.phase = 'done';
            } else if (tick > bag.claimTick + BAG_MATCH_WINDOW) {
                ctx.emit('bag_expire', { bag: bag.key, amount: bag.reward, dropper: bag.dropper ?? null, preexisting: !!bag.preexisting }, bag.claimTick);
                bag.phase = 'done';
            }
        }
    }
}
