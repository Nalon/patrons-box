// The reusable core: runs deadem over any source (live broadcast, archive, .dem file),
// keeps shared match context (tick, clock, roster), runs pluggable detectors, and emits
// structured events: { type, tick, clock, ...data }.
//
// A detector is an object with any of:
//   onMessage(messagePacket, ctx)   every network message (user messages, game events, ...)
//   onPacket(ctx)                   once per demo packet, after entity updates were applied
// and calls ctx.emit(type, data, tick?) to publish events.
import { EventEmitter } from 'node:events';
import { DemoSource, InterceptorStage, Logger, MessagePacketType, Parser } from 'deadem';
import { CLASSES, FIELDS } from '../config.js';
import { MatchClock } from './match-clock.js';

export function field(entity, name) {
    try { return entity.getField(name); } catch { return undefined; }
}

export class Engine extends EventEmitter {
    constructor(detectors = []) {
        super();
        this.detectors = detectors;
        this.parser = new Parser(undefined, Logger.NOOP); // parse errors still throw
        this.demo = this.parser.getDemo();
        this.tick = 0;           // latest server tick (NET_TICK)
        this.firstTick = null;
        this.matchClock = new MatchClock(); // pause-aware HUD clock (m_flGameStartTime + the clock anchors)
        this.firstEntityTick = null;
        this.roster = new Map(); // controller index -> { index, name, team, hero, pawnIndex }
        this.pawnToController = new Map();

        const ctx = {
            demo: this.demo,
            engine: this,
            get tick() { return ctx.engine.tick; },
            get roster() { return ctx.engine.roster; },
            get firstEntityTick() { return ctx.engine.firstEntityTick; },
            controllerOfPawn: (pawnIndex) => this.pawnToController.get(pawnIndex) ?? null,
            player: (controllerIndex) => this.roster.get(controllerIndex) ?? null,
            clockOf: (tick) => this.clockOf(tick),
            emit: (type, data = {}, tick = this.tick) => this.publish(type, data, tick),
        };
        this.ctx = ctx;

        this.parser.registerPostInterceptor(InterceptorStage.MESSAGE_PACKET, (dp, mp) => {
            if (mp.type === MessagePacketType.NET_TICK) {
                this.tick = mp.data.tick;
                if (this.firstTick === null) this.firstTick = this.tick;
            }
            for (const d of this.detectors) d.onMessage?.(mp, ctx);
        });
        this.parser.registerPostInterceptor(InterceptorStage.DEMO_PACKET, () => {
            this._updateMatch();
            for (const d of this.detectors) d.onPacket?.(ctx);
            this.emit('progress', this.tick);
        });
    }

    /** m_flGameStartTime, seconds (null until known). */
    get gameStart() { return this.matchClock.gameStart; }

    /** Match clock (s) the HUD showed at a tick, pauses included. */
    clockOf(tick) {
        return this.matchClock.clockOf(tick);
    }

    /** The tick at which the HUD showed `seconds`; nearTick = where the picture is now (see MatchClock.tickAt). */
    tickAtClock(seconds, nearTick = this.tick) {
        return this.matchClock.tickAt(seconds, nearTick, this.tick);
    }

    publish(type, data, tick) {
        const event = { type, tick, clock: this.clockOf(tick), ...data };
        this.emit('event', event);
        return event;
    }

    _updateMatch() {
        const rules = this.demo.getEntitiesByClassName(CLASSES.gameRules)[0];
        if (rules) {
            const start = field(rules, FIELDS.gameStartTime);
            const startChanged = start && start !== this.gameStart;
            if (startChanged) this.matchClock.gameStart = start;
            this.matchClock.update({
                tick: field(rules, FIELDS.matchClockTick),
                seconds: field(rules, FIELDS.matchClockSeconds),
                paused: field(rules, FIELDS.gamePaused),
            }, this.tick);
            if (startChanged) this.publish('match', { gameStart: start }, this.tick);
        }
        if (this.firstEntityTick === null && this.demo.getEntitiesByClassName(CLASSES.controller).length) {
            this.firstEntityTick = this.tick;
        }
    }

    async runBroadcast(stream) {
        await this.parser.parse(stream, DemoSource.HTTP_BROADCAST);
    }

    async runDemo(stream) {
        await this.parser.parse(stream);
    }
}
