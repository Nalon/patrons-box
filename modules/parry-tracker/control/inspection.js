// @ts-check
// Match report: every player's parry tally, by team, and every parry in the match. With several matches selected the
// page shows compare.js instead.
import { connect, ui } from '/sdk/module.js';
import { compareMatches } from './compare.js';
import { deathNote, deathSeconds, parriedBy, percents, split, tallyOf } from '../sources/parry.js';

const theme = new URLSearchParams(location.search).get('theme');
if (theme) document.documentElement.dataset.theme = theme;

/** @type {import('/sdk/module.js').ModuleClient<import('../server/index.js').State>} */
const m = await connect();
const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const n = (/** @type {number} */ value) => (Math.round(value) === 0 ? '<span class="zero">0</span>' : ui.number(Math.round(value)));
const nameOf = (/** @type {number | null} */ player) => player ? m.players.get(player)?.name ?? `Player ${player}` : 'Unknown';
const who = (/** @type {number | null} */ player, extra = '') => {
    const p = player ? m.players.get(player) : undefined;
    const icon = p ? ui.heroIcon(p.hero) : '';
    return `<span class="who" style="--ring:${ui.teamColor(p?.team ?? null)}">${icon ? `<img alt="" src="${icon}">` : ''}${ui.escape(nameOf(player))}${extra}</span>`;
};

function draw() {
    const pc = percents(m.settings);
    $('ampHead').textContent = `+${pc.parry}% part`;
    $('ampHead2').textContent = `+${pc.parry}% part`;
    const reb = (/** @type {number} */ value) => value >= 0.5 ? n(value) : '<span class="muted">–</span>';
    const parries = m.state?.parries ?? [];
    $('deathHead').title = `Died while parried or within ${deathSeconds(m.state)} s after`;

    $('players').querySelector('tbody').innerHTML = [2, 3].map((team) => {
        const rows = m.players.team(team).map((p) => ({ p, t: tallyOf(m.state, p.player) }))
            .sort((a, b) => b.t.count - a.t.count || b.t.damage - a.t.damage || a.p.player - b.p.player);
        if (!rows.length) return '';
        const sum = (/** @type {'count' | 'damage' | 'deaths' | 'landed' | 'caused'} */ key) => rows.reduce((total, r) => total + r.t[key], 0);
        const color = ui.teamColor(team);
        const teamParts = rows.map((r) => split(r.t, pc)).reduce((a, s) => ({ parry: a.parry + s.parry, rebuttal: a.rebuttal + s.rebuttal }), { parry: 0, rebuttal: 0 });
        return `<tr class="team-row" style="--team:${color}"><td>${ui.escape(ui.teamName(team, m.match))}</td><td class="num">${n(sum('count'))}</td><td class="num${sum('deaths') ? ' death' : ''}">${n(sum('deaths'))}</td><td></td>`
            + `<td class="num">${n(sum('damage'))}</td><td class="num amp">${n(teamParts.parry)}</td><td class="num reb">${reb(teamParts.rebuttal)}</td><td class="num">${n(sum('landed'))}</td><td class="num">${n(sum('caused'))}</td></tr>`
            + rows.map(({ p, t }) => `<tr style="--team:${color}"><td>${who(p.player)}</td><td class="num">${n(t.count)}</td><td class="num${t.deaths ? ' death' : ''}">${n(t.deaths)}</td>`
                + `<td>${parriedBy(m.state, p.player).map((row) => who(row.parrier || null, ` <span class="muted">×${row.count} · ${n(row.damage)}${row.deaths ? ` · <span class="death">${row.deaths} †</span>` : ''}</span>`)).join('') || '<span class="muted">–</span>'}</td>`
                + `<td class="num">${n(t.damage)}</td><td class="num amp">${n(split(t, pc).parry)}</td><td class="num reb">${reb(split(t, pc).rebuttal)}</td><td class="num">${n(t.landed)}</td><td class="num">${n(t.caused)}</td></tr>`).join('');
    }).join('');

    $('parries').querySelector('tbody').innerHTML = parries.map((parry) => {
        const victim = m.players.get(parry.victim);
        const open = m.state?.active?.[parry.victim] && !parry.seconds;
        return `<tr style="--team:${ui.teamColor(victim?.team ?? null)}"><td>${ui.clock(parry.clock)}</td><td>${who(parry.victim)}</td><td>${who(parry.parrier)}</td>`
            + `<td class="num">${open ? 'now' : parry.seconds.toFixed(2)}</td><td class="num">${parry.hits}</td><td class="num">${n(parry.damage)}</td>`
            + `<td class="num amp">${n(split(parry, pc).parry)}</td><td class="num reb">${reb(split(parry, pc).rebuttal)}</td>`
            + `<td class="death">${parry.death ? `† ${ui.escape(deathNote(parry))}${parry.death.killer ? ` (killed by ${ui.escape(nameOf(parry.death.killer))})` : ''}` : ''}</td></tr>`;
    }).join('') || '<tr><td colspan="9" class="muted">No parries yet</td></tr>';

    const damage = parries.reduce((sum, p) => sum + p.damage, 0);
    const all = split({ damage, reflect: parries.reduce((s, p) => s + (p.reflect ?? 0), 0), buffed: parries.reduce((s, p) => s + (p.buffed ?? 0), 0) }, pc);
    const deaths = parries.filter((p) => p.death).length;
    const tile = (/** @type {string} */ label, /** @type {string} */ value, accent = '', note = '') =>
        `<div class="tile"${accent ? ` style="--accent:var(${accent})"` : ''}><span>${label}</span><b>${value}</b>${note ? `<small>${note}</small>` : ''}</div>`;
    $('summary').innerHTML = parries.length
        ? tile('Parries', n(parries.length))
            + tile('Parry deaths', n(deaths), '--death', parries.length ? `${Math.round((deaths / parries.length) * 100)}% of parries` : '')
            + tile('Damage taken', n(damage), '', 'while parried')
            + tile(`+${pc.parry}% part`, n(all.parry), '--amp', 'from the parry')
            + (all.rebuttal >= 0.5 ? tile('Rebuttal', n(all.rebuttal), '--reb', 'returned and buffed') : '')
        : '';
    $('teams').innerHTML = m.match
        ? `<span class="t2">${ui.escape(ui.teamName(2, m.match))}</span> vs <span class="t3">${ui.escape(ui.teamName(3, m.match))}</span>`
        : 'Parry report';
    $('clock').innerHTML = m.match ? `As of <b>${ui.clock(m.match.displayClock)}</b>` : '';
    $('status').textContent = m.error ?? (!m.match ? 'No match selected' : !m.players.all().length ? 'No players in this recording' : '');
}

let queued = false;
const redraw = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; draw(); });
};
if (m.matches.length > 1) {
    await compareMatches(m, /** @type {HTMLElement} */ (document.querySelector('main'))).catch((error) => { $('status').textContent = error.message; });
} else {
    for (const event of ['$state', '$settings', '$match', '$reset', '$error', 'players']) m.on(event, redraw);
    draw();
}
