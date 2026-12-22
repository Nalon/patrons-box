// Kill feed from the HeroKilled user message (indexes are hero pawn entity indexes).
// Emits: kill { victim, killer, assisters[], victimTeam, souls, soulsKill, soulsAssist, soulsTeam, netWorth,
//   killerAbilityId, killerAbility, firstBlood, victimStreak, respawnDuration }
//   (controller indexes; killer null for non-hero kills)
//
// souls = the kill's value as the in-game kill feed shows it: HeroKilled.killfeed_gold (field 8; added to
// deadem's proto by patches/deadem+4.0.2.patch). It is not the sum of what was paid out: in match 157218362
// the kill feed showed 1,042 for Venator's death at 9:53 while the payouts below added up to 993.
// soulsKill / soulsAssist / soulsTeam = what was actually paid, from the CurrencyChanged messages (souls,
// type 0) the game sends on the kill's tick, tagged with the victim (entindexVictim is a handle: low 14 bits =
// entity index): source 11 = final blow, 12 = each assist, 38 = a share to the whole killing team (not every
// kill). They arrive in the same tick as HeroKilled, so a kill is emitted once a couple of ticks have passed.
// If a stream has no killfeed_gold, souls falls back to the sum of the payouts; null if neither arrived.
//
// netWorth = { [controller]: m_iGoldNetWorth } for the victim, killer and assisters, as it was just before the
// kill's tick (so the victim's still includes the souls they lost). Read from the controllers, which update
// for all 12 players on both inputs. A player is left out if their net worth wasn't seen yet.
//
// killerAbilityId / killerAbility / firstBlood come from HeroKilled (fields 9–10). Ability 0 or a missing id
// is treated as absent (null). killerAbility is the English name from the item name table (same lookup as
// damage.ability), or null when the id is absent or unresolved.
//
// victimStreak is the victim's m_iKillStreak just before death. HeroKilled arrives while the controller may
// already show 0; track the pre-death value like net worth (value in force with change tick < kill tick).
//
// respawnDuration (seconds) is derived from players.m_flRespawnTime when that field is populated shortly after
// the kill. Verified on test/fixtures/soultest.dem and livetest_partial.dem: m_flRespawnTime is an absolute
// Source 2 GameTime_t (server seconds, same units as m_flGameStartTime / ability cooldown ends). It is 0 at
// HeroKilled and becomes the respawn instant 2–4 ticks later (alongside m_bAlive flipping false). Duration =
// m_flRespawnTime − killTick/TICK_RATE. Souls still match within SLACK_TICKS; emission waits a few more ticks
// when needed so the respawn value is present (or null if it never arrives).
import { CLASSES, FIELDS, PLAYER_TEAMS, TICK_RATE } from '../config.js';
import { field } from '../engine/engine.js';
import { itemName } from './items.js';
import { NetWorthHistory } from './net-worth.js';

const SOURCE_KILL = 11, SOURCE_ASSIST = 12, SOURCE_TEAM = 38;
const SLACK_TICKS = 2;
// Respawn timer lands a few ticks after HeroKilled (observed 2–4 on dem fixtures); wait past soul slack.
const RESPAWN_WAIT_TICKS = 8;
const handleIndex = (h) => (h == null ? null : h & 0x3fff);

function abilityIdOf(raw) {
    return Number.isInteger(raw) && raw > 0 ? raw >>> 0 : null;
}

export class StatHistory {
    constructor(read) {
        this.read = read;
        this.values = new Map(); // controller -> [[tick, value], ...] changes, oldest first
    }

    track(ctx) {
        for (const c of ctx.demo.getEntitiesByClassName(CLASSES.controller)) {
            if (!PLAYER_TEAMS.includes(field(c, FIELDS.team))) continue;
            const v = this.read(c);
            if (v == null) continue;
            const h = this.values.get(c.index) ?? [];
            if (!h.length || h[h.length - 1][1] !== v) h.push([ctx.tick, v]);
            while (h.length > 1 && h[1][0] < ctx.tick - 8 * 64) h.shift();
            this.values.set(c.index, h);
        }
    }

    before(ctrl, tick) {
        const h = ctrl == null ? null : this.values.get(ctrl);
        if (!h) return null;
        for (let i = h.length - 1; i >= 0; i--) if (h[i][0] < tick) return h[i][1];
        return null;
    }

    /** Latest value with change tick <= `tick` (includes same-tick updates). */
    at(ctrl, tick) {
        const h = ctrl == null ? null : this.values.get(ctrl);
        if (!h) return null;
        for (let i = h.length - 1; i >= 0; i--) if (h[i][0] <= tick) return h[i][1];
        return null;
    }
}

function respawnDurationSeconds(respawnTime, killTick) {
    if (!Number.isFinite(respawnTime) || respawnTime <= 0 || !Number.isInteger(killTick)) return null;
    const duration = respawnTime - killTick / TICK_RATE;
    if (!(duration > 0)) return null;
    return +duration.toFixed(1);
}

export class KillDetector {
    constructor() {
        this.pending = []; // kills waiting for their rewards: { tick, pawn, feed, data, victim }
        this.rewards = []; // recent kill rewards: { tick, pawn, source, delta }
        this.worth = new NetWorthHistory();
        this.streaks = new StatHistory((c) => field(c, 'm_iKillStreak'));
        this.respawns = new StatHistory((c) => field(c, 'm_flRespawnTime'));
    }

    onMessage(mp, ctx) {
        const code = mp.type?.code;
        if (code === 'k_EUserMsg_CurrencyChanged') {
            const d = mp.data;
            if (d.currencyType === 0 && d.delta > 0 && [SOURCE_KILL, SOURCE_ASSIST, SOURCE_TEAM].includes(d.currencySource)) {
                this.rewards.push({ tick: ctx.tick, pawn: handleIndex(d.entindexVictim), source: d.currencySource, delta: d.delta });
            }
            return;
        }
        if (code !== 'k_EUserMsg_HeroKilled') return;
        const d = mp.data;
        const victim = ctx.controllerOfPawn(d.entindexVictim);
        if (victim == null) return;
        const killer = ctx.controllerOfPawn(d.entindexScorer) ?? ctx.controllerOfPawn(d.entindexAttacker);
        const assisters = (d.entindexAssisters ?? []).map((i) => ctx.controllerOfPawn(i)).filter((c) => c != null && c !== killer);
        const killerAbilityId = killer == null ? null : abilityIdOf(d.killerAbilityId);
        const streak = this.streaks.before(victim, ctx.tick);
        this.pending.push({
            tick: ctx.tick,
            pawn: d.entindexVictim,
            victim,
            feed: d.killfeedGold > 0 ? d.killfeedGold : null,
            data: {
                victim,
                killer: killer ?? null,
                assisters,
                victimTeam: d.victimTeamNumber,
                killerAbilityId,
                killerAbility: killerAbilityId == null ? null : itemName(killerAbilityId),
                firstBlood: d.firstBlood === true,
                victimStreak: Number.isInteger(streak) ? streak : 0,
            },
        });
    }

    onPacket(ctx) {
        this.worth.track(ctx);
        this.streaks.track(ctx);
        this.respawns.track(ctx);
        while (this.pending.length) {
            const k = this.pending[0];
            const age = ctx.tick - k.tick;
            if (age <= SLACK_TICKS) break;
            const respawnTime = this.respawns.at(k.victim, ctx.tick);
            const duration = respawnDurationSeconds(respawnTime, k.tick);
            if (duration == null && age < RESPAWN_WAIT_TICKS) break;
            this.pending.shift();
            const mine = this.rewards.filter((r) => r.pawn === k.pawn && Math.abs(r.tick - k.tick) <= SLACK_TICKS);
            this.rewards = this.rewards.filter((r) => !mine.includes(r));
            const sum = (s) => mine.filter((r) => r.source === s).reduce((a, r) => a + r.delta, 0);
            const paid = mine.length ? { soulsKill: sum(SOURCE_KILL), soulsAssist: sum(SOURCE_ASSIST), soulsTeam: sum(SOURCE_TEAM) } : {};
            const total = mine.length ? paid.soulsKill + paid.soulsAssist + paid.soulsTeam : null;
            const souls = { souls: k.feed ?? total, ...paid };
            const netWorth = {};
            for (const c of [k.data.victim, k.data.killer, ...k.data.assisters]) {
                const v = c == null ? null : this.worth.before(c, k.tick);
                if (v != null) netWorth[c] = v;
            }
            ctx.emit('kill', { ...k.data, ...souls, netWorth, respawnDuration: duration }, k.tick);
        }
        this.rewards = this.rewards.filter((r) => r.tick > ctx.tick - 8 * 64);
    }
}
