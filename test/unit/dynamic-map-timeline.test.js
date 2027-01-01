import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    GENERIC_OBJECTIVE_LABEL,
    OBJECTIVE_LABELS,
    URN_TYPES,
    activeTimelineEvent,
    activeTimelineMark,
    buildMatchTimeline,
    buildPlayerIndex,
    clockToRatio,
    clockToSvgX,
    filterTimelineEvents,
    formatTimelineClock,
    handleToEntityIndex,
    killEventsFromGameEvents,
    killEventsFromKills,
    objectiveEventsFromObjectives,
    participantName,
    playerParticipant,
    ratioToClock,
    ratioToSvgX,
    resolveBossKilledLabel,
    slotToPlayer,
    svgXToClock,
    svgXToRatio,
    TIMELINE_PAD_X,
    timelineBadge,
    timelineDetailStableKey,
    timelineMarkShape,
    timelineTickStep,
    TIMELINE_TICK_EDGE_CLEARANCE,
    timelineTicks,
    timelineTrack,
} from '../../modules/dynamic-map/sources/timeline.js';

const roster = [
    { player: 1, name: 'Alpha', hero: 'hero_inferno', team: 2 },
    { player: 2, name: 'Bravo', hero: 'hero_orion', team: 2 },
    { player: 3, name: 'Charlie', hero: 'hero_viscous', team: 3 },
    { player: 4, name: 'Delta', hero: 'hero_haze', team: 3 },
];

const heroName = (hero) => ({
    hero_inferno: 'Infernus',
    hero_orion: 'Ivy',
    hero_viscous: 'Viscous',
    hero_haze: 'Haze',
}[hero] ?? null);

test('slotToPlayer maps 0–11 slots to controllers 1–12', () => {
    assert.equal(slotToPlayer(0), 1);
    assert.equal(slotToPlayer(11), 12);
    assert.equal(slotToPlayer(12), 12);
    assert.equal(slotToPlayer(-1), null);
    assert.equal(slotToPlayer(null), null);
});

test('kills stream: who killed whom with ability, souls, assisters, teams', () => {
    const events = killEventsFromKills([
        {
            type: 'kill', tick: 6400, clock: 100,
            killer: 1, victim: 3, assisters: [2], victimTeam: 3,
            killerAbility: 'Flame Dash', souls: 420,
        },
        {
            type: 'kill', tick: 12800, clock: 200,
            killer: null, victim: 1, assisters: [], victimTeam: 2,
            souls: 100,
        },
    ], buildPlayerIndex(null, roster), { heroName });

    assert.equal(events.length, 2);
    assert.equal(events[0].kind, 'kill');
    assert.equal(events[0].killer, 1);
    assert.equal(events[0].victim, 3);
    assert.deepEqual(events[0].assisters, [2]);
    assert.deepEqual(events[0].playerIds, [1, 3, 2]);
    assert.equal(events[0].team, 2);
    assert.equal(events[0].victimTeam, 3);
    assert.equal(events[0].killerAbility, 'Flame Dash');
    assert.equal(events[0].ability, 'Flame Dash');
    assert.equal(events[0].action, 'Kill');
    assert.equal(events[0].souls, 420);
    assert.deepEqual(events[0].actor, {
        id: 1, name: 'Alpha', heroId: 'hero_inferno', heroName: 'Infernus', team: 2,
    });
    assert.deepEqual(events[0].target, {
        id: 3, name: 'Charlie', heroId: 'hero_viscous', heroName: 'Viscous', team: 3,
    });
    assert.match(events[0].summary, /Infernus killed Viscous/);
    assert.match(events[0].summary, /Flame Dash/);
    assert.match(events[0].summary, /420 souls/);
    assert.equal(timelineBadge(events[0]), 'Kill');

    assert.equal(events[1].killer, null);
    assert.equal(events[1].actor, null);
    assert.deepEqual(events[1].target, {
        id: 1, name: 'Alpha', heroId: 'hero_inferno', heroName: 'Infernus', team: 2,
    });
    assert.equal(events[1].ability, null);
    assert.equal(events[1].action, 'Kill');
    assert.equal(events[1].souls, 100);
    assert.equal(events[1].team, 3); // opposing of victimTeam 2
    assert.match(events[1].summary, /Environment killed Infernus/);
});

test('game_events player_death fallback when kills stream is absent', () => {
    const gameEvents = [
        {
            type: 'game_event', name: 'player_death', tick: 100, clock: 50,
            data: {
                userid: 2, // slot → player 3
                attacker: 0, // slot → player 1
                assister1controller: 1, // slot → player 2
                assister2controller: -1,
                bounty: 200,
            },
        },
        { type: 'game_event', name: 'match_clock', tick: 101, clock: 51, data: {} },
    ];

    const withFallback = buildMatchTimeline({
        kills: null,
        gameEvents,
        objectives: [],
        roster,
        heroName,
    });
    assert.equal(withFallback.length, 1);
    assert.equal(withFallback[0].kind, 'kill');
    assert.equal(withFallback[0].source, 'game_events');
    assert.equal(withFallback[0].victim, 3);
    assert.equal(withFallback[0].killer, 1);
    assert.deepEqual(withFallback[0].assisters, [2]);
    assert.deepEqual(withFallback[0].playerIds, [1, 3, 2]);
    assert.equal(withFallback[0].ability, null);
    assert.equal(withFallback[0].action, 'Kill');
    assert.equal(withFallback[0].souls, 200);
    assert.deepEqual(withFallback[0].actor, {
        id: 1, name: 'Alpha', heroId: 'hero_inferno', heroName: 'Infernus', team: 2,
    });
    assert.deepEqual(withFallback[0].target, {
        id: 3, name: 'Charlie', heroId: 'hero_viscous', heroName: 'Viscous', team: 3,
    });

    // Present (even empty) kills stream must NOT fall back.
    const emptyKills = buildMatchTimeline({
        kills: [],
        gameEvents,
        objectives: [],
        roster,
        heroName,
    });
    assert.equal(emptyKills.length, 0);

    // Direct helper.
    const deaths = killEventsFromGameEvents(gameEvents, buildPlayerIndex(null, roster), { heroName });
    assert.equal(deaths.length, 1);
    assert.equal(deaths[0].subtype, 'player_death');
});

test('BossKilled / MidBossSpawned / deduped objective_state destruction / Urn milestones', () => {
    const objectives = [
        // Track entity identity before destroy.
        {
            type: 'objective_state', name: 'CNPC_TrooperBoss', entity: 101,
            clock: 10, tick: 10, m_iTeamNum: 3, m_iHealth: 5000, m_lifeState: 0, m_bDestroyed: false,
        },
        {
            type: 'objective', name: 'BossKilled', clock: 100, tick: 100,
            data: {
                entityKilled: 101,
                entityKilledClassName: 'CNPC_TrooperBoss',
                objectiveTeam: 3,
            },
        },
        // Same entity objective_state destroy must not double-count.
        {
            type: 'objective_state', name: 'CNPC_TrooperBoss', entity: 101,
            clock: 100.1, tick: 101, m_bDestroyed: true, m_lifeState: 2, m_iHealth: 0,
        },
        // objective_state-only Walker (no BossKilled).
        {
            type: 'objective_state', name: 'CNPC_Boss_Tier2', entity: 202,
            clock: 50, tick: 50, m_iTeamNum: 2, m_iHealth: 8000,
        },
        {
            type: 'objective_state', name: 'CNPC_Boss_Tier2', entity: 202,
            clock: 150, tick: 150, m_bDestroyed: true, m_lifeState: 2,
        },
        // Mid Boss spawn + kill.
        {
            type: 'objective', name: 'MidBossSpawned', clock: 200, tick: 200, data: {},
        },
        {
            type: 'objective', name: 'BossKilled', clock: 260, tick: 260,
            data: {
                entityKilled: 303,
                entityKilledClassName: 'CNPC_MidBoss',
                killingTeam: 2,
            },
        },
        // Urn milestones.
        { type: 'urn_spawn', clock: 300, tick: 300, carrier: null, carrierTeam: null, currencyValue: 1500 },
        { type: 'urn_pickup', clock: 310, tick: 310, carrier: 1, carrierTeam: 2, currencyValue: 1500 },
        { type: 'urn_drop', clock: 320, tick: 320, carrier: 1, carrierTeam: 2, carrierDied: true, previousCarrier: 1 },
        { type: 'urn_steal', clock: 330, tick: 330, carrier: 3, carrierTeam: 3, previousCarrier: 1, previousTeam: 2 },
        { type: 'urn_deliver', clock: 340, tick: 340, carrier: 3, carrierTeam: 3, currencyValue: 1500 },
        { type: 'urn_expire', clock: 400, tick: 400, carrier: 2, carrierTeam: 2, currencyValue: 900 },
        // Noise: BossDamaged must be ignored.
        { type: 'objective', name: 'BossDamaged', clock: 120, tick: 120, data: { objectiveTeam: 3 } },
    ];

    const events = objectiveEventsFromObjectives(objectives, buildPlayerIndex(null, roster), { heroName });
    const subtypes = events.map((e) => e.subtype);
    assert.ok(subtypes.includes('BossKilled'));
    assert.ok(subtypes.includes('objective_state'));
    assert.ok(subtypes.includes('MidBossSpawned'));
    assert.ok(subtypes.includes('urn_spawn'));
    assert.ok(subtypes.includes('urn_pickup'));
    assert.ok(subtypes.includes('urn_drop'));
    assert.ok(subtypes.includes('urn_steal'));
    assert.ok(subtypes.includes('urn_deliver'));
    assert.ok(subtypes.includes('urn_expire'));

    const guardian = events.find((e) => e.entityClass === 'CNPC_TrooperBoss');
    assert.ok(guardian);
    assert.equal(guardian.objectiveLabel, 'Guardian');
    assert.equal(guardian.ownerTeam, 3);
    assert.equal(guardian.team, 2); // taking team
    assert.equal(guardian.subtype, 'BossKilled');
    // Only one Guardian destroy (BossKilled wins; state ignored).
    assert.equal(events.filter((e) => e.entityClass === 'CNPC_TrooperBoss').length, 1);

    const walker = events.find((e) => e.entityClass === 'CNPC_Boss_Tier2');
    assert.ok(walker);
    assert.equal(walker.subtype, 'objective_state');
    assert.equal(walker.objectiveLabel, 'Walker');
    assert.equal(walker.ownerTeam, 2);
    assert.equal(walker.team, 3);
    assert.equal(walker.action, 'Walker destroyed');
    assert.equal(timelineBadge(walker), 'Walker');

    const midSpawn = events.find((e) => e.subtype === 'MidBossSpawned');
    assert.equal(midSpawn.summary, 'Mid Boss spawned');
    assert.equal(midSpawn.action, 'Mid Boss spawned');
    assert.equal(midSpawn.actor, null);
    assert.equal(midSpawn.target, null);
    assert.equal(midSpawn.ability, null);
    assert.equal(midSpawn.souls, null);
    assert.equal(timelineBadge(midSpawn), 'Mid Boss');

    const midKill = events.find((e) => e.entityClass === 'CNPC_MidBoss' && e.subtype === 'BossKilled');
    assert.equal(midKill.team, 2);
    assert.equal(midKill.action, 'Mid Boss destroyed');
    assert.equal(midKill.actor, null);
    assert.equal(timelineBadge(midKill), 'Mid Boss');

    const pickup = events.find((e) => e.subtype === 'urn_pickup');
    assert.deepEqual(pickup.playerIds, [1]);
    assert.equal(pickup.carrier, 1);
    assert.equal(pickup.carrierTeam, 2);
    assert.equal(pickup.team, 2);
    assert.equal(pickup.action, 'Urn pickup');
    assert.equal(pickup.ability, null);
    assert.equal(pickup.target, null);
    assert.equal(pickup.souls, 1500);
    assert.deepEqual(pickup.actor, {
        id: 1, name: 'Alpha', heroId: 'hero_inferno', heroName: 'Infernus', team: 2,
    });
    assert.equal(timelineBadge(pickup), 'Soul Urn');

    const spawn = events.find((e) => e.subtype === 'urn_spawn');
    assert.equal(spawn.actor, null);
    assert.equal(spawn.action, 'Urn spawn');
    assert.equal(spawn.souls, 1500);

    const deliver = events.find((e) => e.subtype === 'urn_deliver');
    assert.equal(deliver.action, 'Urn deliver');
    assert.equal(deliver.souls, 1500);
    assert.equal(deliver.actor?.id, 3);

    const steal = events.find((e) => e.subtype === 'urn_steal');
    assert.equal(steal.action, 'Urn steal');
    assert.equal(steal.souls, null);

    const drop = events.find((e) => e.subtype === 'urn_drop');
    assert.match(drop.summary, /carrier died/);
    assert.equal(drop.action, 'Urn drop');

    const expire = events.find((e) => e.subtype === 'urn_expire');
    assert.equal(expire.action, 'Urn expire');
    assert.equal(expire.souls, 900);

    assert.equal(guardian.action, 'Guardian destroyed');
    assert.equal(guardian.actor, null);
    assert.equal(guardian.target, null);
    assert.equal(guardian.souls, null);

    assert.equal(OBJECTIVE_LABELS.CNPC_BarrackBoss, 'Base Guardian');
    assert.equal(OBJECTIVE_LABELS.CCitadel_Destroyable_Building, 'Shrine');
    assert.equal(OBJECTIVE_LABELS.CNPC_Boss_Tier3, 'Patron');
    assert.ok(URN_TYPES.urn_expire);
});

test('category + player filtering (killer / victim / assister / carrier)', () => {
    const events = buildMatchTimeline({
        kills: [
            {
                type: 'kill', tick: 1, clock: 10,
                killer: 1, victim: 3, assisters: [2], victimTeam: 3, souls: 100,
            },
            {
                type: 'kill', tick: 2, clock: 20,
                killer: 4, victim: 2, assisters: [], victimTeam: 2, souls: 80,
            },
        ],
        objectives: [
            { type: 'urn_pickup', clock: 30, tick: 3, carrier: 1, carrierTeam: 2 },
            {
                type: 'objective', name: 'BossKilled', clock: 40, tick: 4,
                data: { entityKilled: 9, entityKilledClassName: 'CNPC_TrooperBoss', objectiveTeam: 3 },
            },
        ],
        roster,
        heroName,
    });

    assert.equal(filterTimelineEvents(events, { category: 'all' }).length, 4);
    assert.equal(filterTimelineEvents(events, { category: 'kill' }).length, 2);
    assert.equal(filterTimelineEvents(events, { category: 'objective' }).length, 2);

    // Killer.
    assert.equal(filterTimelineEvents(events, { selectedPlayerId: 1 }).length, 2); // kill + urn
    // Victim.
    assert.equal(filterTimelineEvents(events, { category: 'kill', selectedPlayerId: 3 }).length, 1);
    // Assister.
    assert.equal(filterTimelineEvents(events, { selectedPlayerId: 2 }).length, 2); // assist on first + death on second
    // Carrier.
    const urnOnly = filterTimelineEvents(events, { category: 'objective', selectedPlayerId: 1 });
    assert.equal(urnOnly.length, 1);
    assert.equal(urnOnly[0].subtype, 'urn_pickup');

    // Structure destroy has no playerIds → excluded by player filter.
    assert.equal(filterTimelineEvents(events, { selectedPlayerId: 99 }).length, 0);
});

test('activeTimelineEvent finds latest at or before clock', () => {
    const events = [
        { id: 'a', clock: 10, tick: 1, kind: 'kill', title: 'A', summary: 'A', playerIds: [], team: 2, subtype: 'kill' },
        { id: 'b', clock: 20, tick: 2, kind: 'objective', title: 'B', summary: 'B', playerIds: [], team: 3, subtype: 'BossKilled' },
        { id: 'c', clock: 30, tick: 3, kind: 'kill', title: 'C', summary: 'C', playerIds: [], team: 2, subtype: 'kill' },
    ];
    assert.equal(activeTimelineEvent(events, 0), null);
    assert.equal(activeTimelineEvent(events, 10)?.id, 'a');
    assert.equal(activeTimelineEvent(events, 25)?.id, 'b');
    assert.equal(activeTimelineEvent(events, 30)?.id, 'c');
    assert.equal(activeTimelineEvent(events, 999)?.id, 'c');
    assert.equal(activeTimelineEvent(events, null)?.id, 'c');
    assert.equal(activeTimelineEvent([], 10), null);
});

test('activeTimelineEvent includes fractional events for integer scrubber seeks', () => {
    // Real BossKilled clocks: 9:45 = 585.265625, 10:09 = 609.40625.
    const events = [
        {
            id: 'obj-933', clock: 573.0, tick: 1, kind: 'objective', title: 'Objective',
            summary: 'Objective destroyed', playerIds: [], team: 2, subtype: 'BossKilled',
        },
        {
            id: 'obj-945', clock: 585.265625, tick: 2, kind: 'objective', title: 'Objective',
            summary: 'Objective destroyed', playerIds: [], team: 2, subtype: 'BossKilled',
        },
        {
            id: 'urn-1000', clock: 600.0, tick: 3, kind: 'objective', title: 'Urn spawn',
            summary: 'Urn spawn', playerIds: [], team: null, subtype: 'urn_spawn',
        },
        {
            id: 'obj-1009', clock: 609.40625, tick: 4, kind: 'objective', title: 'Objective',
            summary: 'Objective destroyed', playerIds: [], team: 3, subtype: 'BossKilled',
        },
    ];

    // Exact fractional seek (row click pin) → that row, not the prior one.
    assert.equal(activeTimelineEvent(events, 585.265625)?.id, 'obj-945');
    assert.equal(activeTimelineEvent(events, 609.40625)?.id, 'obj-1009');

    // Integer scrubber / floored view.at second → same displayed second's event.
    assert.equal(activeTimelineEvent(events, 585)?.id, 'obj-945');
    assert.equal(activeTimelineEvent(events, 609)?.id, 'obj-1009');

    // Just before the fractional event (fractional seek) still prefers the prior row.
    assert.equal(activeTimelineEvent(events, 585.0)?.id, 'obj-945'); // integer 585 inclusive
    assert.equal(activeTimelineEvent(events, 585.265624)?.id, 'obj-933');

    // Two fractional events in the same second: exact ordering when clock is fractional.
    const sameSecond = [
        {
            id: 'early', clock: 585.1, tick: 1, kind: 'objective', title: 'Objective',
            summary: 'Objective destroyed', playerIds: [], team: 2, subtype: 'BossKilled',
        },
        {
            id: 'late', clock: 585.9, tick: 2, kind: 'objective', title: 'Shrine',
            summary: 'Shrine destroyed', playerIds: [], team: 2, subtype: 'objective_state',
        },
    ];
    assert.equal(activeTimelineEvent(sameSecond, 585.1)?.id, 'early');
    assert.equal(activeTimelineEvent(sameSecond, 585.5)?.id, 'early');
    assert.equal(activeTimelineEvent(sameSecond, 585.9)?.id, 'late');
    // Integer scrubber second highlights the latest event in that second.
    assert.equal(activeTimelineEvent(sameSecond, 585)?.id, 'late');
});

test('empty / partial-match soft-fail', () => {
    assert.deepEqual(buildMatchTimeline({}), []);
    assert.deepEqual(buildMatchTimeline({ kills: null, objectives: null, gameEvents: null }), []);
    assert.deepEqual(buildMatchTimeline({ kills: [], objectives: [], gameEvents: [] }), []);
    // Rows without clock are skipped.
    assert.deepEqual(buildMatchTimeline({
        kills: [{ type: 'kill', tick: 1, victim: 1, killer: 2, assisters: [] }],
        objectives: [{ type: 'urn_spawn', tick: 2 }],
    }), []);
    // Unknown objective noise ignored.
    assert.deepEqual(buildMatchTimeline({
        objectives: [
            { type: 'objective', name: 'BossDamaged', clock: 1, tick: 1, data: {} },
            { type: 'objective_state', name: 'CNPC_Trooper', entity: 1, clock: 2, tick: 2, m_bDestroyed: true },
        ],
    }), []);
});

test('buildMatchTimeline merges kills + objectives chronologically', () => {
    const events = buildMatchTimeline({
        kills: [
            { type: 'kill', tick: 200, clock: 20, killer: 1, victim: 3, assisters: [], victimTeam: 3 },
        ],
        objectives: [
            { type: 'urn_spawn', tick: 100, clock: 10, carrier: null, carrierTeam: null },
            {
                type: 'objective', name: 'BossKilled', tick: 300, clock: 30,
                data: { entityKilled: 1, entityKilledClassName: 'CNPC_Boss_Tier3', objectiveTeam: 3 },
            },
        ],
        roster,
        heroName,
    });
    assert.deepEqual(events.map((e) => e.kind), ['objective', 'kill', 'objective']);
    assert.deepEqual(events.map((e) => e.clock), [10, 20, 30]);
    assert.equal(events[2].objectiveLabel, 'Patron');
});

test('real-shaped BossKilled with numeric entityKilledClass is never dropped', () => {
    // Mirrors unmodified extract/standard/objectives.jsonl.zst rows: numeric class, no className,
    // entityKilled handles that often have no matching objective_state row.
    const objectives = [
        {
            type: 'objective', name: 'BossKilled', clock: 120, tick: 7680,
            data: { entityKilled: 8210176, entityKilledClass: 30, objectiveTeam: 3, killingTeam: 2 },
        },
        {
            type: 'objective', name: 'BossKilled', clock: 340, tick: 21760,
            data: { entityKilled: 4523775, entityKilledClass: 5, objectiveTeam: 2, killingTeam: 3 },
        },
        {
            type: 'objective', name: 'BossKilled', clock: 500, tick: 32000,
            data: { entityKilled: 6261501, entityKilledClass: 28, objectiveTeam: 3, killingTeam: 2 },
        },
        {
            // Unknown numeric class id — still must render with the generic fallback.
            type: 'objective', name: 'BossKilled', clock: 677, tick: 43328,
            data: { entityKilled: 13518657, entityKilledClass: 999, objectiveTeam: 2, killingTeam: 3 },
        },
    ];

    const events = objectiveEventsFromObjectives(objectives, buildPlayerIndex(null, roster), { heroName });
    assert.equal(events.length, 4, 'every numeric BossKilled row must render');
    for (const event of events) {
        assert.equal(event.kind, 'objective');
        assert.equal(event.subtype, 'BossKilled');
        assert.equal(event.objectiveLabel, GENERIC_OBJECTIVE_LABEL);
        assert.equal(event.title, GENERIC_OBJECTIVE_LABEL);
        assert.equal(event.summary, `${GENERIC_OBJECTIVE_LABEL} destroyed`);
        assert.equal(event.action, `${GENERIC_OBJECTIVE_LABEL} destroyed`);
        assert.equal(event.actor, null);
        assert.equal(event.target, null);
        assert.equal(event.ability, null);
        assert.equal(event.souls, null);
        assert.equal(event.entityClass, null);
        assert.equal(timelineBadge(event), 'Objective');
        assert.ok(event.ownerTeam === 2 || event.ownerTeam === 3);
        assert.ok(event.team === 2 || event.team === 3);
    }
    assert.equal(events[0].ownerTeam, 3);
    assert.equal(events[0].team, 2);
    assert.equal(events[1].ownerTeam, 2);
    assert.equal(events[1].team, 3);

    // Helper itself never returns null for numeric-only class.
    assert.equal(
        resolveBossKilledLabel({ name: 'BossKilled', data: { entityKilledClass: 30 } }),
        GENERIC_OBJECTIVE_LABEL,
    );
    assert.ok(Number.isInteger(handleToEntityIndex(8210176)));
});

test('numeric BossKilled + objective_state at same clock collapses to specific Shrine label', () => {
    // 11:17 = 677s — real-shaped BossKilled (numeric class, orphan handle) coincides with
    // a Shrine objective_state destruction for the same owner team.
    const clock = 677;
    const objectives = [
        {
            type: 'objective_state', name: 'CCitadel_Destroyable_Building', entity: 42,
            clock: clock - 30, tick: 100, m_iTeamNum: 3, m_bDestroyed: false, m_lifeState: 0,
        },
        {
            type: 'objective', name: 'BossKilled', clock, tick: 43328,
            data: {
                entityKilled: 8210176, // handle with no matching objective_state entity index
                entityKilledClass: 30,
                objectiveTeam: 3,
                killingTeam: 2,
            },
        },
        {
            type: 'objective_state', name: 'CCitadel_Destroyable_Building', entity: 42,
            clock: clock + 0.2, tick: 43340, m_iTeamNum: 3, m_bDestroyed: true, m_lifeState: 2,
        },
    ];

    const events = objectiveEventsFromObjectives(objectives, buildPlayerIndex(null, roster), { heroName });
    const destroys = events.filter((e) => e.summary?.includes('destroyed'));
    assert.equal(destroys.length, 1, 'BossKilled + state must collapse to one row');
    assert.equal(destroys[0].objectiveLabel, 'Shrine');
    assert.equal(destroys[0].title, 'Shrine');
    assert.equal(destroys[0].summary, 'Shrine destroyed');
    assert.equal(destroys[0].action, 'Shrine destroyed');
    assert.equal(destroys[0].actor, null);
    assert.equal(destroys[0].target, null);
    assert.equal(destroys[0].ability, null);
    assert.equal(destroys[0].souls, null);
    assert.equal(destroys[0].entityClass, 'CCitadel_Destroyable_Building');
    assert.equal(destroys[0].ownerTeam, 3);
    assert.equal(destroys[0].source, 'objective_state');
    assert.equal(timelineBadge(destroys[0]), 'Shrine');
});

test('numeric BossKilled resolves specific label when entityKilled maps onto objective_state', () => {
    // When the handle low bits match a tracked entity index, prefer that class label.
    const entityIndex = 55;
    // Reconstruct a handle whose low 14 bits equal entityIndex (serial bits arbitrary).
    const handle = (12 << 14) | entityIndex;
    assert.equal(handleToEntityIndex(handle), entityIndex);

    const events = objectiveEventsFromObjectives([
        {
            type: 'objective_state', name: 'CNPC_TrooperBoss', entity: entityIndex,
            clock: 10, tick: 10, m_iTeamNum: 2, m_bDestroyed: false,
        },
        {
            type: 'objective', name: 'BossKilled', clock: 90, tick: 900,
            data: {
                entityKilled: handle,
                entityKilledClass: 5,
                objectiveTeam: 2,
                killingTeam: 3,
            },
        },
        {
            type: 'objective_state', name: 'CNPC_TrooperBoss', entity: entityIndex,
            clock: 90.5, tick: 910, m_iTeamNum: 2, m_bDestroyed: true, m_lifeState: 2,
        },
    ], buildPlayerIndex(null, roster), { heroName });

    const destroys = events.filter((e) => e.summary?.includes('destroyed'));
    assert.equal(destroys.length, 1);
    assert.equal(destroys[0].objectiveLabel, 'Guardian');
    assert.equal(destroys[0].entityClass, 'CNPC_TrooperBoss');
    assert.equal(destroys[0].action, 'Guardian destroyed');
});

test('actor/target name fallbacks never emit empty or undefined', () => {
    const sparse = [
        { player: 7, team: 2 }, // no name, no hero
        { player: 8, hero: 'hero_haze', team: 3 }, // hero only
        { player: 9, name: 'Named', hero: 13, team: 2 },
    ];
    const index = buildPlayerIndex(null, sparse);

    assert.equal(participantName(7, index, { heroName }), 'Player 7');
    assert.equal(participantName(8, index, { heroName }), 'Haze');
    assert.equal(participantName(9, index, { heroName }), 'Named');
    assert.equal(participantName(null, index, { heroName }), 'Unknown');

    const anon = playerParticipant(7, index, { heroName });
    assert.deepEqual(anon, {
        id: 7, name: 'Player 7', heroId: null, heroName: null, team: 2,
    });
    assert.notEqual(anon.name, 'undefined');
    assert.ok(anon.name.length > 0);

    const heroOnly = playerParticipant(8, index, { heroName });
    assert.deepEqual(heroOnly, {
        id: 8, name: 'Haze', heroId: 'hero_haze', heroName: 'Haze', team: 3,
    });

    const events = killEventsFromKills([
        {
            type: 'kill', tick: 1, clock: 10,
            killer: 7, victim: 8, assisters: [], victimTeam: 3, souls: 50,
        },
    ], index, { heroName });
    assert.equal(events[0].actor.name, 'Player 7');
    assert.equal(events[0].target.name, 'Haze');
    assert.equal(events[0].ability, null);
    assert.equal(events[0].action, 'Kill');
    assert.equal(events[0].souls, 50);

    assert.equal(timelineBadge({ kind: 'kill' }), 'Kill');
    assert.equal(timelineBadge({ kind: 'objective', subtype: 'urn_pickup', objectiveLabel: 'Soul Urn' }), 'Soul Urn');
    assert.equal(timelineBadge({ kind: 'objective', objectiveLabel: 'Walker' }), 'Walker');
    assert.equal(timelineBadge({ kind: 'objective', objectiveLabel: 'Shrine' }), 'Shrine');
    assert.equal(timelineBadge({ kind: 'objective', objectiveLabel: 'Mid Boss' }), 'Mid Boss');
    assert.equal(timelineBadge({ kind: 'objective', objectiveLabel: 'Objective' }), 'Objective');
});

test('formatTimelineClock and timelineTickStep adapt to duration', () => {
    assert.equal(formatTimelineClock(0), '0:00');
    assert.equal(formatTimelineClock(65), '1:05');
    assert.equal(formatTimelineClock(528), '8:48');
    assert.equal(formatTimelineClock(695), '11:35');
    assert.equal(formatTimelineClock(null), '--:--');
    assert.equal(formatTimelineClock(-5), '0:00');

    assert.equal(timelineTickStep(60), 15);
    assert.equal(timelineTickStep(120), 30);
    assert.equal(timelineTickStep(300), 60);
    assert.equal(timelineTickStep(900), 120);
    assert.equal(timelineTickStep(1800), 300);
    assert.equal(timelineTickStep(3600), 600);
    assert.equal(timelineTickStep(0), 30);
});

test('timelineTicks: short, medium, long, and partial recordings', () => {
    // Short clip 0:00 → 1:00 → 15 s majors + endpoints.
    const short = timelineTicks(0, 60);
    assert.equal(short[0].clock, 0);
    assert.equal(short[0].label, '0:00');
    assert.equal(short[short.length - 1].clock, 60);
    assert.equal(short[short.length - 1].label, '1:00');
    assert.deepEqual(short.map((t) => t.clock), [0, 15, 30, 45, 60]);

    // Medium 0:00 → 10:00 → 1 min majors.
    const medium = timelineTicks(0, 600);
    assert.equal(medium[0].label, '0:00');
    assert.equal(medium[medium.length - 1].label, '10:00');
    assert.ok(medium.some((t) => t.clock === 60 && t.label === '1:00'));
    assert.ok(medium.some((t) => t.clock === 300 && t.label === '5:00'));
    assert.equal(timelineTickStep(600), 60);

    // Long 0:00 → 30:00 → 5 min majors.
    const long = timelineTicks(0, 1800);
    assert.deepEqual(long.map((t) => t.label), ['0:00', '5:00', '10:00', '15:00', '20:00', '25:00', '30:00']);

    // Partial recording 8:48 → 11:35 (167 s) → 30 s majors on clean boundaries.
    const partial = timelineTicks(528, 695);
    assert.equal(partial[0].clock, 528);
    assert.equal(partial[0].label, '8:48');
    assert.equal(partial[partial.length - 1].clock, 695);
    assert.equal(partial[partial.length - 1].label, '11:35');
    assert.equal(timelineTickStep(695 - 528), 30);
    // Clean 30 s ticks after 8:48 within edge clearance: 9:00…11:00 — not 11:30 (collides with 11:35).
    assert.ok(partial.some((t) => t.clock === 540 && t.label === '9:00'));
    assert.ok(partial.some((t) => t.clock === 600 && t.label === '10:00'));
    assert.ok(!partial.some((t) => t.clock === 690 || t.label === '11:30'));
    assert.ok(!partial.some((t) => t.clock === 528 && partial.filter((x) => x.clock === 528).length > 1));
    // Every intermediate tick leaves ≥7% clearance from both endpoints.
    const duration = 695 - 528;
    for (const tick of partial.slice(1, -1)) {
        const ratio = (tick.clock - 528) / duration;
        assert.ok(
            ratio >= TIMELINE_TICK_EDGE_CLEARANCE && ratio <= 1 - TIMELINE_TICK_EDGE_CLEARANCE,
            `tick ${tick.label} ratio ${ratio} must stay within edge clearance`,
        );
    }
});

test('timelineTicks: suppress intermediate ticks within 7% of start/end', () => {
    assert.equal(TIMELINE_TICK_EDGE_CLEARANCE, 0.07);
    const ticks = timelineTicks(528, 695);
    assert.equal(ticks[0].label, '8:48');
    assert.equal(ticks[ticks.length - 1].label, '11:35');
    // 11:30 is ~97% along the span — too close to endClock.
    assert.ok(!ticks.some((t) => t.label === '11:30'));
    // No intermediate tick within 7% of either endpoint.
    const span = 695 - 528;
    for (const tick of ticks.slice(1, -1)) {
        const ratio = (tick.clock - 528) / span;
        assert.ok(ratio >= 0.07 && ratio <= 0.93, `${tick.label} ratio=${ratio}`);
    }
});

test('clockToRatio / ratioToClock and zero-duration edges', () => {
    assert.equal(clockToRatio(0, 0, 100), 0);
    assert.equal(clockToRatio(50, 0, 100), 0.5);
    assert.equal(clockToRatio(100, 0, 100), 1);
    assert.equal(clockToRatio(-10, 0, 100), 0); // clamp
    assert.equal(clockToRatio(150, 0, 100), 1); // clamp
    assert.equal(clockToRatio(585.265625, 528, 695), (585.265625 - 528) / (695 - 528));

    assert.equal(ratioToClock(0, 0, 100), 0);
    assert.equal(ratioToClock(0.5, 0, 100), 50);
    assert.equal(ratioToClock(1, 0, 100), 100);
    assert.equal(ratioToClock(-1, 0, 100), 0);
    assert.equal(ratioToClock(2, 0, 100), 100);
    assert.ok(Math.abs(ratioToClock(clockToRatio(585.27, 528, 695), 528, 695) - 585.27) < 1e-9);

    // Zero / inverted duration.
    assert.equal(clockToRatio(50, 10, 10), 0);
    assert.equal(clockToRatio(50, 20, 10), 0);
    assert.equal(ratioToClock(0.5, 10, 10), 10);
    assert.equal(ratioToClock(0.5, 20, 10), 20);
    assert.equal(clockToRatio(null, 0, 100), 0);
    assert.equal(ratioToClock(0.5, null, 100), 0);
    assert.deepEqual(timelineTicks(10, 10), [{ clock: 10, label: '0:10', major: true }]);
    assert.deepEqual(timelineTicks(null, 10), []);
});

test('ratioToSvgX / svgXToRatio inset marks and ticks from SVG edges', () => {
    assert.equal(TIMELINE_PAD_X, 16);
    const width = 1000;
    const pad = TIMELINE_PAD_X;
    // ratio 0 / 1 land on the padded inset — never flush to 0 or width.
    assert.equal(ratioToSvgX(0, width, pad), pad);
    assert.equal(ratioToSvgX(1, width, pad), width - pad);
    assert.equal(ratioToSvgX(0.5, width, pad), pad + 0.5 * (width - 2 * pad));
    assert.equal(svgXToRatio(pad, width, pad), 0);
    assert.equal(svgXToRatio(width - pad, width, pad), 1);
    assert.equal(svgXToRatio(pad + 0.5 * (width - 2 * pad), width, pad), 0.5);
    // Clicks in the outer pad clamp to the span endpoints.
    assert.equal(svgXToRatio(0, width, pad), 0);
    assert.equal(svgXToRatio(width, width, pad), 1);
    assert.equal(svgXToRatio(-10, width, pad), 0);
    assert.equal(svgXToRatio(width + 10, width, pad), 1);
    // Round-trip clock ↔ padded x (including span endpoints for unclipped edge marks).
    assert.equal(clockToSvgX(0, 0, 600, width, pad), pad);
    assert.equal(clockToSvgX(600, 0, 600, width, pad), width - pad);
    assert.ok(Math.abs(svgXToClock(clockToSvgX(300, 0, 600, width, pad), 0, 600, width, pad) - 300) < 1e-9);
    assert.ok(Math.abs(svgXToClock(clockToSvgX(0, 0, 600, width, pad), 0, 600, width, pad) - 0) < 1e-9);
    assert.ok(Math.abs(svgXToClock(clockToSvgX(600, 0, 600, width, pad), 0, 600, width, pad) - 600) < 1e-9);
    // Partial recording endpoints.
    assert.equal(clockToSvgX(528, 528, 695, width, pad), pad);
    assert.equal(clockToSvgX(695, 528, 695, width, pad), width - pad);
});

test('timelineTrack / timelineMarkShape / activeTimelineMark', () => {
    assert.equal(timelineTrack({ kind: 'kill' }), 'kills');
    assert.equal(timelineTrack({ kind: 'objective' }), 'objectives');
    assert.equal(timelineTrack(null), null);

    assert.equal(timelineMarkShape({ kind: 'kill' }), 'circle');
    assert.equal(timelineMarkShape({ kind: 'objective', subtype: 'urn_pickup', objectiveLabel: 'Soul Urn' }), 'diamond');
    assert.equal(timelineMarkShape({ kind: 'objective', objectiveLabel: 'Mid Boss', subtype: 'MidBossSpawned' }), 'diamond');
    assert.equal(timelineMarkShape({ kind: 'objective', objectiveLabel: 'Shrine' }), 'square');
    assert.equal(timelineMarkShape({ kind: 'objective', objectiveLabel: 'Guardian' }), 'square');
    assert.equal(timelineMarkShape({ kind: 'objective', objectiveLabel: 'Objective' }), 'square');

    const events = [
        {
            id: 'obj-945', clock: 585.265625, tick: 2, kind: 'objective', title: 'Objective',
            summary: 'Objective destroyed', playerIds: [], team: 2, subtype: 'BossKilled',
        },
        {
            id: 'kill-1', clock: 600, tick: 3, kind: 'kill', title: 'Kill',
            summary: 'A killed B', playerIds: [1, 3], team: 2, subtype: 'kill',
        },
    ];
    // Fractional pin via focusClock preserves exact mark (Part 1 seek behavior).
    assert.equal(activeTimelineMark(events, 585, { focusClock: 585.265625 })?.id, 'obj-945');
    assert.equal(activeTimelineMark(events, 585)?.id, 'obj-945');
    assert.equal(activeTimelineMark(events, 600)?.id, 'kill-1');
    assert.equal(timelineTrack(events[0]), 'objectives');
    assert.equal(timelineTrack(events[1]), 'kills');
});

test('activeTimelineMark: pinnedId keeps same-clock objective over kill', () => {
    const sameClock = [
        {
            id: 'obj-guardian-528', clock: 528, tick: 1, kind: 'objective', title: 'Guardian',
            summary: 'Guardian destroyed', playerIds: [], team: 1, subtype: 'BossKilled',
            objectiveLabel: 'Guardian',
        },
        {
            id: 'kill-528', clock: 528, tick: 2, kind: 'kill', title: 'Kill',
            summary: 'A killed B', playerIds: [1, 3], team: 2, subtype: 'kill',
        },
        {
            id: 'kill-600', clock: 600, tick: 3, kind: 'kill', title: 'Kill',
            summary: 'C killed D', playerIds: [2, 4], team: 1, subtype: 'kill',
        },
    ];
    // Without pin, same-clock + focusClock uses activeTimelineEvent (last at-or-before).
    assert.equal(
        activeTimelineMark(sameClock, 528, { focusClock: 528 })?.id,
        'kill-528',
    );
    // pinnedId wins even when a same-clock kill would otherwise be selected.
    assert.equal(
        activeTimelineMark(sameClock, 528, { focusClock: 528, pinnedId: 'obj-guardian-528' })?.id,
        'obj-guardian-528',
    );
    // pinnedId alone (no focusClock) still selects the exact mark.
    assert.equal(
        activeTimelineMark(sameClock, 528, { pinnedId: 'obj-guardian-528' })?.id,
        'obj-guardian-528',
    );
    // Filtered-out pinnedId falls through to clock selection.
    const killsOnly = sameClock.filter((e) => e.kind === 'kill');
    assert.equal(
        activeTimelineMark(killsOnly, 528, { focusClock: 528, pinnedId: 'obj-guardian-528' })?.id,
        'kill-528',
    );
    // null / empty pinnedId is a no-op.
    assert.equal(activeTimelineMark(sameClock, 528, { focusClock: 528, pinnedId: null })?.id, 'kill-528');
    assert.equal(activeTimelineMark(sameClock, 528, { focusClock: 528, pinnedId: '' })?.id, 'kill-528');
});

test('timelineDetailStableKey: Preview/Active share a key; different events differ', () => {
    const kill = {
        id: 'kill-528', clock: 528, tick: 2, kind: 'kill', title: 'Kill',
        summary: 'A killed B', playerIds: [1, 3], team: 2, subtype: 'kill',
    };
    const sameKillLaterMode = { ...kill };
    const other = {
        id: 'obj-guardian-528', clock: 528, tick: 1, kind: 'objective', title: 'Guardian',
        summary: 'Guardian destroyed', playerIds: [], team: 1, subtype: 'BossKilled',
        objectiveLabel: 'Guardian',
    };
    assert.equal(timelineDetailStableKey(kill), 'kill-528|528');
    // Mode is not part of the key — flipping Preview → Active must not rebuild persons.
    assert.equal(timelineDetailStableKey(kill), timelineDetailStableKey(sameKillLaterMode));
    assert.notEqual(timelineDetailStableKey(kill), timelineDetailStableKey(other));
    assert.equal(timelineDetailStableKey(null), null);
    assert.equal(timelineDetailStableKey({ id: '', clock: 1 }), null);
});
