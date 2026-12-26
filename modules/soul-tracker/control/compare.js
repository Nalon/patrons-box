// @ts-check
// Soul report for several matches: one stat at a time, each player's total and what they had in every match.
// Reads the tallies saved with each match, so it does not update while a match plays.
import { ui } from '/sdk/module.js';

const STATS = [
    { key: 'net', label: 'Net' },
    { key: 'picked', label: 'Picked up' },
    { key: 'dropped', label: 'Dropped' },
    { key: 'stolen', label: 'Stolen' },
    { key: 'recovered', label: 'Recovered' },
    { key: 'lost', label: 'Lost' },
];
const n = (/** @type {any} */ value) => (Number.isFinite(value) ? value : 0);

/**
 * One row per player, joined across matches by Steam account. A match read before the app saved account IDs has none:
 * its players join by name, except unnamed ones ("Player 4"). Two players of one match never share a row.
 * @param {{ folder: string, players: any[] }[]} matches
 */
export function mergePlayers(matches) {
    /** @type {{ name: string, account: string | null, in: Map<string, any> }[]} */
    const rows = [];
    for (const { folder, players } of matches) {
        for (const player of players) {
            const account = player.accountId ?? null;
            const name = String(player.name ?? '').trim() || `Player ${player.player}`;
            const free = rows.filter((row) => !row.in.has(folder));
            let row = account && free.find((other) => other.account === account)
                || !/^Player \d+$/.test(name) && free.find((other) => other.name === name && !(account && other.account));
            if (!row) rows.push(row = { name, account, in: new Map() });
            row.account ??= account;
            row.in.set(folder, player);
        }
    }
    return rows;
}

/** @param {import('/sdk/module.js').ModuleClient} m @param {HTMLElement} root */
export async function compareMatches(m, root) {
    const matches = await Promise.all(m.matches.map(async (folder) => {
        const [summary, state] = await Promise.all([m.matchSummary(folder), m.stateFor(folder)]);
        return { folder, id: summary.id, teamNames: summary.teamNames, clock: summary.meta.matchClock, saved: !!state?.players?.length,
            players: (state?.players ?? []).map((player) => ({ ...player, accountId: summary.roster.find((entry) => entry.player === player.player)?.accountId })), teams: state?.teams ?? {} };
    }));
    const rows = mergePlayers(matches);
    let stat = STATS[0];
    let sort = { key: 'total', dir: -1 };

    const number = (/** @type {number} */ value) => {
        if (!value) return '<span class="zero">0</span>';
        return stat.key === 'net' ? `<span class="${value > 0 ? 'pos' : 'neg'}">${value > 0 ? '+' : ''}${ui.number(value)}</span>` : ui.number(value);
    };
    const team = (/** @type {any} */ match, /** @type {2 | 3} */ side) => `<span class="team-${side} team-name">${ui.escape(match.teamNames?.[side] || `Team ${side}`)}</span>`;
    const total = (/** @type {typeof rows[number]} */ row) => [...row.in.values()].reduce((sum, player) => sum + n(player[stat.key]), 0);
    const valueOf = (/** @type {typeof rows[number]} */ row, /** @type {string} */ key) => key === 'total' ? total(row)
        : key === 'played' ? row.in.size : key === 'average' ? total(row) / row.in.size
            : row.in.has(key) ? n(row.in.get(key)[stat.key]) : -Infinity;
    const icon = (/** @type {number} */ hero) => { const src = ui.heroIcon(hero); const name = ui.escape(ui.heroName(hero)); return src ? `<img class="hero" src="${src}" alt="${name}" title="${name}">` : ''; };
    const head = (/** @type {string} */ key, /** @type {string} */ label) => {
        const on = sort.key === key;
        return `<th scope="col" class="num" aria-sort="${on ? (sort.dir < 0 ? 'descending' : 'ascending') : 'none'}"><button type="button" data-sort="${ui.escape(key)}">${label}</button></th>`;
    };

    function draw() {
        const sorted = [...rows].sort((a, b) => {
            const x = valueOf(a, sort.key), y = valueOf(b, sort.key);
            return (x === y ? 0 : sort.dir * (x - y)) || a.name.localeCompare(b.name);
        });
        root.innerHTML = `<header class="report-head"><div><h1>Soul Bags</h1><p>${matches.length} matches</p></div></header>
          <section class="panel"><h2>Matches</h2><div class="scroll"><table>
            <thead><tr><th scope="col">Match</th><th scope="col" class="num">Length</th><th scope="col" class="num">Net, Hidden King side</th><th scope="col" class="num">Net, Archmother side</th></tr></thead>
            <tbody>${matches.map((match) => `<tr><th scope="row">${team(match, 2)} vs ${team(match, 3)} <small class="muted">${ui.escape(match.id)}</small></th>
              <td class="num">${ui.clock(match.clock)}</td>${match.saved ? [2, 3].map((side) => `<td class="num ${n(match.teams[side]?.net) < 0 ? 'neg' : 'pos'}">${ui.number(n(match.teams[side]?.net))}</td>`).join('') : '<td colspan="2" class="num muted">No saved tallies</td>'}</tr>`).join('')}</tbody>
          </table></div></section>
          <section class="panel"><div class="segmented" role="group" aria-label="Stat">${STATS.map((entry) => `<button type="button" data-stat="${entry.key}" aria-pressed="${entry === stat}">${entry.label}</button>`).join('')}</div>
          ${rows.length ? `<div class="scroll"><table>
            <thead><tr><th scope="col">Player</th>${head('total', 'Total')}${head('average', 'Per match')}${head('played', 'Played')}${matches.map((match) => head(match.folder, ui.escape(match.id))).join('')}</tr></thead>
            <tbody>${sorted.map((row) => `<tr><th scope="row">${ui.escape(row.name)}</th>
              <td class="num"><b>${number(total(row))}</b></td><td class="num">${number(Math.round(total(row) / row.in.size))}</td><td class="num">${row.in.size}</td>
              ${matches.map(({ folder }) => { const player = row.in.get(folder); return player ? `<td class="num team-${player.team}"><span class="player">${icon(player.hero)}${number(n(player[stat.key]))}</span></td>` : '<td class="num zero">–</td>'; }).join('')}</tr>`).join('')}</tbody>
          </table></div>` : '<p class="empty">None of these matches has saved tallies.</p>'}</section>
          <p class="foot">Players are matched by Steam account. Net = picked up − dropped. The ring around a hero is the team’s colour.${matches.some((match) => match.players.some((/** @type {any} */ player) => player.accountId === undefined)) ? ' Some of these matches were read before the app saved account IDs, so their players are matched by name. <b>More → Re-extract data</b> on the match adds the IDs.' : ''}</p>`;
    }

    root.addEventListener('click', (event) => {
        const button = /** @type {HTMLElement} */ (event.target).closest('button');
        if (button?.dataset.stat) stat = STATS.find(({ key }) => key === button.dataset.stat) ?? stat;
        else if (button?.dataset.sort) sort = sort.key === button.dataset.sort ? { key: sort.key, dir: -sort.dir } : { key: button.dataset.sort, dir: -1 };
        else return;
        draw();
    });
    root.addEventListener('error', (event) => { if (/** @type {HTMLElement} */ (event.target).tagName === 'IMG') /** @type {HTMLElement} */ (event.target).remove(); }, true);
    draw();
}
