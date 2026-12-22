#!/usr/bin/env node
// Compares deadem's protobuf schema and message registrations with Valve's current Deadlock protos, so fields or
// messages a game patch adds are found before they are dropped silently. Report only: it changes nothing.
//
//   npm run data:protocol -- <dir>    <dir> = a checkout/download of
//                                            https://github.com/SteamDatabase/GameTracking-Deadlock/tree/master/Protobufs
//
// Reports: fields missing from messages deadem knows, field type differences, enum values missing, and
// server-to-client message ids with no registration (the engine drops those whole). Client-to-server ids
// (clc_*, CITADEL_CM_*, CM_*) and demo commands never reach a broadcast or demo parse, so they are not checked.
// See docs/data-catalog.md, "deadem protocol coverage", for how to fold the results into patches/deadem+4.0.2.patch.
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const up = process.argv[2];
if (!up) { console.error('usage: npm run data:protocol -- <Protobufs dir>'); process.exit(2); }
const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const nm = path.join(app, 'node_modules');
const protobuf = createRequire(path.join(app, 'package.json'))('protobufjs');
const { default: schema } = await import(pathToFileURL(path.join(nm, 'deadem/proto/compiled/proto.js')).href);

const files = readdirSync(up).filter((f) => f.endsWith('.proto'));
const text = Object.fromEntries(files.map((f) => [f, readFileSync(path.join(up, f), 'utf8')]));
const upDefs = new Map();
const walk = (ns, prefix, file) => {
    for (const n of ns.nestedArray ?? []) {
        const full = `${prefix}.${n.name}`;
        if (n instanceof protobuf.Type || n instanceof protobuf.Enum) upDefs.set(full, { def: n, file });
        if (n.nestedArray) walk(n, full, file);
    }
};
for (const f of files) {
    try { walk(protobuf.parse(text[f], { keepCase: false, alternateCommentMode: true }).root, '', f); } catch (e) { console.warn(`could not parse ${f}: ${e.message}`); }
}

const fields = [], types = [], enums = [];
const norm = (t) => String(t).replace(/^\./, '');
const visit = (nested, prefix) => {
    for (const [name, n] of Object.entries(nested ?? {})) {
        const full = `${prefix}.${name}`, u = upDefs.get(full);
        if (n.fields && u?.def instanceof protobuf.Type) {
            const ids = new Map(Object.entries(n.fields).map(([k, f]) => [f.id, { name: k, ...f }]));
            for (const f of u.def.fieldsArray) {
                const d = ids.get(f.id);
                if (!d) fields.push(`${full.slice(1)} (${u.file}) #${f.id} ${f.rule === 'repeated' ? 'repeated ' : ''}${f.type} ${f.name}`);
                else if (norm(d.type) !== norm(f.type) && !norm(f.type).endsWith('.' + norm(d.type)) && !norm(d.type).endsWith('.' + norm(f.type))) types.push(`${full.slice(1)} #${f.id}: deadem ${d.type} ${d.name}, upstream ${f.type} ${f.name}`);
            }
        }
        if (n.values && u?.def instanceof protobuf.Enum) {
            for (const [k, v] of Object.entries(u.def.values)) if (n.values[k] !== v) enums.push(`${full.slice(1)}: ${k} = ${v}`);
        }
        if (n.nested) visit(n.nested, full);
    }
};
visit(schema.nested, '');

// Message ids: what deadem + the engine register (static types and the patched EXTRA_MESSAGE_TYPES list).
const registered = new Set();
const varOf = new Map(), getters = new Map(), reg = new Set();
for (const f of ['@deademx/engine/src/data/enums/MessagePacketType.js', 'deadem/src/data/enums/MessagePacketType.js']) {
    const t = readFileSync(path.join(nm, f), 'utf8');
    for (const m of t.matchAll(/const (\w+) = new MessagePacketType\('[^']+',\s*(-?\d+)\)/g)) varOf.set(+m[2], m[1]);
    for (const m of t.matchAll(/static get (\w+)\(\) \{ return (\w+); \}/g)) getters.set(m[2], m[1]);
    for (const m of t.matchAll(/\["[^"]+",\s*(-?\d+),\s*"[^"]+"\]/g)) registered.add(+m[1]);
}
for (const f of ['@deademx/engine/src/bootstrap/Bootstrap.js', 'deadem/src/bootstrap/Bootstrap.js']) {
    for (const m of readFileSync(path.join(nm, f), 'utf8').matchAll(/registerMessageType\(MessagePacketType\.(\w+)/g)) reg.add(m[1]);
}
for (const [id, v] of varOf) if (reg.has(getters.get(v))) registered.add(id);

const SERVER = ['NET_Messages', 'SVC_Messages', 'SVC_Messages_LowFrequency', 'Bidirectional_Messages', 'EBaseUserMessages', 'EBaseEntityMessages', 'EBaseGameEvents', 'ETEProtobufIds', 'CitadelUserMessageIds', 'CitadelEntityMessageIds', 'ECitadelGameEvents'];
const msgNames = new Set(Object.values(text).flatMap((t) => [...t.matchAll(/^message (\w+)/gm)].map((m) => m[1])));
const candidates = (n) => {
    if (n.startsWith('k_EUserMsg_')) { const x = n.slice(11); return [`CCitadelUserMsg_${x}`, `CCitadelUserMessage_${x}`, `CMsgCitadel${x}`]; }
    if (n.startsWith('k_EEntityMsg_')) { const x = n.slice(13); return [`CCitadelEntityMsg_${x}`]; }
    const [p, ...r] = n.split('_'); const rest = r.join('_');
    return ({ net: [`CNETMsg_${rest}`], svc: [`CSVCMsg_${rest}`], bi: [`CBidirMsg_${rest}`], UM: [`CUserMessage${rest}`, `CUserMsg_${rest}`, `CUserMessage_${rest}`],
        EM: [`CEntityMessage${rest}`], GE: [`CMsg${rest}`, `CMsg${rest}Event`], TE: [`CMsgTE${rest.replace(/Id$/, '')}`] })[p] ?? [];
};
const ids = [];
for (const [f, t] of Object.entries(text)) {
    for (const m of t.matchAll(/enum (\w+)\s*\{([^}]*)\}/g)) {
        if (!SERVER.includes(m[1])) continue;
        for (const v of m[2].matchAll(/(\w+)\s*=\s*(-?\d+)/g)) {
            if (registered.has(+v[2])) continue;
            const msg = candidates(v[1]).find((c) => msgNames.has(c));
            ids.push(`${v[2]} ${v[1]} (${m[1]}, ${f}): ${msg ? `message ${msg}` : 'no message definition upstream (nothing to decode)'}`);
        }
    }
}

const section = (title, list) => { console.log(`\n${title}: ${list.length}`); for (const l of list) console.log(`  ${l}`); };
section('Fields missing in deadem', fields);
section('Field type differences', types);
section('Enum values missing or renamed', enums);
section('Server message ids not registered', ids);
process.exit(fields.length + types.length + enums.length + ids.filter((l) => l.includes('message C')).length ? 1 : 0);
