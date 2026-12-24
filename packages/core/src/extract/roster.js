// Keeps engine.roster (players on teams 2 and 3) and the pawn -> controller map up to date.
// Emits:
//   player           { player, name, accountId, team, hero, originalLane }   when any of them changes
//                    accountId = the Steam account ID as text, the same in every match; null for a bot
//                    originalLane = m_nOriginalLaneAssignment, the lane group the player started in (1, 4 or 6
//                    seen; m_nAssignedLane is already 0 for everyone later in a match)
//   observer_target  { player, team }   when the player the recorded spectator camera follows changes
//                    Read from the CCitadelObserverPawn entities on team 1 (m_hObserverTarget = a controller or
//                    a hero pawn). Emitted only while every spectator target is on one team; player is null when
//                    they follow different players of that team. Free camera or no usable target: nothing
//                    (the last target stands). It is the recorded observer's camera, not any other viewer's.
import { CLASSES, FIELDS, PLAYER_TEAMS } from '../config.js';
import { field } from '../engine/engine.js';

const STEAM_ID_BASE = 76561197960265728n; // SteamID64 of account 0 (public universe, individual account)

/** The 32-bit account ID in a SteamID64, as text; null when there is none (a bot). */
export function accountIdOf(steamId) {
    try {
        const id = BigInt(steamId) - STEAM_ID_BASE;
        return id > 0n && id <= 0xffffffffn ? String(id) : null;
    } catch { return null; }
}

export class RosterDetector {
    constructor({ everyTicks = 16 } = {}) {
        this.everyTicks = everyTicks;
        this.lastTick = -Infinity;
        this.observed = null; // { player, team } last emitted
    }

    onPacket(ctx) {
        if (ctx.tick - this.lastTick < this.everyTicks) return;
        this.lastTick = ctx.tick;
        const { roster, pawnToController } = ctx.engine;
        for (const c of ctx.demo.getEntitiesByClassName(CLASSES.controller)) {
            const team = field(c, FIELDS.team);
            if (!PLAYER_TEAMS.includes(team)) continue;
            const name = field(c, FIELDS.name) ?? `Player ${c.index}`;
            const accountId = accountIdOf(field(c, FIELDS.steamId));
            const hero = field(c, FIELDS.hero) ?? 0;
            const originalLane = field(c, FIELDS.originalLane) ?? null;
            const handle = field(c, FIELDS.heroPawn);
            let pawnIndex = null;
            if (handle != null) {
                try { pawnIndex = ctx.demo.getEntityByHandle(handle)?.index ?? null; } catch { pawnIndex = null; }
            }
            if (pawnIndex != null) pawnToController.set(pawnIndex, c.index);
            const prev = roster.get(c.index);
            const next = { index: c.index, name, accountId, team, hero, pawnIndex, originalLane };
            roster.set(c.index, next);
            if (!prev || prev.name !== name || prev.accountId !== accountId || prev.team !== team || prev.hero !== hero || prev.originalLane !== originalLane) {
                ctx.emit('player', { player: c.index, name, accountId, team, hero, originalLane });
            }
        }
        this.updateObserved(ctx);
    }

    updateObserved(ctx) {
        const players = new Set();
        const teams = new Set();
        for (const observer of ctx.demo.getEntitiesByClassName(CLASSES.observerPawn)) {
            if (!observer.active || field(observer, FIELDS.team) !== 1) continue;
            const handle = field(observer, FIELDS.observerTarget);
            if (!Number.isInteger(handle)) continue;
            let target;
            try { target = ctx.demo.getEntityByHandle(handle); } catch { target = null; }
            if (!target?.active) continue;
            const player = target.class.name === CLASSES.controller ? target.index : ctx.controllerOfPawn(target.index);
            const team = ctx.player(player)?.team;
            if (!PLAYER_TEAMS.includes(team)) continue;
            players.add(player);
            teams.add(team);
        }
        if (teams.size !== 1) return;
        const [team] = teams;
        const player = players.size === 1 ? [...players][0] : null;
        if (this.observed?.player === player && this.observed?.team === team) return;
        this.observed = { player, team };
        ctx.emit('observer_target', { player, team });
    }
}
