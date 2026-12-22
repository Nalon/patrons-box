// Soul Urn (Idol) lifecycle on the objectives stream.
// Emits (additive; existing objective / objective_state records are unchanged):
//   urn_spawn   { carrier, carrierTeam, urnPos, dropOffPos, currencyValue }
//   urn_pickup  { carrier, carrierTeam, urnPos, dropOffPos, currencyValue, previousCarrier, previousTeam }
//   urn_drop    { carrier, carrierTeam, urnPos, dropOffPos, currencyValue, carrierDied,
//                 previousCarrier, previousTeam }
//   urn_steal   { carrier, carrierTeam, urnPos, dropOffPos, currencyValue, previousCarrier, previousTeam }
//   urn_deliver { carrier, carrierTeam, urnPos, dropOffPos, currencyValue }
//   urn_expire  { carrier, carrierTeam, urnPos, dropOffPos, currencyValue }
//
// How the game shows the Urn (checked on a replay and on a recorded live broadcast):
//   - On the ground it is a CCitadelItemPickupIdol. Its carrier handles stay invalid. m_iTeamNum is 4 for
//     a fresh spawn, or the team of the hero who dropped it.
//   - On pickup that entity is deleted and the carrier's pawn gets a CCitadel_Ability_GoldenIdol
//     (m_hOwnerEntity → pawn) on the same tick.
//   - On a drop the ability is deleted and a new CCitadelItemPickupIdol appears (team = dropper's team).
//   - On delivery the ability is deleted and no Idol appears. The same happens when a carried Urn expires
//     (it decays from 45 s after pickup and is gone at 90 s), so where the carrier was tells them apart: within
//     DELIVER_RADIUS of the drop-off is a delivery, anywhere else an expiry. Unknown positions count as a delivery.
// So this follows one Urn across those entities rather than one entity's fields. A gap with neither entity
// waits GAP_TICKS before it counts as a delivery (carried) or the Urn going away (ground), in case the
// delete and the create land in different packets.
//
// Steal: picked up by the other team from the team that last held it (the dropper, or a dropped Idol's team).
// A mid-join baseline only syncs state: no spawn / pickup / drop for what was already there.
//
// dropOffPos is the active CCitadelIdolReturnTrigger (!m_bDisabled): prefer the trigger whose m_iTeamNum
// matches the carrier's team; otherwise the sole active trigger. The last one seen while carried is kept for
// the delivery, when the trigger may already be switched off.
// Positions use the same cell * 512 - 32768 + offset formula as positions.js; a carried Urn is at its carrier.
import { BASELINE_TICKS, CLASSES, FIELDS, PLAYER_TEAMS } from '../config.js';
import { field } from '../engine/engine.js';
import { worldPosition } from './positions.js';

const INVALID_HANDLE = 0xffffff;
const DEATH_SLACK_TICKS = 8;
const GAP_TICKS = 8;
const DELIVER_RADIUS = 1200; // world units, horizontal; real deliveries end within ~100 of the trigger
const handleIndex = (h) => {
    if (!Number.isInteger(h) || h < 0) return null;
    if ((h & INVALID_HANDLE) === INVALID_HANDLE) return null;
    return h & 0x3fff;
};
const playerTeam = (team) => (PLAYER_TEAMS.includes(team) ? team : null);

const roundedPos = (entity) => {
    const pos = entity && worldPosition(entity);
    if (!pos) return null;
    const [x, y, z] = pos.map(Math.round);
    return { x, y, z };
};

export class UrnDetector {
    /**
     * @param {(type: string, fields: object, tick?: number) => void} record
     *        Writes one objectives-stream record (StandardExtractor.record bind).
     */
    constructor(record) {
        this.record = record;
        this.triggers = new Map(); // entity index -> { team, disabled, pos }
        this.onReset();
    }

    onReset() {
        this.urn = null; // { phase: 'ground' | 'carried', key, carrier, carrierTeam, urnPos, currencyValue, ... }
        this.gap = null; // tick the Urn was last seen, while neither entity exists
        this.triggers.clear();
        this.deaths = []; // { tick, ctrl }
        this.alive = new Map(); // controller -> last m_bAlive
        this.aliveFlips = []; // { tick, ctrl } when m_bAlive becomes false
    }

    onMessage(mp, ctx) {
        if (mp.type?.code !== 'k_EUserMsg_HeroKilled') return;
        const victim = ctx.controllerOfPawn(mp.data.entindexVictim);
        if (victim != null) this.deaths.push({ tick: ctx.tick, ctrl: victim });
    }

    onPacket(ctx) {
        this._trackAlive(ctx);
        this._trackTriggers(ctx);
        this._trackUrn(ctx);
        const horizon = ctx.tick - 4 * 64;
        this.deaths = this.deaths.filter((d) => d.tick >= horizon);
        this.aliveFlips = this.aliveFlips.filter((d) => d.tick >= horizon);
    }

    _trackAlive(ctx) {
        for (const c of ctx.demo.getEntitiesByClassName(CLASSES.controller)) {
            if (!PLAYER_TEAMS.includes(field(c, FIELDS.team))) continue;
            const alive = field(c, 'm_bAlive');
            if (typeof alive !== 'boolean') continue;
            const prev = this.alive.get(c.index);
            if (prev === true && alive === false) this.aliveFlips.push({ tick: ctx.tick, ctrl: c.index });
            this.alive.set(c.index, alive);
        }
    }

    _trackTriggers(ctx) {
        const seen = new Set();
        for (const e of ctx.demo.getEntitiesByClassName(CLASSES.idolReturn)) {
            seen.add(e.index);
            this.triggers.set(e.index, {
                team: field(e, FIELDS.team) ?? null,
                disabled: !!field(e, 'm_bDisabled'),
                pos: roundedPos(e),
            });
        }
        for (const index of [...this.triggers.keys()]) {
            if (!seen.has(index)) this.triggers.delete(index);
        }
    }

    _controllerFromHandle(ctx, handle) {
        const index = handleIndex(handle);
        if (index == null) return null;
        const ctrl = ctx.controllerOfPawn(index);
        if (ctrl != null) return ctrl;
        const ent = ctx.demo.getEntity(index);
        if (ent?.class?.name === CLASSES.controller) return ent.index;
        return null;
    }

    _carrierTeam(ctx, carrier) {
        if (carrier == null) return null;
        const fromRoster = playerTeam(ctx.player(carrier)?.team);
        if (fromRoster != null) return fromRoster;
        const controller = ctx.demo.getEntitiesByClassName(CLASSES.controller).find((c) => c.index === carrier);
        return controller ? playerTeam(field(controller, FIELDS.team)) : null;
    }

    /** Where the Urn is this packet: carried (Golden Idol ability), on the ground (Idol), or null. */
    _observe(ctx) {
        for (const ability of ctx.demo.getEntitiesByClassName(CLASSES.goldenIdolAbility)) {
            const handle = [field(ability, 'm_hOwnerEntity'), field(ability, 'm_hOwner'), field(ability, 'CBodyComponent.m_hParent')]
                .find((h) => handleIndex(h) != null);
            const carrier = this._controllerFromHandle(ctx, handle);
            return {
                phase: 'carried',
                key: `${ability.index}:${ability.serial}`,
                carrier,
                carrierTeam: this._carrierTeam(ctx, carrier) ?? playerTeam(field(ability, FIELDS.team)),
                urnPos: roundedPos(handle == null ? null : ctx.demo.getEntity(handleIndex(handle))),
            };
        }
        const idol = ctx.demo.getEntitiesByClassName(CLASSES.idol)[0];
        if (!idol) return null;
        const value = field(idol, 'm_nCurrencyValue');
        return {
            phase: 'ground',
            key: `${idol.index}:${idol.serial}`,
            team: field(idol, FIELDS.team) ?? null,
            urnPos: roundedPos(idol),
            currencyValue: Number.isInteger(value) ? value : null,
        };
    }

    _dropOffPos(carrierTeam) {
        const active = [...this.triggers.values()].filter((t) => !t.disabled && t.pos);
        if (!active.length) return null;
        if (PLAYER_TEAMS.includes(carrierTeam)) {
            const match = active.find((t) => t.team === carrierTeam);
            if (match) return match.pos;
        }
        if (active.length === 1) return active[0].pos;
        // Multiple active triggers with no team match: prefer team 0 / unset, else first.
        return active.find((t) => !PLAYER_TEAMS.includes(t.team))?.pos ?? active[0].pos;
    }

    _delivered(urn) {
        const at = urn.urnPos;
        const dropOff = this._dropOffPos(urn.carrierTeam) ?? urn.dropOffPos;
        if (!at || !dropOff) return true;
        return Math.hypot(at.x - dropOff.x, at.y - dropOff.y) <= DELIVER_RADIUS;
    }

    _carrierDied(carrier, tick) {
        if (carrier == null) return false;
        const near = (list) => list.some((d) => d.ctrl === carrier && Math.abs(d.tick - tick) <= DEATH_SLACK_TICKS);
        return near(this.deaths) || near(this.aliveFlips);
    }

    _emit(type, tick, { carrier = null, carrierTeam = null, urnPos = null, currencyValue = null, dropOffPos }, extra = {}) {
        this.record(type, {
            carrier,
            carrierTeam,
            urnPos,
            dropOffPos: this._dropOffPos(carrierTeam) ?? dropOffPos ?? null,
            currencyValue,
            ...extra,
        }, tick);
    }

    _trackUrn(ctx) {
        const tick = ctx.tick;
        const seen = this._observe(ctx);
        const urn = this.urn;

        if (ctx.firstEntityTick === null || tick - ctx.firstEntityTick < BASELINE_TICKS) {
            this.gap = null;
            this.urn = seen && {
                ...seen,
                currencyValue: seen.currencyValue ?? urn?.currencyValue ?? null,
                lastTeam: seen.phase === 'carried' ? seen.carrierTeam : playerTeam(seen.team),
                lastCarrier: seen.phase === 'carried' ? seen.carrier : null,
            };
            return;
        }

        if (!seen) {
            if (!urn) return;
            this.gap ??= tick;
            if (tick - this.gap < GAP_TICKS) return;
            if (urn.phase === 'carried') this._emit(this._delivered(urn) ? 'urn_deliver' : 'urn_expire', this.gap, urn);
            this.urn = null;
            this.gap = null;
            return;
        }
        const at = urn && this.gap != null ? this.gap : tick;
        this.gap = null;

        if (seen.phase === 'ground') {
            const fresh = playerTeam(seen.team) == null;
            if (!urn || (urn.phase === 'ground' && urn.key !== seen.key && fresh)) {
                // A new Urn. A dropped one (player team) seen with no history is tracked without a spawn.
                this.urn = { ...seen, lastTeam: playerTeam(seen.team), lastCarrier: null };
                if (fresh) this._emit('urn_spawn', at, this.urn);
                return;
            }
            if (urn.phase === 'ground') {
                Object.assign(urn, { key: seen.key, urnPos: seen.urnPos, currencyValue: seen.currencyValue ?? urn.currencyValue });
                return;
            }
            // carried → ground
            const currencyValue = seen.currencyValue ?? urn.currencyValue;
            this._emit('urn_drop', at, { ...urn, urnPos: seen.urnPos, currencyValue }, {
                carrierDied: this._carrierDied(urn.carrier, at),
                previousCarrier: urn.carrier,
                previousTeam: urn.carrierTeam,
            });
            this.urn = { ...seen, currencyValue, lastTeam: urn.carrierTeam ?? playerTeam(seen.team), lastCarrier: urn.carrier };
            return;
        }

        // seen.phase === 'carried'
        if (urn?.phase === 'carried' && urn.carrier === seen.carrier) {
            Object.assign(urn, { key: seen.key, carrierTeam: seen.carrierTeam ?? urn.carrierTeam, urnPos: seen.urnPos ?? urn.urnPos });
            urn.dropOffPos = this._dropOffPos(urn.carrierTeam) ?? urn.dropOffPos;
            return;
        }
        if (urn?.phase === 'carried') {
            // Handed from one carrier to another with no ground frame: a drop, then a pickup / steal.
            this._emit('urn_drop', at, urn, {
                carrierDied: this._carrierDied(urn.carrier, at),
                previousCarrier: urn.carrier,
                previousTeam: urn.carrierTeam,
            });
        }
        const previousCarrier = urn?.phase === 'carried' ? urn.carrier : urn?.lastCarrier ?? null;
        const previousTeam = urn?.phase === 'carried' ? urn.carrierTeam : urn?.lastTeam ?? null;
        const steal = previousTeam != null && seen.carrierTeam != null && previousTeam !== seen.carrierTeam;
        this.urn = { ...seen, currencyValue: urn?.currencyValue ?? null, dropOffPos: this._dropOffPos(seen.carrierTeam) };
        this._emit(steal ? 'urn_steal' : 'urn_pickup', at, {
            ...this.urn,
            urnPos: urn?.phase === 'ground' ? urn.urnPos : seen.urnPos,
        }, { previousCarrier, previousTeam });
    }
}
