import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KillDetector, StatHistory } from '../../packages/core/src/extract/kills.js';
import { itemName } from '../../packages/core/src/extract/items.js';

function mockCtx({ tick, controllers = [], pawnToController = new Map(), emit = () => {} }) {
    return {
        tick,
        demo: {
            getEntitiesByClassName: (name) => (name.includes('Controller') ? controllers : []),
        },
        controllerOfPawn: (pawn) => pawnToController.get(pawn) ?? null,
        emit: (type, data, at) => emit({ type, tick: at, ...data }),
    };
}

function controller(index, fields) {
    const state = { ...fields };
    return {
        index,
        state,
        getField(name) {
            if (Object.hasOwn(state, name)) return state[name];
            throw new Error(`missing ${name}`);
        },
    };
}

test('StatHistory.before returns the pre-tick value', () => {
    const history = new StatHistory((c) => c.getField('m_iKillStreak'));
    const c = controller(3, { m_iTeamNum: 2, m_iKillStreak: 4 });
    history.track(mockCtx({ tick: 100, controllers: [c] }));
    c.state.m_iKillStreak = 0;
    history.track(mockCtx({ tick: 200, controllers: [c] }));
    assert.equal(history.before(3, 200), 4);
    assert.equal(history.before(3, 201), 0);
    assert.equal(history.at(3, 200), 0);
});

test('KillDetector enriches ability, firstBlood, streak, and respawnDuration', () => {
    const events = [];
    const push = (e) => events.push(e);
    const detector = new KillDetector();
    const victim = controller(10, { m_iTeamNum: 2, m_iKillStreak: 5, m_iGoldNetWorth: 2000, m_flRespawnTime: 0 });
    const killer = controller(12, { m_iTeamNum: 3, m_iKillStreak: 1, m_iGoldNetWorth: 2100, m_flRespawnTime: 0 });
    const pawns = new Map([[100, 10], [120, 12]]);
    const abilityId = 397010810; // Death Slam in the item table
    const ctrls = [victim, killer];

    detector.onPacket(mockCtx({ tick: 1000, controllers: ctrls, pawnToController: pawns }));

    victim.state.m_iKillStreak = 0;
    victim.state.m_iGoldNetWorth = 1500;
    killer.state.m_iKillStreak = 2;
    killer.state.m_iGoldNetWorth = 2300;

    detector.onMessage({
        type: { code: 'k_EUserMsg_HeroKilled' },
        data: {
            entindexVictim: 100,
            entindexScorer: 120,
            entindexAttacker: 120,
            entindexAssisters: [],
            victimTeamNumber: 2,
            killfeedGold: 400,
            killerAbilityId: abilityId,
            firstBlood: true,
        },
    }, mockCtx({ tick: 1100, controllers: ctrls, pawnToController: pawns, emit: push }));

    detector.onMessage({
        type: { code: 'k_EUserMsg_CurrencyChanged' },
        data: { currencyType: 0, delta: 400, currencySource: 11, entindexVictim: 100 },
    }, mockCtx({ tick: 1100, controllers: ctrls, pawnToController: pawns }));

    for (const tick of [1100, 1101, 1102]) {
        detector.onPacket(mockCtx({ tick, controllers: ctrls, pawnToController: pawns, emit: push }));
    }
    assert.equal(events.length, 0, 'waits past soul slack until respawn is known');

    victim.state.m_flRespawnTime = 1100 / 64 + 12.34;
    detector.onPacket(mockCtx({ tick: 1103, controllers: ctrls, pawnToController: pawns, emit: push }));

    assert.equal(events.length, 1);
    const kill = events[0];
    assert.equal(kill.type, 'kill');
    assert.equal(kill.tick, 1100);
    assert.equal(kill.victim, 10);
    assert.equal(kill.killer, 12);
    assert.deepEqual(kill.assisters, []);
    assert.equal(kill.victimTeam, 2);
    assert.equal(kill.souls, 400);
    assert.equal(kill.soulsKill, 400);
    assert.equal(kill.killerAbilityId, abilityId);
    assert.equal(kill.killerAbility, itemName(abilityId));
    assert.equal(kill.firstBlood, true);
    assert.equal(kill.victimStreak, 5);
    assert.equal(kill.respawnDuration, 12.3);
    assert.deepEqual(kill.netWorth, { 10: 2000, 12: 2100 });
});

test('KillDetector nulls ability for non-hero kills and missing ids', () => {
    const events = [];
    const push = (e) => events.push(e);
    const detector = new KillDetector();
    const victim = controller(4, { m_iTeamNum: 3, m_iKillStreak: 0, m_iGoldNetWorth: 900, m_flRespawnTime: 0 });
    const pawns = new Map([[40, 4]]);
    detector.onPacket(mockCtx({ tick: 50, controllers: [victim], pawnToController: pawns }));

    detector.onMessage({
        type: { code: 'k_EUserMsg_HeroKilled' },
        data: {
            entindexVictim: 40,
            entindexScorer: 999,
            entindexAttacker: 999,
            entindexAssisters: [],
            victimTeamNumber: 3,
            killfeedGold: 100,
            killerAbilityId: 0,
            firstBlood: false,
        },
    }, mockCtx({ tick: 64, controllers: [victim], pawnToController: pawns, emit: push }));

    for (const tick of [64, 65, 66, 67, 68, 69, 70, 71, 72]) {
        if (tick === 70) victim.state.m_flRespawnTime = 64 / 64 + 8;
        detector.onPacket(mockCtx({ tick, controllers: [victim], pawnToController: pawns, emit: push }));
    }

    assert.equal(events.length, 1);
    assert.equal(events[0].killer, null);
    assert.equal(events[0].killerAbilityId, null);
    assert.equal(events[0].killerAbility, null);
    assert.equal(events[0].firstBlood, false);
    assert.equal(events[0].victimStreak, 0);
    assert.equal(events[0].respawnDuration, 8);
});

test('KillDetector emits null respawnDuration when the timer never arrives', () => {
    const events = [];
    const push = (e) => events.push(e);
    const detector = new KillDetector();
    const victim = controller(2, { m_iTeamNum: 2, m_iKillStreak: 1, m_iGoldNetWorth: 500, m_flRespawnTime: 0 });
    const killer = controller(3, { m_iTeamNum: 3, m_iKillStreak: 0, m_iGoldNetWorth: 600, m_flRespawnTime: 0 });
    const pawns = new Map([[20, 2], [30, 3]]);
    const ctrls = [victim, killer];
    detector.onPacket(mockCtx({ tick: 10, controllers: ctrls, pawnToController: pawns }));

    detector.onMessage({
        type: { code: 'k_EUserMsg_HeroKilled' },
        data: {
            entindexVictim: 20,
            entindexScorer: 30,
            entindexAttacker: 30,
            entindexAssisters: [],
            victimTeamNumber: 2,
            killfeedGold: 50,
        },
    }, mockCtx({ tick: 20, controllers: ctrls, pawnToController: pawns, emit: push }));

    for (let tick = 20; tick <= 30; tick++) {
        detector.onPacket(mockCtx({ tick, controllers: ctrls, pawnToController: pawns, emit: push }));
    }
    assert.equal(events.length, 1);
    assert.equal(events[0].respawnDuration, null);
    assert.equal(events[0].firstBlood, false);
    assert.equal(events[0].killerAbilityId, null);
    assert.equal(events[0].victimStreak, 1);
});
