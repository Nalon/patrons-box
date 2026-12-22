import { EventEmitter } from 'node:events';
import { DemoPacketType, EntityOperation, InterceptorStage, StringTableEvent } from 'deadem';
import { CLASSES, PLAYER_TEAMS } from '../config.js';
import { field } from '../engine/engine.js';
import { gameEventPayload } from './game-event.js';
import { abilityNameId, ItemTracker, itemName } from './items.js';
import { PositionSampler } from './positions.js';
import { UrnDetector } from './urn.js';
import { damageFields, modifierFields, objectiveFields, playerStats, rulesFields } from './standard-schema.js';

const compatibilityItems = new Map([
    ['match', 'match'], ['observer_target', 'match'], ['player', 'players'], ['kill', 'kills'],
    ['bag_drop', 'soul_bags'], ['bag_claim', 'soul_bags'], ['bag_expire', 'soul_bags'],
]);
const abilityMessages = new Set(['ImportantAbilityUsed', 'AbilityNotify', 'AbilityInterrupted']);
const objectiveMessages = new Set(['BossKilled', 'BossDamaged', 'ObjectiveMask', 'MidBossSpawned', 'RejuvStatus', 'ReturnIdol']);
const gameplayMessages = new Set([
    'KillStreak', 'PlayerRespawned', 'FlexSlotUnlocked', 'HudGameAnnouncement', 'BannedHeroes', 'StaminaConsumed',
    'MeleeHit', 'BulletHit', 'TeamRewards', 'GoldHistory', 'RecentDamageSummary', 'DeathReplayData',
    'AbilityLateFailure', 'StreetBrawlScoring', 'SoulBagPickup',
]);
const gameplayEvents = new Set([
    'player_death', 'player_healed', 'match_clock', 'game_state_changed', 'hero_draft_order_changed',
    'midboss_respawn_pending', 'midboss_respawned', 'player_spawn', 'round_start', 'round_end', 'game_start', 'game_end',
]);
const objectiveClasses = new Set([
    'CNPC_TrooperBoss', 'CNPC_Boss_Tier2', 'CNPC_Boss_Tier3', 'CNPC_Boss_Tier3Core', 'CNPC_BarrackBoss',
    'CNPC_BaseDefenseSentry', 'CNPC_ShieldedSentry', 'CNPC_MidBoss', 'CCitadel_Destroyable_Building', 'CCitadelTeam',
]);
const abilityClass = /Ability|Upgrade|Weapon/;
const notAbility = /Pickup|Trigger|Shop|Proxy/;
const statNames = Object.keys(playerStats);
const ruleNames = Object.keys(rulesFields);
const objectiveNames = Object.keys(objectiveFields);
const damageNames = Object.keys(damageFields).filter((name) => name !== 'type');
const modifierNames = Object.keys(modifierFields);

function pick(object, names) {
    return Object.fromEntries(names.filter((name) => Object.hasOwn(object, name)).map((name) => [name, object[name]]));
}

function safeGameplay(value) {
    if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint' || value == null) return value;
    if (Array.isArray(value)) return value.map(safeGameplay);
    if (typeof value === 'object' && !(value instanceof Uint8Array)) {
        return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, safeGameplay(inner)]).filter(([, inner]) => inner !== undefined));
    }
    return undefined;
}

export class StandardExtractor extends EventEmitter {
    /**
     * @param {import('../engine/engine.js').Engine} engine
     * @param {(item: string, event: object) => void} write
     * @param {{ items?: Iterable<string>|null }} [options]
     *        When `items` is set, only those standard streams are written.
     *        Omit (or pass null) to write every stream (backwards compatible).
     */
    constructor(engine, write, options = {}) {
        super();
        this.engine = engine;
        this.write = write;
        this.allowed = options.items == null ? null : new Set(options.items);
        this.events = new Map();
        this.controllers = new Set();
        this.heroModifiers = new Map();
        this.gameBuild = null;
        this.items = new ItemTracker(engine, (item, type, fields, tick) => this.record(item, type, fields, tick));
        this.positions = new PositionSampler(engine, (item, type, fields) => this.record(item, type, fields));
        this.urn = new UrnDetector((type, fields, tick) => this.record('objectives', type, fields, tick));
        this.abilityClasses = new Map();

        engine.on('event', (event) => {
            const item = compatibilityItems.get(event.type);
            if (!item || !this.accepts(item)) return;
            this.write(item, event);
            this.emit('event', event);
        });
        engine.parser.registerPostInterceptor(InterceptorStage.MESSAGE_PACKET, (_packet, message) => this.onMessage(message));
        engine.parser.registerPostInterceptor(InterceptorStage.DEMO_PACKET, (packet) => {
            if (packet.type === DemoPacketType.DEM_FILE_HEADER && packet.data.buildNum > 0) this.gameBuild = packet.data.buildNum;
            this.items.flush();
            this.positions.sample();
            this.urn.onPacket(this.engine.ctx);
        });
        engine.parser.registerPostInterceptor(InterceptorStage.ENTITY_PACKET, (_packet, _message, events) => {
            for (const event of events) this.onEntity(event);
        });
        engine.demo.stringTableContainer.subscribe(StringTableEvent.TABLE_CHANGED, (_container, table, entries) => {
            if (table.type.name !== 'ActiveModifiers') return;
            for (const entry of entries ?? table.getEntries()) this.onModifier(entry);
        });
    }

    accepts(item) {
        return !this.allowed || this.allowed.has(item);
    }

    record(item, type, fields, tick = this.engine.tick) {
        if (!this.accepts(item)) return;
        this.write(item, { type, tick, clock: this.engine.clockOf(tick), ...fields });
    }

    onMessage(message) {
        const { data, type } = message;
        const code = type?.code;
        if (code === 'GE_Source1LegacyGameEventList') {
            for (const descriptor of data.descriptors) this.events.set(descriptor.eventid, descriptor);
        }
        if (code === 'GE_Source1LegacyGameEvent') {
            const descriptor = this.events.get(data.eventid);
            if (gameplayEvents.has(descriptor?.name)) {
                const values = gameEventPayload(descriptor, data);
                this.record('game_events', 'game_event', { name: descriptor.name, data: safeGameplay(values) });
            }
        }
        if (!code?.startsWith('k_EUserMsg_')) return;
        const name = code.slice('k_EUserMsg_'.length);
        // Urn lifecycle watches HeroKilled / ReturnIdol before the objective message write.
        if (name === 'HeroKilled') this.urn.onMessage(message, this.engine.ctx);
        switch (name) {
            case 'CurrencyChanged':
                this.record('currency', 'currency', {
                    player: data.userid >= 0 && data.userid < 12 ? data.userid + 1 : null,
                    currencyType: data.currencyType, source: data.currencySource, amount: data.delta, newValue: data.newValue,
                    victim: data.entindexVictim, victimPos: data.victimPos,
                });
                return;
            case 'Damage': {
                const attacker = Number.isInteger(data.entindexAttacker) ? this.engine.demo.getEntity(data.entindexAttacker) : null;
                const victim = Number.isInteger(data.entindexVictim) ? this.engine.demo.getEntity(data.entindexVictim) : null;
                this.record('damage', 'damage', {
                    ...pick(data, damageNames), damageType: data.type,
                    attacker: this.engine.ctx.controllerOfPawn(data.entindexAttacker), victim: this.engine.ctx.controllerOfPawn(data.entindexVictim),
                    attackerUnit: attacker?.class.name, victimUnit: victim?.class.name,
                    ...(data.abilityId ? { ability: itemName(data.abilityId) } : {}),
                }, data.serverTick ?? this.engine.tick);
                return;
            }
            case 'ItemPurchaseNotification':
            case 'AbilitiesChanged':
                this.items.onMessage(name, data);
                return;
            case 'GameOver':
                this.record('match', 'game_over', { winningTeam: data.winningTeam });
                return;
        }
        if (abilityMessages.has(name)) {
            const abilityName = typeof data.abilityName === 'string' && /^[a-zA-Z0-9_]+$/.test(data.abilityName) ? data.abilityName : undefined;
            const id = data.abilityId ?? data.abilityIdInterrupted ?? abilityNameId(abilityName);
            this.record('abilities_used', 'ability', { name, ability: itemName(id), data: { ...safeGameplay(data), abilityName } });
        } else if (objectiveMessages.has(name)) {
            this.record('objectives', 'objective', { name, data: safeGameplay(data) });
        } else if (gameplayMessages.has(name)) {
            this.record('game_events', 'user_message', { name, data: safeGameplay(data) });
        }
    }

    onEntity(event) {
        const { entity, operation } = event;
        const name = entity.class.name;
        if (name === CLASSES.controller) {
            if (operation === EntityOperation.DELETE || operation === EntityOperation.LEAVE) this.controllers.delete(entity.index);
            else if (PLAYER_TEAMS.includes(field(entity, 'm_iTeamNum'))) {
                const first = !this.controllers.has(entity.index);
                this.controllers.add(entity.index);
                this.entityChange(event, 'players', 'player_stats', { player: entity.index }, statNames, '', first);
            }
        } else if (name === CLASSES.gameRules) {
            this.entityChange(event, 'match', 'match_rules', {}, ruleNames, 'm_pGameRules.');
        } else if (objectiveClasses.has(name)) {
            this.entityChange(event, 'objectives', 'objective_state', { name, entity: entity.index }, objectiveNames);
        } else if (this.isAbility(name)) {
            this.items.onEntity(event);
        }
    }

    isAbility(name) {
        let ability = this.abilityClasses.get(name);
        if (ability === undefined) this.abilityClasses.set(name, ability = abilityClass.test(name) && !notAbility.test(name));
        return ability;
    }

    entityChange(event, item, type, identifiers, names, prefix = '', snapshot = false) {
        const paths = prefix ? names.map((name) => `${prefix}${name}`) : names;
        const values = snapshot ? paths.map((name) => field(event.entity, name)) : event.getChanges(paths);
        const changes = {};
        for (let i = 0; i < names.length; i++) if (values[i] !== undefined) changes[names[i]] = values[i];
        if (Object.keys(changes).length) this.record(item, type, { ...identifiers, ...changes });
    }

    onModifier(entry) {
        const value = entry.value;
        if (!value || value.serialNumber == null) return;
        const [target, player] = this.heroModifiers.get(entry.id) ?? [];
        if (value.entryType === 2) {
            if (target !== value.serialNumber) return;
            this.heroModifiers.delete(entry.id);
            this.record('modifiers', 'modifier_removed', { ...pick(value, modifierNames), player });
            return;
        }
        const pawn = Number.isInteger(value.parent) ? this.engine.demo.getEntityByHandle(value.parent) : null;
        if (pawn?.class.name !== 'CCitadelPlayerPawn') return;
        const controller = this.engine.ctx.controllerOfPawn(pawn.index);
        this.heroModifiers.set(entry.id, [value.serialNumber, controller]);
        this.record('modifiers', target === value.serialNumber ? 'modifier_updated' : 'modifier_added', { ...pick(value, modifierNames), player: controller });
    }
}
