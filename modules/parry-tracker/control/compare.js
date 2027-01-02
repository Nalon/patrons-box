// @ts-check
// Multi-match Parry report: combined totals (sums + rates from totals) at the top, then one full
// single-match report per selected match in selection order. Soft-fails matches with no tallies.
import { multiMatch, ui } from '/sdk/module.js';
import { deathNote, deathSeconds, parriedBy, percents, REBUTTAL, split, tallyOf } from '../sources/parry.js';

const n = (/** @type {number} */ value) => (Math.round(value) === 0 ? '<span class="zero">0</span>' : ui.number(Math.round(value)));

/**
 * @param {import('/sdk/module.js').ModuleClient} m
 * @param {{ id?: string | number, teamNames?: Record<string, string>, roster?: any[], meta?: any } | null} summary
 * @param {any} state
 */
function playersOf(m, summary, state) {
    const roster = summary?.roster?.filter((player) => player.team === 2 || player.team === 3)
        ?? [...(m.players?.all?.() ?? [])].filter((player) => player.team === 2 || player.team === 3);
    return roster.map((player) => {
        const accountId = player.accountId ?? summary?.roster?.find((entry) => entry.player === player.player)?.accountId;
        return { ...player, accountId, stats: tallyOf(state, player.player) };
    });
}

/**
 * Aggregate "parried by" rows across matches, keyed by the parrier's account / name.
 * @param {Map<string, any>} appearances folder → player row with stats.by
 * @param {Map<string, { account: string | null, name: string }>} identityByFolderPlayer `${folder}:${player}` → identity
 */
function aggregateParriedBy(appearances, identityByFolderPlayer) {
    /** @type {Map<string, { name: string, count: number, damage: number, reflect: number, buffed: number, deaths: number, sample: number | null }>} */
    const by = new Map();
    for (const [folder, player] of appearances) {
        for (const [parrier, t] of Object.entries(player.stats?.by ?? {})) {
            const key = `${folder}:${parrier}`;
            const identity = identityByFolderPlayer.get(key)
                ?? { account: null, name: Number(parrier) ? `Player ${parrier}` : 'Unknown' };
            const id = identity.account ? `a:${identity.account}` : `n:${multiMatch.normalizePlayerName(identity.name) ?? identity.name}`;
            const row = by.get(id) ?? { name: identity.name, count: 0, damage: 0, reflect: 0, buffed: 0, deaths: 0, sample: Number(parrier) || null };
            row.count += t.count ?? 0;
            row.damage += t.damage ?? 0;
            row.reflect += t.reflect ?? 0;
            row.buffed += t.buffed ?? 0;
            row.deaths += t.deaths ?? 0;
            if (!/^Player \d+$/i.test(identity.name)) row.name = identity.name;
            by.set(id, row);
        }
    }
    return [...by.values()].sort((a, b) => b.count - a.count || b.damage - a.damage);
}

/**
 * @param {import('/sdk/module.js').ModuleClient} m
 * @param {any} state
 * @param {{ id?: string | number, teamNames?: Record<string, string>, roster?: any[] } | null} summary
 * @param {{ settings: any, whoName: (player: number | null, detail?: string, clock?: number | null) => string, withClock?: boolean }} ctx
 */
function renderSingleBody(m, state, summary, ctx) {
    const pc = percents(ctx.settings);
    const reb = (/** @type {number} */ value) => value >= 0.5 ? n(value) : '<span class="zero">–</span>';
    const parries = state?.parries ?? [];
    const roster = summary?.roster?.filter((player) => player.team === 2 || player.team === 3)
        ?? (summary ? [] : [...(m.players?.all?.() ?? [])].filter((player) => player.team === 2 || player.team === 3));
    const teamName = (/** @type {2 | 3} */ team) => ui.escape(summary?.teamNames?.[team] || ui.teamName(team, m.match));
    const who = ctx.whoName;

    const playerRows = [2, 3].map((team) => {
        const rows = roster.filter((player) => player.team === team).map((p) => ({ p, t: tallyOf(state, p.player) }))
            .sort((a, b) => b.t.count - a.t.count || b.t.damage - a.t.damage || a.p.player - b.p.player);
        if (!rows.length) return '';
        const sum = (/** @type {'count' | 'damage' | 'deaths' | 'landed' | 'caused'} */ key) => rows.reduce((total, r) => total + r.t[key], 0);
        const teamParts = rows.map((r) => split(r.t, pc)).reduce((a, s) => ({ parry: a.parry + s.parry, rebuttal: a.rebuttal + s.rebuttal }), { parry: 0, rebuttal: 0 });
        return `<tr class="group team-${team}"><th scope="row"><span class="team-name">${teamName(team)}</span></th><td class="num">${n(sum('count'))}</td><td class="num${sum('deaths') ? ' death' : ''}">${n(sum('deaths'))}</td><td></td>`
            + `<td class="num">${n(sum('damage'))}</td><td class="num amp">${n(teamParts.parry)}</td><td class="num reb">${reb(teamParts.rebuttal)}</td><td class="num">${n(sum('landed'))}</td><td class="num">${n(sum('caused'))}</td></tr>`
            + rows.map(({ p, t }) => `<tr><th scope="row">${who(p.player)}</th><td class="num">${n(t.count)}</td><td class="num${t.deaths ? ' death' : ''}">${n(t.deaths)}</td>`
                + `<td><div class="by">${parriedBy(state, p.player).map((row) => who(row.parrier || null, `×${row.count} · ${n(row.damage)}${row.deaths ? ` · <span class="death">${row.deaths} †</span>` : ''}`)).join('') || '<span class="zero">–</span>'}</div></td>`
                + `<td class="num">${n(t.damage)}</td><td class="num amp">${n(split(t, pc).parry)}</td><td class="num reb">${reb(split(t, pc).rebuttal)}</td><td class="num">${n(t.landed)}</td><td class="num">${n(t.caused)}</td></tr>`).join('');
    }).join('');

    const parryRows = parries.map((parry) => {
        const open = state?.active?.[parry.victim] && !parry.seconds;
        const at = ctx.withClock === false ? undefined : parry.clock;
        return `<tr><td class="muted">${ui.clock(parry.clock)}</td><td>${who(parry.victim, '', at)}</td><td>${who(parry.parrier, '', at)}</td>`
            + `<td class="num">${open ? 'now' : Number(parry.seconds).toFixed(2)}</td><td class="num">${parry.hits}</td><td class="num">${n(parry.damage)}</td>`
            + `<td class="num amp">${n(split(parry, pc).parry)}</td><td class="num reb">${reb(split(parry, pc).rebuttal)}</td>`
            + `<td class="death">${parry.death ? `† ${ui.escape(deathNote(parry))}${parry.death.killer ? ` (killed by ${ui.escape(whoNamePlain(summary, m, parry.death.killer))})` : ''}` : ''}</td></tr>`;
    }).join('') || '<tr><td colspan="9" class="muted">No parries yet</td></tr>';

    const damage = parries.reduce((sum, p) => sum + p.damage, 0);
    const all = split({ damage, reflect: parries.reduce((s, p) => s + (p.reflect ?? 0), 0), buffed: parries.reduce((s, p) => s + (p.buffed ?? 0), 0) }, pc);
    const deaths = parries.filter((p) => p.death).length;
    const deathRate = multiMatch.rateFromTotals(deaths, parries.length);
    const stat = (/** @type {string} */ label, /** @type {string} */ value, tone = '', note = '') =>
        `<div class="stat"><span class="label">${label}</span><b class="${tone}">${value}</b>${note ? `<small>${note}</small>` : ''}</div>`;
    const summaryHtml = parries.length
        ? stat('Parries', n(parries.length))
            + stat('Parry deaths', n(deaths), 'death', deathRate != null ? `${deathRate}% of parries` : '')
            + stat('Damage taken', n(damage), '', 'while parried')
            + stat(`+${pc.parry}% part`, n(all.parry), 'amp', 'from the parry')
            + (all.rebuttal >= 0.5 ? stat(ui.escape(REBUTTAL), n(all.rebuttal), 'reb', 'returned and buffed') : '')
        : '';

    return { playerRows, parryRows, summaryHtml, deathSeconds: deathSeconds(state), pc };
}

function whoNamePlain(summary, m, player) {
    const fromRoster = summary?.roster?.find((entry) => entry.player === Number(player));
    if (fromRoster?.name) return fromRoster.name;
    return m.players?.get?.(player)?.name ?? `Player ${player}`;
}

/**
 * @param {import('/sdk/module.js').ModuleClient} m
 * @param {{ roster?: any[] } | null} summary
 * @param {boolean} [withClock]
 */
function whoFactory(m, summary, withClock = true) {
    return (/** @type {number | null} */ player, detail = '', clock = /** @type {number | null | undefined} */ (undefined)) => {
        const p = summary?.roster?.find((entry) => entry.player === Number(player)) ?? (player ? m.players?.get?.(player) : undefined);
        const icon = p ? ui.heroIcon(p.hero) : '';
        const hero = ui.escape(ui.heroName(p?.hero));
        const name = ui.escape(p?.name || (player ? `Player ${player}` : 'Unknown'));
        const id = player && Number.isInteger(Number(player)) ? Number(player) : 0;
        const attrs = id > 0
            ? ` data-player="${id}"${withClock && clock != null && Number.isFinite(Number(clock)) ? ` data-clock="${Number(clock)}"` : ''}`
            : '';
        return `<span class="player${p ? ` team-${p.team}` : ''}"${attrs}>${icon ? `<img class="hero" src="${icon}" alt="${hero}" title="${hero}">` : ''}<span>${name}</span>${detail ? `<span class="detail">${detail}</span>` : ''}</span>`;
    };
}

function tableHead(pc, deathTitle) {
    return `<thead><tr><th scope="col">Player</th><th scope="col" class="num">Parried</th><th scope="col" class="num" title="${ui.escape(deathTitle)}">Parry deaths</th><th scope="col">Parried by</th><th scope="col" class="num" title="Damage taken while parried">Damage taken</th><th scope="col" class="num">+${pc.parry}% part</th><th scope="col" class="num">${ui.escape(REBUTTAL)}</th><th scope="col" class="num" title="Times this player parried someone">Parries landed</th><th scope="col" class="num" title="Enemies who died after this player parried them">Deaths caused</th></tr></thead>`;
}

function parryTableHead(pc) {
    return `<thead><tr><th scope="col">Clock</th><th scope="col">Parried</th><th scope="col">By</th><th scope="col" class="num">Seconds</th><th scope="col" class="num">Hits taken</th><th scope="col" class="num">Damage taken</th><th scope="col" class="num">+${pc.parry}% part</th><th scope="col" class="num">${ui.escape(REBUTTAL)}</th><th scope="col">Death</th></tr></thead>`;
}

/**
 * @param {import('/sdk/module.js').ModuleClient} m
 * @param {HTMLElement} root
 */
export async function compareMatches(m, root) {
    const bundle = await multiMatch.loadMatchReports(m, {
        isOk: (row) => row.state?.players != null,
        missing: (folder, summary) => `Match ${summary?.id ?? folder} excluded: no parry data`,
    });
    const pc = percents(m.settings);
    const included = bundle.included.map((row) => ({
        ...row,
        players: playersOf(m, row.summary, row.state),
    }));

    const identityByFolderPlayer = new Map();
    for (const match of included) {
        for (const player of match.players) {
            identityByFolderPlayer.set(`${match.folder}:${player.player}`, {
                account: player.accountId != null && player.accountId !== '' ? String(player.accountId) : null,
                name: String(player.name ?? '').trim() || `Player ${player.player}`,
            });
        }
    }

    const merged = multiMatch.mergePlayers(included.map((match) => ({ folder: match.folder, players: match.players })));
    const combinedTotals = multiMatch.sumFields(
        included.flatMap((match) => (match.state?.parries ?? []).map((parry) => ({
            count: 1,
            deaths: parry.death ? 1 : 0,
            damage: parry.damage ?? 0,
            reflect: parry.reflect ?? 0,
            buffed: parry.buffed ?? 0,
        }))),
        ['count', 'deaths', 'damage', 'reflect', 'buffed'],
    );
    const combinedParts = split(combinedTotals, pc);
    const deathRate = multiMatch.rateFromTotals(combinedTotals.deaths, combinedTotals.count);
    const reb = (/** @type {number} */ value) => value >= 0.5 ? n(value) : '<span class="zero">–</span>';
    const stat = (/** @type {string} */ label, /** @type {string} */ value, tone = '', note = '') =>
        `<div class="stat"><span class="label">${label}</span><b class="${tone}">${value}</b>${note ? `<small>${note}</small>` : ''}</div>`;

    const combinedWho = (/** @type {string} */ name, detail = '') =>
        `<span class="player"><span>${ui.escape(name)}</span>${detail ? `<span class="detail">${detail}</span>` : ''}</span>`;

    const sortedCombined = merged.map((row) => {
        const tallies = [...row.in.values()].map((player) => player.stats);
        const totals = multiMatch.sumFields(tallies, ['count', 'damage', 'reflect', 'buffed', 'deaths', 'landed', 'caused']);
        return { row, totals, parts: split(totals, pc), by: aggregateParriedBy(row.in, identityByFolderPlayer) };
    }).sort((a, b) => b.totals.count - a.totals.count || b.totals.damage - a.totals.damage || a.row.name.localeCompare(b.row.name));

    const combinedRowsHtml = sortedCombined.map(({ row, totals, parts, by }) => {
        const chips = by.map((entry) => combinedWho(entry.name, `×${entry.count} · ${n(entry.damage)}${entry.deaths ? ` · <span class="death">${entry.deaths} †</span>` : ''}`)).join('')
            || '<span class="zero">–</span>';
        return `<tr><th scope="row">${combinedWho(row.name)}</th><td class="num">${n(totals.count)}</td><td class="num${totals.deaths ? ' death' : ''}">${n(totals.deaths)}</td>`
            + `<td><div class="by">${chips}</div></td>`
            + `<td class="num">${n(totals.damage)}</td><td class="num amp">${n(parts.parry)}</td><td class="num reb">${reb(parts.rebuttal)}</td>`
            + `<td class="num">${n(totals.landed)}</td><td class="num">${n(totals.caused)}</td></tr>`;
    }).join('');

    const includedList = included.map((match) => `<li>${ui.escape(match.label)}</li>`).join('');
    const excludedNotes = bundle.excluded.map((match) => `<li class="muted">${ui.escape(match.note ?? '')}</li>`).join('');

    const combinedSection = `<section class="match-section combined" data-combined="1">
      <header class="report-head">
        <div><h1>Parries · combined</h1>
          <p>${included.length} match${included.length === 1 ? '' : 'es'} · rates from summed totals</p>
        </div>
      </header>
      <section class="panel"><h2>Matches included</h2>
        <ul class="match-list">${includedList || '<li class="muted">None</li>'}</ul>
        ${excludedNotes ? `<ul class="match-list excluded">${excludedNotes}</ul>` : ''}
      </section>
      <section class="stats" aria-label="Combined totals">${included.length
        ? stat('Parries', n(combinedTotals.count))
            + stat('Parry deaths', n(combinedTotals.deaths), 'death', deathRate != null ? `${deathRate}% of parries` : '')
            + stat('Damage taken', n(combinedTotals.damage), '', 'while parried')
            + stat(`+${pc.parry}% part`, n(combinedParts.parry), 'amp', 'from the parry')
            + (combinedParts.rebuttal >= 0.5 ? stat(ui.escape(REBUTTAL), n(combinedParts.rebuttal), 'reb', 'returned and buffed') : '')
        : '<p class="empty">No saved tallies in the selected matches.</p>'}</section>
      <section class="panel"><h2>Players</h2><div class="scroll"><table>
        ${tableHead(pc, 'Died while parried or soon after')}
        <tbody>${combinedRowsHtml || '<tr><td colspan="9" class="muted">No players</td></tr>'}</tbody>
      </table></div>
      <p class="foot">Players matched by Steam account id, with normalized name fallback when account id is missing. Build hover is omitted here (a row spans several matches).</p>
      </section>
    </section>`;

    const perMatch = included.map((match) => {
        const who = whoFactory(m, match.summary, true);
        const body = renderSingleBody(m, match.state, match.summary, { settings: m.settings, whoName: who });
        const teams = match.summary?.teamNames;
        const teamsHtml = teams
            ? `<span class="team-2 team-name">${ui.escape(teams[2] || 'Team 2')}</span> vs <span class="team-3 team-name">${ui.escape(teams[3] || 'Team 3')}</span>`
            : ui.escape(match.label);
        const clock = match.summary?.meta?.matchClock;
        return `<section class="match-section" data-folder="${ui.escape(match.folder)}">
          <header class="report-head">
            <div><h1>Parries</h1><p>${teamsHtml}<span class="muted"> · ${ui.escape(String(match.summary?.id ?? match.folder))}</span></p></div>
            <div class="readout">${clock != null ? `<span class="label">As of</span><b>${ui.clock(clock)}</b>` : ''}</div>
          </header>
          <section class="stats" aria-label="Match totals">${body.summaryHtml}</section>
          <section class="panel"><h2>Players</h2><div class="scroll"><table>
            ${tableHead(body.pc, `Died while parried or within ${body.deathSeconds} s after`)}
            <tbody>${body.playerRows || '<tr><td colspan="9" class="muted">No players</td></tr>'}</tbody>
          </table></div></section>
          <section class="panel"><h2>Every parry</h2><div class="scroll"><table>
            ${parryTableHead(body.pc)}
            <tbody>${body.parryRows}</tbody>
          </table></div></section>
        </section>`;
    }).join('');

    root.classList.add('multi-match');
    root.innerHTML = combinedSection + (perMatch || '<p class="empty">No matches with parry tallies.</p>');

    // Build hover only inside per-match sections (combined spans several matches).
    for (const section of root.querySelectorAll('.match-section[data-folder]')) {
        const folder = section.getAttribute('data-folder');
        const match = included.find((row) => row.folder === folder);
        if (!match) continue;
        const scoped = multiMatch.matchScopedClient(m, match.folder, match.summary);
        const hover = ui.buildHover(scoped);
        hover.bind(section, {
            clock: (el) => {
                const raw = el.getAttribute('data-clock');
                if (raw == null || raw === '') return null;
                const value = Number(raw);
                return Number.isFinite(value) ? value : null;
            },
        });
    }
}

/** @deprecated Prefer `multiMatch.mergePlayers` from `/sdk/module.js`. Kept for older tests. */
export const mergePlayers = multiMatch.mergePlayers;
