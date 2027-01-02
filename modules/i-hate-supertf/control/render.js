// @ts-check
import { ui } from '/sdk/module.js';
import { selectAccount } from '../sources/account.js';

/** Fallback when Logic state omits the threshold (keep in sync with server/constants.js). */
const UNSPENT_SOULS_THRESHOLD = 1000;

const n = (v) => (Number.isFinite(v) ? v : 0);
const num = (v) => ui.number(n(v));

/**
 * @param {boolean} missing
 * @param {number|null|undefined} value
 */
export function show(missing, value) {
    if (missing) return '<span class="unavailable">unavailable</span>';
    return num(value ?? 0);
}

/**
 * Hero portrait, with optional most-played stack (+N) for multi-match merges.
 * @param {any} p
 */
const heroPortrait = (p) => {
    const heroes = (p?.heroes?.length ? p.heroes : (p?.hero ? [p.hero] : []))
        .map((hero) => Number(hero))
        .filter((hero) => Number.isInteger(hero) && hero > 0);
    const primary = heroes[0] ?? null;
    const src = primary != null ? ui.heroIcon(primary) : '';
    const heroNames = heroes.map((hero) => ui.heroName(hero)).filter(Boolean);
    const nameText = p?.name || '';
    const title = heroNames.length > 1
        ? `${nameText}: ${heroNames.join(', ')}`
        : (heroNames[0] ? `${nameText} (${heroNames[0]})` : (nameText || ui.heroName(primary)));
    const extras = (p?.extraHeroCount ?? Math.max(0, heroes.length - 1)) > 0
        ? `<span class="hero-extra" title="${ui.escape(heroNames.slice(1).join(', '))}" aria-label="${ui.escape(`also ${heroNames.slice(1).join(', ')}`)}">+${p?.extraHeroCount ?? heroes.length - 1}</span>`
        : '';
    if (!src && !extras) return '';
    const img = src
        ? `<img class="hero" src="${src}" alt="${ui.escape(heroNames[0] || title)}" title="${ui.escape(title)}">`
        : '';
    return `<span class="hero-stack">${extras}${img}</span>`;
};

/** @param {any} p @param {boolean} interactive */
export function who(p, interactive = true) {
    const id = Number(p?.player);
    const name = ui.escape(p?.name || (Number.isInteger(id) ? `Player ${id}` : 'Unknown'));
    const attrs = interactive && Number.isInteger(id) && id > 0 ? ` data-player="${id}"` : '';
    return `<span class="player${p?.team ? ` team-${p.team}` : ''}"${attrs}>${heroPortrait(p)}<span>${name}</span></span>`;
}

/**
 * @param {any} state
 * @param {any} summary
 * @param {unknown} accountSetting
 * @param {{ interactive?: boolean, titleSuffix?: string, matchCount?: number, coverage?: any, headingTag?: 'h1' | 'h2' }} [opts]
 */
export function renderReport(state, summary, accountSetting, opts = {}) {
    const interactive = opts.interactive !== false;
    const { row, note, unavailable, accountId } = selectAccount(state, accountSetting);
    const miss = (stream) => unavailable?.[stream] === true && !row?.available?.[stream];
    const teams = summary?.teamNames ?? {};
    const clock = summary?.meta?.matchClock ?? summary?.matchClock;
    const late = state?.trackingFrom != null && state.trackingFrom >= 60;
    const coverage = opts.coverage ?? summary?.coverage;
    const partial = coverage?.partial === true || late;
    const matchCount = opts.matchCount;
    const countNote = matchCount != null ? ` · ${matchCount} match${matchCount === 1 ? '' : 'es'}` : '';
    const heading = opts.headingTag === 'h2' ? 'h2' : 'h1';
    const titleClass = heading === 'h2' ? ' class="match-title"' : '';

    if (!row) {
        return `<header class="report-head"><div><${heading}${titleClass}>I Hate Supertf${ui.escape(opts.titleSuffix || '')}</${heading}>
          <p>${ui.escape(teams[2] ?? 'Team 2')} vs ${ui.escape(teams[3] ?? 'Team 3')}${clock != null ? ` · to ${ui.clock(clock)}` : ''}</p></div></header>
          <p class="empty" role="status">${ui.escape(note || 'No tallies for the tracked player in this match.')}</p>`;
    }

    const threshold = row.unspentThreshold ?? state?.unspentThreshold ?? UNSPENT_SOULS_THRESHOLD;
    const caveat = partial
        ? `<p class="caveat">Partial or late-join recording — no data before the connect point${late ? ` (tracking since ${ui.clock(state.trackingFrom)})` : ''}.</p>`
        : '';

    const stat = (label, stream, value, extra = '') =>
        `<div class="stat"><span class="label">${label}${countNote}</span><b>${show(miss(stream), value)}</b>${extra}</div>`;

    const ssc = !miss('match') && row.lost
        ? `<ul class="ssc-list">${(row.sscOpponents ?? []).map((o) =>
            `<li>${who(o, interactive)}${o.missingAccountId ? '<span class="muted"> · no account id in extract</span>' : ''}</li>`).join('') || '<li class="muted">No opponents listed</li>'}</ul>`
        : !miss('match') && row.lost === false
            ? '<p class="muted">They won this one — SSC tracker is empty.</p>'
            : `<p>${show(miss('match'), null)}</p>`;

    const whiffs = miss('abilities_used')
        ? `<p>${show(true, null)}</p>`
        : `<p><b>${num(row.whiffedUlts)}</b>${countNote}</p>
           <ul class="whiff-list">${(row.whiffs ?? []).map((w) =>
               `<li><span class="muted">${w.clock != null ? ui.clock(w.clock) : '—'}</span> ${ui.escape(w.name)}</li>`).join('') || '<li class="muted">No whiffs recorded</li>'}</ul>`;

    const nemesis = miss('kills')
        ? show(true, null)
        : row.nemesis
            ? `${who(row.nemesis, interactive)} <span class="count">×${row.nemesis.kills}</span>`
            : '<span class="muted">No hero killers</span>';

    const teamsHtml = `<span class="team-2 team-name">${ui.escape(teams[2] ?? 'Team 2')}</span> vs <span class="team-3 team-name">${ui.escape(teams[3] ?? 'Team 3')}</span>`;

    return `${caveat}
    <header class="report-head">
      <div>
        <${heading}${titleClass}>I Hate Supertf${ui.escape(opts.titleSuffix || '')}</${heading}>
        <p>${who({ player: row.player, name: row.name, hero: row.hero, team: row.team }, interactive)}
          · account ${ui.escape(String(accountId ?? row.accountId ?? 'unknown'))}
          · ${teamsHtml}
          ${clock != null ? ` · to ${ui.clock(clock)}` : ''}${countNote}</p>
      </div>
    </header>
    <section class="panel">
      <h2>Lowlights</h2>
      <div class="stats" aria-label="Lowlights">
        ${stat('Times parried', 'modifiers', row.timesParried)}
        ${stat('Souls dropped', 'soul_bags', row.soulBagsDropped, miss('soul_bags') ? '' : `<small>${num(row.soulBagsDroppedCount)} ${Number(row.soulBagsDroppedCount) === 1 ? 'bag' : 'bags'}</small>`)}
        ${stat('Biggest bag', 'soul_bags', row.biggestBag?.amount ?? 0)}
        ${stat('Bags stolen', 'soul_bags', row.bagsStolenByEnemy)}
        ${stat('Whiffed ults', 'abilities_used', row.whiffedUlts)}
        ${stat('Hit by Death Slam', 'damage', row.deathSlamCount)}
        ${stat('Counterspell attempts', 'modifiers', row.counterspellAttempts)}
        ${stat('Counterspell successes', 'modifiers', row.counterspellSuccesses)}
        ${stat('Parries without a counter', 'modifiers', row.parriesWithoutCounter, '<small class="muted">Parries while Counterspell was ready that didn\'t counter a spell, including melee and empty parries.</small>')}

        ${stat('Deaths', 'kills', row.deaths)}
        ${stat('Souls fed', 'kills', row.soulsFed)}
        ${stat('Worst unspent', 'players', row.worstUnspent)}
        ${stat(`Died holding ≥ ${threshold}`, 'players', row.unspentOverThreshold)}
        ${stat('Longest feed streak', 'kills', row.longestFeedStreak)}
        ${stat('Deaths to troopers', 'kills', row.deathsToTroopers)}
        ${stat('Deaths to neutrals', 'kills', row.deathsToNeutrals)}
        ${stat('Deaths to objectives', 'kills', row.deathsToObjectives)}
        ${stat('Urn drops', 'objectives', row.urnDrops)}
        ${stat('Urn drops (died)', 'objectives', row.urnDropsCarrierDied)}
        ${stat('Urn steals against', 'objectives', row.urnStealsAgainst)}
      </div>
    </section>
    <div class="split">
      <section class="panel"><h2>Whiffed ults</h2>${whiffs}</section>
      <section class="panel"><h2>SSC Tracker</h2>${ssc}</section>
    </div>
    <div class="split">
      <section class="panel"><h2>Nemesis</h2><div class="line">${nemesis}</div></section>
      <section class="panel"><h2>First blood &amp; net worth</h2>
        <p>First blood victim: <b>${miss('kills') ? show(true, null) : (row.firstBloodVictim ? 'yes' : 'no')}</b></p>
        <p>Net worth on team: <b>${miss('players') ? show(true, null) : (row.netWorthRank == null ? '—' : `#${row.netWorthRank} of ${row.teammates}`)}</b>
          ${row.lowestNetWorthOnTeam ? ' · finished last among teammates' : ''}</p>
      </section>
    </div>
    <p class="foot">Unspent threshold: ${threshold}. Missing streams show unavailable, never zero.</p>
    <details class="uncertain"><summary>Whiffed-ult config</summary>
      <p>Curated table: <code>modules/i-hate-supertf/server/whiffed-ults-config.js</code> (validated against deadlock.wiki through 2026-12-25). Hits credit the ult’s own abilityId unless a row documents caster fallback. Absent ults never count as whiffs.</p>
    </details>`;
}
