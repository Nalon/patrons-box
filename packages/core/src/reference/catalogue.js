import { InterceptorStage } from 'deadem';
import { TICK_RATE } from '../config.js';
import { stringify } from '../storage/standard-store.js';
import { gameEventPayload } from '../extract/game-event.js';

export const isComms = (name) => /chat|ping|mapline|quickresponse|team_?(?:msg|message)|player_say|voice/i.test(name);
const privateField = /steam|account|address|hostname|password|token|session|playername|displayname|xuid|guid|platformid|(?:^|\.)userid$/i;
const systemMessage = /^(net_|svc_|GE_Source1LegacyGameEvent)/;
const NO_PAYLOAD = new Set(['svc_PacketEntities', 'svc_UserCmds', 'svc_CreateStringTable', 'svc_UpdateStringTable']);
const sorted = (map) => Object.fromEntries([...map].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));

// Game-data strings the standard set produces itself (record kinds, item and unit names). Player-supplied text,
// such as names, stays redacted.
export const gameStrings = new Set(['type', 'name', 'className', 'itemType', 'slot', 'changeName', 'ability', 'abilityName', 'attackerUnit', 'victimUnit', 'input', 'state']);
const plainText = /^[\w .,'’:!?()&+-]{1,80}$/;

export function example(value, name = '', safe = null) {
    if (typeof value === 'string' && safe?.has(name) && plainText.test(value)) return value;
    if (privateField.test(name) || typeof value === 'string' || typeof value === 'bigint') return '[redacted]';
    if (value instanceof Uint8Array) return '[binary]';
    if (Array.isArray(value)) return value.slice(0, 3).map((item) => example(item, name, safe));
    if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).slice(0, 35).map(([key, member]) => [key, example(member, key, safe)]));
    }
    return value;
}

export function valueType(value) {
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'array';
    if (value instanceof Uint8Array) return 'bytes';
    return typeof value === 'bigint' ? 'decimal string' : typeof value;
}

export class Measurements {
    constructor({ examples = true, safe = null } = {}) {
        this.entries = new Map();
        this.examples = examples;
        this.safe = safe;
    }

    add(name, payload) {
        let entry = this.entries.get(name);
        if (!entry) {
            entry = { records: 0, bytes: 0, fields: new Map() };
            this.entries.set(name, entry);
        }
        entry.records++;
        let bytes = 3; // object braces and newline
        for (const [key, value] of Object.entries(payload)) {
            if (value === undefined) continue;
            let field = entry.fields.get(key);
            if (!field) {
                field = { seen: 0, bytes: 0, types: new Set(), keyBytes: Buffer.byteLength(stringify(key)) + 1 };
                entry.fields.set(key, field);
            }
            const size = field.keyBytes + Buffer.byteLength(stringify(value) ?? 'null') + Number(bytes > 3);
            field.seen++;
            field.bytes += size;
            field.types.add(valueType(value));
            if (this.examples && !Object.hasOwn(field, 'example') && value !== null) field.example = example(value, key, this.safe);
            bytes += size;
        }
        entry.bytes += bytes;
    }

    result(duration) {
        return sorted(new Map([...this.entries].map(([name, entry]) => [name, {
            records: entry.records, bytes: entry.bytes, perSecond: duration > 0 ? +(entry.records / duration).toFixed(3) : null,
            fields: sorted(new Map([...entry.fields].map(([key, { seen, bytes, types, example }]) => [key, { seen, bytes, types: [...types].sort(), example }]))),
        }])));
    }
}

const groupFor = (name) => {
    if (name === 'CCitadelPlayerPawn') return 'hero_motion';
    if (/Trooper(?!Neutral)/.test(name)) return 'troopers';
    if (/Neutral|Creep/.test(name)) return 'creeps';
    if (/Effect|Particle|Ragdoll|Sound/.test(name)) return 'effects';
    return null;
};

export function catalogueMatch(engine) {
    const entities = new Measurements();
    const messages = new Measurements();
    const gameEvents = new Measurements();
    const groups = new Measurements({ examples: false });
    const descriptors = new Map();
    const comms = new Set();
    let first;
    let last;

    engine.parser.registerPostInterceptor(InterceptorStage.ENTITY_PACKET, (_packet, _message, events) => {
        for (const event of events) {
            const name = event.entity.class.name;
            const changes = event.getChanges();
            entities.add(name, changes);
            const group = groupFor(name);
            if (group) groups.add(group, changes);
        }
    });

    engine.parser.registerPostInterceptor(InterceptorStage.MESSAGE_PACKET, (_packet, message) => {
        const name = message.type?.code;
        const data = message.data;
        if (name === 'net_Tick') {
            first ??= data.tick;
            last = data.tick;
        }
        if (name === 'GE_Source1LegacyGameEventList') {
            for (const descriptor of data.descriptors) descriptors.set(descriptor.eventid, descriptor);
        }
        if (name === 'GE_Source1LegacyGameEvent') {
            const descriptor = descriptors.get(data.eventid);
            if (descriptor && isComms(descriptor.name)) comms.add(descriptor.name);
            else if (descriptor) gameEvents.add(descriptor.name, gameEventPayload(descriptor, data));
        }
        if (!name) return;
        if (isComms(name)) { comms.add(name); return; }
        // Record controls and rates without materializing raw transport blobs in the reference.
        const payload = NO_PAYLOAD.has(name) ? {} : systemMessage.test(name)
            ? Object.fromEntries(Object.entries(data).filter(([, value]) => typeof value === 'number' || typeof value === 'boolean')) : data;
        messages.add(name, payload);
        if (/CameraController|ClientCameraAngles|ViewAngles/.test(name)) groups.add('observer', data);
        if (/Particle|Sound|Effect|FireBullets/.test(name) && !systemMessage.test(name)) groups.add('effects', data);
    });

    engine.parser.registerPostInterceptor(InterceptorStage.USER_COMMAND, (_packet, _message, events) => {
        for (const event of events ?? []) groups.add('player_inputs', event.getChanges());
    });

    return () => {
        const duration = first != null && last >= first ? (last - first) / TICK_RATE : 0;
        return { duration, entities: entities.result(duration), messages: messages.result(duration), gameEvents: gameEvents.result(duration), groups: groups.result(duration), comms: [...comms].sort() };
    };
}
