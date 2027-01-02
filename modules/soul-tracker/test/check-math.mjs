// Checks the soul-bag math of saved matches: npm run check-math -- data/<match> [data/<match> ...]
// Replays each events.jsonl through the tallies and tests that everything adds up (picked = stolen +
// recovered, one team's stolen = the other's lost to enemy, lost = lost to enemy + expired + on ground,
// dropped = lost + recovered, net = stolen - lost, team nets sum to <= 0, state.json = event log).
import { readFileSync, existsSync } from 'node:fs';
import { BAG_EXPIRE_MIN_SECONDS, eventLogFile, moduleFile, TICK_RATE } from '@patrons-box/core';
import { BagStats } from '@patrons-box/sdk/bag-stats.js';
for (const dir of process.argv.slice(2)) {
  const eventsFile = eventLogFile(dir);
  const stateFile = moduleFile(dir, 'soul-tracker', 'state.json');
  if (!existsSync(eventsFile)) {
    console.log(`\n== ${dir}: no events.jsonl`);
    process.exitCode = 1;
    continue;
  }
  const events = readFileSync(eventsFile, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const s = new BagStats(); s.rebuild(events); const snap = s.snapshot();
  const team = new Map(snap.players.map((p) => [p.player, p.team]));
  // Bag ledger straight from the events.
  // Bag entities are pooled: the same id is reused, so keep a list and attach claims to the latest open bag.
  const list = []; const latest = new Map(); let n = 0;
  for (const e of events) {
    if (e.type === 'bag_drop') { const b = { amount: e.amount, dropper: e.dropper, state: 'open', tick: e.tick }; list.push(b); latest.set(e.bag, b); }
    if (e.type === 'bag_claim') { let b = latest.get(e.bag); if (!b || b.state !== 'open') { b = { amount: e.amount, dropper: e.dropper, preexisting: true }; list.push(b); } Object.assign(b, { state: 'claimed', picker: e.picker, outcome: e.outcome, claimAmount: e.amount }); }
    // Expired only if it timed out; removed sooner (e.g. game over) = still counted on the ground, never picked up.
    if (e.type === 'bag_expire') { const b = latest.get(e.bag); if (b && b.state === 'open') { if (e.tick - b.tick >= BAG_EXPIRE_MIN_SECONDS * TICK_RATE) b.state = 'expired'; else { b.removedEarly = true; latest.delete(e.bag); } } else if (e.preexisting) list.push({ amount: e.amount, dropper: e.dropper, state: 'expired', preexisting: true }); }
  }
  const bags = new Map(list.map((b) => [n++, b]));
  const nullDrops = list.filter((b) => b.dropper == null && !b.preexisting).length;
  const manual = events.filter((e) => e.type === 'tally_reset' || e.type === 'tally_correction').length;
  const counts = {}; for (const b of bags.values()) counts[b.state ?? 'claimed-preexisting'] = (counts[b.state] ?? 0) + 1;
  const out = [];
  const ok = (name, cond, detail = '') => out.push(`${cond ? 'OK  ' : 'FAIL'} ${name}${detail ? '  ' + detail : ''}`);
  const T = snap.teams;
  for (const p of snap.players) {
    const unknown = [...bags.values()].filter((b) => b.state === 'claimed' && b.picker === p.player && b.outcome === 'unknown').reduce((a, b) => a + b.claimAmount, 0);
    if (p.picked !== p.stolen + p.recovered + unknown) ok(`player ${p.name}: picked = stolen + recovered (+unknown)`, false, `${p.picked} vs ${p.stolen}+${p.recovered}+${unknown}`);
    if (p.pickedBags < p.stolenBags + p.recoveredBags) ok(`player ${p.name}: bag counts`, false);
  }
  ok('every player: picked = stolen + recovered (+unknown outcome)', !out.some((l) => l.startsWith('FAIL')));
  ok('team 2 stolen = team 3 lost to enemy', T[2].stolen === T[3].lostToEnemy, `${T[2].stolen} / ${T[3].lostToEnemy}`);
  ok('team 3 stolen = team 2 lost to enemy', T[3].stolen === T[2].lostToEnemy, `${T[3].stolen} / ${T[2].lostToEnemy}`);
  ok('bag counts: stolen bags = enemy lost bags', T[2].stolenBags === T[3].lostToEnemyBags && T[3].stolenBags === T[2].lostToEnemyBags);
  for (const t of [2, 3]) {
    const open = [...bags.values()].filter((b) => team.get(b.dropper) === t && b.state === 'open' && !b.preexisting).reduce((a, b) => a + b.amount, 0);
    const expired = [...bags.values()].filter((b) => team.get(b.dropper) === t && b.state === 'expired').reduce((a, b) => a + b.amount, 0);
    ok(`team ${t}: lost = lost to enemy + expired + on ground`, T[t].lost === T[t].lostToEnemy + expired + open && T[t].expired === expired && T[t].lostBags === T[t].lostToEnemyBags + T[t].expiredBags + T[t].onGroundBags, `${T[t].lost} = ${T[t].lostToEnemy} + ${expired} + ${open}`);
    const recoveredOwn = [...bags.values()].filter((b) => b.state === 'claimed' && b.outcome === 'recovered' && team.get(b.dropper) === t).reduce((a, b) => a + b.claimAmount, 0);
    ok(`team ${t}: on ground = bags still lying there`, T[t].onGround === open, `${T[t].onGround} = ${open}`);
    ok(`team ${t}: dropped = lost + recovered by own team`, T[t].dropped === T[t].lost + recoveredOwn, `${T[t].dropped} = ${T[t].lost} + ${recoveredOwn}`);
    ok(`team ${t}: net = stolen - lost`, T[t].net === T[t].stolen - T[t].lost, `${T[t].net} = ${T[t].stolen} - ${T[t].lost}`);
  }
  ok('both nets add up to <= 0', T[2].net + T[3].net <= 0, `${T[2].net} + ${T[3].net} = ${T[2].net + T[3].net}`);
  const saved = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : null;
  if (saved) {
    const same = ['dropped', 'picked', 'stolen', 'recovered', 'lostToEnemy', 'net'].every((k) => saved.teams[2][k] === T[2][k] && saved.teams[3][k] === T[3][k]);
    // Only bags dropped before tracking are counted differently by older rules; any other difference is a real one.
    if (!same && saved.rules !== snap.rules && list.some((b) => b.preexisting)) out.push(`NOTE saved state.json uses older counting rules (${saved.rules ?? 'unknown'}, now ${snap.rules})`);
    else ok('saved state.json matches the event log', same);
  }
  const preex = [...bags.values()].filter((b) => b.preexisting).length;
  console.log(`\n== ${dir.split(/[\\/]/).pop()}  bags: ${bags.size} (${JSON.stringify(counts)}${preex ? `, ${preex} dropped before tracking began` : ''})${manual ? `, ${manual} producer fixes` : ''}${nullDrops ? `, ${nullDrops} with unknown dropper` : ''}`);
  console.log(`   team 2: dropped ${T[2].dropped} picked ${T[2].picked} stolen ${T[2].stolen} recovered ${T[2].recovered} lost ${T[2].lost} (to enemy ${T[2].lostToEnemy}, expired ${T[2].expired}, on ground ${T[2].onGround}) net ${T[2].net}`);
  console.log(`   team 3: dropped ${T[3].dropped} picked ${T[3].picked} stolen ${T[3].stolen} recovered ${T[3].recovered} lost ${T[3].lost} (to enemy ${T[3].lostToEnemy}, expired ${T[3].expired}, on ground ${T[3].onGround}) net ${T[3].net}`);
  for (const l of out) console.log('   ' + l);
  if (out.some((l) => l.startsWith('FAIL'))) process.exitCode = 1;
}
