// @ts-check
// Soul report: the saved soul-bag tallies of one match, in the look of the broadcast sources (sources/overlay.*).
//   Header      title, team names, the Total Soul Swing and the "Tracking since" note (late join)
//   Team cards  each team's Net, its bag stats, and a bar of where its dropped souls went
//   Biggest     the biggest drop by each team: amount, dropper, when, what became of it, who made the kill
//   Players     one table per team; click a column heading to sort
// With several matches selected the page shows compare.js instead.
import { connect, ui } from '/sdk/module.js';
import { compareMatches } from './compare.js';

const theme = new URLSearchParams(location.search).get('theme');
document.documentElement.dataset.theme = theme === 'hidden-king' ? theme : 'archmother';

const root = /** @type {HTMLElement} */ (document.getElementById('root'));
const TEAMS = [2, 3];

// Player table columns, in the overlay's groups and colours. `bags`: the bag-count field shown under the number.
const COLUMNS = [
    { key: 'picked', label: 'Picked up', cls: 'pick', bags: 'pickedBags' },
    { key: 'dropped', label: 'Dropped', cls: 'drop', bags: 'droppedBags', gap: true },
    { key: 'stolen', label: 'Stolen', cls: 'steal', bags: 'stolenBags' },
    { key: 'recovered', label: 'Recovered', cls: 'recov', bags: 'recoveredBags' },
    { key: 'lostToEnemy', label: 'Lost to enemy', cls: 'lost', bags: 'lostToEnemyBags' },
    { key: 'expired', label: 'Expired', cls: 'muted', bags: 'expiredBags' },
    { key: 'onGround', label: 'On ground', cls: 'muted', bags: 'onGroundBags' },
    { key: 'lost', label: 'Lost', cls: 'lost', bags: 'lostBags', gap: true },
    { key: 'net', label: 'Net', cls: 'net' },
];
// Where a team's dropped souls went: dropped = recovered + lost to enemy + expired + on ground.
const FATES = [
    { key: 'recovered', label: 'Recovered', cls: 'recov' },
    { key: 'lostToEnemy', label: 'Lost to enemy', cls: 'lost' },
    { key: 'expired', label: 'Expired', cls: 'expired' },
    { key: 'onGround', label: 'On ground', cls: 'ground' },
];
const OUTCOMES = {
    stolen: ['o-stolen', 'Stolen by'], recovered: ['o-recov', 'Recovered by'], picked: ['o-picked', 'Picked up by'],
    expired: ['o-expired', 'Expired: nobody picked it up'], onGround: ['o-ground', 'Still on the ground'],
    unclaimed: ['o-ground', 'Never picked up'],
};

let sort = { key: 'net', dir: -1 };
/** @type {import('/sdk/module.js').ModuleClient | null} */
let tracker = null;

const n = (v) => (Number.isFinite(v) ? v : 0);
const pct = (part, whole) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—');
const num = (v) => (n(v) === 0 ? '<span class="zero">0</span>' : ui.number(n(v)));
const signed = (v) => { v = n(v); return `<span class="${v > 0 ? 'pos' : v < 0 ? 'neg' : 'zero'}">${v > 0 ? '+' : ''}${ui.number(v)}</span>`; };
const heroIcon = (hero, alt = '') => { const src = ui.heroIcon(hero); return src ? `<img class="hero" src="${src}" alt="${ui.escape(alt)}" title="${ui.escape(alt)}">` : ''; };
const teamName = (t) => ui.escape(tracker?.match?.teamNames?.[t] ?? `Team ${t}`);
const bagCount = (count) => (n(count) ? `<span class="bags">${n(count)} ${n(count) === 1 ? 'bag' : 'bags'}</span>` : '');

function header(state) {
    const t = state.teams ?? {};
    const n2 = n(t[2]?.net), n3 = n(t[3]?.net);
    const lead = n2 === n3 ? null : n2 > n3 ? 2 : 3;
    const swing = lead === null
        ? '<b>Even</b>'
        : `<b style="color: var(--team${lead})">${teamName(lead)}</b> <b class="pos">+${ui.number(Math.abs(n2 - n3))}</b>`;
    const late = state.trackingFrom != null && state.trackingFrom >= 60 ? `<span class="note">Tracking since ${ui.clock(state.trackingFrom)}</span>` : '';
    const clock = tracker?.match?.displayClock;
    return `<header class="panel head">
      <i class="bar"></i>
      <div class="about"><h1>Soul Bags</h1><p><span class="t2">${teamName(2)}</span> vs <span class="t3">${teamName(3)}</span>${clock != null ? ` · to ${ui.clock(clock)}` : ''}</p></div>
      <div class="swing" title="${teamName(2)} net ${ui.number(n2)} · ${teamName(3)} net ${ui.number(n3)}"><span>Total Soul Swing</span><div>${swing}</div></div>
      ${late}
    </header>`;
}

function teamCard(t, team = {}) {
    const dropped = n(team.dropped);
    const segments = FATES.map((f) => n(team[f.key]) > 0
        ? `<i class="seg ${f.cls}" style="flex-grow: ${n(team[f.key])}" title="${f.label}: ${ui.number(n(team[f.key]))} (${pct(n(team[f.key]), dropped)})"></i>` : '').join('');
    const key = FATES.map((f) => `<li class="${f.cls}${n(team[f.key]) ? '' : ' none'}"><i></i>${f.label}<b>${ui.number(n(team[f.key]))}</b><small>${pct(n(team[f.key]), dropped)}</small></li>`).join('');
    const stat = (label, key, cls) => `<div class="stat"><span>${label}</span><b class="c-${cls}">${num(team[key])}</b>${bagCount(team[key + 'Bags'])}</div>`;
    return `<section class="panel team t${t}">
      <div class="team-top"><h2>${teamName(t)}</h2><div class="net"><span>Net</span><b>${signed(team.net)}</b></div></div>
      <div class="stats">${stat('Picked up', 'picked', 'pick')}${stat('Dropped', 'dropped', 'drop')}${stat('Stolen', 'stolen', 'steal')}${stat('Lost', 'lost', 'lost')}</div>
      <div class="fate-head"><span>Where their dropped souls went</span><b>${ui.number(dropped)}</b></div>
      <div class="fate-bar">${segments || '<i class="seg empty"></i>'}</div>
      <ul class="fate-key">${key}</ul>
    </section>`;
}

function biggestCard(t, b) {
    const title = `<div class="card-head"><i class="bar" style="--from: var(--team${t}); --to: var(--team${b?.picker?.team && ['stolen', 'recovered', 'picked'].includes(b.outcome) ? b.picker.team : t})"></i><div><h3>Biggest drop</h3><p>by ${teamName(t)}</p></div></div>`;
    if (!b) return `<section class="panel biggest t${t}">${title}<p class="none">No bags dropped</p></section>`;
    const who = (p) => `<span class="who"${p?.team ? ` style="--team: var(--team${p.team})"` : ''}>${heroIcon(p?.hero)}<span class="player-name">${ui.escape(p?.name ?? 'Unknown player')}</span></span>`;
    const claimed = ['stolen', 'recovered', 'picked'].includes(b.outcome);
    const [cls, text] = OUTCOMES[b.outcome] ?? OUTCOMES.onGround;
    const killers = b.killers?.length
        ? `<div class="line mugged"><span>Mugged by</span>${b.killers.map((k) => heroIcon(k.hero, k.name ?? '')).join('')}${b.killSouls > 0 ? `<span class="kill-souls"><i class="soul-icon"></i>${ui.number(b.killSouls)}<small>for the kill</small></span>` : ''}</div>` : '';
    return `<section class="panel biggest t${t}">${title}
      <div class="amount"><i class="soul-icon"></i>${ui.number(b.amount)}</div>
      <div class="line"><span>dropped by</span>${who(b.dropper)}${b.clock != null && b.clock >= 0 ? `<span class="at">at <b>${ui.clock(b.clock)}</b></span>` : ''}</div>
      <div class="line"><span class="${cls}">${text}</span>${claimed && b.picker ? who(b.picker) : ''}</div>
      ${killers}
    </section>`;
}

function playerTable(t, players, totals = {}) {
    const ps = players.filter((p) => p.team === t).sort((a, b) => sort.dir * (n(a[sort.key]) - n(b[sort.key])) || String(a.name).localeCompare(String(b.name)));
    const cells = (row) => COLUMNS.map((c) => `<td class="c-${c.cls}${c.gap ? ' gap' : ''}">${c.key === 'net' ? signed(row.net) : num(row[c.key])}${c.bags ? bagCount(row[c.bags]) : ''}</td>`).join('');
    const heads = COLUMNS.map((c) => {
        const active = sort.key === c.key;
        return `<th scope="col" class="${c.gap ? 'gap' : ''}" aria-sort="${active ? (sort.dir < 0 ? 'descending' : 'ascending') : 'none'}"><button type="button" data-sort="${c.key}">${c.label}${active ? `<i>${sort.dir < 0 ? '▼' : '▲'}</i>` : ''}</button></th>`;
    }).join('');
    return `<section class="panel players t${t}">
      <h2>${teamName(t)}</h2>
      <div class="scroll"><table>
        <thead><tr><th scope="col" class="name-col">Player</th>${heads}</tr></thead>
        <tbody>${ps.map((p) => `<tr class="row"><th scope="row" class="name">${heroIcon(p.hero)}<span>${ui.escape(p.name ?? '')}</span></th>${cells(p)}</tr>`).join('')}</tbody>
        <tfoot><tr class="total"><th scope="row">Team total</th>${cells(totals)}</tr></tfoot>
      </table></div>
    </section>`;
}

function render() {
    const state = tracker?.state;
    const players = state?.players ?? [];
    if (!players.length) {
        root.innerHTML = `<p id="status" role="status">${ui.escape(tracker?.error ?? 'No player tallies for this match.')}</p>`;
        return;
    }
    const teams = state.teams ?? {};
    root.innerHTML = `${header(state)}
      <div class="grid two">${TEAMS.map((t) => teamCard(t, teams[t])).join('')}</div>
      <div class="grid two">${TEAMS.map((t) => biggestCard(t, state.biggest?.[t] ?? null)).join('')}</div>
      ${TEAMS.map((t) => playerTable(t, players, teams[t])).join('')}
      <p class="foot">Net = picked up − dropped. Lost = own drops the own team did not recover (lost to enemy + expired + on ground). Small counts are bags.</p>`;
}

root.addEventListener('click', (event) => {
    const button = /** @type {HTMLElement} */ (event.target).closest?.('[data-sort]');
    if (!button) return;
    const key = button.getAttribute('data-sort');
    sort = sort.key === key ? { key, dir: -sort.dir } : { key, dir: -1 };
    render();
});
root.addEventListener('error', (event) => { if (/** @type {HTMLElement} */ (event.target).tagName === 'IMG') /** @type {HTMLElement} */ (event.target).remove(); }, true);

try {
    tracker = await connect();
    if (tracker.matches.length > 1) await compareMatches(tracker, root);
    else {
        for (const event of ['$state', '$match', '$error', '$reset']) tracker.on(event, render);
        render();
    }
} catch (error) {
    root.innerHTML = `<p id="status" role="status">${ui.escape(error?.message ?? String(error))}</p>`;
}
