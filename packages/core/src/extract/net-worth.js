// Recent net worth (m_iGoldNetWorth) of every player, to look up what it was just before an event.
// The controllers update for all 12 players on both live broadcasts and replays.
// Call track(ctx) once per packet; before(ctrl, tick) = the value in force just before `tick` (null if unseen).
import { CLASSES, FIELDS, PLAYER_TEAMS } from '../config.js';
import { field } from '../engine/engine.js';

const KEEP_TICKS = 8 * 64; // keep the value in force 8 s ago

export class NetWorthHistory {
    constructor() {
        this.worth = new Map(); // controller -> [[tick, net worth], ...] changes, oldest first
    }

    track(ctx) {
        for (const c of ctx.demo.getEntitiesByClassName(CLASSES.controller)) {
            if (!PLAYER_TEAMS.includes(field(c, FIELDS.team))) continue;
            const v = field(c, FIELDS.netWorth);
            if (v == null) continue;
            const h = this.worth.get(c.index) ?? [];
            if (!h.length || h[h.length - 1][1] !== v) h.push([ctx.tick, v]);
            while (h.length > 1 && h[1][0] < ctx.tick - KEEP_TICKS) h.shift();
            this.worth.set(c.index, h);
        }
    }

    before(ctrl, tick) {
        const h = ctrl == null ? null : this.worth.get(ctrl);
        if (!h) return null;
        for (let i = h.length - 1; i >= 0; i--) if (h[i][0] < tick) return h[i][1];
        return null;
    }
}
