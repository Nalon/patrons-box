import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { pipeline } from 'node:stream/promises';
import { parseArgs } from 'node:util';
import { constants, createZstdDecompress, zstdCompressSync, zstdDecompressSync } from 'node:zlib';
import { commonFields, defaultDataDir, extractDir, replayFile, requestGroups, requestSpec, standardItems } from '@patrons-box/core';
import { catalogueMatch, example, gameStrings, isComms, Measurements } from '@patrons-box/core/catalogue';
import { Session } from '@patrons-box/server/session';
import { writeSdkTypes } from './lib/sdk-types.mjs';

const root = path.resolve(import.meta.dirname, '../..');
// The reference inputs: a Valve replay in data/_replays/ and a recorded broadcast folder in data/. Pick recent, complete
// matches on the current game patch; --replay <match ID> and --archive <folder> choose others.
// --meanings-only rewrites field meanings from standard-schema onto the stored reference (no re-measure).
const { values } = parseArgs({
    options: {
        data: { type: 'string' }, output: { type: 'string' }, replay: { type: 'string' }, archive: { type: 'string' },
        'meanings-only': { type: 'boolean', default: false },
    },
});
const data = path.resolve(values.data ?? defaultDataDir);
const output = path.resolve(values.output ?? path.join(root, 'docs'));
const jsonName = 'data-reference.json.zst';
const jsonFile = path.join(output, jsonName);
const previous = existsSync(jsonFile) ? JSON.parse(zstdDecompressSync(readFileSync(jsonFile))) : null;
const replay = values.replay ?? '157835743';
const archive = values.archive ?? '158116092_808240970';
const inputs = [
    { label: 'replay', kind: 'demo', file: replayFile(data, replay), match: replay, cache: `_replays/${replay}.dem.compressed` },
    { label: 'cdn', kind: 'archive', file: path.join(data, archive), match: archive.split('_')[0], cache: `${archive}/recording/fragments/` },
];
const own = (object, key) => Object.hasOwn(object, key) ? object[key] : undefined;
const requiredProfiles = [
    { as: 'player_inputs', group: 'player_inputs' },
    { as: 'hero_aim_8', entity: 'CCitadelPlayerPawn', fields: ['m_angEyeAngles'], rate: '8/s' },
].map((request) => ({ ...requestSpec(request), inputs: ['replay', 'cdn'] }));
const profileModule = {
    manifest: { id: 'reference', data: { inputs: ['replay', 'cdn'], use: [] } },
    requests: new Map(requiredProfiles.map((profile) => [profile.as, profile])),
};

async function readStandard(dir, index, duration) {
    const result = {};
    for (const [name, item] of Object.entries(index.items)) {
        // The players item's name and the match item's team names are player or operator text: keep them redacted.
        const safe = new Set([...gameStrings].filter((field) => !(field === 'name' && name === 'players')));
        const measurement = new Measurements({ safe });
        const samples = {};
        await pipeline(createReadStream(path.join(dir, item.file)), createZstdDecompress(), async (input) => {
            const lines = readline.createInterface({ input, crlfDelay: Infinity });
            for await (const line of lines) {
                const record = JSON.parse(line);
                measurement.add(name, record);
                if (!Object.hasOwn(samples, record.type)) samples[record.type] = { ...example(record, '', safe), type: record.type };
            }
        });
        const stats = measurement.result(duration)[name];
        if ((stats?.records ?? 0) !== item.records) throw new Error(`Reference count differs from the index for ${name}`);
        result[name] = { ...item, ...stats, bytes: item.bytes, examples: samples };
    }
    return result;
}

async function measure(input, work) {
    const session = new Session({ kind: input.kind, input: input.file, dataDir: work, retainRecording: false, speed: 1e6,
        moduleRegistry: { modules: new Map([['reference', profileModule]]) } });
    const collect = catalogueMatch(session.engine);
    try { await session.run(); } finally {
        await session.stop();
    }
    if (session.status.state !== 'finished') throw new Error(`${input.label}: ${session.status.reason}`);
    const dir = extractDir(session.dir);
    const index = JSON.parse(readFileSync(path.join(dir, 'index.json'), 'utf8'));
    const observations = collect();
    const standard = await readStandard(dir, index, observations.duration);
    console.log(`${input.label} ${input.match}: ${standard.kills.records} kills, ${standard.damage.records} damage messages`);
    return { input: input.label, match: input.match, cache: input.cache, build: index.gameBuild, ...observations, standard, requests: index.requests };
}

function declarations() {
    const schema = path.join(root, 'research', 'game-schema');
    const read = (file) => readFileSync(path.join(schema, file), 'utf8');
    const entities = JSON.parse(read('entity_classes.json'));
    const gameEvents = JSON.parse(read('game_events.json')).map(({ name, keys }) => [name, keys]);
    const messages = read('user_messages.txt').trim().split(/\r?\n/).flatMap((line) => {
        const match = /^(UM|EM) (\w+)\((.*)\)$/.exec(line);
        if (!match) return [];
        const [, kind, name, fields] = match;
        return [[`k_E${kind === 'UM' ? 'User' : 'Entity'}Msg_${name}`, fields.split(/,\s*/).filter(Boolean).map((name) => ({ name }))]];
    });
    return { entities, messages: Object.fromEntries(messages), gameEvents: Object.fromEntries(gameEvents), groups: {} };
}

const catalogueKinds = ['entities', 'messages', 'gameEvents', 'groups'];

function combineCatalogue(measured) {
    const schema = declarations();
    return Object.fromEntries(catalogueKinds.map((kind) => {
        const names = new Set([...Object.keys(schema[kind]), ...measured.flatMap((source) => Object.keys(source[kind]))]);
        if (kind === 'messages' || kind === 'gameEvents') {
            for (const source of measured) for (const name of source.comms) {
                if ((kind === 'messages') === /^(k_E|svc_)/.test(name)) names.add(name);
            }
        }
        return [kind, Object.fromEntries([...names].sort().map((name) => {
            const declared = own(schema[kind], name);
            const restricted = /^(net_|svc_|GE_Source1LegacyGameEvent)|voice/i.test(name);
            if (isComms(name)) return [name, { permission: 'comms', declared, requestable: !restricted }];
            const sources = Object.fromEntries(measured.filter((source) => own(source[kind], name)).map((source) => [source.input, source[kind][name]]));
            return [name, { declared, requestable: !restricted, meaning: requestGroups[name] ?? 'Unidentified', sources }];
        }))];
    }));
}

function standardReference(measured) {
    return Object.fromEntries(Object.entries(standardItems).map(([name, item]) => {
        const sources = Object.fromEntries(measured.map((source) => [source.input, source.standard[name]]));
        const allFields = { ...commonFields, ...item.fields };
        const names = new Set([...Object.keys(allFields), ...Object.values(sources).flatMap((entry) => Object.keys(entry.fields ?? {}))]);
        return [name, { meaning: item.meaning, fields: Object.fromEntries([...names].sort().map((field) => [field, own(allFields, field) ?? 'Unidentified'])), sources }];
    }));
}

/** Keep measured presence/examples; replace meanings from the current standard schema. */
function refreshMeanings(reference) {
    return {
        ...reference,
        standard: Object.fromEntries(Object.entries(standardItems).map(([name, item]) => {
            const prev = reference.standard?.[name] ?? { sources: {} };
            const allFields = { ...commonFields, ...item.fields };
            const names = new Set([
                ...Object.keys(allFields),
                ...Object.keys(prev.fields ?? {}),
                ...Object.values(prev.sources ?? {}).flatMap((entry) => Object.keys(entry.fields ?? {})),
            ]);
            return [name, {
                meaning: item.meaning,
                fields: Object.fromEntries([...names].sort().map((field) => [field, own(allFields, field) ?? 'Unidentified'])),
                sources: prev.sources,
            }];
        })),
    };
}

function diffReference(next, old) {
    if (!old) return { baseline: true };
    const standard = (item) => JSON.stringify({ fields: item.fields, sources: Object.fromEntries(Object.entries(item.sources).map(([input, source]) => [input, [source.records, source.bytes, Object.fromEntries(Object.entries(source.fields ?? {}).map(([field, details]) => [field, details.types]))]])) });
    const selector = (item) => JSON.stringify(item);
    return Object.fromEntries([['standard', next.standard, old.standard, standard], ...catalogueKinds.map((kind) => [kind, next.catalogue[kind], old.catalogue[kind], selector])].map(([kind, current, before, signature]) => {
        const changes = { added: [], removed: [], changed: [] };
        for (const name of new Set([...Object.keys(current), ...Object.keys(before)])) {
            if (!Object.hasOwn(before, name)) changes.added.push(name);
            else if (!Object.hasOwn(current, name)) changes.removed.push(name);
            else if (signature(current[name]) !== signature(before[name])) changes.changed.push(name);
        }
        return [kind, changes];
    }));
}

function measuredRequests(measured) {
    return Object.fromEntries(requiredProfiles.map(({ hash, as }) => [hash, {
        name: as,
        ...Object.fromEntries(measured.map(({ input, requests }) => {
            const { records, bytes } = requests.find((row) => row.hash === hash);
            return [input, { records, bytes }];
        })),
    }]));
}

const mb = (bytes) => (bytes / 1e6).toFixed(3);
const percent = (field, source) => field && source.records ? `${field.seen}/${source.records} (${(100 * field.seen / source.records).toFixed(1)}%)` : '—';
const cell = (text) => String(text).replaceAll('|', '\\|').replaceAll('\n', ' ');

function markdown(ref) {
    const lines = [
        '# Match data reference', '',
        'Generated by `npm run data:reference` with deadem 4.0.2. Field presence and sizes describe these reference inputs.', '',
        '| Input | Match | Recording under `data/` |', '|---|---|---|',
        ...ref.inputs.map(({ input, match, cache }) => `| ${input} | ${match} | \`${cache}\` |`), '',
        'The CDN path can also use the legacy `<matchId_key>/fragments/` layout. Reference recordings are local runtime data; `npm run data:reference -- --replay <match ID> --archive <folder>` picks others.', '',
        '## Standard items', '',
        '| Item | Replay rows | Replay MB | CDN rows | CDN MB |', '|---|---:|---:|---:|---:|',
        ...Object.entries(ref.standard).map(([name, { sources: { replay, cdn } }]) => `| [\`${name}\`](#${name}) | ${replay.records} | ${mb(replay.bytes)} | ${cdn.records} | ${mb(cdn.bytes)} |`), '',
        'Sizes are compressed Zstandard JSON lines. Both inputs use the same extractor. Match coverage, events and optional fields can differ.', '',
    ];
    for (const [name, item] of Object.entries(ref.standard)) {
        const { replay, cdn } = item.sources;
        const kinds = [...new Set([...Object.keys(replay.examples ?? {}), ...Object.keys(cdn.examples ?? {})])].sort();
        lines.push(`### ${name}`, '', item.meaning, '', `Rate per second for replay and CDN respectively is ${replay.perSecond ?? 0} and ${cdn.perSecond ?? 0}.`, '',
            `Record types: ${kinds.map((kind) => `\`${kind}\``).join(', ') || 'none observed'}.`, '',
            '| Field | Observed types | Meaning | Replay presence | CDN presence | Example |', '|---|---|---|---|---|---|');
        for (const [field, meaning] of Object.entries(item.fields)) {
            const a = own(replay.fields ?? {}, field), b = own(cdn.fields ?? {}, field);
            const types = [...new Set([...(a?.types ?? []), ...(b?.types ?? [])])].join(', ') || 'Unobserved';
            const sample = a?.example ?? b?.example;
            const shown = sample === undefined ? '—' : `\`${cell(JSON.stringify(sample).replaceAll('`', '\\u0060'))}\``;
            lines.push(`| \`${field}\` | ${types} | ${cell(meaning)} | ${percent(a, replay)} | ${percent(b, cdn)} | ${shown} |`);
        }
        lines.push('');
    }
    lines.push('## Requestable catalogue', '',
        'The full machine-readable catalogue at `/api/data` lists entity fields, messages, events and groups with observed counts, rates, approximate uncompressed JSON bytes and redacted examples. Communications selectors show their permission requirement without recorded examples. Transport and voice messages are unavailable to modules.', '',
        '| Category | Selectors | Observed on both inputs |', '|---|---:|---:|',
        ...catalogueKinds.map((kind) => {
            const entries = Object.values(ref.catalogue[kind]);
            return `| ${kind} | ${entries.length} | ${entries.filter(({ sources }) => sources?.cdn && sources?.replay).length} |`;
        }), '',
        'An entity request uses the named fields on change or at a sampled rate from `1/s` through `64/s`. Its optional filter matches exact field values. The synthetic `position` field gives `[x, y, z]` world coordinates in game units (`cell * 512 - 32768 + offset`, calibrated against the server’s own hit positions; the same coordinates as the `positions` standard item) for classes with the six position fields. `citadeltv_chase_hero` is available on CDN and shows “not on replays” at install.', '',
        '| Group | Contents |', '|---|---|',
        ...Object.entries(requestGroups).map(([name, meaning]) => `| \`${name}\` | ${meaning} |`), '',
        'These profiles are measured from the compressed files the tool writes. Install uses these measurements for matching requests. Other selectors use estimates from the catalogue and the research extraction measurements. Filter matches and game duration can affect the cost.', '',
        '| Request | Replay rows | Replay MB | CDN rows | CDN MB |', '|---|---:|---:|---:|---:|',
        ...Object.values(ref.requestProfiles).map(({ name, replay, cdn }) => `| \`${name}\` | ${replay.records} | ${mb(replay.bytes)} | ${cdn.records} | ${mb(cdn.bytes)} |`), '',
        '## Changes from the previous reference', '');
    if (ref.diff.baseline) lines.push('This is the first generated reference.');
    else for (const [section, changes] of Object.entries(ref.diff)) {
        const describe = (list) => list.length ? `${list.length} (${list.slice(0, 10).join(', ')}${list.length > 10 ? ', …' : ''})` : '0';
        lines.push(`- ${section} has ${describe(changes.added)} added, ${describe(changes.removed)} removed and ${describe(changes.changed)} changed selectors.`);
    }
    return `${lines.join('\n')}\n`;
}

/**
 * What every reference so far has seen of each standard item: record kinds, field types and fields some records lack.
 * The SDK types are built from this, so a case the current reference matches happen not to contain (a death with no
 * hero killer, say) keeps its type when the reference inputs change. A reference without it is summarised from its own data.
 */
function seenSoFar(standard, previous) {
    const summary = (reference) => reference?.seen ?? Object.fromEntries(Object.entries(reference?.standard ?? {}).map(([item, { fields, sources }]) => {
        const list = Object.values(sources);
        return [item, {
            kinds: [...new Set(list.flatMap((source) => Object.keys(source.examples ?? {})))],
            types: Object.fromEntries(Object.keys(fields).map((field) => [field, [...new Set(list.flatMap((source) => source.fields?.[field]?.types ?? []))]])),
            optional: Object.keys(fields).filter((field) => list.some((source) => source.fields?.[field]?.seen !== source.records)),
        }];
    }));
    const now = summary({ standard }), before = summary(previous);
    const union = (a = [], b = []) => [...new Set([...a, ...b])].sort();
    return Object.fromEntries(Object.entries(now).map(([item, seen]) => [item, {
        kinds: union(seen.kinds, before[item]?.kinds),
        types: Object.fromEntries(Object.entries(seen.types).map(([field, types]) => [field, union(types, before[item]?.types?.[field])])),
        optional: union(seen.optional, before[item]?.optional),
    }]));
}

function writeReference(reference) {
    mkdirSync(output, { recursive: true });
    writeFileSync(jsonFile, zstdCompressSync(Buffer.from(JSON.stringify(reference)), { params: { [constants.ZSTD_c_compressionLevel]: 8 } }));
    writeFileSync(path.join(output, 'data-reference.md'), markdown(reference));
    if (!values.output) writeSdkTypes(reference); // packages/sdk/data.d.ts follows the reference in docs/
    console.log(`Wrote the reference to ${output}`);
}

if (values['meanings-only']) {
    if (!previous) throw new Error(`--meanings-only needs an existing ${jsonName} under ${output}`);
    const reference = refreshMeanings(previous);
    reference.seen = seenSoFar(reference.standard, previous);
    reference.diff = diffReference(reference, previous);
    writeReference(reference);
} else {
    const work = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-reference-'));
    try {
        const measured = [];
        for (const input of inputs) measured.push(await measure(input, work));
        const reference = {
            version: 1,
            inputs: measured.map(({ input, match, cache, build, duration }) => ({ input, match, cache, build, duration })),
            standard: standardReference(measured), catalogue: combineCatalogue(measured), requestProfiles: measuredRequests(measured),
        };
        reference.seen = seenSoFar(reference.standard, previous);
        reference.diff = diffReference(reference, previous);
        writeReference(reference);
    } finally {
        rmSync(work, { recursive: true, force: true });
    }
}
