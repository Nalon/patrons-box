// How big is "everything" in a match? Writes every entity field change, every message and every player input
// to disk (compact JSON lines, zstd level 3), in groups, and reports the sizes. LEAN=1 skips animation pose
// blending and camera shake fields. Output is large (~300 MB a match): use a scratch folder.
//   node research/scripts/extract_all.mjs demo <file> <outDir>
//   node research/scripts/extract_all.mjs archive data/<id_key> <outDir>
import { createWriteStream, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { InterceptorStage } from 'deadem';
import { archiveFragments, archiveId, ArchivingGateway, Engine, LiveBroadcastAgent, openDemo } from '@patrons-box/core';

const [kind, input, out] = process.argv.slice(2);
const LEAN = process.env.LEAN === '1';
const LEAN_SKIP = /SerializePoseRecipe|PunchAngle/; // animation pose blending and camera shake: no game meaning
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
const files = new Map();
const sink = (name) => {
  let f = files.get(name);
  if (!f) {
    const z = zlib.createZstdCompress({ params: { [zlib.constants.ZSTD_c_compressionLevel]: 3 } });
    const ws = createWriteStream(path.join(out, name + '.jsonl.zst'));
    z.pipe(ws);
    f = { z, ws, raw: 0, lines: 0, buf: [] , bufLen: 0 };
    files.set(name, f);
  }
  return f;
};
const write = (name, line) => { const f = sink(name); f.raw += line.length + 1; f.lines++; f.buf.push(line); f.bufLen += line.length; if (f.bufLen > 1 << 20) flush(f); };
const flush = (f) => { if (f.buf.length) { f.z.write(f.buf.join('\n') + '\n'); f.buf = []; f.bufLen = 0; } };
const rep = (k, v) => (typeof v === 'bigint' ? String(v) : v);
const J = (x) => JSON.stringify(x, rep);

// Entity groups
const entityGroup = (cls) =>
  cls === 'CCitadelPlayerPawn' ? 'ent_hero_pawns'
  : cls === 'CCitadelPlayerController' ? 'ent_controllers'
  : /^CNPC_Trooper$|^CNPC_TrooperBoss$|^CNPC_BarrackBoss$|TrooperMinimap/.test(cls) ? 'ent_lane_troopers'
  : /^CNPC_|Neutral/.test(cls) ? 'ent_other_npcs'
  : /^CCitadel_Ability|^CCitadel_.*Upgrade|^CCitadelAbility|^CCitadel_Item|Weapon/.test(cls) ? 'ent_abilities_items'
  : /GameRules|CCitadelTeam$/.test(cls) ? 'ent_rules_teams'
  : /Breakable|LightProbe|Env|Particle|Rope|Prop|Sky|Fog|Light|Sound|Ragdoll|Effect/.test(cls) ? 'ent_world_visual'
  : 'ent_other';
const EFFECT = /ParticleManager|SosStart|SosStop|SosSet|SoundEvent|^TE_|FireBullets|RemoveBullet|TriggerDamageFlash|CameraController|PostProcessingAnim|PlayResponse|BreakablePropSpawnDebris/;
const msgGroup = (code) =>
  code === 'svc_UpdateStringTable' || code === 'svc_CreateStringTable' ? 'msg_string_tables'
  : EFFECT.test(code) ? 'msg_effects_sound_camera'
  : code === 'k_EUserMsg_Damage' ? 'msg_damage'
  : code === 'k_EUserMsg_CurrencyChanged' ? 'msg_currency'
  : 'msg_game_other';

const classIds = new Map(), fieldIds = new Map();
const cid = (n) => { let i = classIds.get(n); if (i == null) { i = classIds.size; classIds.set(n, i); } return i; };
const fid = (n) => { let i = fieldIds.get(n); if (i == null) { i = fieldIds.size; fieldIds.set(n, i); } return i; };
const perClass = new Map(), perMsg = new Map();
let tick = 0, changes = 0;

const engine = new Engine([]);
engine.parser.registerPostInterceptor(InterceptorStage.MESSAGE_PACKET, (dp, mp) => {
  const code = mp.type?.code ?? String(mp.type);
  if (code === 'net_Tick') { tick = mp.data.tick; return; }
  if (code === 'svc_PacketEntities' || code === 'svc_UserCmds') return; // written as entity changes / user commands
  const line = J([tick, code, mp.data]);
  write(msgGroup(code), line);
  const m = perMsg.get(code) ?? [0, 0]; m[0]++; m[1] += line.length; perMsg.set(code, m);
});
engine.parser.registerPostInterceptor(InterceptorStage.ENTITY_PACKET, (dp, mp, evs) => {
  for (const e of evs) {
    const cls = e.entity.class.name, op = e.operation.code[0];
    const ch = e.getChanges() ?? {};
    const flat = [];
    for (const [k, v] of Object.entries(ch)) { if (LEAN && LEAN_SKIP.test(k)) continue; flat.push(fid(k), v); changes++; }
    if (LEAN && !flat.length && op === 'U') continue;
    const line = J(op === 'C' ? [tick, e.entity.index, op, cid(cls), flat] : [tick, e.entity.index, op, flat]);
    write(entityGroup(cls), line);
    const c = perClass.get(cls) ?? [0, 0]; c[0] += flat.length / 2; c[1] += line.length; perClass.set(cls, c);
  }
});
let cmds = 0;
engine.parser.registerPostInterceptor(InterceptorStage.USER_COMMAND, (dp, mp, list) => {
  for (const u of list ?? []) { cmds++; const c = u._userCommand ?? u; write('usercmds', J([tick, c._slot ?? c.slot, c._state ?? c.state ?? c])); }
});

const t0 = Date.now();
if (kind === 'demo') await engine.runDemo(openDemo(input));
else {
  const fragments = archiveFragments(input);
  if (!fragments) throw new Error(`no recording at ${input}`);
  const gw = new ArchivingGateway({ scheme: 'http', base: 'offline', dir: fragments, offline: true });
  await engine.runBroadcast(new LiveBroadcastAgent(gw, archiveId(input, fragments)).stream());
}
for (const f of files.values()) flush(f);
await Promise.all([...files.values()].map((f) => new Promise((r) => { f.ws.on('finish', r); f.z.end(); })));
writeFileSync(path.join(out, 'dictionary.json'), J({ classes: [...classIds.keys()], fields: [...fieldIds.keys()] }));
const mb = (x) => +(x / 1e6).toFixed(1);
const groups = [...files].map(([n, f]) => ({ group: n, lines: f.lines, rawMB: mb(f.raw), zstdMB: mb(statSync(path.join(out, n + '.jsonl.zst')).size) })).sort((a, b) => b.zstdMB - a.zstdMB);
const total = groups.reduce((a, g) => ({ raw: a.raw + g.rawMB, z: a.z + g.zstdMB }), { raw: 0, z: 0 });
console.log(JSON.stringify({ input: path.basename(input), seconds: Math.round((Date.now() - t0) / 1000), fieldChanges: changes, userCommands: cmds,
  distinctClasses: classIds.size, distinctFieldNames: fieldIds.size, totalRawMB: mb(total.raw * 1e6), totalZstdMB: mb(total.z * 1e6), groups,
  topClassesRawMB: [...perClass].sort((a, b) => b[1][1] - a[1][1]).slice(0, 12).map(([k, c]) => [k, mb(c[1])]),
  topMessagesRawMB: [...perMsg].sort((a, b) => b[1][1] - a[1][1]).slice(0, 12).map(([k, c]) => [k, mb(c[1])]) }, null, 1));
