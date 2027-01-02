export const commonFields = {
    type: 'Record kind within the item.',
    tick: 'Server tick at 64 ticks per second.',
    clock: 'Match time in seconds as the in-game HUD shows it: held during pauses, from the game’s clock anchors (m_nMatchClockUpdateTick, m_flMatchClockAtLastUpdate). Before the first anchor, the time since the game start. Null until either is known.',
};

export const playerStats = {
    m_iGold: 'Unspent souls.', m_iGoldNetWorth: 'Total soul net worth.', m_iAPNetWorth: 'Ability-point net worth.',
    m_iPlayerKills: 'Hero kills.', m_iDeaths: 'Deaths.', m_iPlayerAssists: 'Hero kill assists.', m_iNPCKills: 'NPC kills.',
    m_iLastHits: 'Last hits.', m_iDenies: 'Denies.', m_iKillStreak: 'Current kill streak.', m_iLevel: 'Hero level.',
    m_bAlive: 'Whether the hero is alive.', m_iHealth: 'Current health.', m_iHealthMax: 'Maximum health.',
    m_flHealthRegen: 'Health regeneration rate.',
    m_flRespawnTime: 'Absolute Source 2 GameTime_t (server seconds, same units as m_flGameStartTime and ability cooldown ends). 0 while alive; set to the respawn instant a few ticks after death (observed 2–4 ticks after HeroKilled on dem fixtures). Remaining time at a kill is m_flRespawnTime − killTick/64; see kills.respawnDuration.',
    m_iHeroDamage: 'Cumulative hero damage.', m_iHeroHealing: 'Cumulative healing to allied heroes.',
    m_iSelfHealing: 'Cumulative self healing.', m_iObjectiveDamage: 'Cumulative objective damage.',
    m_bUltimateTrained: 'Whether the ultimate is trained.', m_flUltimateCooldownStart: 'Ultimate cooldown start.',
    m_flUltimateCooldownEnd: 'Ultimate cooldown end.', m_flUltimateStoppedCooldownRemaining: 'Remaining stopped ultimate cooldown.',
    m_bHasRejuvenator: 'Whether the hero has the Rejuvenator buff.', m_bHasRebirth: 'Whether the hero has a rebirth available.',
    m_iCreepGold: 'Creep income counter.', m_iCreepGoldSoloBonus: 'Solo farm income bonus.',
    m_iCreepGoldKill: 'Income from creep kills.', m_iCreepGoldAirOrb: 'Income from airborne soul orbs.',
    m_iCreepGoldGroundOrb: 'Income from ground soul orbs.', m_iCreepGoldDeny: 'Income from denies.',
    m_iCreepGoldNeutral: 'Income from neutral creeps.', m_iFarmBaseline: 'Controller farm baseline.',
};

export const rulesFields = {
    m_unMatchID: 'Match ID from the game rules.', m_eGameState: 'Numeric game phase.', m_bFreezePeriod: 'Whether the freeze period is active.',
    m_bGamePaused: 'Game pause flag.', m_bServerPaused: 'Server pause flag.', m_iPauseTeam: 'Team that paused.',
    m_nTotalPausedTicks: 'Accumulated paused ticks.', m_nPauseStartTick: 'Tick at which the pause began.',
    m_fUnpauseRawTime: 'Unpause time as supplied by the game rules.', m_iWinningTeam: 'Winning team number.',
    m_nMatchClockUpdateTick: 'Tick of the latest match-clock anchor, set when the clock starts or stops.',
    m_flMatchClockAtLastUpdate: 'Match clock (s) at m_nMatchClockUpdateTick. The clock field of every record is derived from these anchors.',
};

export const objectiveFields = {
    m_iHealth: 'Current objective health.', m_iMaxHealth: 'Maximum objective health.', m_lifeState: 'Numeric life state.',
    m_iTeamNum: 'Owning team.', m_iLane: 'Lane number.', m_bDestroyed: 'Whether the objective was destroyed.',
    m_bActive: 'Whether the objective is active.', m_nBossesAlive: 'Objectives still standing for the team.',
    m_nBossesMax: 'Starting objective count.', m_flBaseObjectiveHealth: 'Base objective health.',
};

export const damageFields = {
    serverTick: 'Tick supplied by the hit message.', entindexAttacker: 'Attacker entity index.', entindexVictim: 'Victim entity index.',
    entindexInflictor: 'Inflicting entity index.', attackerClass: 'Raw attacker unit category.', victimClass: 'Raw victim unit category.',
    damage: 'Damage dealt.', preDamage: 'Damage before reductions.', healthLost: 'Health removed.', critDamage: 'Critical damage.',
    damageAbsorbed: 'Damage absorbed by a shield or barrier.', effectiveness: 'Raw effectiveness multiplier.',
    hitgroupId: 'Hit location, with -1 for none.', origin: 'Damage origin in game-world coordinates.', damageDirection: 'Hit direction vector.',
    type: 'Raw Source damage flags.', flags: 'Raw damage flags.', citadelType: 'Raw Deadlock damage category.',
    entindexAbility: 'Ability entity index.', abilityId: 'Raw ability or item ID.', isSecondaryStat: 'Raw secondary-stat indicator.',
    victimHealthNew: 'Hero victim health after the hit.', victimHealthMax: 'Hero victim maximum health.',
    victimShieldNew: 'Victim shield after the hit.', victimShieldMax: 'Victim maximum shield.',
    entindexAttackingObject: 'Entity index of a placed object or summon that caused the hit.',
};

export const modifierFields = {
    entryType: 'Active or removed entry type.', parent: 'Target entity handle.', serialNumber: 'Modifier instance serial.',
    modifierSubclass: 'Raw modifier subclass ID.', stackCount: 'Current stacks.', maxStackCount: 'Stack limit.',
    lastAppliedTime: 'Server time last applied.', duration: 'Duration in seconds, or -1 if indefinite.',
    caster: 'Source entity handle.', ability: 'Source ability handle.', abilitySubclass: 'Raw source ability subclass.',
    auraProviderSerialNumber: 'Aura provider modifier serial.', auraProviderEhandle: 'Aura provider entity handle.',
    inAuraRange: 'Whether the target is within the aura.',
};

export const standardItems = {
    match: {
        meaning: 'Match identity, operator team names, lifecycle, game clock, pauses, phase and result, and the player the recorded spectator camera follows.',
        fields: {
            id: 'Match identity.', input: 'CDN, archived CDN or replay.', teamNames: 'Operator team names by side.', state: 'Session lifecycle.', gameStart: 'Start time in server seconds.', winningTeam: 'Winner from GameOver.', ...rulesFields,
            player: 'observer_target: the player the recorded spectator camera follows, or null when the spectators follow different players of one team.',
            team: 'observer_target: that player’s team. A record appears only while every spectator target is on one team; free camera keeps the last one.',
        },
    },
    players: {
        meaning: 'Roster and controller statistic changes, including a snapshot when a controller joins a playing team.',
        fields: { player: 'Controller index: any integer ≥ 1 (slot from 0 up + 1; no fixed max; usually 1–12).', name: 'In-game display name.', accountId: 'Steam account ID as text: the same player in every match, whatever their name. Null for a bot; absent in matches read before the app saved it (re-extract them).', team: 'Team number.', hero: 'Hero ID.', originalLane: 'Lane group the player started in (m_nOriginalLaneAssignment; 1, 4 or 6). Sorting a team by it, highest first, then by player gives the order of the six portraits in the spectator HUD.', ...playerStats },
    },
    kills: {
        meaning: 'Hero kills and nearby CurrencyChanged awards matched to the victim.',
        fields: {
            victim: 'Victim controller.', killer: 'Killer controller.', assisters: 'Assisting controllers.', victimTeam: 'Victim team.',
            souls: 'The kill’s value as the in-game kill feed shows it (HeroKilled killfeed_gold). Not the sum of the payouts; falls back to that sum when a stream has no kill-feed value.',
            soulsKill: 'Final-blow award.', soulsAssist: 'Assist award.', soulsTeam: 'Team share.', netWorth: 'Net worth by controller before the kill.',
            killerAbilityId: 'Raw ability or item ID from HeroKilled.killerAbilityId. Null when absent, 0, or the kill has no hero killer.',
            killerAbility: 'English name of killerAbilityId from the item name table (same lookup as damage.ability). Null when the id is absent or unresolved.',
            firstBlood: 'Whether HeroKilled.firstBlood was set. False when absent.',
            victimStreak: 'Victim m_iKillStreak just before death (change tick < kill tick). Defaults to 0. The controller often already shows 0 by HeroKilled.',
            respawnDuration: 'Seconds until respawn at the kill tick: players.m_flRespawnTime − killTick/64, rounded to one decimal. Null when m_flRespawnTime is not populated within a few ticks after HeroKilled.',
        },
    },
    soul_bags: {
        meaning: 'Bag drops, pickups and disappearances inferred by the existing soul-bag detector.',
        fields: { bag: 'Bag instance key (pooled entity and sequence).', amount: 'Souls in the bag.', dropper: 'Dropping controller.', picker: 'Picking controller.', outcome: 'Stolen, recovered or unknown.', confirmed: 'Pickup matched a currency event.', preexisting: 'Bag appeared before tracking.', pickerNetWorth: 'Picker net worth before pickup.', dropperNetWorth: 'Dropper net worth before the drop.', signal: 'How the pickup was identified: message (the game’s SoulBagPickup names the picker and the bag’s owner) or souls (inferred from soul changes, for streams without the message).', matchedPicker: 'The picker inferred from soul changes, only when it disagrees with the message.' },
    },
    currency: {
        meaning: 'Every CurrencyChanged record, including non-soul currencies and unidentified numeric sources.',
        fields: { player: 'Controller index, or null for an unidentified player.', currencyType: 'Raw currency type. Souls use type 0.', source: 'Raw income, spending or loss source.', amount: 'Signed change.', newValue: 'New balance.', victim: 'Raw victim handle.', victimPos: 'Victim position supplied by the message.' },
    },
    damage: {
        meaning: 'Every Damage message with entity attribution and the decoded hit fields.',
        fields: { attacker: 'Attacker controller when known.', victim: 'Victim controller when known.', attackerUnit: 'Attacker entity class when known.', victimUnit: 'Victim entity class when known.', ...damageFields, damageType: 'Raw Source damage-type bits.', ability: 'English name of the ability, item or weapon in abilityId, from the item name table. Absent when the hit has no ability ID.' },
    },
    items: {
        meaning: 'Item purchases and sales, items added and removed, and the cooldowns and charges of every hero ability and active item, with English names from the item name table.',
        fields: {
            player: 'Player number: any integer ≥ 1 (slot from 0 up + 1; no fixed max; usually 1–12). For purchases without a player slot, taken from the same tick’s AbilitiesChanged.', item: 'Item or ability ID (the game’s hash of its internal name).', name: 'English name, or the internal name when the table has no English name. Null for an unknown ID.',
            className: 'Internal name, e.g. upgrade_clip_size.', itemType: 'upgrade (shop item), ability (hero or shared ability) or weapon.',
            slot: 'Shop category of an item: weapon, vitality or spirit.', tier: 'Shop tier of an item, 1–4.', cost: 'Listed soul cost of an item.',
            quickbuy: 'Bought or sold from the quick-buy queue.',
            change: 'Raw AbilitiesChanged code.', changeName: 'added for code 0 (every purchase); removed for code 2 (every sale, and every component used up by a purchase in the same tick); null otherwise.',
            entity: 'Entity index of the ability or item. Stable while the hero owns it.',
            cooldownStart: 'Match clock (seconds) when the current cooldown began. Null when none.', cooldownEnd: 'Match clock when the ability or item is ready again. Null when none.',
            stoppedRemaining: 'Seconds of cooldown left while the cooldown is paused.', charges: 'Remaining charges.',
            chargeStart: 'Match clock when the next charge began recharging. Null when none.', chargeEnd: 'Match clock when the next charge is ready. Null when none.',
            upgradeInfo: 'Raw packed upgrade state.', upgrades: 'Ability upgrade tiers bought with ability points, 0–3, from upgradeInfo bits 16–19 (observed values 0, 1, 3, 7, 15: unlocked, then tiers 1–3).',
        },
    },
    abilities_used: {
        meaning: 'ImportantAbilityUsed, AbilityNotify and AbilityInterrupted messages.',
        fields: { name: 'Message name.', ability: 'English name of the ability from the item name table, when the message identifies one.', data: 'Ability identity and raw participant, interrupt or status fields supplied by the message.' },
    },
    objectives: {
        meaning: 'Objective health and status changes, boss damage and kills, Mid Boss, Rejuvenator messages, and Soul Urn lifecycle (urn_spawn / urn_pickup / urn_drop / urn_steal / urn_deliver / urn_expire).',
        fields: {
            name: 'Message or entity class name (objective / objective_state records).',
            entity: 'Objective entity index.',
            data: 'Objective message fields.',
            ...objectiveFields,
            carrier: 'Urn lifecycle: resolved player controller (any integer ≥ 1; no fixed max) holding the Urn, or null when it is on the ground / unassigned.',
            carrierTeam: 'Urn lifecycle: carrier team 2 or 3, or null.',
            urnPos: 'Urn lifecycle: rounded game-world { x, y, z } from CBodyComponent cell/offset (cell * 512 - 32768 + offset), or null.',
            dropOffPos: 'Urn lifecycle: rounded { x, y, z } of an active CCitadelIdolReturnTrigger (!m_bDisabled). Prefers a trigger whose m_iTeamNum matches carrierTeam when that is 2 or 3; otherwise the sole active trigger; null when none.',
            currencyValue: 'Urn lifecycle: m_nCurrencyValue on CCitadelItemPickupIdol, or null.',
            carrierDied: 'urn_drop only: true when the carrier died on/around the drop tick (HeroKilled or m_bAlive → false within a few ticks); otherwise false.',
            previousCarrier: 'urn_drop / urn_steal / urn_pickup: prior carrier controller when known (the dropper on drop; the previous team’s carrier on steal), else null.',
            previousTeam: 'urn_drop / urn_steal / urn_pickup: prior carrier team (2 or 3) when known. Steal = opposing team picks up after the other team had carried.',
        },
    },
    positions: {
        meaning: 'All heroes’ map positions four times a second. Frames where no hero moved (pauses) are skipped.',
        fields: {
            heroes: 'One entry per hero, sorted by player: player (any integer ≥ 1; slot from 0 up + 1, no fixed max); x, y, z in game-world units (calibrated against the server’s own Damage positions); mapX and mapY from 0 to 1 across the minimap bounds (m_vMinimapMins/Maxs), with 0, 0 at the top left and Hidden King’s base at the bottom; alive (the pawn’s life state: lags players m_bAlive by a moment at deaths and respawns and is not updated at game end, so prefer m_bAlive). Every frame lists every hero with a player number.',
        },
    },
    modifiers: {
        meaning: 'ActiveModifiers changes for hero pawns, with explicit removals and preserved raw IDs.',
        fields: { player: 'Target controller when the roster can resolve it.', ...modifierFields },
    },
    game_events: {
        meaning: 'Other decoded gameplay messages and events. Team communications and the raw observer camera entities and messages are request-only.',
        fields: { name: 'Message or game-event name.', data: 'Decoded gameplay fields.' },
    },
};
