// @ts-check
// Multi-match hate report: combined totals, then one full report per selected match.
import { multiMatch, ui } from '/sdk/module.js';
import { selectAccount } from '../sources/account.js';
import { renderReport, show, who } from './render.js';

const SUM_KEYS = [
    'timesParried', 'soulBagsDropped', 'soulBagsDroppedCount', 'bagsStolenByEnemy', 'bagsStolenByEnemyCount',
    'whiffedUlts', 'deathSlamCount', 'counterspellAttempts', 'counterspellSuccesses', 'parriesWithoutCounter',
    'deaths', 'soulsFed', 'unspentOverThreshold', 'deathsToTroopers', 'deathsToNeutrals', 'deathsToObjectives',
    'urnDrops', 'urnDropsCarrierDied', 'urnStealsAgainst',
];

/**
 * @param {import('/sdk/module.js').ModuleClient} m
 * @param {HTMLElement} root
 */
export async function compareMatches(m, root) {
    // Same as other multi-match reports: use saved Logic state unless the page asks to recompute (?refresh=1).
    const forceRefresh = new URLSearchParams(location.search).get('refresh') === '1';
    const bundle = await multiMatch.loadMatchReports(m, {
        forceRefresh,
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

    const excludedNotes = [
        ...bundle.excluded.map((row) => row.note).filter(Boolean),
        ...bundle.included.filter((match) => !selectAccount(match.state, m.settings.account).row)
            .map((match) => `Match ${match.summary?.id ?? match.folder} excluded: tracked player not in roster`),
    ];

    if (!included.length) {
        root.innerHTML = `<p class="empty" role="status">No selected matches include the tracked player.</p>
          ${excludedNotes.length ? `<ul class="breakdown">${excludedNotes.map((n) => `<li>${ui.escape(n)}</li>`).join('')}</ul>` : ''}`;
        return;
    }

    const rows = included.map((match) => match.selected.row);
    const totals = multiMatch.sumFields(rows, SUM_KEYS);
    const matchCount = included.length;

    let biggestBag = null;
    let worstUnspent = null;
    let longestFeed = 0;
    let firstBlood = 0;
    let lowestNet = 0;
    /** @type {Map<string, { accountId: string|null, name: string, hero: number|null, player: number|null, missingAccountId: boolean, count: number }>} */
    const ssc = new Map();
    /** @type {Map<string, { accountId: string|null, name: string, hero: number|null, player: number|null, kills: number }>} */
    const nemeses = new Map();

    for (const row of rows) {
        if (row.biggestBag && (!biggestBag || row.biggestBag.amount > biggestBag.amount)) biggestBag = row.biggestBag;
        if (row.worstUnspent != null && (worstUnspent == null || row.worstUnspent > worstUnspent)) worstUnspent = row.worstUnspent;
        longestFeed = Math.max(longestFeed, row.longestFeedStreak ?? 0);
        if (row.firstBloodVictim) firstBlood++;
        if (row.lowestNetWorthOnTeam) lowestNet++;
        for (const o of row.sscOpponents ?? []) {
            const key = o.accountId ? `a:${o.accountId}` : `n:${String(o.name).toLowerCase()}`;
            const cur = ssc.get(key) ?? { ...o, count: 0 };
            cur.count++;
            if (o.hero != null) cur.hero = o.hero;
            ssc.set(key, cur);
        }
        if (row.nemesis) {
            const key = row.nemesis.accountId ? `a:${row.nemesis.accountId}` : `n:${String(row.nemesis.name).toLowerCase()}`;
            const cur = nemeses.get(key) ?? { ...row.nemesis, kills: 0 };
            cur.kills += row.nemesis.kills;
            nemeses.set(key, cur);
        }
    }

    const sscList = [...ssc.values()].sort((a, b) => b.count - a.count || String(a.name).localeCompare(String(b.name)));
    const topNemesis = [...nemeses.values()].sort((a, b) => b.kills - a.kills)[0] ?? null;
    const anyMissing = (stream) => included.some((match) => match.selected.unavailable?.[stream] && !match.selected.row?.available?.[stream]);

    const combinedStat = (label, stream, value) =>
        `<div class="stat"><span class="label">${label} · ${matchCount} matches</span><b>${show(anyMissing(stream), value)}</b></div>`;

    const perGame = (label, stream, pick) => {
        if (anyMissing(stream)) return `<section class="panel"><h2>${label}</h2><p class="unavailable">unavailable</p></section>`;
        return `<section class="panel"><h2>${label}</h2><ul class="breakdown">${included.map((match) => {
            const value = pick(match.selected.row, match);
            return `<li><span>${ui.escape(match.label)}</span><span class="count">${ui.escape(String(value))}</span></li>`;
        }).join('')}</ul></section>`;
    };

    let html = `<header class="report-head"><div><h1>I Hate Supertf</h1>
      <p>Combined across ${matchCount} match${matchCount === 1 ? '' : 'es'} · account ${ui.escape(String(selectAccount(included[0].state, m.settings.account).accountId ?? ''))}</p></div></header>`;
    if (excludedNotes.length) {
        html += `<p class="caveat">${excludedNotes.map((n) => ui.escape(n)).join(' · ')}</p>`;
    }
    html += `<section class="panel"><h2>Combined lowlights</h2><div class="stat-grid stats">
      ${combinedStat('Times parried', 'modifiers', totals.timesParried)}
      ${combinedStat('Souls dropped', 'soul_bags', totals.soulBagsDropped)}
      ${combinedStat('Biggest bag (max)', 'soul_bags', biggestBag?.amount ?? 0)}
      ${combinedStat('Bags stolen by enemies', 'soul_bags', totals.bagsStolenByEnemy)}
      ${combinedStat('Whiffed ults', 'abilities_used', totals.whiffedUlts)}
      ${combinedStat('Death Slam victim', 'damage', totals.deathSlamCount)}
      ${combinedStat('Counterspell attempts', 'modifiers', totals.counterspellAttempts)}
      ${combinedStat('Counterspell successes', 'modifiers', totals.counterspellSuccesses)}
      ${combinedStat('Parries without a counter', 'modifiers', totals.parriesWithoutCounter)}
      ${combinedStat('Deaths', 'kills', totals.deaths)}
      ${combinedStat('Souls fed', 'kills', totals.soulsFed)}
      ${combinedStat('Worst unspent on death (max)', 'players', worstUnspent)}
      ${combinedStat('Unspent over threshold', 'players', totals.unspentOverThreshold)}
      ${combinedStat('Longest feed streak (max)', 'kills', longestFeed)}
      ${combinedStat('First blood victim (matches)', 'kills', firstBlood)}
      ${combinedStat('Finished last in net worth', 'players', lowestNet)}
      ${combinedStat('Urn drops', 'objectives', totals.urnDrops)}
      ${combinedStat('Urn steals against', 'objectives', totals.urnStealsAgainst)}
    </div></section>`;

    html += `<div class="split">
      <section class="panel"><h2>SSC Tracker</h2>
        <ul class="ssc-list">${sscList.map((o) =>
            `<li>${who(o, false)}${o.missingAccountId ? '<span class="muted"> · no account id</span>' : ''}<span class="count">×${o.count}</span></li>`).join('') || '<li class="muted">No losses in the selection</li>'}</ul>
      </section>
      <section class="panel"><h2>Nemesis (combined)</h2>
        <div class="line">${topNemesis ? `${who(topNemesis, false)} <span class="count">×${topNemesis.kills}</span>` : '<span class="muted">None</span>'}</div>
      </section>
    </div>`;

    html += `<div class="split">
      ${perGame('Times parried by match', 'modifiers', (row) => row.timesParried)}
      ${perGame('Whiffed ults by match', 'abilities_used', (row) => row.whiffedUlts)}
    </div>
    <div class="split">
      ${perGame('Deaths by match', 'kills', (row) => row.deaths)}
      ${perGame('Souls fed by match', 'kills', (row) => row.soulsFed)}
    </div>`;

    for (const match of included) {
        html += `<section class="match-block" data-folder="${ui.escape(match.folder)}">
          <h2>${ui.escape(match.label)}</h2>
          <div class="match-report" data-match="${ui.escape(match.folder)}">${renderReport(match.state, match.summary, m.settings.account, {
            interactive: true,
            titleSuffix: '',
            matchCount: 1,
            coverage: match.summary?.coverage,
          })}</div>
        </section>`;
    }

    root.innerHTML = html;
    for (const match of included) {
        const section = root.querySelector(`[data-match="${CSS.escape(match.folder)}"]`);
        if (!section) continue;
        const scoped = multiMatch.matchScopedClient(m, match.folder, match.summary);
        ui.buildHover(scoped).bind(/** @type {HTMLElement} */ (section));
    }
}
