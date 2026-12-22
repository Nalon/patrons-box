import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BASELINE_TICKS, CLASSES } from '../../packages/core/src/config.js';
import { CELL_ORIGIN, CELL_WIDTH } from '../../packages/core/src/extract/positions.js';
import { UrnDetector } from '../../packages/core/src/extract/urn.js';

// The game's model, as seen in real replays and broadcasts: a grounded Urn is a CCitadelItemPickupIdol
// (team 4 when fresh, else the dropper's team); a carried Urn is a CCitadel_Ability_GoldenIdol owned by the
// carrier's pawn. Pickup, drop and delivery swap one entity for the other on the same tick.
const INVALID = 0xffffff;
const T = BASELINE_TICKS + 100; // past the mid-join baseline

function handle(index, serial = 1) {
    return (serial << 14) | (index & 0x3fff);
}

function posFields(x, y, z) {
    const cell = (v) => Math.floor((v + CELL_ORIGIN) / CELL_WIDTH);
    const offset = (v) => v - (cell(v) * CELL_WIDTH - CELL_ORIGIN);
    return {
        'CBodyComponent.m_cellX': cell(x),
        'CBodyComponent.m_vecX': offset(x),
        'CBodyComponent.m_cellY': cell(y),
        'CBodyComponent.m_vecY': offset(y),
        'CBodyComponent.m_cellZ': cell(z),
        'CBodyComponent.m_vecZ': offset(z),
    };
}

function entity(index, className, fields, serial = 1) {
    const state = { ...fields };
    return {
        index,
        serial,
        class: { name: className },
        state,
        getField(name) {
            if (Object.hasOwn(state, name)) return state[name];
            throw new Error(`missing ${name}`);
        },
    };
}

const idol = (index, { team = 4, value = 950, pos = [0, 0, 0], serial = 1 } = {}) => entity(index, CLASSES.idol, {
    m_nCurrencyValue: value,
    m_hTargetPlayer: INVALID,
    'CBodyComponent.m_hParent': INVALID,
    m_hOwner: INVALID,
    m_hOwnerEntity: INVALID,
    m_iTeamNum: team,
    ...posFields(...pos),
}, serial);
const ability = (index, pawn, team) => entity(index, CLASSES.goldenIdolAbility, {
    m_hOwnerEntity: handle(pawn),
    'CBodyComponent.m_hParent': handle(pawn),
    m_iTeamNum: team,
});
const pawn = (index, pos) => entity(index, 'CCitadelPlayerPawn', posFields(...pos));
const trigger = (index, { team = 0, disabled = false, pos = [0, 0, 0] } = {}) => entity(index, CLASSES.idolReturn, {
    m_bDisabled: disabled,
    m_iTeamNum: team,
    ...posFields(...pos),
});

/** Two players: controller 4 (pawn 50, team 2) and controller 9 (pawn 90, team 3). */
function setup() {
    const events = [];
    const detector = new UrnDetector((type, fields, tick) => events.push({ type, tick, ...fields }));
    const amber = entity(4, CLASSES.controller, { m_iTeamNum: 2, m_bAlive: true });
    const sapphire = entity(9, CLASSES.controller, { m_iTeamNum: 3, m_bAlive: true });
    const pawns = [pawn(50, [100, 200, 300]), pawn(90, [-100, -200, 300])];
    const world = ({ tick, firstEntityTick = 0, idols = [], abilities = [], triggers = [] }) => {
        const byClass = {
            [CLASSES.idol]: idols,
            [CLASSES.idolReturn]: triggers,
            [CLASSES.goldenIdolAbility]: abilities,
            [CLASSES.controller]: [amber, sapphire],
        };
        const byIndex = new Map([...Object.values(byClass).flat(), ...pawns].map((e) => [e.index, e]));
        return {
            tick,
            firstEntityTick,
            demo: {
                getEntitiesByClassName: (name) => byClass[name] ?? [],
                getEntity: (index) => byIndex.get(index) ?? null,
            },
            controllerOfPawn: (index) => ({ 50: 4, 90: 9 })[index] ?? null,
            player: (ctrl) => ({ 4: { team: 2 }, 9: { team: 3 } })[ctrl] ?? null,
        };
    };
    const step = (frame) => detector.onPacket(world(frame));
    const kill = (tick, victimPawn) => detector.onMessage(
        { type: { code: 'k_EUserMsg_HeroKilled' }, data: { entindexVictim: victimPawn } },
        world({ tick }),
    );
    return { events, detector, amber, step, kill };
}

const types = (events) => events.map((e) => e.type);

test('spawn, pickup and delivery follow the Urn from the Idol to the carrier ability', () => {
    const { events, step } = setup();
    const amberTrigger = trigger(200, { team: 2, pos: [150, 150, 192] }); // next to the carrier (pawn 50)
    step({ tick: T, idols: [idol(100, { value: 950, pos: [-6584, 0, 1544] })], triggers: [trigger(200, { disabled: true })] });
    assert.deepEqual(types(events), ['urn_spawn']);
    assert.equal(events[0].tick, T);
    assert.equal(events[0].carrier, null);
    assert.equal(events[0].currencyValue, 950);
    assert.deepEqual(events[0].urnPos, { x: -6584, y: 0, z: 1544 });
    assert.equal(events[0].dropOffPos, null);

    step({ tick: T + 10, abilities: [ability(300, 50, 2)], triggers: [amberTrigger] });
    const pickup = events.at(-1);
    assert.equal(pickup.type, 'urn_pickup');
    assert.equal(pickup.tick, T + 10);
    assert.equal(pickup.carrier, 4);
    assert.equal(pickup.carrierTeam, 2);
    assert.equal(pickup.currencyValue, 950, 'the value carries over from the grounded Idol');
    assert.deepEqual(pickup.urnPos, { x: -6584, y: 0, z: 1544 }, 'picked up where it lay');
    assert.deepEqual(pickup.dropOffPos, { x: 150, y: 150, z: 192 });
    assert.equal(pickup.previousCarrier, null);
    assert.equal(pickup.previousTeam, null);

    step({ tick: T + 20, abilities: [ability(300, 50, 2)], triggers: [amberTrigger] });
    assert.equal(events.length, 2, 'still carried: nothing new');

    // Delivered: the ability goes and no Idol appears. The trigger switches off at the same time.
    for (let tick = T + 30; tick <= T + 40; tick++) step({ tick, triggers: [trigger(200, { disabled: true })] });
    const deliver = events.at(-1);
    assert.equal(deliver.type, 'urn_deliver');
    assert.equal(deliver.tick, T + 30, 'dated when the ability went');
    assert.equal(deliver.carrier, 4);
    assert.equal(deliver.carrierTeam, 2);
    assert.equal(deliver.currencyValue, 950);
    assert.deepEqual(deliver.urnPos, { x: 100, y: 200, z: 300 }, 'at the carrier');
    assert.deepEqual(deliver.dropOffPos, { x: 150, y: 150, z: 192 }, 'the drop-off seen while carried');
    assert.equal(events.length, 3);
});

test('a carrier killed with the Urn drops it, and the other team picking it up is a steal', () => {
    const { events, step, kill, amber } = setup();
    step({ tick: T, idols: [idol(100)] });
    step({ tick: T + 10, abilities: [ability(300, 50, 2)] });

    kill(T + 50, 50);
    amber.state.m_bAlive = false;
    step({ tick: T + 50, idols: [idol(101, { team: 2, pos: [10, 20, 30] })] });
    const drop = events.at(-1);
    assert.equal(drop.type, 'urn_drop');
    assert.equal(drop.carrier, 4);
    assert.equal(drop.carrierTeam, 2);
    assert.equal(drop.carrierDied, true);
    assert.equal(drop.previousCarrier, 4);
    assert.equal(drop.previousTeam, 2);
    assert.deepEqual(drop.urnPos, { x: 10, y: 20, z: 30 });
    assert.equal(drop.currencyValue, 950);

    step({ tick: T + 60, abilities: [ability(301, 90, 3)] });
    const steal = events.at(-1);
    assert.equal(steal.type, 'urn_steal');
    assert.equal(steal.carrier, 9);
    assert.equal(steal.carrierTeam, 3);
    assert.equal(steal.previousCarrier, 4);
    assert.equal(steal.previousTeam, 2);
    assert.deepEqual(types(events), ['urn_spawn', 'urn_pickup', 'urn_drop', 'urn_steal']);
});

test('a voluntary drop picked up again by the same team is a drop and a pickup', () => {
    const { events, step } = setup();
    step({ tick: T, idols: [idol(100)] });
    step({ tick: T + 10, abilities: [ability(300, 50, 2)] });
    step({ tick: T + 20, idols: [idol(101, { team: 2 })] });
    assert.equal(events.at(-1).type, 'urn_drop');
    assert.equal(events.at(-1).carrierDied, false);
    step({ tick: T + 30, abilities: [ability(302, 50, 2)] });
    assert.equal(events.at(-1).type, 'urn_pickup');
    assert.equal(events.at(-1).previousTeam, 2);
    assert.equal(events.filter((e) => e.type === 'urn_spawn').length, 1, 'a dropped Idol is not a new spawn');
});

test('a drop whose delete and create land in separate packets is still a drop', () => {
    const { events, step } = setup();
    step({ tick: T, idols: [idol(100)] });
    step({ tick: T + 10, abilities: [ability(300, 50, 2)] });
    step({ tick: T + 20 });
    step({ tick: T + 21 });
    step({ tick: T + 22, idols: [idol(101, { team: 2 })] });
    assert.deepEqual(types(events), ['urn_spawn', 'urn_pickup', 'urn_drop']);
    assert.equal(events.at(-1).tick, T + 20);
});

test('a direct handoff between carriers is a drop then a steal', () => {
    const { events, step } = setup();
    step({ tick: T, idols: [idol(100)] });
    step({ tick: T + 10, abilities: [ability(300, 50, 2)] });
    step({ tick: T + 20, abilities: [ability(301, 90, 3)] });
    assert.deepEqual(types(events), ['urn_spawn', 'urn_pickup', 'urn_drop', 'urn_steal']);
    assert.equal(events.at(-1).previousCarrier, 4);
});

test('mid-join: what is already there is synced, later changes are events', () => {
    const { events, step } = setup();
    step({ tick: 5, idols: [idol(100)] });
    assert.equal(events.length, 0, 'no spawn for an Urn that was there when we joined');

    const held = setup();
    held.step({ tick: 5, abilities: [ability(300, 50, 2)] });
    assert.equal(held.events.length, 0);
    for (let tick = T; tick <= T + 10; tick++) held.step({ tick });
    assert.deepEqual(types(held.events), ['urn_deliver']);
    assert.equal(held.events[0].carrier, 4);
    assert.equal(held.events[0].currencyValue, null, 'never seen on the ground');

    const dropped = setup();
    dropped.step({ tick: 5, idols: [idol(101, { team: 2 })] });
    dropped.step({ tick: T, abilities: [ability(300, 90, 3)] });
    assert.deepEqual(types(dropped.events), ['urn_steal'], 'the dropped Idol says which team last held it');
    assert.equal(dropped.events[0].previousTeam, 2);
});

test('an Urn that leaves the ground without a carrier makes no event; the next one is a spawn', () => {
    const { events, step } = setup();
    step({ tick: T, idols: [idol(100)] });
    for (let tick = T + 1; tick <= T + 20; tick++) step({ tick });
    step({ tick: T + 30, idols: [idol(102, { value: 1300 })] });
    assert.deepEqual(types(events), ['urn_spawn', 'urn_spawn']);
    assert.equal(events[1].currencyValue, 1300);
});

test('onReset clears state so a later Idol is a fresh spawn', () => {
    const { events, step, detector } = setup();
    step({ tick: T, idols: [idol(100)] });
    detector.onReset();
    step({ tick: T + 10, idols: [idol(100)] });
    assert.deepEqual(types(events), ['urn_spawn', 'urn_spawn']);
});

test('a carried Urn that vanishes away from the drop-off expired rather than being delivered', () => {
    const { events, step } = setup();
    const farTrigger = trigger(200, { team: 2, pos: [6304, -96, 192] }); // the carrier (pawn 50) is at 100, 200
    step({ tick: T, idols: [idol(100)], triggers: [farTrigger] });
    step({ tick: T + 10, abilities: [ability(300, 50, 2)], triggers: [farTrigger] });
    for (let tick = T + 20; tick <= T + 30; tick++) step({ tick, triggers: [farTrigger] });
    assert.deepEqual(types(events), ['urn_spawn', 'urn_pickup', 'urn_expire']);
    assert.equal(events.at(-1).carrier, 4);
    assert.deepEqual(events.at(-1).urnPos, { x: 100, y: 200, z: 300 });
});
