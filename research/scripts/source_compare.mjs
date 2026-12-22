// What a whole match carries, measured the same way on either input, for docs/data-catalog.md:
//   node research/scripts/source_compare.mjs demo <file.dem | .dem.compressed> <out.json>
//   node research/scripts/source_compare.mjs archive data/<matchId_key> <out.json>
// Counts every message type and game event, CurrencyChanged by (currencyType, currencySource) with the
// players it covered, which controllers' stat fields changed, game-rules end state, and the clock range.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { MessagePacketType } from 'deadem';
import { archiveFragments, archiveId, ArchivingGateway, createDetectors, Engine, field, LiveBroadcastAgent, openDemo } from '@patrons-box/core';

const [kind, input, out] = process.argv.slice(2);
const msgs = new Map(), events = new Map(), eventNames = new Map(), cur = new Map(), slots = new Map(), classes = new Map();
const STATS = ['m_iGold', 'm_iGoldNetWorth', 'm_iLevel', 'm_iPlayerKills', 'm_iDeaths', 'm_iPlayerAssists', 'm_iLastHits', 'm_iDenies', 'm_iHeroDamage', 'm_iHeroHealing', 'm_iObjectiveDamage', 'm_iHealth', 'm_bAlive', 'm_iCreepGold'];
const changed = new Map(STATS.map((s) => [s, new Set()])), lastVal = new Map();
const rulesSeen = { gameState: new Set() };
let first = null, last = null, lastSample = 0;
const bump = (m, k, n = 1) => m.set(k, (m.get(k) ?? 0) + n);
const slotSet = (k, v) => { if (!slots.has(k)) slots.set(k, new Set()); slots.get(k).add(v); };

const probe = {
    onMessage(mp) {
        const name = mp.type?.code ?? String(mp.type);
        bump(msgs, name);
        if (mp.type === MessagePacketType.GE_SOURCE1_LEGACY_GAME_EVENT_LIST) for (const d of mp.data.descriptors) eventNames.set(d.eventid, d.name);
        else if (mp.type === MessagePacketType.GE_SOURCE1_LEGACY_GAME_EVENT) bump(events, eventNames.get(mp.data.eventid) ?? mp.data.eventid);
        const d = mp.data;
        if (name === 'k_EUserMsg_CurrencyChanged') {
            const k = `${d.currencyType}:${d.currencySource}`;
            const c = cur.get(k) ?? { n: 0, gain: 0, loss: 0, users: new Set(), withVictim: 0 };
            c.n++; if (d.delta > 0) c.gain += d.delta; else c.loss += d.delta; c.users.add(d.userid); if (d.entindexVictim != null) c.withVictim++;
            cur.set(k, c);
        }
        if (name === 'k_EUserMsg_ItemPurchaseNotification') slotSet('ItemPurchaseNotification.userid', d.userid);
        if (name === 'k_EUserMsg_AbilitiesChanged') slotSet('AbilitiesChanged.purchaserPlayerSlot', d.purchaserPlayerSlot);
    },
    onPacket(ctx) {
        const c = ctx.clockOf(ctx.tick);
        if (c != null) { first ??= c; last = c; }
        if (ctx.tick - lastSample < 64) return; // sample once a second
        lastSample = ctx.tick;
        for (const e of ctx.demo.getEntitiesByClassName('CCitadelPlayerController')) {
            const team = field(e, 'm_iTeamNum');
            if (team !== 2 && team !== 3) continue;
            for (const s of STATS) {
                const v = field(e, s), k = `${e.index}:${s}`;
                if (lastVal.has(k) && lastVal.get(k) !== v) changed.get(s).add(e.index);
                lastVal.set(k, v);
            }
        }
        const rules = ctx.demo.getEntitiesByClassName('CCitadelGameRulesProxy')[0];
        if (rules) {
            rulesSeen.gameState.add(field(rules, 'm_pGameRules.m_eGameState'));
            for (const f of ['m_iWinningTeam', 'm_nAmberGold', 'm_nSapphireGold', 'm_iMidbossKillCount', 'm_unMatchID']) rulesSeen[f] = field(rules, `m_pGameRules.${f}`);
        }
    },
};

const engine = new Engine([...createDetectors(), probe]);
const t0 = Date.now();
if (kind === 'demo') await engine.runDemo(openDemo(input));
else {
    const fragments = archiveFragments(input);
    if (!fragments) throw new Error(`no recording at ${input}`);
    const gw = new ArchivingGateway({ scheme: 'http', base: 'offline', dir: fragments, offline: true });
    await engine.runBroadcast(new LiveBroadcastAgent(gw, archiveId(input, fragments)).stream());
}
for (const e of engine.demo.getEntities?.() ?? []) if (e?.class?.name) bump(classes, e.class.name);
const fmt = (s) => (s == null ? null : `${Math.floor(s / 60)}:${String(Math.floor(Math.abs(s) % 60)).padStart(2, '0')}`);
const result = {
    kind, input: path.basename(input), seconds: Math.round((Date.now() - t0) / 1000),
    clock: { first: fmt(first), last: fmt(last) },
    messages: Object.fromEntries([...msgs].sort((a, b) => b[1] - a[1])),
    gameEvents: Object.fromEntries([...events].sort((a, b) => b[1] - a[1])),
    currency: Object.fromEntries([...cur].sort((a, b) => b[1].n - a[1].n).map(([k, c]) => [k, { n: c.n, gain: c.gain, loss: c.loss, users: c.users.size, withVictim: c.withVictim }])),
    playerSlots: Object.fromEntries([...slots].map(([k, s]) => [k, [...s].sort((a, b) => a - b)])),
    controllerStatsChanged: Object.fromEntries([...changed].map(([k, s]) => [k, s.size])),
    gameRulesAtEnd: { ...rulesSeen, gameState: [...rulesSeen.gameState] },
    liveEntityClassesAtEnd: classes.size,
};
writeFileSync(out, JSON.stringify(result, null, 1));
console.log(JSON.stringify({ ...result, messages: Object.keys(result.messages).length + ' types', gameEvents: result.gameEvents }, null, 1));
process.exit(0);
