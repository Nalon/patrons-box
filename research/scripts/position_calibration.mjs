// Calibrates hero positions (CBodyComponent cell + offset) against world coordinates the server supplies itself:
// Damage.origin for hero-on-hero hits. Reports the distance to the attacker and victim pawn for each candidate
// conversion, plus the observed ranges against the game rules' minimap bounds.
//
//   node research/scripts/position_calibration.mjs demo <file> | archive <data/matchId_key>
import { InterceptorStage } from 'deadem';
import { ArchivingGateway, createDetectors, Engine, LiveBroadcastAgent, openDemo, field } from '@patrons-box/core';
import { archiveFragments } from '../../packages/core/src/storage/match-layout.js';

const [kind, input] = process.argv.slice(2);
const engine = new Engine(createDetectors());
const axes = ['X', 'Y', 'Z'];
const raw = (entity) => axes.map((a) => [field(entity, `CBodyComponent.m_cell${a}`), field(entity, `CBodyComponent.m_vec${a}`)]);
const candidates = {
    'cell*128-16384': ([c, v]) => c * 128 - 16384 + v,
    'cell*512-16384': ([c, v]) => c * 512 - 16384 + v,
    'cell*512-32768': ([c, v]) => c * 512 - 32768 + v,
};
const stats = Object.fromEntries(Object.keys(candidates).map((k) => [k, { attacker: [], victim: [] }]));
const range = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
const vecMax = [0, 0, 0];
let minimap;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

engine.parser.registerPostInterceptor(InterceptorStage.MESSAGE_PACKET, (_p, message) => {
    const data = message.data;
    if (message.type?.code !== 'k_EUserMsg_Damage' || !data.origin) return;
    const attacker = engine.demo.getEntity(data.entindexAttacker);
    const victim = engine.demo.getEntity(data.entindexVictim);
    if (attacker?.class.name !== 'CCitadelPlayerPawn' || victim?.class.name !== 'CCitadelPlayerPawn') return;
    const origin = [data.origin.x, data.origin.y, data.origin.z];
    for (const [name, convert] of Object.entries(candidates)) {
        stats[name].attacker.push(dist(origin, raw(attacker).map(convert)));
        stats[name].victim.push(dist(origin, raw(victim).map(convert)));
    }
});
engine.parser.registerPostInterceptor(InterceptorStage.ENTITY_PACKET, (_p, _m, events) => {
    for (const { entity } of events) {
        if (entity.class.name === 'CCitadelGameRulesProxy' && !minimap) {
            const mins = field(entity, 'm_pGameRules.m_vMinimapMins');
            if (mins) minimap = { mins, maxs: field(entity, 'm_pGameRules.m_vMinimapMaxs') };
        }
        if (entity.class.name !== 'CCitadelPlayerPawn') continue;
        const p = raw(entity);
        if (!p.every(([c, v]) => Number.isFinite(c) && Number.isFinite(v))) continue;
        p.forEach(([c, v], i) => {
            const w = candidates['cell*512-32768']([c, v]);
            range.min[i] = Math.min(range.min[i], w);
            range.max[i] = Math.max(range.max[i], w);
            vecMax[i] = Math.max(vecMax[i], v);
        });
    }
});

if (kind === 'demo') await engine.runDemo(openDemo(input));
else {
    const gateway = new ArchivingGateway({ scheme: 'http', base: 'offline', dir: archiveFragments(input), offline: true });
    await engine.runBroadcast(new LiveBroadcastAgent(gateway, 'calibration', { onStatus: () => {} }).stream());
}
const median = (list) => { const s = [...list].sort((a, b) => a - b); return s.length ? +s[s.length >> 1].toFixed(1) : null; };
const share = (list, limit) => list.length ? +(list.filter((d) => d < limit).length / list.length).toFixed(3) : null;
console.log(JSON.stringify({
    minimap, vecMax, worldRange: range,
    hits: stats['cell*512-32768'].attacker.length,
    candidates: Object.fromEntries(Object.entries(stats).map(([name, { attacker, victim }]) => [name, {
        attackerMedian: median(attacker), victimMedian: median(victim), attackerWithin150: share(attacker, 150), victimWithin150: share(victim, 150), victimExact: share(victim, 1), victimOver400: share(victim.filter((d) => d >= 150), 400),
    }])),
}, null, 1));
