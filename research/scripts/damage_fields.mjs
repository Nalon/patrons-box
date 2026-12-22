// Every k_EUserMsg_Damage field, how often it's filled, ranges and examples, on either input (docs/data-catalog.md, section 9a):
//   node research/scripts/damage_fields.mjs demo <file.dem | .dem.compressed> <out.json>
//   node research/scripts/damage_fields.mjs archive data/<matchId_key> <out.json>
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { archiveFragments, archiveId, ArchivingGateway, Engine, field, LiveBroadcastAgent, openDemo } from '@patrons-box/core';

const [kind, input, out] = process.argv.slice(2);
const fields = new Map(), ticks = new Map(), pairs = new Map(), byType = new Map();
let n = 0, heroHits = 0, heroHealthOk = 0, heroHealth = 0, handles = 0;
const bump = (m, k, by = 1) => m.set(k, (m.get(k) ?? 0) + by);
const isSet = (v) => v != null && (typeof v !== 'object' || Object.values(v).some((x) => x));
const note = (k, v) => {
    const s = fields.get(k) ?? { present: 0, nonzero: 0, min: Infinity, max: -Infinity, examples: [] };
    if (v != null) s.present++;
    if (isSet(v)) s.nonzero++;
    if (typeof v === 'number') { s.min = Math.min(s.min, v); s.max = Math.max(s.max, v); }
    const j = JSON.stringify(v);
    if (isSet(v) && s.examples.length < 3 && !s.examples.some((x) => JSON.stringify(x) === j)) s.examples.push(v);
    fields.set(k, s);
};
const cls = (demo, i) => (i == null ? null : demo.getEntity(i & 0x3fff)?.class?.name ?? null);

const probe = {
    onMessage(mp, ctx) {
        if (mp.type?.code !== 'k_EUserMsg_Damage') return;
        const d = mp.data;
        n++; bump(ticks, ctx.tick);
        if (d.entindexAttacker > 0x3fff || d.entindexVictim > 0x3fff) handles++;
        for (const [k, v] of Object.entries(d)) note(k, v);
        const a = cls(ctx.demo, d.entindexAttacker), v = cls(ctx.demo, d.entindexVictim);
        bump(pairs, `${a} -> ${v}`);
        const t = byType.get(d.citadelType) ?? { hits: 0, damage: 0, heroToHero: 0, withAbility: 0, withHitgroup: 0, withCrit: 0 };
        t.hits++; t.damage += d.damage ?? 0;
        if (a === 'CCitadelPlayerPawn' && v === 'CCitadelPlayerPawn') t.heroToHero++;
        if (d.abilityId) t.withAbility++;
        if (d.hitgroupId != null && d.hitgroupId >= 0) t.withHitgroup++;
        if (d.critDamage) t.withCrit++;
        byType.set(d.citadelType, t);
        if (v === 'CCitadelPlayerPawn') { // does victimHealthNew match the pawn's health after the hit?
            heroHits++;
            if (d.victimHealthNew != null) { heroHealth++; const pawn = ctx.demo.getEntity(d.entindexVictim & 0x3fff), hp = pawn ? field(pawn, 'm_iHealth') : null; if (hp != null && Math.abs(hp - d.victimHealthNew) <= 50) heroHealthOk++; }
        }
    },
};

const engine = new Engine([probe]);
const t0 = Date.now();
if (kind === 'demo') await engine.runDemo(openDemo(input));
else {
    const fragments = archiveFragments(input);
    if (!fragments) throw new Error(`no recording at ${input}`);
    const gw = new ArchivingGateway({ scheme: 'http', base: 'offline', dir: fragments, offline: true });
    await engine.runBroadcast(new LiveBroadcastAgent(gw, archiveId(input, fragments)).stream());
}
const result = {
    kind, input: path.basename(input), seconds: Math.round((Date.now() - t0) / 1000),
    messages: n, ticksWithDamage: ticks.size, maxPerTick: Math.max(0, ...ticks.values()), idsAboveIndexRange: handles,
    heroVictimHits: heroHits, heroVictimHitsWithHealth: heroHealth, heroHealthMatchesPawn: heroHealthOk,
    fields: Object.fromEntries([...fields].map(([k, s]) => [k, { ...s, min: Number.isFinite(s.min) ? s.min : undefined, max: Number.isFinite(s.max) ? s.max : undefined }])),
    citadelType: Object.fromEntries([...byType].sort((x, y) => y[1].hits - x[1].hits)),
    topPairs: Object.fromEntries([...pairs].sort((x, y) => y[1] - x[1]).slice(0, 15)),
};
writeFileSync(out, JSON.stringify(result, (k, v) => (typeof v === 'bigint' ? String(v) : v), 1));
console.log(`${n} Damage messages, ${fields.size} fields, ${result.seconds}s -> ${out}`);
