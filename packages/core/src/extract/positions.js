import { field } from '../engine/engine.js';

// Hero positions. CBodyComponent splits a position into a cell and an offset. Calibrated on replay 151783842 and
// CDN recording 157091040 against Damage.origin, the world position the server supplies for each hit: the
// victim pawn converted with `cell * 512 - 32768 + offset` matched it exactly in 53% of hero hits and within
// 150 units in 98%; the rest moved during the tick (research/scripts/position_calibration.mjs).
export const CELL_WIDTH = 512;
export const CELL_ORIGIN = 32768;
export const POSITION_RATE = 4;
const axes = ['X', 'Y', 'Z'].map((axis) => [`CBodyComponent.m_cell${axis}`, `CBodyComponent.m_vec${axis}`]);
const HERO = 'CCitadelPlayerPawn';
// m_vMinimapMins/Maxs on the reference matches. Used until the game rules supply them.
const DEFAULT_BOUNDS = { mins: [-10752, -10752], maxs: [10752, 10752] };

export function worldPosition(entity) {
    const values = axes.map(([cell, offset]) => [field(entity, cell), field(entity, offset)]);
    if (!values.every(([cell, offset]) => Number.isFinite(cell) && Number.isFinite(offset))) return undefined;
    return values.map(([cell, offset]) => cell * CELL_WIDTH - CELL_ORIGIN + offset);
}

const vector = (value) => value == null ? null : [value[0] ?? value.x, value[1] ?? value.y];

export class PositionSampler {
    constructor(engine, record) {
        this.engine = engine;
        this.record = record;
        this.bounds = null;
        this.bucket = null;
        this.last = null;
    }

    readBounds() {
        const rules = this.engine.demo.getEntitiesByClassName('CCitadelGameRulesProxy')[0];
        const mins = vector(rules && field(rules, 'm_pGameRules.m_vMinimapMins'));
        const maxs = vector(rules && field(rules, 'm_pGameRules.m_vMinimapMaxs'));
        if (mins?.every(Number.isFinite) && maxs?.every(Number.isFinite) && maxs[0] > mins[0] && maxs[1] > mins[1]) this.bounds = { mins, maxs };
    }

    sample() {
        const { tick, firstEntityTick, demo, ctx } = this.engine;
        if (firstEntityTick === null) return;
        const bucket = Math.floor((tick - firstEntityTick) * POSITION_RATE / 64);
        if (bucket === this.bucket) return;
        this.bucket = bucket;
        if (!this.bounds) this.readBounds();
        const { mins, maxs } = this.bounds ?? DEFAULT_BOUNDS;
        const heroes = [];
        for (const pawn of demo.getEntitiesByClassName(HERO)) {
            const player = ctx.controllerOfPawn(pawn.index);
            const position = player && worldPosition(pawn);
            if (!position) continue;
            const [x, y, z] = position.map(Math.round);
            heroes.push({
                player, x, y, z,
                mapX: +((x - mins[0]) / (maxs[0] - mins[0])).toFixed(4),
                mapY: +((maxs[1] - y) / (maxs[1] - mins[1])).toFixed(4),
                alive: field(pawn, 'm_lifeState') === 0,
            });
        }
        if (!heroes.length) return;
        heroes.sort((a, b) => a.player - b.player);
        const signature = JSON.stringify(heroes);
        if (signature === this.last) return; // paused or frozen: nothing moved
        this.last = signature;
        this.record('positions', 'positions', { heroes });
    }
}
