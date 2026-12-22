import { createHash } from 'node:crypto';
import { EntityOperation, InterceptorStage } from 'deadem';
import { TICK_RATE } from '../config.js';
import { field } from '../engine/engine.js';
import { isComms } from '../reference/catalogue.js';
import { gameEventPayload } from './game-event.js';
import { worldPosition } from './positions.js';

const hero = 'CCitadelPlayerPawn';
const angles = 'm_angEyeAngles';
const prefix = 'k_EUserMsg_';
const positionFields = ['X', 'Y', 'Z'].map((axis) => ['cell', 'vec'].map((part) => `CBodyComponent.m_${part}${axis}`));
const privateField = /steam|account|address|hostname|password|token|session|playername|displayname|xuid|guid|platformid/i;
const transport = /^(net_|svc_|GE_Source1LegacyGameEvent)|voice/i;

export const requestGroups = {
    player_inputs: 'Decoded player command state, with the player slot, command sequence and any missing commands.',
    hero_motion: 'Hero world positions and angles at up to 64 samples per second.',
    effects: 'Changes to visual and audio effect entities, plus decoded effect messages.',
    troopers: 'Lane trooper entity changes.',
    creeps: 'Neutral trooper and creep entity changes.',
    observer: 'Observer entities and decoded camera messages.',
};

export function requestSpec(request) {
    let selector;
    if (request.entity) {
        const fields = [...new Set(request.fields)].sort();
        const where = Object.fromEntries(Object.entries(request.where ?? {}).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
        if ([...fields, ...Object.keys(where)].some((name) => privateField.test(name) || isComms(name))) throw new Error('Restricted entity field');
        selector = { entity: request.entity, fields, rate: request.rate ?? 'change', where };
    } else if (request.message) {
        if (transport.test(request.message)) throw new Error('Transport and voice messages cannot be requested');
        selector = { message: request.message.replace(/^k_EUserMsg_/, '') };
    } else {
        selector = { group: request.group };
    }
    // Selectors that decode positions hash with geometry 2: the calibrated conversion replaced cell * 128 - 16384.
    const positional = selector.group === 'hero_motion' || [...(selector.fields ?? []), ...Object.keys(selector.where ?? {})].includes('position');
    const hash = createHash('sha256').update(JSON.stringify({ version: 1, ...selector, ...(positional ? { geometry: 2 } : {}) })).digest('hex');
    return { ...selector, hash, as: request.as, comms: !!selector.message && isComms(selector.message) };
}

export function requestPlan(modules, input) {
    const plan = new Map();
    for (const module of modules) {
        if (!module.manifest.data.inputs.includes(input)) continue;
        for (const request of module.requests?.values() ?? []) {
            if (request.inputs.includes(input) && (!request.comms || module.commsApproved)) plan.set(request.hash, request);
        }
    }
    return plan;
}

function clean(value, comms = false, name = '') {
    if (privateField.test(name) || (!comms && isComms(name))) return undefined;
    if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint' || value === null) return value;
    if (typeof value === 'string' && (comms && /^(?:text|message|chattext|param[1-4])$/i.test(name) ||
        /button/i.test(name) && /^\d+$/.test(value) ||
        /^(?:abilityName|effectName|soundName)$/i.test(name) && /^[\w./-]+$/.test(value))) return value;
    if (Array.isArray(value)) return value.map((member) => clean(member, comms, name));
    if (value instanceof Float32Array || value instanceof Float64Array) return Array.from(value);
    if (value && typeof value === 'object' && !ArrayBuffer.isView(value)) {
        return Object.fromEntries(Object.entries(value).flatMap(([key, member]) => {
            const data = clean(member, comms, key);
            return data === undefined ? [] : [[key, data]];
        }));
    }
}

const entityGroups = [
    ['troopers', /Trooper(?!Neutral)/], ['creeps', /Neutral|Creep/],
    ['effects', /Effect|Particle|Ragdoll|Sound/], ['observer', /Observer|Camera/],
];
const messageGroups = [
    ['observer', /CameraController|ClientCameraAngles|ViewAngles|^citadeltv_chase_hero$/i],
    ['effects', /Particle|Sound|Effect|FireBullets/],
];

const get = (entity, name) => name === 'position' ? worldPosition(entity) : field(entity, name);
const matches = (entity, where) => Object.entries(where).every(([name, value]) => get(entity, name) === value);
const select = (fields, read) => Object.fromEntries(fields.flatMap((name) => {
    const value = clean(read(name), false, name);
    return value === undefined ? [] : [[name, value]];
}));

function add(map, key, value) {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(value);
}

export class RequestedExtractor {
    constructor(engine, plan, write) {
        this.engine = engine;
        this.write = write;
        this.interceptEntities = (_packet, _message, events) => {
            for (const event of events) this.onEntity(event);
        };
        this.interceptCommands = (_packet, _message, events) => {
            const spec = this.groups.get('player_inputs');
            for (const event of events ?? []) {
                const command = event.userCommand;
                this.record(spec, 'player_input', { player: command.slot + 1, command: command.number, gap: event.gap, data: clean(command.state) });
            }
        };
        engine.parser.registerPostInterceptor(InterceptorStage.DEMO_PACKET, () => this.sample());
        engine.parser.registerPostInterceptor(InterceptorStage.MESSAGE_PACKET, (_packet, message) => this.onMessage(message));
        this.update(plan);
    }

    update(plan) {
        const prior = this.plan ?? new Map();
        this.plan = new Map();
        this.changes = new Map();
        this.samples = [];
        this.groups = new Map();
        this.messages = new Map();
        this.descriptors ??= new Map();
        for (const [hash, definition] of plan) {
            const spec = prior.get(hash) ?? { ...definition, seen: new Set() };
            this.plan.set(hash, spec);
            if (spec.entity && spec.rate === 'change') {
                spec.paths ??= [...new Set([...spec.fields.flatMap((name) => name === 'position' ? positionFields.flat() : name), ...Object.keys(spec.where)])];
                add(this.changes, spec.entity, spec);
            } else if (spec.entity) this.samples.push(spec);
            else if (spec.message) this.messages.set(spec.message, spec);
            else this.groups.set(spec.group, spec);
        }
        this.entityGroups = entityGroups.filter(([name]) => this.groups.has(name));
        this.messageGroups = messageGroups.filter(([name]) => this.groups.has(name));
        const motion = this.groups.get('hero_motion');
        if (motion) {
            motion.sample ??= { hash: motion.hash, entity: hero, fields: ['position', angles], rate: '64/s', where: {} };
            this.samples.push(motion.sample);
        }
        this.setInterceptor('entities', InterceptorStage.ENTITY_PACKET, this.interceptEntities, !!(this.changes.size || this.entityGroups.length));
        this.setInterceptor('commands', InterceptorStage.USER_COMMAND, this.interceptCommands, this.groups.has('player_inputs'));
    }

    setInterceptor(key, stage, handler, active) {
        this.interceptors ??= new Set();
        if (this.interceptors.has(key) === active) return;
        if (active) {
            this.engine.parser.registerPostInterceptor(stage, handler);
            this.interceptors.add(key);
        } else {
            this.engine.parser.unregisterPostInterceptor(stage, handler);
            this.interceptors.delete(key);
        }
    }

    record(spec, type, value) {
        const { tick } = this.engine;
        this.write(spec.hash, { type, tick, clock: this.engine.clockOf(tick), ...value });
    }

    onEntity(event) {
        const { entity, operation } = event;
        const name = entity.class.name;
        if (isComms(name) || privateField.test(name)) return;
        const gone = operation === EntityOperation.DELETE || operation === EntityOperation.LEAVE;
        for (const spec of this.changes.get(name) ?? []) {
            const known = spec.seen.has(entity.index);
            if (gone || !matches(entity, spec.where)) {
                if (spec.seen.delete(entity.index)) this.record(spec, 'entity_removed', { name, entity: entity.index });
                continue;
            }
            spec.seen.add(entity.index);
            const changed = known ? event.getChanges(spec.paths) : null;
            const has = (key) => changed[spec.paths.indexOf(key)] !== undefined;
            const fields = changed ? spec.fields.filter((key) => key === 'position' ? positionFields.flat().some(has) : has(key)) : spec.fields;
            const data = select(fields, (key) => get(entity, key));
            if (Object.keys(data).length) this.record(spec, 'entity_change', { name, entity: entity.index, data });
        }
        const groups = this.entityGroups.filter(([, pattern]) => pattern.test(name));
        if (!groups.length) return;
        const data = gone ? undefined : clean(event.getChanges());
        for (const [group] of groups) this.record(this.groups.get(group), gone ? 'entity_removed' : 'entity_change', { name, entity: entity.index, data });
    }

    sample() {
        const { tick, firstEntityTick, demo } = this.engine;
        if (firstEntityTick === null) return;
        for (const spec of this.samples) {
            const bucket = Math.floor((tick - firstEntityTick) * parseInt(spec.rate, 10) / TICK_RATE);
            if (spec.bucket === bucket) continue;
            spec.bucket = bucket;
            for (const entity of demo.getEntitiesByClassName(spec.entity)) {
                if (!matches(entity, spec.where)) continue;
                const data = select(spec.fields, (key) => get(entity, key));
                if (Object.keys(data).length) this.record(spec, 'entity_sample', { name: spec.entity, entity: entity.index, data });
            }
        }
    }

    onMessage(message) {
        const code = message.type?.code;
        if (!code) return;
        if (code === 'GE_Source1LegacyGameEventList') {
            for (const descriptor of message.data.descriptors) this.descriptors.set(descriptor.eventid, descriptor);
            return;
        }
        const descriptor = code === 'GE_Source1LegacyGameEvent' ? this.descriptors.get(message.data.eventid) : null;
        const name = descriptor?.name ?? code.replace(new RegExp(`^${prefix}`), '');
        const spec = this.messages.get(name);
        const groups = transport.test(name) || isComms(name) ? [] : this.messageGroups.filter(([, pattern]) => pattern.test(name));
        if (!spec && !groups.length) return;
        const data = clean(descriptor ? gameEventPayload(descriptor, message.data) : message.data, spec?.comms);
        if (spec) this.record(spec, descriptor ? 'game_event' : 'message', { name, data });
        for (const [group] of groups) this.record(this.groups.get(group), descriptor ? 'game_event' : 'message', { name, data });
    }
}
