import assert from 'node:assert/strict';
import { test } from 'node:test';
import setup from '../../modules/parry-tracker/server/index.js';

const PARRY = 664285540, PARRIED = 2538815426, REBUTTAL = 4204808176, REBUTTAL_BUFF = 455432195;
const second = (value) => Math.round(value * 64);

/** Runs the module's server script and returns helpers that feed it events. Player n's hero pawn has the handle 100 + n. */
function tracker() {
    const handlers = {};
    const events = [];
    let state;
    setup({
        on: (item, handler) => { handlers[item] = handler; },
        emit: (name, data) => events.push({ name, ...data }),
        setState: (value) => { state = typeof value === 'function' ? structuredClone(value()) : value; },
        reset() {}, export() {},
    });
    const modifier = (at, player, fields) => handlers.modifiers({ type: 'modifier_added', tick: second(at), clock: at, player, parent: 100 + player, caster: 100 + player, serialNumber: 1, ...fields });
    for (let player = 1; player <= 12; player++) modifier(0, player, { modifierSubclass: 1 });
    return {
        events,
        modifier,
        parry: (at, victim, parrier) => modifier(at, victim, { caster: 100 + parrier, serialNumber: second(at), modifierSubclass: PARRIED, abilitySubclass: PARRY, duration: 2.75 }),
        hit: (at, attacker, victim, damage, abilityId = 5) => handlers.damage({ tick: second(at), clock: at, attacker, victim, damage, abilityId }),
        kill: (at, killer, victim) => handlers.kills({ tick: second(at), clock: at, killer, victim }),
        end: (at = 100) => { handlers.match({ tick: second(at), clock: at }); return state; },
    };
}

test('damage counts only while the hero is parried, for the victim and against the parrier', () => {
    const t = tracker();
    t.hit(9, 7, 1, 50);
    t.parry(10, 1, 7);
    t.hit(11, 7, 1, 200);
    t.hit(12, 8, 1, 100);
    t.hit(11.5, 1, 7, 70);
    t.hit(13, 7, 1, 400);
    const { players, parries } = t.end();
    assert.deepEqual(players[1].by[7], { count: 1, damage: 300, reflect: 0, buffed: 0, deaths: 0 });
    assert.equal(players[1].count, 1);
    assert.equal(players[1].damage, 300);
    assert.equal(players[7].landed, 1);
    assert.equal(parries[0].hits, 2);
    assert.equal(parries[0].seconds, 2.75);
});

test('raising a parry is not a successful parry', () => {
    const t = tracker();
    t.modifier(10, 1, { modifierSubclass: PARRIED, abilitySubclass: PARRY });
    assert.deepEqual(t.end().parries, []);
});

test('a death counts while parried and up to 8 seconds after, once', () => {
    const t = tracker();
    t.parry(10, 1, 7);
    t.kill(11, 7, 1);
    t.parry(20, 2, 7);
    t.kill(30.5, 8, 2);
    t.kill(30.6, 8, 2);
    t.parry(40, 3, 7);
    t.kill(51, 8, 3);
    const { players } = t.end();
    assert.deepEqual([1, 2, 3].map((player) => players[player].deaths), [1, 1, 0]);
    assert.equal(players[7].caused, 2);
    assert.equal(t.events.filter(({ name }) => name === 'parry_death').length, 2);
});

test('Rebuttal: its returned hit and the hits under its buff are kept apart', () => {
    const t = tracker();
    t.hit(10, 7, 1, 80, REBUTTAL); // can arrive just before the parry
    t.parry(10, 1, 7);
    t.modifier(10, 7, { modifierSubclass: REBUTTAL_BUFF });
    t.hit(11, 7, 1, 130);
    t.hit(11, 8, 1, 40);
    const { players } = t.end();
    assert.deepEqual([players[1].damage, players[1].reflect, players[1].buffed], [250, 80, 130]);
});
