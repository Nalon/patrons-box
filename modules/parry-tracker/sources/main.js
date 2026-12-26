// @ts-check
// Two sources on one page: "player" (one player's parries) and "team" (one team's players, or both teams).
import { connect, ui } from '/sdk/module.js';
import { deathNote, deathSeconds, parriedBy, parriesOf, percents, REBUTTAL, split, tallyOf } from './parry.js';

/** @type {import('/sdk/module.js').ModuleClient<import('../server/index.js').State>} */
const m = await connect();
ui.theme(m.options.theme);
ui.fit(document.querySelector('main') ?? undefined);

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
ui.statsAsOf(m, $('clock'));
const teamView = m.source === 'team';
document.body.classList.add(teamView ? 'view-team' : 'view-player');
/** Parries the player view has room for; a line under them counts the earlier ones. */
const SHOWN = 5;
/** The team view's optional columns (and their team totals). */
const showBonus = m.options.bonus !== '0', showRebuttal = m.options.rebuttal !== '0';
if (teamView) {
    document.body.classList.toggle('no-bonus', !showBonus);
    document.body.classList.toggle('no-rebuttal', !showRebuttal);
}

/** URL option first, then the producer's setting. */
function choice(/** @type {string} */ option, /** @type {string} */ setting) {
    const value = m.options[option];
    return value === '' || value == null ? m.settings[setting] : value;
}
const teamColor = (/** @type {number | undefined} */ team) => team === 2 || team === 3 ? `var(--team-${team})` : 'var(--muted)';
const n = (/** @type {number} */ value) => ui.number(Math.round(value));
const heroImg = (/** @type {any} */ p, size = '') => {
    const icon = p ? ui.heroIcon(p.hero) : '';
    const hero = ui.escape(ui.heroName(p?.hero));
    return icon ? `<img class="hero${size}" alt="${hero}" src="${icon}">` : `<span class="hero${size} blank"></span>`;
};
const nameOf = (/** @type {number} */ player) => player ? m.players.get(player)?.name ?? `Player ${player}` : 'Unknown';

/** Rebuttal's part: a dash when there is none, which is most of the time. */
const rebuttalCell = (/** @type {number} */ value) => value >= 0.5 ? `+${n(value)}` : '–';

let queued = false;
function redraw() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; draw(); });
}

function draw() {
    const pc = percents(m.settings);
    const message = teamView ? drawTeams(pc) : drawPlayer(pc);
    const status = $('status');
    status.textContent = m.error ?? (message || (m.match ? '' : 'Waiting for match data'));
    status.hidden = !status.textContent;
}

/** @param {{ parry: number, rebuttal: number }} pc */
function drawPlayer(pc) {
    const player = Number(choice('player', 'player')) || null;
    const p = player ? m.players.get(player) : undefined;
    const badge = $('badge');
    const icon = p ? ui.heroIcon(p.hero) : '';
    badge.style.backgroundImage = icon ? `url("${icon}")` : '';
    badge.style.setProperty('--team', teamColor(p?.team));
    badge.hidden = !p;
    $('title').textContent = p?.name ?? (player ? `Player ${player}` : 'Parry tracker');
    $('subtitle').textContent = `Parries · ${p ? `${ui.teamName(p.team, m.match)} · ` : ''}† died within ${deathSeconds(m.state)} s`;
    $('live').hidden = !(player && m.state?.active?.[player]);
    if (!player) { $('content').innerHTML = ''; return 'Choose a player under Modules → Parry tracker'; }
    if (!p) { $('content').innerHTML = ''; return m.match ? `Waiting for player ${player}` : ''; }

    const t = tallyOf(m.state, player);
    const parts = split(t, pc);
    const pct = (/** @type {number} */ value) => t.damage ? value / t.damage * 100 : 0;
    const parries = parriesOf(m.state, player);
    const earlier = parries.length - SHOWN;

    $('content').innerHTML = `
        <div class="stats">
            <div class="stat"><b>${t.count}</b><span>Times parried</span></div>
            <div class="stat death"><b>${t.deaths}</b><span>Parry deaths</span></div>
            <div class="stat"><b>${n(t.damage)}</b><span>Damage taken while parried</span></div>
            <div class="stat amp"><b>${n(parts.parry)}</b><span>From the +${pc.parry}% parry bonus</span></div>
            <div class="stat reb"><b>${n(parts.rebuttal)}</b><span>From ${ui.escape(REBUTTAL)} (returned hit + buff)</span></div>
        </div>
        <div class="split" title="Damage taken while parried">
            <i class="base" style="width:${pct(parts.base)}%"></i><i class="extra" style="width:${pct(parts.parry)}%"></i><i class="reb" style="width:${pct(parts.rebuttal)}%"></i>
        </div>
        <div class="split-legend"><span><i class="base"></i>Would have taken anyway ${n(parts.base)}</span><span><i class="extra"></i>Parry ${n(parts.parry)}</span><span><i class="reb"></i>${ui.escape(REBUTTAL)} ${n(parts.rebuttal)}</span></div>
        <h2>Parried by</h2>
        ${parries.length ? `<ol class="by">${parries.slice(0, SHOWN).map((parry, i) => {
            const parrier = parry.parrier ? m.players.get(parry.parrier) : undefined;
            const active = i === 0 && m.state?.active?.[player] && !parry.seconds;
            const parts = split(parry, pc);
            return `<li class="${active ? 'now' : ''}" style="--team:${teamColor(parrier?.team)}" title="${ui.escape(deathNote(parry))}"><span class="when">${ui.clock(parry.clock)}</span>${heroImg(parrier)}`
                + `<span class="name">${ui.escape(nameOf(parry.parrier))}</span><span class="deaths">${parry.death ? '†' : ''}</span><span class="dmg">${n(parry.damage)}<small> dmg</small></span>`
                + `<span class="dmg amp">+${n(parts.parry)}</span><span class="dmg reb">${rebuttalCell(parts.rebuttal)}</span></li>`;
        }).join('')}</ol>${earlier > 0 ? `<p class="earlier">+ ${earlier} earlier ${earlier === 1 ? 'parry' : 'parries'}</p>` : ''}` : '<p class="empty">Not parried yet</p>'}`;
    return '';
}

/** @param {{ parry: number, rebuttal: number }} pc */
function drawTeams(pc) {
    const chosen = choice('team', 'team');
    const teams = chosen === 'both' || chosen == null || chosen === '' ? [2, 3] : [Number(chosen) === 3 ? 3 : 2];
    const badge = $('badge');
    badge.className = 'bar';
    badge.style.background = teams.length === 1 ? teamColor(teams[0])
        : `linear-gradient(${teamColor(2)} 50%, ${teamColor(3)} 50%)`;
    $('title').textContent = teams.length === 1 ? ui.teamName(teams[0], m.match) : 'Parries';
    $('subtitle').textContent = `Parries · deaths within ${deathSeconds(m.state)} s · damage taken while parried`;
    $('live').hidden = true;
    if (!m.players.all().length) { $('content').innerHTML = ''; return m.match ? 'Waiting for players' : ''; }

    $('content').innerHTML = teams.map((team) => {
        const rows = m.players.team(team).map((p) => ({ p, t: tallyOf(m.state, p.player), by: parriedBy(m.state, p.player) }))
            .sort((a, b) => b.t.count - a.t.count || b.t.damage - a.t.damage || a.p.player - b.p.player);
        const count = rows.reduce((sum, r) => sum + r.t.count, 0);
        const damage = rows.reduce((sum, r) => sum + r.t.damage, 0);
        const deaths = rows.reduce((sum, r) => sum + r.t.deaths, 0);
        const parts = rows.map((r) => split(r.t, pc));
        const bonus = parts.reduce((sum, s) => sum + s.parry, 0), rebuttal = parts.reduce((sum, s) => sum + s.rebuttal, 0);
        return `<section style="--team:${teamColor(team)}">
            <div class="team-head"><span class="name">${ui.escape(ui.teamName(team, m.match))}</span>
                <span class="total"><b>${count}</b> parried</span><span class="total death"><b>${deaths}</b> ${deaths === 1 ? 'death' : 'deaths'}</span><span class="total"><b>${n(damage)}</b> dmg</span>${showBonus ? `<span class="total amp"><b>+${n(bonus)}</b></span>` : ''}${showRebuttal && rebuttal >= 0.5 ? `<span class="total reb"><b>+${n(rebuttal)}</b> ${ui.escape(REBUTTAL)}</span>` : ''}</div>
            <div class="cols"><span></span><span>Player</span><span>Parried</span><span>Deaths</span><span>By</span><span>Damage</span>${showBonus ? `<span>+${pc.parry}%</span>` : ''}${showRebuttal ? `<span>${ui.escape(REBUTTAL)}</span>` : ''}</div>
            ${rows.map(({ p, t, by }) => `<div class="row${t.count ? '' : ' none'}${m.state?.active?.[p.player] ? ' now' : ''}">${heroImg(p)}
                <span class="name">${ui.escape(p.name ?? `Player ${p.player}`)}</span>
                <span class="count">${t.count}</span>
                <span class="count death">${t.deaths || (t.count ? '0' : '')}</span>
                <span class="by">${by.slice(0, 3).map((row) => {
                    const parrier = row.parrier ? m.players.get(row.parrier) : undefined;
                    return `<span class="who" title="${ui.escape(nameOf(row.parrier))}">${heroImg(parrier, ' small')}${row.count > 1 ? `<small>${row.count}</small>` : ''}</span>`;
                }).join('')}${by.length > 3 ? `<small>+${by.length - 3}</small>` : ''}</span>
                <span class="dmg">${n(t.damage)}</span>
                ${showBonus ? `<span class="dmg amp">${t.damage ? `+${n(split(t, pc).parry)}` : '–'}</span>` : ''}
                ${showRebuttal ? `<span class="dmg reb">${rebuttalCell(split(t, pc).rebuttal)}</span>` : ''}</div>`).join('')}
        </section>`;
    }).join('');
    return '';
}

m.on('$state', redraw);
m.on('$settings', redraw);
m.on('$match', redraw);
m.on('$error', redraw);
m.on('$reset', redraw);
m.on('players', redraw);
draw();
