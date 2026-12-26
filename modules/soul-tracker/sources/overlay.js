// @ts-check
// OBS Browser Source overlay. URL parameters are declared in module.json and documented in the operator guide.
//   view=table|teams|biggest   which graphic (default table); biggest = the biggest bag drop of the match
//                             so far: who dropped it, how many souls, when, what became of it, and "Mugged by"
//                             with hero icons of everyone in the kill (final blow, then assists)
//   clock=0                   hide the "Stats as of 7:01" stamp
//   since=0                   hide the "Tracking since 12:34" note (shown only when tracking started after 1:00)
//   theme=<name>              adds body.theme-<name> (see overlay.css)
//   team=2|3                  table view: only one team; biggest view: that team's biggest drop
//   totals=0                  table view: hide the team total rows
//   bags=1                    bag count after Picked Up / Dropped: 726 (3) = 726 souls from 3 bags
//   bags=2                    ...and after Stolen / Recovered / Lost too
//   ground=1                  add an On Ground column: the part of Lost still lying there (could still be recovered)
//   swing=0                   hide the "Total Soul Swing" (bottom left): the gap between the team nets and who leads
//   legend=0                  hide the line under the table / team totals: Unclaimed (still on the ground) and Expired
//                             souls, and with bag counts on, the bag-count key
//   fit=0                     natural size, top left, instead of filling the Browser Source (still shrinks when
//                             the source is too small, so nothing is cut off)
//   worth=0                   biggest: hide the dropper's and picker's before-and-after soul swing
//   demo=1                    sample numbers instead of the live data (to try layouts; not listed in Studio)
import { connect as connectModule, ui } from '/sdk/module.js';

const q = new URLSearchParams(location.search);
const module = await connectModule();
const view = module.source;
const clockParam = q.get('clock');
ui.theme(q.get('theme'));

const root = document.getElementById('root');
let settings = { clockLabel: 'Stats as of', teamNames: { 2: 'Hidden King', 3: 'Archmother' } };
let stats = null;
let clock = null;
let matchId;

// Zero shows in the plain text colour (white) instead of the column colour.
const num = (n) => (n === 0 ? '<span class="zero">0</span>' : ui.number(n));
// &bags=1|2: small, dimmed bag count after a sum, e.g. 726 (3) (726 souls from 3 bags).
// 1 = column group 1 (Picked Up, Dropped); 2 = groups 1 and 2 (adds Stolen, Recovered, Lost).
const bagLevel = ['1', '2'].includes(q.get('bags')) ? Number(q.get('bags')) : 0;
// Count in parentheses after the sum: 726 (3) = 726 souls from 3 bags. No count after a zero.
const bags = (c, n) => (c.group <= bagLevel && n ? `<span class="bags">(${n})</span>` : '');
// Line under the table / team totals, both teams together (always, table and teams views):
//   Unclaimed  souls in bags still on the ground (can still be picked up); left out when there are none
//   Expired    souls in bags that timed out with nobody picking them up; left out when there are none
// With bag counts on, each gets its bag count and the line ends with what the (n) means.
// The line is left out when it would be empty. &legend=0 hides it.
function legend() {
    if (q.get('legend') === '0') return '';
    const sum = (k) => (stats?.teams?.[2]?.[k] ?? 0) + (stats?.teams?.[3]?.[k] ?? 0);
    const item = (label, souls, n) => `<span class="unclaimed">${label}: ${ui.number(souls)}${bagLevel && n ? ` <span class="bags">(${n})</span>` : ''}</span>`;
    const parts = [];
    if (sum('onGround')) parts.push(item('Unclaimed', sum('onGround'), sum('onGroundBags')));
    if (sum('expired')) parts.push(item('Expired', sum('expired'), sum('expiredBags')));
    if (bagLevel) parts.push('(3) = 3 soul bags');
    return parts.length ? `<div class="note legend">${parts.join('<span class="sep">·</span>')}</div>` : '';
}
// Bottom left: "Total Soul Swing", the gap between the two teams' Net totals (net of the leading team minus net
// of the other), and which team it favours. Net = Stolen − Lost, so this is how many souls the bag fights moved
// toward one team overall. &swing=0 hides it.
function swing() {
    if (q.get('swing') === '0' || !stats?.teams) return '';
    const n2 = stats.teams[2]?.net ?? 0, n3 = stats.teams[3]?.net ?? 0;
    const gap = Math.abs(n2 - n3);
    const lead = n2 === n3 ? null : n2 > n3 ? 2 : 3;
    const value = lead === null ? '<b>Even</b>' : `<b style="color: var(--team-${lead})">${teamName(lead)}</b> <b class="pos">+${ui.number(gap)}</b>`;
    return `<div class="note swing" title="${teamName(2)} net ${ui.number(n2)} · ${teamName(3)} net ${ui.number(n3)}">Total Soul Swing ${value}</div>`;
}
// Line under the stats: the soul swing on the left, then the "Tracking since" note, the legend on the right.
const footer = () => { const parts = swing() + lateNote() + legend(); return parts ? `<div class="foot">${parts}</div>` : ''; };
const signed = (n) => `<span class="${n > 0 ? 'pos' : n < 0 ? 'neg' : 'zero'}">${n > 0 ? '+' : ''}${ui.number(n)}</span>`;
// Hero minimap icon before the player's name (served by the app, cached locally); hidden if unavailable.
const heroIcon = (hero) => { const src = ui.heroIcon(hero); return src ? `<img class="hero" src="${src}" alt="${ui.escape(ui.heroName(hero))}">` : ''; };
const teamName = (t) => ui.escape(settings.teamNames?.[t] ?? `Team ${t}`);
// Design size of each card view: the source's `size` in module.json (test/unit/broadcast-source-bounds.test.js keeps them equal).
const DESIGN_SIZE = { table: [780, 726], teams: [720, 210], biggest: [480, 270] };
fill(root, DESIGN_SIZE[view] ?? DESIGN_SIZE.table);

// The card and its slight shadow (--shadow-room in overlay.css) fill the Browser Source, so there is no other empty
// margin in OBS or in the Studio selection box, in the waiting state too. It is laid out at the design size stretched to the
// source's proportions and scaled uniformly to the source; content bigger than that (long names, more columns)
// shrinks further instead of being cut off. fit=0: natural size, top left, shrunk only when it would be cut off
// (Studio and /broadcast always render a source at its declared size, so it can't be made larger there).
function fill(el, [designW, designH]) {
    const natural = q.get('fit') === '0';
    el.classList.toggle('fill', !natural);
    const resize = () => {
        Object.assign(el.style, { transform: '', width: '', height: '' });
        if (natural) {
            const shrink = Math.min(1, innerWidth / el.offsetWidth, innerHeight / el.offsetHeight);
            if (shrink > 0 && shrink < 1) el.style.transform = `scale(${shrink})`;
            return;
        }
        const scale = Math.min(innerWidth / designW, innerHeight / designH, innerWidth / el.offsetWidth, innerHeight / el.offsetHeight);
        if (!(scale > 0) || !Number.isFinite(scale)) return;
        Object.assign(el.style, { width: `${innerWidth / scale}px`, height: `${innerHeight / scale}px`, transform: scale === 1 ? '' : `scale(${scale})` });
    };
    new MutationObserver(resize).observe(el, { childList: true, subtree: true, characterData: true });
    addEventListener('resize', resize);
    document.fonts?.ready.then(resize);
    resize();
}
// Columns of the table and team totals views, in three groups:
//   1. flat bag stats:      Picked Up, Dropped
//   2. where the souls went: Stolen, Recovered, Lost (own drops, unless the own team picked them back up)
//   3. the total:           Net
const ALL_COLUMNS = [
    { key: 'picked', label: 'Picked Up', cls: 'pick', group: 1 },
    { key: 'dropped', label: 'Dropped', cls: 'drop', group: 1 },
    { key: 'stolen', label: 'Stolen', cls: 'steal', group: 2 },          // picked up from enemy bags
    { key: 'recovered', label: 'Recovered', cls: 'recov', group: 2 },    // picked up from own team's bags
    { key: 'lost', label: 'Lost', cls: 'lost', group: 2 },        // own drops not recovered: to enemy + expired + on ground (bags: lostBags)
    { key: 'onGround', label: 'On Ground', cls: 'ground', group: 2, optional: 'ground' }, // part of Lost still lying there (&ground=1)
    { key: 'net', label: 'Net', cls: 'net', group: 3 },
];
const COLUMNS = ALL_COLUMNS.filter((c) => !c.optional || q.get(c.optional) === '1');
const cells = (row) => COLUMNS.map((c) => `<td class="c-${c.cls}">${c.key === 'net' ? signed(row.net ?? 0) : num(row[c.key] ?? 0) + bags(c, row[c.key + 'Bags'])}</td>`).join('');
const showClock = () => clockParam !== '0';

function asOf() {
    if (!showClock()) return '';
    return `<span class="asof">${ui.escape(settings.clockLabel)} <b data-clock>${ui.clock(clock?.displayClock)}</b></span>`;
}

const showSince = () => q.get('since') !== '0';

function lateNote() {
    if (!showSince() || !stats || stats.trackingFrom == null || stats.trackingFrom < 60) return '';
    return `<div class="note">Tracking since ${ui.clock(stats.trackingFrom)}</div>`;
}

// The heading of a card: a bar in the team colours, the title, a line about it, and the "as of" clock.
const heading = (title, about, bar = '') => `<div class="title"><i class="bar"${bar}></i><div class="about"><h1>${title}</h1><p>${about}</p></div>${asOf()}</div>`;
const labels = COLUMNS.map((c) => `<th class="stat">${c.label}</th>`).join('');

function renderTable() {
    const only = q.get('team');
    const teams = only ? [Number(only)] : [2, 3];
    // Laid out like the parry tracker's team view: team name, column labels, the players, then the team's totals.
    const rows = teams.map((t) => {
        const ps = (stats?.players ?? []).filter((p) => p.team === t).sort((a, b) => b.net - a.net);
        const totals = q.get('totals') !== '0' ? `<tr class="team-total"><td>Total</td>${cells(stats?.teams?.[t] ?? {})}</tr>` : '';
        return `<tbody class="t${t}"><tr class="team-head"><td colspan="${COLUMNS.length + 1}">${teamName(t)}</td></tr><tr class="cols"><th>Player</th>${labels}</tr>
          ${ps.map((p) => `<tr class="row"><td class="name">${heroIcon(p.hero)}${ui.escape(p.name)}</td>${cells(p)}</tr>`).join('')}${totals}</tbody>`;
    }).join('');
    root.innerHTML = `<section class="panel stat-table">${heading('Soul Bags', 'Souls dropped, stolen and recovered from soul bags', only ? ` style="background: var(--team-${teams[0]})"` : '')}
      <table>${rows}</table>${footer()}</section>`;
    equalizeColumns();
}

// Give every stat column the width of the widest one (its header or number), so they're evenly
// spaced. The name column gets the rest: for long names the stat columns first give up their spare room, then
// the names are cut off with "…", so names never make the card wider (which would shrink it to fit the source).
// The table's width: the source's design width minus the card's shadow room and padding (overlay.css).
const TABLE_WIDTH = (DESIGN_SIZE[view] ?? DESIGN_SIZE.table)[0] - 36, CELL_PADDING = 16, NAME_MAX = 208, NAME_MIN = view === 'teams' ? 130 : 110;
function equalizeColumns() {
    const ths = [...root.querySelectorAll('th.stat')];
    if (!ths.length || !ths[0].getBoundingClientRect) return;
    for (const th of ths) th.style.width = '';
    // Measure at natural size: the last fill() stretched and scaled the card, and runs again right after this render.
    Object.assign(root.style, { transform: '', width: '', height: '' });
    const table = ths[0].closest('table');
    table.style.width = 'max-content'; // it normally fills the card, which would widen the columns
    const widest = Math.max(...ths.map((th) => th.getBoundingClientRect().width));
    const names = [...table.querySelectorAll('td.name')];
    const wanted = Math.min(NAME_MAX, Math.ceil(names[0]?.getBoundingClientRect().width ?? 0));
    const tight = Math.ceil(widest), roomy = tight + CELL_PADDING;
    const column = Math.max(tight, Math.min(roomy, Math.floor((TABLE_WIDTH - wanted) / COLUMNS.length)));
    for (const th of ths) th.style.width = `${column - CELL_PADDING}px`;
    const room = Math.max(NAME_MIN, Math.min(NAME_MAX, TABLE_WIDTH - column * COLUMNS.length));
    for (const name of names) name.style.maxWidth = `${room}px`;
    table.style.width = '';
}

// The table view's card with one row per team instead of one per player.
function renderTeams() {
    const rows = [2, 3].map((t) => `<tr class="row t${t}"><td class="name">${teamName(t)}</td>${cells(stats?.teams?.[t] ?? {})}</tr>`).join('');
    root.innerHTML = `<section class="panel stat-table team-rows">${heading('Soul Bags', 'Team totals from soul bags')}
      <table><tbody><tr class="cols"><th>Team</th>${labels}</tr>${rows}</tbody></table>${footer()}</section>`;
    equalizeColumns();
}

// view=biggest: the biggest bag drop so far (of the part of the match tracked), updating live.
// Flashes when a new biggest drop takes over.
const OUTCOMES = {
    stolen: ['o-stolen', 'Stolen by'], recovered: ['o-recov', 'Recovered by'], picked: ['o-picked', 'Picked up by'],
    expired: ['o-expired', 'Expired: nobody picked it up'], onGround: ['o-ground', 'Still on the ground'],
    unclaimed: ['o-ground', 'Never picked up'], // gone before it could time out, e.g. the match ended
};
let shownBiggest = null;
// The bag's own net-worth swing beside the dropper and the picker, e.g. "(9.1k → 8.1k)": their net worth just before
// the drop / the pickup, and that minus / plus the bag. &worth=0 hides it. Short form: 27,500 -> 27.5k, 850 -> 850;
// exact numbers when rounding would make both look the same. Left out if unknown or if it would go below zero.
const fmtWorth = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n < 99950 ? 1 : 0).replace(/\.0$/, '')}k` : String(Math.round(n)));
function worthSwing(before, delta) {
    if (q.get('worth') === '0' || before == null) return '';
    const after = before + delta;
    if (!Number.isFinite(before) || !Number.isFinite(after) || before < 0 || after < 0) return '';
    const format = fmtWorth(before) === fmtWorth(after) ? ui.number : fmtWorth;
    return ` <em class="nw" title="Net worth from this bag: ${ui.number(before)} → ${ui.number(after)}">(${format(before)} → ${format(after)})</em>`;
}
// Bottom line: hero icons of everyone in the kill that dropped the bag (final blow first, then assisters),
// name on hover, then the kill's value as the in-game kill feed shows it (left out if unknown, e.g. recorded
// before it was tracked). The line is left out when the kill isn't known.
const mugged = (killers, souls, dropperTeam) => (killers?.length
    ? `<div class="line mugged"${dropperTeam ? ` style="--team: var(--team-${5 - dropperTeam})"` : ''}><span>Mugged by</span>${killers.map((k) => { const src = ui.heroIcon(k.hero); return src ? `<img class="hero" src="${src}" alt="${ui.escape(k.name)}" title="${ui.escape(k.name)}">` : ''; }).join('')}${souls > 0
        ? `<span class="kill-souls" title="The kill's value, as the in-game kill feed shows it"><i class="soul-icon"></i>${ui.number(souls)}<small>for the kill</small></span>` : ''}</div>`
    : '');
function renderBiggest() {
    const team = q.get('team');
    const b = stats?.biggest?.[['2', '3'].includes(team) ? team : 'all'] ?? null;
    const teamVar = (name, player) => (player?.team ? `--${name}: var(--team-${player.team});` : '');
    const claimed = ['stolen', 'recovered', 'picked'].includes(b?.outcome);
    const title = heading('Biggest Bag Drop', team ? `Dropped by ${teamName(Number(team))}` : 'Largest soul bag dropped this match', ` style="${teamVar('from', b?.dropper)}${claimed ? teamVar('to', b.picker) : ''}"`);
    if (!b) { root.innerHTML = `<section class="panel biggest">${title}<div class="none">No bags dropped yet</div>${lateNote()}</section>`; shownBiggest = null; return; }
    const key = `${b.amount}|${b.clock}|${b.dropper.name}`;
    const isNew = shownBiggest !== null && shownBiggest !== key;
    shownBiggest = key;
    const who = (p) => `<span class="who"${p.team ? ` style="--team: var(--team-${p.team})"` : ''}>${heroIcon(p.hero)}<span class="player-name">${ui.escape(p.name ?? 'Unknown player')}</span></span>`;
    const [cls, text] = OUTCOMES[b.outcome] ?? OUTCOMES.onGround;
    const fate = `<span class="${cls}">${text}</span>${b.picker && claimed ? ` ${who(b.picker)}${worthSwing(b.picker.netWorth, b.amount)}` : ''}`;
    root.innerHTML = `<section class="panel biggest${isNew ? ' new' : ''}" style="--c: var(--team-${b.dropper.team ?? 0}, var(--muted))">${title}
      <div class="big">
        <div class="amount" aria-label="${ui.number(b.amount)} souls"><i class="soul-icon"></i><b>${ui.number(b.amount)}</b></div>
        <div class="line"><span>dropped by</span>${who(b.dropper)}${worthSwing(b.dropper.netWorth, -b.amount)}${b.clock != null && b.clock >= 0 ? ` <span class="at">at <b>${ui.clock(b.clock)}</b></span>` : ''}</div>
        <div class="line fate">${fate}</div>${mugged(b.killers, b.killSouls, b.dropper.team)}
      </div>${lateNote()}</section>`;
    alignSoulIcon();
    // Whole-pixel label widths, so each portrait starts on a whole pixel and stays centred in its circle.
    for (const label of root.querySelectorAll?.('.biggest .line > span:first-child') ?? []) label.style.width = `${label.offsetWidth}px`;
}

// Centre the soul icon on the digits, measured in this browser: how high a digit's ink goes above the baseline
// differs between fonts and browsers (OBS, Chrome, Firefox), so a fixed CSS offset is off somewhere.
// The icon is 1.2x the digit height; its bottom sits below the baseline by half the difference, so its middle
// is the digits' middle. (The icon is an empty inline-block on the text baseline; overlay.css has a fallback.)
function alignSoulIcon() {
    if (!root.querySelectorAll || !document.createElement('canvas').getContext) return;
    const ctx = (alignSoulIcon.ctx ??= document.createElement('canvas').getContext('2d'));
    for (const icon of root.querySelectorAll('.soul-icon')) {
        const cs = getComputedStyle(icon.parentElement); // the digits next to it
        ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        const digits = ctx.measureText('0123456789').actualBoundingBoxAscent; // digit height above the baseline
        if (!(digits > 0)) continue;
        const h = digits * 1.2;
        Object.assign(icon.style, { height: `${h}px`, width: `${(h * 35) / 67}px`, marginBottom: `${-(h - digits) / 2}px` });
    }
}

function render() {
    if (view === 'teams') renderTeams();
    else if (view === 'biggest') renderBiggest();
    else renderTable();
}

function tick() {
    // Update only the clock text between data changes (cheap, no flicker).
    for (const el of root.querySelectorAll('[data-clock]')) el.textContent = ui.clock(clock?.displayClock);
}

root.addEventListener('error', (event) => { if (event.target.tagName === 'IMG') event.target.remove(); }, true);

function update() {
    settings = { ...settings, ...module.settings, teamNames: module.match?.teamNames ?? settings.teamNames };
    stats = module.state;
    clock = module.match;
    matchId = module.match?.id ?? null;
    render();
    root.classList.remove('offline');
}

module.on('$reset', update);
module.on('$state', update);
module.on('$settings', update);
module.on('$match', () => {
    if (JSON.stringify(module.match?.teamNames) !== JSON.stringify(clock?.teamNames) || (module.match?.id ?? null) !== matchId) update();
    else { clock = module.match; tick(); }
});
module.on('$offline', () => root.classList.add('offline'));
module.on('$online', update);
update();
// Column widths and the soul icon are measured from the text, so measure again once Barlow has loaded.
document.fonts?.addEventListener?.('loadingdone', render);
