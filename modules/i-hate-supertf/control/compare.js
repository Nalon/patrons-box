// @ts-check
// Multi-match hate report: All N matches (combined) → Individual matches (full reports).
import { multiMatch, ui } from '/sdk/module.js';
import { selectAccount } from '../sources/account.js';
import { renderReport, show, who } from './render.js';

const MATCH_SUMMARY_PREVIEW = 6;

/** Safe fragment id for a match folder (anchor target). */
function matchAnchorId(folder) {
    return `match-${encodeURIComponent(String(folder)).replace(/%/g, '_')}`;
}

/**
 * @param {{ folder: string, summary: any, note?: string | null, ok?: boolean }} match
 * @param {Map<string, any>} listedByFolder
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
    const winning = Number(summary?.meta?.winningTeam ?? summary?.winningTeam ?? listed?.winningTeam);
    const result = winning === 2 || winning === 3
        ? ui.escape(teams?.[winning] || `Team ${winning}`)
        : '';
    const coverage = listed?.coverage ?? summary?.coverage ?? summary?.meta?.coverage;
    const note = match.ok === false
        ? (match.note ?? 'Excluded')
        : coverage?.partial
            ? 'Partial recording'
            : (summary?.meta?.notes || listed?.notes ? String(summary?.meta?.notes || listed?.notes) : '');
    return { id, vs, date, result, note };
}

/**
 * Compact Matches table: collapse past 6 with jump links; hide empty Result/Note columns.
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
    const extraId = 'hate-match-index-extra';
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

function bindMultiMatchChrome(root) {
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

/**
 * Aggregate SSC opponents with most-played-hero portraits (+N) via pickMergedHero.
 * @param {Array<{ folder: string, selected: { row: any } }>} included
 */
function aggregateSsc(included) {
    /** @type {Map<string, { name: string, accountId: string|null, missingAccountId: boolean, in: Map<string, any>, count: number }>} */
    const byKey = new Map();
    for (const match of included) {
        for (const o of match.selected.row?.sscOpponents ?? []) {
            const key = o.accountId ? `a:${o.accountId}` : `n:${multiMatch.normalizePlayerName(o.name) ?? String(o.name).toLowerCase()}`;
            let row = byKey.get(key);
            if (!row) {
                row = {
                    name: String(o.name || 'Unknown'),
                    accountId: o.accountId != null && o.accountId !== '' ? String(o.accountId) : null,
                    missingAccountId: !!o.missingAccountId,
                    in: new Map(),
                    count: 0,
                };
                byKey.set(key, row);
            }
            row.count += 1;
            if (!/^Player \d+$/i.test(String(o.name || '')) && o.name) row.name = String(o.name);
            if (o.missingAccountId) row.missingAccountId = true;
            row.in.set(`${match.folder}:${o.player ?? row.in.size}`, {
                hero: o.hero ?? null,
                team: o.team ?? null,
                player: o.player ?? null,
                name: o.name,
                accountId: o.accountId,
            });
        }
    }
    return [...byKey.values()].map((row) => {
        const picked = multiMatch.pickMergedHero(row.in);
        return {
            accountId: row.accountId,
            name: row.name,
            missingAccountId: row.missingAccountId,
            count: row.count,
            hero: picked.hero,
            heroes: picked.heroes,
            extraHeroCount: picked.extraHeroCount,
            team: picked.team,
            player: picked.player,
        };
    }).sort((a, b) => b.count - a.count || String(a.name).localeCompare(String(b.name)));
}

/**
 * Aggregate nemeses with most-played hero.
 * @param {Array<{ folder: string, selected: { row: any } }>} included
 */
function aggregateNemeses(included) {
    /** @type {Map<string, { name: string, accountId: string|null, kills: number, in: Map<string, any> }>} */
    const byKey = new Map();
    for (const match of included) {
        const n = match.selected.row?.nemesis;
        if (!n) continue;
        const key = n.accountId ? `a:${n.accountId}` : `n:${multiMatch.normalizePlayerName(n.name) ?? String(n.name).toLowerCase()}`;
        let row = byKey.get(key);
        if (!row) {
            row = {
                name: String(n.name || 'Unknown'),
                accountId: n.accountId != null && n.accountId !== '' ? String(n.accountId) : null,
                kills: 0,
                in: new Map(),
            };
            byKey.set(key, row);
        }
        row.kills += n.kills ?? 0;
        if (!/^Player \d+$/i.test(String(n.name || '')) && n.name) row.name = String(n.name);
        row.in.set(`${match.folder}:${n.player ?? row.in.size}`, {
            hero: n.hero ?? null,
            team: n.team ?? null,
            player: n.player ?? null,
            name: n.name,
            accountId: n.accountId,
        });
    }
    return [...byKey.values()].map((row) => {
        const picked = multiMatch.pickMergedHero(row.in);
        return {
            accountId: row.accountId,
            name: row.name,
            kills: row.kills,
            hero: picked.hero,
            heroes: picked.heroes,
            extraHeroCount: picked.extraHeroCount,
            team: picked.team,
            player: picked.player,
        };
    }).sort((a, b) => b.kills - a.kills || String(a.name).localeCompare(String(b.name)));
}

/**
 * @param {import('/sdk/module.js').ModuleClient} m
 * @param {HTMLElement} root
 */
export async function compareMatches(m, root) {
    // Always recompute via StoredWorlds (same path as single-match inspect) so one match alone and
    // inside a multi-match selection share identical per-game numbers. Saved state.json is never rewritten.
    const bundle = await multiMatch.loadMatchReports(m, {
        forceRefresh: true,
        isOk: (loaded) => {
            if (!loaded.state) return false;
            const { row } = selectAccount(loaded.state, m.settings.account);
            return row != null || Object.values(loaded.state.streams ?? {}).some(Boolean);
        },
        missing: (folder, summary) => `Match ${summary?.id ?? folder} excluded: no hate-watch data`,
    });

    const included = bundle.included.map((match) => {
        const selected = selectAccount(match.state, m.settings.account);
        return { ...match, selected };
    }).filter((match) => match.selected.row);

    const trackedMissing = bundle.included.filter((match) => !selectAccount(match.state, m.settings.account).row)
        .map((match) => ({
            folder: match.folder,
            label: match.label,
            summary: match.summary,
            note: `Match ${match.summary?.id ?? match.folder} excluded: tracked player not in roster`,
            ok: false,
        }));

    const excludedNotes = [
        ...bundle.excluded.map((row) => row.note).filter(Boolean),
        ...trackedMissing.map((row) => row.note),
    ];

    if (!included.length) {
        root.innerHTML = `<p class="empty" role="status">No selected matches include the tracked player.</p>
          ${excludedNotes.length ? `<ul class="breakdown">${excludedNotes.map((n) => `<li>${ui.escape(n)}</li>`).join('')}</ul>` : ''}`;
        return;
    }

    /** @type {Map<string, any>} */
    let listedByFolder = new Map();
    try {
        const listed = await m.listMatches?.() ?? [];
        listedByFolder = new Map(listed.map((row) => [row.folder, row]));
    } catch { /* library list is optional */ }

    const matchCount = included.length;
    const countLabel = `${matchCount} match${matchCount === 1 ? '' : 'es'}`;

    /** True when this match's row lacks a usable stream (missing extract or unavailable flag). */
    const streamMissing = (match, stream) =>
        match.selected.unavailable?.[stream] === true && !match.selected.row?.available?.[stream];

    /** Matches that can contribute to a stream's combined total. */
    const covered = (stream) => included.filter((match) => !streamMissing(match, stream));

    /**
     * Combined lowlights: no per-stat match count when coverage is full (header already says All N).
     * When only some matches have the stream, show the partial total and a muted "N of M" under the value.
     * When none have it, show unavailable.
     * @param {string} label
     * @param {string} stream
     * @param {(rows: any[], matches: typeof included) => number | null | undefined} valueOf
     * @param {(rows: any[], matches: typeof included) => string} [extraOf]
     */
    const combinedStat = (label, stream, valueOf, extraOf) => {
        const have = covered(stream);
        const n = have.length;
        if (!n) {
            return `<div class="stat"><span class="label">${label}</span><b>${show(true, null)}</b></div>`;
        }
        const rows = have.map((match) => match.selected.row);
        const value = valueOf(rows, have);
        const coverage = n < matchCount
            ? `<small class="muted">${n} of ${matchCount}</small>`
            : '';
        const extra = extraOf ? extraOf(rows, have) : '';
        return `<div class="stat"><span class="label">${label}</span><b>${show(false, value)}</b>${coverage}${extra}</div>`;
    };

    let biggestBag = null;
    let worstUnspent = null;
    let longestFeed = 0;
    let firstBlood = 0;
    let lowestNet = 0;
    for (const match of covered('soul_bags')) {
        const bag = match.selected.row?.biggestBag;
        if (bag && (!biggestBag || bag.amount > biggestBag.amount)) biggestBag = bag;
    }
    for (const match of covered('players')) {
        const row = match.selected.row;
        if (row.worstUnspent != null && (worstUnspent == null || row.worstUnspent > worstUnspent)) worstUnspent = row.worstUnspent;
        if (row.lowestNetWorthOnTeam) lowestNet++;
    }
    for (const match of covered('kills')) {
        const row = match.selected.row;
        longestFeed = Math.max(longestFeed, row.longestFeedStreak ?? 0);
        if (row.firstBloodVictim) firstBlood++;
    }

    const sscList = aggregateSsc(included);
    const topNemesis = aggregateNemeses(included)[0] ?? null;
    const accountId = selectAccount(included[0].state, m.settings.account).accountId
        ?? included[0].selected.row?.accountId
        ?? '';

    const sumOne = (key) => (rows) => multiMatch.sumFields(rows, [key])[key];

    const indexRows = [
        ...included.map((match) => ({ ...match, ok: true })),
        ...bundle.excluded.map((match) => ({ ...match, ok: false })),
        ...trackedMissing,
    ];

    const threshold = included[0].selected.row?.unspentThreshold
        ?? included[0].state?.unspentThreshold
        ?? 1000;

    let html = `<section class="match-section combined" data-combined="1">
      <header class="report-head">
        <div><h1>All ${matchCount} matches</h1>
          <p>I Hate Supertf · ${countLabel} · account ${ui.escape(String(accountId))}</p>
        </div>
      </header>
      ${matchesSummaryHtml(indexRows, listedByFolder)}`;

    if (excludedNotes.length) {
        html += `<p class="caveat">${excludedNotes.map((n) => ui.escape(n)).join(' · ')}</p>`;
    }

    html += `<section class="panel"><h2>Combined lowlights</h2>
      <div class="stats" aria-label="Combined totals">
        ${combinedStat('Times parried', 'modifiers', sumOne('timesParried'))}
        ${combinedStat('Souls dropped', 'soul_bags', sumOne('soulBagsDropped'), (rows) => {
            const bags = multiMatch.sumFields(rows, ['soulBagsDroppedCount']).soulBagsDroppedCount;
            return `<small>${ui.number(bags)} bags</small>`;
        })}
        ${combinedStat('Biggest bag', 'soul_bags', () => biggestBag?.amount ?? 0)}
        ${combinedStat('Bags stolen', 'soul_bags', sumOne('bagsStolenByEnemy'))}
        ${combinedStat('Whiffed ults', 'abilities_used', sumOne('whiffedUlts'))}
        ${combinedStat('Hit by Death Slam', 'damage', sumOne('deathSlamCount'))}
        ${combinedStat('Counterspell attempts', 'modifiers', sumOne('counterspellAttempts'))}
        ${combinedStat('Counterspell successes', 'modifiers', sumOne('counterspellSuccesses'))}
        ${combinedStat('Parries without a counter', 'modifiers', sumOne('parriesWithoutCounter'), () =>
            '<small class="muted">Parries while Counterspell was ready that didn\'t counter a spell, including melee and empty parries.</small>')}
        ${combinedStat('Deaths', 'kills', sumOne('deaths'))}
        ${combinedStat('Souls fed', 'kills', sumOne('soulsFed'))}
        ${combinedStat('Worst unspent', 'players', () => worstUnspent)}
        ${combinedStat(`Died holding ≥ ${threshold}`, 'players', sumOne('unspentOverThreshold'))}
        ${combinedStat('Longest feed streak', 'kills', () => longestFeed)}
        ${combinedStat('First blood', 'kills', () => firstBlood)}
        ${combinedStat('Last in net worth', 'players', () => lowestNet)}
        ${combinedStat('Deaths to troopers', 'kills', sumOne('deathsToTroopers'))}
        ${combinedStat('Deaths to neutrals', 'kills', sumOne('deathsToNeutrals'))}
        ${combinedStat('Deaths to objectives', 'kills', sumOne('deathsToObjectives'))}
        ${combinedStat('Urn drops', 'objectives', sumOne('urnDrops'))}
        ${combinedStat('Urn steals against', 'objectives', sumOne('urnStealsAgainst'))}
      </div>
    </section>`;

    html += `<div class="split">
      <section class="panel"><h2>SSC Tracker</h2>
        <ul class="ssc-list">${sscList.map((o) =>
            `<li>${who(o, false)}${o.missingAccountId ? '<span class="muted"> · no account id</span>' : ''}<span class="count">×${o.count}</span></li>`).join('') || '<li class="muted">No losses in the selection</li>'}</ul>
        <p class="foot">Portrait is the most-played hero across the selection (ties → most recent); +N lists the other heroes.</p>
      </section>
      <section class="panel"><h2>Nemesis</h2>
        <div class="line">${topNemesis ? `${who(topNemesis, false)} <span class="count">×${topNemesis.kills}</span>` : '<span class="muted">None</span>'}</div>
      </section>
    </div>
    <p class="foot">Build hover is omitted on the combined block (a row spans several matches). Missing streams show unavailable, never zero.</p>
    </section>`;

    html += `<div class="match-break" role="separator"><h2>Individual matches</h2></div>`;

    for (const match of included) {
        const anchor = matchAnchorId(match.folder);
        html += `<section class="match-section" id="${anchor}" data-folder="${ui.escape(match.folder)}" tabindex="-1">
          ${renderReport(match.state, match.summary, m.settings.account, {
            interactive: true,
            headingTag: 'h2',
            titleSuffix: ` · ${String(match.summary?.id ?? match.folder)}`,
            coverage: match.summary?.coverage ?? listedByFolder.get(match.folder)?.coverage,
          })}
        </section>`;
    }

    root.classList.add('multi-match');
    root.innerHTML = html;
    bindMultiMatchChrome(root);

    // Build hover only inside per-match sections (combined spans several matches).
    for (const section of root.querySelectorAll('.match-section[data-folder]')) {
        const folder = section.getAttribute('data-folder');
        const match = included.find((row) => row.folder === folder);
        if (!match) continue;
        const scoped = multiMatch.matchScopedClient(m, match.folder, match.summary);
        ui.buildHover(scoped).bind(/** @type {HTMLElement} */ (section));
    }
}
