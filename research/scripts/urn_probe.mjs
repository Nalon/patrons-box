// Soul Urn probe: logs the lifecycle of the urn entities (CCitadelItemPickupIdol, its return triggers and the
// Golden Idol ability) and every urn-related message in a replay or recorded broadcast, to check how the game
// represents spawn, pickup, drop, steal and delivery. Updates are logged only when a watched field changes.
//
//   node research/scripts/urn_probe.mjs demo <file> | archive <data/matchId_key>
import { InterceptorStage } from 'deadem';
import { ArchivingGateway, createDetectors, Engine, LiveBroadcastAgent, openDemo, field } from '@patrons-box/core';
import { archiveFragments } from '../../packages/core/src/storage/match-layout.js';

const [kind, input] = process.argv.slice(2);
const engine = new Engine(createDetectors());
const clock = () => { const s = Math.round(engine.clockOf(engine.tick) ?? 0); return `${engine.ctx?.tick ?? '?'} ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const WATCH = ['m_hTargetPlayer', 'CBodyComponent.m_hParent', 'm_hOwner', 'm_hOwnerEntity', 'm_nCurrencyValue', 'm_bDisabled', 'm_iTeamNum'];
const last = new Map();
const changedPaths = new Map();
const snapshot = (e) => Object.fromEntries(WATCH.map((path) => [path.replace(/^.*\./, ''), field(e, path)]).filter(([, v]) => v !== undefined));
const pawnOwner = (handle) => {
    if (!Number.isInteger(handle) || (handle & 0xffffff) === 0xffffff) return null;
    const ent = engine.demo.getEntity(handle & 0x3fff);
    return ent ? `${ent.class.name}#${ent.index}` : `#${handle & 0x3fff}`;
};

engine.parser.registerPostInterceptor(InterceptorStage.ENTITY_PACKET, (_p, _m, events) => {
    for (const event of events) {
        const entity = event.entity ?? event._entity;
        const name = entity?.class?.name ?? '';
        if (!/Idol/i.test(name)) continue;
        const op = String((event.operation ?? event._operation)?._code ?? '?');
        const key = `${name}#${entity.index}:${entity.serial}`;
        const now = JSON.stringify(snapshot(entity));
        if (op === 'UPDATE') {
            const paths = (event.changes ?? event._changes ?? []).map((c) => c.path ?? c._path ?? c.name ?? String(c)).sort().join(',');
            if (paths && !changedPaths.has(`${name}|${paths}`)) { changedPaths.set(`${name}|${paths}`, true); console.log(clock(), 'FIELDS', name, paths.slice(0, 300)); }
            if (last.get(key) === now) continue;
        }
        last.set(key, now);
        const s = snapshot(entity);
        const owners = ['m_hOwnerEntity', 'm_hOwner', 'm_hTargetPlayer', 'm_hParent'].map((k) => s[k] !== undefined && pawnOwner(s[k]) ? `${k}→${pawnOwner(s[k])}` : null).filter(Boolean);
        console.log(clock(), op, key, now, owners.join(' '));
    }
});
engine.parser.registerPostInterceptor(InterceptorStage.MESSAGE_PACKET, (_p, message) => {
    const code = message.type?.code ?? '';
    if (/Idol|Urn/i.test(code)) console.log(clock(), 'MSG', code, JSON.stringify(message.data));
});

engine.on('event', (e) => { if (e.type === 'objectives' && /urn/.test(e.kind ?? '')) console.log(clock(), 'EVENT', JSON.stringify(e)); });

if (kind === 'demo') await engine.runDemo(openDemo(input));
else {
    const gateway = new ArchivingGateway({ scheme: 'http', base: 'offline', dir: archiveFragments(input), offline: true });
    await engine.runBroadcast(new LiveBroadcastAgent(gateway, 'urn-probe', { onStatus: () => {} }).stream());
}
