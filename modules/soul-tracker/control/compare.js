// @ts-check
// Multi-match Soul report: combined totals (sums + rates from totals) at the top, then one full
// single-match report per selected match in selection order. Soft-fails matches with no tallies.
import { multiMatch, ui } from '/sdk/module.js';

const TEAMS = [2, 3];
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
const SUM_KEYS = [
    'picked', 'pickedBags', 'dropped', 'droppedBags', 'stolen', 'stolenBags', 'recovered', 'recoveredBags',
    'lostToEnemy', 'lostToEnemyBags', 'expired', 'expiredBags', 'onGround', 'onGroundBags', 'lost', 'lostBags', 'net',
];

const n = (v) => (Number.isFinite(v) ? v : 0);
const pct = (part, whole) => {
    const rate = multiMatch.rateFromTotals(part, whole);
    return rate == null ? '—' : `${rate}%`;
};
const num = (v) => (n(v) === 0 ? '<span class="zero">0</span>' : ui.number(n(v)));
const signed = (v) => { v = n(v); return `<span class="${v > 0 ? 'pos' : v < 0 ? 'neg' : 'zero'}">${v > 0 ? '+' : ''}${ui.number(v)}</span>`; };
const heroIcon = (hero, player = '', title = '') => {
    const src = ui.heroIcon(hero);
    const name = ui.escape(title || (player ? `${player} (${ui.heroName(hero)})` : ui.heroName(hero)));
    return src ? `<img class="hero" src="${src}" alt="${name}" title="${name}">` : '';
};
const bagCount = (count) => (n(count) ? `<span class="bags">${n(count)} ${n(count) === 1 ? 'bag' : 'bags'}</span>` : '');

const MATCH_SUMMARY_PREVIEW = 6;

/** Safe fragment id for a match folder (anchor target). */
function matchAnchorId(folder) {
    return `match-${encodeURIComponent(String(folder)).replace(/%/g, '_')}`;
}

/**
 * @param {{ teamNames?: Record<string, string> } | null | undefined} summary
 * @param {number} t
 */
const teamNameHtml = (summary, t) => `<span class="team-${t} team-name">${ui.escape(summary?.teamNames?.[t] ?? `Team ${t}`)}</span>`;

/** Portrait + name; `data-player` only when hover is wanted (per-match sections). */
const whoTrigger = (p, label = '', interactive = true) => {
    const id = Number(p?.player);
    const nameText = label || p?.name || (Number.isInteger(id) ? `Player ${id}` : 'Unknown player');
    const name = ui.escape(nameText);
    const attrs = interactive && Number.isInteger(id) && id > 0 ? ` data-player="${id}"` : '';
    const heroNames = (p?.heroes?.length ? p.heroes : (p?.hero ? [p.hero] : []))
        .map((hero) => ui.heroName(hero))
        .filter(Boolean);
    const title = heroNames.length > 1 ? `${nameText}: ${heroNames.join(', ')}` : (heroNames[0] ? `${nameText} (${heroNames[0]})` : nameText);
    const extras = (p?.extraHeroCount ?? 0) > 0
        ? `<span class="hero-extra" title="${ui.escape(heroNames.slice(1).join(', '))}" aria-label="${ui.escape(`also ${heroNames.slice(1).join(', ')}`)}">+${p.extraHeroCount}</span>`
        : '';
    const portrait = p?.hero
        ? `<span class="hero-stack">${extras}${heroIcon(p.hero, p?.name ?? '', title)}</span>`
        : extras;
    return `<span class="player${p?.team ? ` team-${p.team}` : ''}"${attrs} title="${ui.escape(title)}">${portrait}<span>${name}</span></span>`;
};

function header(state, summary, titleSuffix = '', headingTag = 'h1') {
    const t = state.teams ?? {};
    const n2 = n(t[2]?.net), n3 = n(t[3]?.net);
    const lead = n2 === n3 ? null : n2 > n3 ? 2 : 3;
    const swing = lead === null
        ? '<b>Even</b>'
        : `<b>${teamNameHtml(summary, lead)} <span class="pos">+${ui.number(Math.abs(n2 - n3))}</span></b>`;
    const late = state.trackingFrom != null && state.trackingFrom >= 60 ? ` · tracking since ${ui.clock(state.trackingFrom)}` : '';
    const clock = summary?.meta?.matchClock ?? summary?.matchClock;
    const tag = headingTag === 'h2' ? 'h2' : 'h1';
    const titleClass = tag === 'h2' ? ' class="match-title"' : '';
    // Avoid repeating the match id when it is already in the title suffix (per-match sections).
    const id = summary?.id != null && !String(titleSuffix).includes(String(summary.id))
        ? ` · ${ui.escape(String(summary.id))}`
        : '';
    return `<header class="report-head">
      <div><${tag}${titleClass}>Soul Bags${ui.escape(titleSuffix)}</${tag}><p>${teamNameHtml(summary, 2)} vs ${teamNameHtml(summary, 3)}${clock != null ? ` · to ${ui.clock(clock)}` : ''}${late}${id}</p></div>
      <div class="readout"><span class="label">Total Soul Swing</span>${swing}</div>
    </header>`;
}

function teamCard(t, team = {}, summary) {
    const dropped = n(team.dropped);
    const segments = FATES.map((f) => n(team[f.key]) > 0
        ? `<i class="${f.cls}" style="flex-grow: ${n(team[f.key])}" title="${f.label}: ${ui.number(n(team[f.key]))} (${pct(n(team[f.key]), dropped)})"></i>` : '').join('');
    const key = FATES.map((f) => `<li class="${f.cls}${n(team[f.key]) ? '' : ' none'}"><i></i>${f.label}<b>${ui.number(n(team[f.key]))}</b><small>${pct(n(team[f.key]), dropped)}</small></li>`).join('');
    const stat = (label, field, cls) => `<div class="stat"><span class="label">${label}</span><b class="c-${cls}">${num(team[field])}</b>${bagCount(team[field + 'Bags'])}</div>`;
    return `<section class="panel">
      <div class="team-top"><h2>${teamNameHtml(summary, t)}</h2><div class="net"><span class="label">Net</span><b>${signed(team.net)}</b></div></div>
      <div class="stats">${stat('Picked up', 'picked', 'pick')}${stat('Dropped', 'dropped', 'drop')}${stat('Stolen', 'stolen', 'steal')}${stat('Lost', 'lost', 'lost')}</div>
      <div class="fate-head"><span>Where their dropped souls went</span><b>${ui.number(dropped)}</b></div>
      <div class="fate-bar">${segments}</div>
      <ul class="fate-key">${key}</ul>
    </section>`;
}

function biggestCard(t, b, summary, interactive) {
    const title = `<h2>${teamNameHtml(summary, t)} <span class="muted">biggest drop</span></h2>`;
    if (!b) return `<section class="panel">${title}<p class="muted">No bags dropped</p></section>`;
    const claimed = ['stolen', 'recovered', 'picked'].includes(b.outcome);
    const [cls, text] = OUTCOMES[b.outcome] ?? OUTCOMES.onGround;
    const matchNote = b.matchLabel ? `<div class="line muted">${ui.escape(b.matchLabel)}</div>` : '';
    const killers = b.killers?.length
        ? `<div class="line mugged team-${b.dropper?.team === 2 ? 3 : 2}"><span>Mugged by</span>${b.killers.map((k) => whoTrigger(k, '', interactive)).join('')}${b.killSouls > 0 ? `<span class="kill-souls"><i class="soul-icon"></i>${ui.number(b.killSouls)}<small>for the kill</small></span>` : ''}</div>` : '';
    return `<section class="panel">${title}
      <div class="amount"><i class="soul-icon"></i>${ui.number(b.amount)}</div>
      <div class="line"><span>dropped by</span>${whoTrigger(b.dropper, '', interactive)}${b.clock != null && b.clock >= 0 ? `<span>at ${ui.clock(b.clock)}</span>` : ''}</div>
      <div class="line"><span class="${cls}">${text}</span>${claimed && b.picker ? whoTrigger(b.picker, '', interactive) : ''}</div>
      ${matchNote}
      ${killers}
    </section>`;
}

function playerTable(t, players, totals = {}, summary, interactive, sort) {
    const ps = players.filter((p) => p.team === t).sort((a, b) => sort.dir * (n(a[sort.key]) - n(b[sort.key])) || String(a.name).localeCompare(String(b.name)));
    const cells = (row) => COLUMNS.map((c) => `<td class="num c-${c.cls}${c.gap ? ' gap' : ''}">${c.key === 'net' ? signed(row.net) : num(row[c.key])}${c.bags ? bagCount(row[c.bags]) : ''}</td>`).join('');
    const heads = COLUMNS.map((c) => {
        const active = sort.key === c.key;
        return `<th scope="col" class="num${c.gap ? ' gap' : ''}" aria-sort="${active ? (sort.dir < 0 ? 'descending' : 'ascending') : 'none'}"><button type="button" data-sort="${c.key}">${c.label}</button></th>`;
    }).join('');
    return `<section class="panel players team-${t}">
      <h2>${teamNameHtml(summary, t)}</h2>
      <div class="scroll"><table>
        <thead><tr><th scope="col">Player</th>${heads}</tr></thead>
        <tbody>${ps.map((p) => `<tr><th scope="row">${whoTrigger(p, '', interactive)}</th>${cells(p)}</tr>`).join('')}</tbody>
        <tfoot><tr class="total"><th scope="row">Team total</th>${cells(totals)}</tr></tfoot>
      </table></div>
    </section>`;
}

function renderMatch(state, summary, {
    interactive = true,
    titleSuffix = '',
    headingTag = 'h1',
    sort = { key: 'net', dir: -1 },
    foot = '',
} = {}) {
    const players = state?.players ?? [];
    if (!players.length) return `<p class="empty" role="status">No player tallies for this match.</p>`;
    const teams = state.teams ?? {};
    return `${header(state, summary, titleSuffix, headingTag)}
      <div class="split">${TEAMS.map((t) => teamCard(t, teams[t], summary)).join('')}</div>
      <div class="split">${TEAMS.map((t) => biggestCard(t, state.biggest?.[t] ?? null, summary, interactive)).join('')}</div>
      ${TEAMS.map((t) => playerTable(t, players, teams[t], summary, interactive, sort)).join('')}
      <p class="foot">${foot || 'Net = picked up − dropped. Lost = own drops the own team did not recover (lost to enemy + expired + on ground). Small counts are bags.'}</p>`;
}

function blankTeam() {
    return Object.fromEntries(SUM_KEYS.map((key) => [key, 0]));
}

function combineStates(included) {
    const teams = { 2: blankTeam(), 3: blankTeam() };
    for (const match of included) {
        for (const t of TEAMS) {
            const src = match.state?.teams?.[t] ?? {};
            for (const key of SUM_KEYS) teams[t][key] += n(src[key]);
        }
    }
    // Recompute net from summed picked/dropped (equal to summed nets when consistent).
    for (const t of TEAMS) teams[t].net = teams[t].picked - teams[t].dropped;

    const players = multiMatch.mergePlayers(included.map((match) => ({
        folder: match.folder,
        players: (match.state?.players ?? []).map((player) => ({
            ...player,
            accountId: player.accountId ?? match.summary?.roster?.find((entry) => entry.player === player.player)?.accountId,
            hero: player.hero ?? match.summary?.roster?.find((entry) => entry.player === player.player)?.hero,
        })),
    }))).map((row) => {
        const appearances = [...row.in.values()];
        const totals = multiMatch.sumFields(appearances, SUM_KEYS);
        totals.net = totals.picked - totals.dropped;
        // Portrait hero / team come from mergePlayers (most-played hero; majority team).
        return {
            ...totals,
            name: row.name,
            accountId: row.account,
            player: row.player ?? 0,
            hero: row.hero ?? 0,
            heroes: row.heroes,
            extraHeroCount: row.extraHeroCount,
            team: row.team ?? appearances[0]?.team ?? 2,
        };
    });

    const biggest = { 2: null, 3: null };
    for (const match of included) {
        for (const t of TEAMS) {
            const drop = match.state?.biggest?.[t];
            if (!drop) continue;
            if (!biggest[t] || n(drop.amount) > n(biggest[t].amount)) {
                biggest[t] = { ...drop, matchLabel: match.label };
            }
        }
    }

    const trackingFrom = included.reduce((min, match) => {
        const value = match.state?.trackingFrom;
        if (value == null) return min;
        return min == null ? value : Math.min(min, value);
    }, /** @type {number | null} */ (null));

    return { players, teams, biggest, trackingFrom };
}

/**
 * @param {{ folder: string, summary: any, note?: string | null, ok?: boolean }} match
 * @param {Map<string, any>} listedByFolder from `m.listMatches()` (coverage, winningTeam, notes)
 */
function matchSummaryFields(match, listedByFolder) {
    const summary = match.summary;
    const listed = listedByFolder.get(match.folder);
    const id = String(summary?.id ?? match.folder);
    const teams = summary?.teamNames ?? listed?.teamNames;
    const vs = teams?.[2] && teams?.[3]
        ? `${ui.escape(teams[2])} vs ${ui.escape(teams[3])}`
        : '<span class="muted">—</span>';
    const started = summary?.meta?.startedAt ?? summary?.startedAt ?? listed?.startedAt ?? null;
    const date = started != null && Number.isFinite(Number(started))
        ? new Date(Number(started)).toISOString().slice(0, 10)
        : '—';
    // matchSummary omits winningTeam; the matches list still carries it from meta.
    const winning = Number(summary?.meta?.winningTeam ?? summary?.winningTeam ?? listed?.winningTeam);
    const result = winning === 2 || winning === 3
        ? ui.escape(teams?.[winning] || `Team ${winning}`)
        : '';
    const coverage = listed?.coverage;
    const note = match.ok === false
        ? (match.note ?? 'Excluded')
        : coverage?.partial
            ? 'Partial recording'
            : (summary?.meta?.notes || listed?.notes ? String(summary?.meta?.notes || listed?.notes) : '');
    return { id, vs, date, result, note };
}

/**
 * Compact match index for the combined report.
 * Result / Note columns are omitted when every match would show "—".
 * @param {Array<{ folder: string, label: string, summary: any, note?: string | null, ok?: boolean }>} rows
 * @param {Map<string, any>} listedByFolder
 */
function matchesSummaryHtml(rows, listedByFolder) {
    if (!rows.length) {
        return `<section class="panel matches-summary"><h2>Matches</h2><p class="muted">None</p></section>`;
    }
    const fields = rows.map((match) => ({ match, ...matchSummaryFields(match, listedByFolder) }));
    const showResult = fields.some((row) => row.result);
    const showNote = fields.some((row) => row.note);
    const colCount = 3 + (showResult ? 1 : 0) + (showNote ? 1 : 0);
    const cells = ({ match, id, vs, date, result, note }) => {
        const href = match.ok === false ? '' : `#${matchAnchorId(match.folder)}`;
        const idCell = href
            ? `<a class="match-jump" href="${href}">${ui.escape(id)}</a>`
            : `<span class="muted">${ui.escape(id)}</span>`;
        return `<tr data-match-row="${ui.escape(match.folder)}">
          <th scope="row">${idCell}</th>
          <td>${vs}</td>
          <td class="muted">${ui.escape(date)}</td>
          ${showResult ? `<td>${result || '—'}</td>` : ''}
          ${showNote ? `<td class="muted">${note ? ui.escape(note) : '—'}</td>` : ''}
        </tr>`;
    };
    const preview = fields.slice(0, MATCH_SUMMARY_PREVIEW).map(cells).join('');
    const rest = fields.slice(MATCH_SUMMARY_PREVIEW);
    const extraId = 'soul-match-index-extra';
    const toggle = rest.length
        ? `<button type="button" class="match-more" aria-expanded="false" aria-controls="${extraId}">+${rest.length} more</button>`
        : '';
    const extra = rest.length
        ? `<tbody id="${extraId}" class="match-index-extra" hidden>${rest.map(cells).join('')}</tbody>`
        : '';
    return `<section class="panel matches-summary">
      <h2>Matches</h2>
      <div class="scroll"><table class="match-index">
        <thead><tr><th scope="col">Match</th><th scope="col">Teams</th><th scope="col">Date</th>${showResult ? '<th scope="col">Result</th>' : ''}${showNote ? '<th scope="col">Note</th>' : ''}</tr></thead>
        <tbody>${preview || `<tr><td colspan="${colCount}" class="muted">None</td></tr>`}</tbody>
        ${extra}
      </table></div>
      ${toggle}
    </section>`;
}

function bindMatchIndexChrome(root) {
    root.addEventListener('click', (event) => {
        const more = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (event.target).closest?.('.match-more'));
        if (more && root.contains(more)) {
            const extra = /** @type {HTMLElement | null} */ (root.querySelector(`#${CSS.escape(more.getAttribute('aria-controls') || '')}`));
            const next = more.getAttribute('aria-expanded') !== 'true';
            more.dataset.closedLabel ??= more.textContent || 'Show all';
            more.setAttribute('aria-expanded', next ? 'true' : 'false');
            if (extra) extra.toggleAttribute('hidden', !next);
            more.textContent = next ? 'Show fewer' : more.dataset.closedLabel;
            return;
        }
        const jump = /** @type {HTMLAnchorElement | null} */ (/** @type {HTMLElement} */ (event.target).closest?.('a.match-jump'));
        if (!jump || !root.contains(jump)) return;
        const id = jump.getAttribute('href')?.replace(/^#/, '');
        if (!id) return;
        const target = /** @type {HTMLElement | null} */ (root.querySelector(`#${CSS.escape(id)}`));
        if (!target) return;
        event.preventDefault();
        target.scrollIntoView({ block: 'start' });
        target.focus({ preventScroll: true });
    });
}

/** @param {import('/sdk/module.js').ModuleClient} m @param {HTMLElement} root */
export async function compareMatches(m, root) {
    const bundle = await multiMatch.loadMatchReports(m, {
        isOk: (row) => Array.isArray(row.state?.players) && row.state.players.length > 0,
        missing: (folder, summary) => `Match ${summary?.id ?? folder} excluded: no soul-bag data`,
    });
    const included = bundle.included;
    let sort = { key: 'net', dir: -1 };

    /** @type {Map<string, any>} */
    let listedByFolder = new Map();
    try {
        const listed = await m.listMatches?.() ?? [];
        listedByFolder = new Map(listed.map((row) => [row.folder, row]));
    } catch { /* library list is optional */ }

    bindMatchIndexChrome(root);

    const draw = () => {
        const combined = combineStates(included);
        const combinedSummary = {
            teamNames: { 2: 'Hidden King side', 3: 'Archmother side' },
            id: `${included.length} matches`,
            meta: {},
        };
        const indexRows = [
            ...included.map((match) => ({ ...match, ok: true })),
            ...bundle.excluded.map((match) => ({ ...match, ok: false })),
        ];

        const combinedHtml = `<section class="match-section combined" data-combined="1">
          <header class="report-head">
            <div><h1>All ${included.length} matches</h1>
              <p>Soul Bags · ${included.length} match${included.length === 1 ? '' : 'es'} · rates from summed totals</p>
            </div>
          </header>
          ${matchesSummaryHtml(indexRows, listedByFolder)}
          ${included.length
            ? renderMatch(combined, combinedSummary, {
                interactive: false,
                titleSuffix: '',
                headingTag: 'h2',
                sort,
                foot: 'Players matched by Steam account id, with normalized name fallback when account id is missing. Portrait is the most-played hero across the selection (ties → most recent); +N lists the other heroes. Rates use summed totals (never an average of per-match percentages). Build hover is omitted here (a row spans several matches). Net = picked up − dropped.',
            })
            : '<p class="empty">No saved tallies in the selected matches.</p>'}
        </section>`;

        const perMatch = included.map((match) => {
            const anchor = matchAnchorId(match.folder);
            return `<section class="match-section" id="${anchor}" data-folder="${ui.escape(match.folder)}" tabindex="-1">
          ${renderMatch(match.state, match.summary, {
                interactive: true,
                sort,
                headingTag: 'h2',
                titleSuffix: ` · ${String(match.summary?.id ?? match.folder)}`,
            })}
        </section>`;
        }).join('');

        root.classList.add('multi-match');
        root.innerHTML = combinedHtml
            + `<div class="match-break" role="separator"><h2>Individual matches</h2></div>`
            + (perMatch || '<p class="empty">No matches with soul-bag tallies.</p>');

        for (const section of root.querySelectorAll('.match-section[data-folder]')) {
            const folder = section.getAttribute('data-folder');
            const match = included.find((row) => row.folder === folder);
            if (!match) continue;
            const scoped = multiMatch.matchScopedClient(m, match.folder, match.summary);
            ui.buildHover(scoped).bind(section);
        }
    };

    root.addEventListener('click', (event) => {
        const button = /** @type {HTMLElement} */ (event.target).closest?.('[data-sort]');
        if (!button || !root.contains(button)) return;
        const key = button.getAttribute('data-sort');
        if (!key) return;
        sort = sort.key === key ? { key, dir: -sort.dir } : { key, dir: -1 };
        draw();
    });
    root.addEventListener('error', (event) => { if (/** @type {HTMLElement} */ (event.target).tagName === 'IMG') /** @type {HTMLElement} */ (event.target).remove(); }, true);
    draw();
}

/** @deprecated Prefer `multiMatch.mergePlayers` from `/sdk/module.js`. Kept for older tests. */
export const mergePlayers = multiMatch.mergePlayers;
