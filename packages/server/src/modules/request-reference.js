import { readFileSync } from 'node:fs';
import { zstdDecompressSync } from 'node:zlib';
import { requestSpec } from '@patrons-box/core';
import observations from './observed_extract_sizes.json' with { type: 'json' };

export const referenceFile = new URL('../../../../docs/data-reference.json.zst', import.meta.url);
let reference;
export const readReference = () => reference ??= JSON.parse(zstdDecompressSync(readFileSync(referenceFile)));

const costs = { player_inputs: 'usercmds', hero_motion: 'ent_hero_pawns', effects: 'msg_effects_sound_camera', troopers: 'ent_lane_troopers', creeps: 'ent_other_npcs', observer: 'msg_effects_sound_camera' };
const sources = ['replay', 'cdn'];
const position = ['X', 'Y', 'Z'].flatMap((axis) => [`CBodyComponent.m_cell${axis}`, `CBodyComponent.m_vec${axis}`]);
const own = (value, key) => Object.hasOwn(value, key) ? value[key] : undefined;

function selectorEntry(catalogue, spec) {
    if (spec.group) return own(catalogue.groups, spec.group);
    if (spec.entity) return own(catalogue.entities, spec.entity);
    return own(catalogue.gameEvents, spec.message) ?? own(catalogue.messages, `k_EUserMsg_${spec.message}`) ?? own(catalogue.messages, spec.message);
}

function observedOn(entry, spec, input) {
    const observed = entry.sources?.[input];
    if (!observed) return false;
    if (!spec.fields) return true;
    return spec.fields.some((name) => name === 'position' ? position.every((key) => Object.hasOwn(observed.fields, key)) : Object.hasOwn(observed.fields, name));
}

function estimateGroup(group, input) {
    if (group === 'player_inputs' && input === 'cdn') return 50_000_000;
    const profile = input === 'replay' ? observations.replay_full : observations.cdn_full_untrimmed_inputs;
    return Math.round((profile?.groups.find((row) => row.group === costs[group])?.zstdMB ?? observations.replay_full.groups.find((row) => row.group === costs[group]).zstdMB) * 1e6);
}

function estimate(entry, spec, input, reference) {
    const measured = reference.requestProfiles?.[spec.hash]?.[input]?.bytes;
    if (measured != null) return { bytes: measured, measured: true };
    if (spec.group) return { bytes: estimateGroup(spec.group, input), measured: false };
    const sample = entry.sources?.[input];
    if (!sample) return { bytes: null, measured: false };
    const fields = spec.fields?.flatMap((name) => name === 'position' ? position : name);
    const payload = fields ? fields.reduce((sum, name) => sum + (sample.fields[name]?.bytes ?? 0), 0) : sample.bytes;
    const records = fields ? Math.min(sample.records, fields.reduce((sum, name) => sum + (sample.fields[name]?.seen ?? 0), 0)) : sample.records;
    const rawBytes = payload + records * 65;
    return { bytes: Math.round(rawBytes * 0.14), measured: false };
}

export function describeRequest(request) {
    const spec = requestSpec(request);
    const reference = readReference();
    const entry = selectorEntry(reference.catalogue, spec);
    if (!entry) throw new Error(`Unknown selector for ${spec.as}`);
    if (spec.entity) {
        const fields = new Set(Object.values(entry.sources).flatMap((source) => Object.keys(source.fields)));
        for (const name of [...spec.fields, ...Object.keys(spec.where)]) {
            const valid = name === 'position' ? position.every((key) => fields.has(key)) : fields.has(name);
            if (!valid) throw new Error(`Unknown field ${name} on ${spec.entity}`);
        }
    }
    const inputs = spec.message === 'citadeltv_chase_hero' ? ['cdn'] : sources;
    const observedInputs = sources.filter((input) => observedOn(entry, spec, input));
    const size = Object.fromEntries(inputs.map((input) => [input, estimate(entry, spec, input, reference)]));
    const warnings = sources.flatMap((input) => {
        if (!inputs.includes(input)) return [input === 'replay' ? 'not on replays' : 'not on CDN'];
        if (!spec.comms && !observedInputs.includes(input)) return [`not observed in the reference ${input === 'cdn' ? 'CDN recording' : 'replay'}`];
        return [];
    });
    return { ...spec, inputs, observedInputs, size, warnings };
}
