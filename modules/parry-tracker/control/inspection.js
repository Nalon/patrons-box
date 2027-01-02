// @ts-check
// Match report: every player's parry tally, by team, and every parry in the match. With several matches selected the
// page shows a combined report plus one full report per match (control/compare.js).
import { connect, ui } from '/sdk/module.js';
import { compareMatches } from './compare.js';
import { deathNote, deathSeconds, parriedBy, percents, REBUTTAL, split, tallyOf } from '../sources/parry.js';

const theme = new URLSearchParams(location.search).get('theme');
document.documentElement.dataset.theme = theme === 'hidden-king' ? theme : 'archmother';

/** @type {import('/sdk/module.js').ModuleClient<import('../server/index.js').State>} */
const m = await connect();
const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const n = (/** @type {number} */ value) => (Math.round(value) === 0 ? '<span class="zero">0</span>' : ui.number(Math.round(value)));
const nameOf = (/** @type {number | null} */ player) => player ? m.players.get(player)?.name ?? `Player ${player}` : 'Unknown';
const who = (/** @type {number | null} */ player, detail = '', clock = /** @type {number | null | undefined} */ (undefined)) => {
    const p = player ? m.players.get(player) : undefined;
    const icon = p ? ui.heroIcon(p.hero) : '';
    const hero = ui.escape(ui.heroName(p?.hero));
    const id = player && Number.isInteger(Number(player)) ? Number(player) : 0;
    const attrs = id > 0
        ? ` data-player="${id}"${clock != null && Number.isFinite(Number(clock)) ? ` data-clock="${Number(clock)}"` : ''}`
        : '';
    return `<span class="player${p ? ` team-${p.team}` : ''}"${attrs}>${icon ? `<img class="hero" src="${icon}" alt="${hero}" title="${hero}">` : ''}<span>${ui.escape(nameOf(player))}</span>${detail ? `<span class="detail">${detail}</span>` : ''}</span>`;
};

function draw() {
    const pc = percents(m.settings);
    $('ampHead').textContent = `+${pc.parry}% part`;
    $('ampHead2').textContent = `+${pc.parry}% part`;
    $('rebuttalHead').textContent = $('rebuttalHead2').textContent = REBUTTAL;
    $('rebuttalHead').title = `${REBUTTAL}'s returned hits plus its damage buff`;
    $('rebuttalHead2').title = `${REBUTTAL}'s returned hit plus its damage buff`;
    const reb = (/** @type {number} */ value) => value >= 0.5 ? n(value) : '<span class="zero">–</span>';
    const parries = m.state?.parries ?? [];
    $('deathHead').title = `Died while parried or within ${deathSeconds(m.state)} s after`;

    $('players').querySelector('tbody').innerHTML = [2, 3].map((team) => {
        const rows = m.players.team(team).map((p) => ({ p, t: tallyOf(m.state, p.player) }))
            .sort((a, b) => b.t.count - a.t.count || b.t.damage - a.t.damage || a.p.player - b.p.player);
        if (!rows.length) return '';
        const sum = (/** @type {'count' | 'damage' | 'deaths' | 'landed' | 'caused'} */ key) => rows.reduce((total, r) => total + r.t[key], 0);
        const teamParts = rows.map((r) => split(r.t, pc)).reduce((a, s) => ({ parry: a.parry + s.parry, rebuttal: a.rebuttal + s.rebuttal }), { parry: 0, rebuttal: 0 });
        return `<tr class="group team-${team}"><th scope="row"><span class="team-name">${ui.escape(ui.teamName(team, m.match))}</span></th><td class="num">${n(sum('count'))}</td><td class="num${sum('deaths') ? ' death' : ''}">${n(sum('deaths'))}</td><td></td>`
            + `<td class="num">${n(sum('damage'))}</td><td class="num amp">${n(teamParts.parry)}</td><td class="num reb">${reb(teamParts.rebuttal)}</td><td class="num">${n(sum('landed'))}</td><td class="num">${n(sum('caused'))}</td></tr>`
            + rows.map(({ p, t }) => `<tr><th scope="row">${who(p.player)}</th><td class="num">${n(t.count)}</td><td class="num${t.deaths ? ' death' : ''}">${n(t.deaths)}</td>`
                + `<td><div class="by">${parriedBy(m.state, p.player).map((row) => who(row.parrier || null, `×${row.count} · ${n(row.damage)}${row.deaths ? ` · <span class="death">${row.deaths} †</span>` : ''}`)).join('') || '<span class="zero">–</span>'}</div></td>`
                + `<td class="num">${n(t.damage)}</td><td class="num amp">${n(split(t, pc).parry)}</td><td class="num reb">${reb(split(t, pc).rebuttal)}</td><td class="num">${n(t.landed)}</td><td class="num">${n(t.caused)}</td></tr>`).join('');
    }).join('');

    $('parries').querySelector('tbody').innerHTML = parries.map((parry) => {
        const open = m.state?.active?.[parry.victim] && !parry.seconds;
        const at = parry.clock;
        return `<tr><td class="muted">${ui.clock(parry.clock)}</td><td>${who(parry.victim, '', at)}</td><td>${who(parry.parrier, '', at)}</td>`
            + `<td class="num">${open ? 'now' : parry.seconds.toFixed(2)}</td><td class="num">${parry.hits}</td><td class="num">${n(parry.damage)}</td>`
            + `<td class="num amp">${n(split(parry, pc).parry)}</td><td class="num reb">${reb(split(parry, pc).rebuttal)}</td>`
            + `<td class="death">${parry.death ? `† ${ui.escape(deathNote(parry))}${parry.death.killer ? ` (killed by ${ui.escape(nameOf(parry.death.killer))})` : ''}` : ''}</td></tr>`;
    }).join('') || '<tr><td colspan="9" class="muted">No parries yet</td></tr>';

    const damage = parries.reduce((sum, p) => sum + p.damage, 0);
    const all = split({ damage, reflect: parries.reduce((s, p) => s + (p.reflect ?? 0), 0), buffed: parries.reduce((s, p) => s + (p.buffed ?? 0), 0) }, pc);
    const deaths = parries.filter((p) => p.death).length;
    const stat = (/** @type {string} */ label, /** @type {string} */ value, tone = '', note = '') =>
        `<div class="stat"><span class="label">${label}</span><b class="${tone}">${value}</b>${note ? `<small>${note}</small>` : ''}</div>`;
    $('summary').hidden = !parries.length;
    $('summary').innerHTML = parries.length
        ? stat('Parries', n(parries.length))
            + stat('Parry deaths', n(deaths), 'death', parries.length ? `${Math.round((deaths / parries.length) * 100)}% of parries` : '')
            + stat('Damage taken', n(damage), '', 'while parried')
            + stat(`+${pc.parry}% part`, n(all.parry), 'amp', 'from the parry')
            + (all.rebuttal >= 0.5 ? stat(ui.escape(REBUTTAL), n(all.rebuttal), 'reb', 'returned and buffed') : '')
        : '';
    $('teams').innerHTML = m.match
        ? `<span class="team-2 team-name">${ui.escape(ui.teamName(2, m.match))}</span> vs <span class="team-3 team-name">${ui.escape(ui.teamName(3, m.match))}</span>`
        : 'Parry report';
    $('clock').innerHTML = m.match ? `<span class="label">As of</span><b>${ui.clock(m.match.displayClock)}</b>` : '';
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
    const hover = ui.buildHover(m);
    // Players summary + "Parried by" chips: Final build. Every-parry timeline: build at that parry's clock.
    hover.bind(/** @type {HTMLElement} */ (document.querySelector('main')), {
        clock: (el) => {
            const raw = el.getAttribute('data-clock');
            if (raw == null || raw === '') return null;
            const value = Number(raw);
            return Number.isFinite(value) ? value : null;
        },
    });
    for (const event of ['$state', '$settings', '$match', '$reset', '$error', 'players']) m.on(event, redraw);
    draw();
}
