// Dump the full network schema from a demo or broadcast:
//  - every entity class and its flattened field names + types
//  - every legacy game event and its keys
//  - message types actually observed, with counts
//  - entity classes actually instantiated, with counts
// usage: node dump_schema.mjs <file.dem> <outDir>
//        node dump_schema.mjs --broadcast <host/tv> <id> <outDir> <seconds>
import { createReadStream, mkdirSync, writeFileSync } from 'node:fs';
import { BroadcastAgent, BroadcastGateway, DemoSource, InterceptorStage, MessagePacketType, Parser } from 'deadem';

const isBroadcast = process.argv[2] === '--broadcast';
const outDir = isBroadcast ? process.argv[5] : process.argv[3];
mkdirSync(outDir, { recursive: true });

const parser = new Parser();
const demo = parser.getDemo();
const msgCounts = new Map();
const eventDescs = new Map();
const eventCounts = new Map();
const entityCreates = new Map();

parser.registerPostInterceptor(InterceptorStage.MESSAGE_PACKET, (dp, mp) => {
    const name = mp.type?.code ?? String(mp.type);
    msgCounts.set(name, (msgCounts.get(name) || 0) + 1);
    if (mp.type === MessagePacketType.GE_SOURCE1_LEGACY_GAME_EVENT_LIST) {
        for (const d of mp.data.descriptors) eventDescs.set(d.eventid, { name: d.name, keys: d.keys.map((k) => ({ name: k.name, type: k.type })) });
    } else if (mp.type === MessagePacketType.GE_SOURCE1_LEGACY_GAME_EVENT) {
        const n = eventDescs.get(mp.data.eventid)?.name ?? mp.data.eventid;
        eventCounts.set(n, (eventCounts.get(n) || 0) + 1);
    }
});
parser.registerPostInterceptor(InterceptorStage.ENTITY_PACKET, (dp, mp, events) => {
    for (const ev of events) {
        if (ev.operation?.code !== 'CREATE') continue;
        const c = ev.entity?.class?.name;
        entityCreates.set(c, (entityCreates.get(c) || 0) + 1);
    }
});

function describe(def) {
    if (!def) return '?';
    let t = def.baseType ?? '?';
    if (def.generic) t += `<${def.generic.baseType ?? def.generic}>`;
    if (def.pointer) t += '*';
    if (def.count) t += `[${def.count}]`;
    return t;
}

function walk(serializer, prefix, out, depth) {
    for (const f of serializer.fields) {
        const name = prefix + f.name;
        const sub = f.serializer;
        if (sub && depth < 6) {
            out.push({ name, type: describe(f.definition), model: f.model?.code ?? f.model?.name ?? String(f.model), nested: sub.name });
            walk(sub, name + '.', out, depth + 1);
        } else {
            out.push({ name, type: describe(f.definition), model: f.model?.code ?? f.model?.name ?? String(f.model) });
        }
    }
}

async function finish() {
    const classes = {};
    for (const c of demo.getClasses()) {
        const fields = [];
        if (c.serializer) walk(c.serializer, '', fields, 0);
        classes[c.name] = fields;
    }
    writeFileSync(`${outDir}/classes.json`, JSON.stringify(classes, null, 1));
    writeFileSync(`${outDir}/game_events.json`, JSON.stringify([...eventDescs.values()], null, 1));
    writeFileSync(`${outDir}/observed.json`, JSON.stringify({
        messages: Object.fromEntries([...msgCounts].sort((a, b) => b[1] - a[1])),
        gameEvents: Object.fromEntries([...eventCounts].sort((a, b) => b[1] - a[1])),
        entityCreates: Object.fromEntries([...entityCreates].sort((a, b) => b[1] - a[1])),
    }, null, 1));
    console.log(`classes=${Object.keys(classes).length} events=${eventDescs.size} msgTypes=${msgCounts.size} instantiated=${entityCreates.size}`);
}

if (isBroadcast) {
    const agent = new BroadcastAgent(new BroadcastGateway(process.argv[3]), process.argv[4]);
    const seconds = Number(process.argv[6] || 60);
    setTimeout(async () => { await finish(); process.exit(0); }, seconds * 1000);
    await parser.parse(agent.stream(process.argv[7] === "--from-start"), DemoSource.HTTP_BROADCAST);
} else {
    await parser.parse(createReadStream(process.argv[2]));
    await finish();
    await parser.dispose();
}
