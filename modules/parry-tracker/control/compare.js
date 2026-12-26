// @ts-check
// Parry report for several matches: one stat at a time, each player's total and what they had in every match.
// Reads the tallies saved with each match, so it does not update while a match plays.
import { ui } from '/sdk/module.js';
import { percents, REBUTTAL, split, tallyOf } from '../sources/parry.js';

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
    const loaded = await Promise.all(m.matches.map(async (folder) => ({ folder, summary: await m.matchSummary(folder), state: await m.stateFor(folder) })));
    let stat = 'count';
    let sort = { key: 'total', dir: -1 };

    function draw() {
        const pc = percents(m.settings);
        const STATS = [['count', 'Parried'], ['deaths', 'Parry deaths'], ['damage', 'Damage taken'], ['parry', `+${pc.parry}% part`], ['rebuttal', ui.escape(REBUTTAL)], ['landed', 'Parries landed'], ['caused', 'Deaths caused']];
        const matches = loaded.map(({ folder, summary, state }) => ({
            folder, id: summary.id, teamNames: summary.teamNames, clock: summary.meta.matchClock, saved: !!state?.players, parries: state?.parries ?? [],
            players: !state?.players ? [] : summary.roster.filter(({ team }) => team === 2 || team === 3).map((player) => {
                const tally = tallyOf(state, player.player);
                const parts = split(tally, pc);
                return { ...player, stats: { ...tally, parry: parts.parry, rebuttal: parts.rebuttal } };
            }),
        }));
        const rows = mergePlayers(matches);
        const number = (/** @type {number} */ value) => Math.round(value) ? ui.number(Math.round(value)) : '<span class="zero">0</span>';
        const average = (/** @type {number} */ value) => value ? value.toLocaleString('en-US', { maximumFractionDigits: value < 100 ? 1 : 0 }) : '<span class="zero">0</span>';
        const team = (/** @type {any} */ match, /** @type {2 | 3} */ side) => `<span class="team-${side} team-name">${ui.escape(match.teamNames?.[side] || `Team ${side}`)}</span>`;
        const total = (/** @type {typeof rows[number]} */ row) => [...row.in.values()].reduce((sum, player) => sum + player.stats[stat], 0);
        const valueOf = (/** @type {typeof rows[number]} */ row) => sort.key === 'total' ? total(row)
            : sort.key === 'played' ? row.in.size : sort.key === 'average' ? total(row) / row.in.size
                : row.in.get(sort.key)?.stats[stat] ?? -Infinity;
        const head = (/** @type {string} */ key, /** @type {string} */ label) => {
            const on = sort.key === key;
            return `<th scope="col" class="num" aria-sort="${on ? (sort.dir < 0 ? 'descending' : 'ascending') : 'none'}"><button type="button" data-sort="${ui.escape(key)}">${label}</button></th>`;
        };
        const cell = (/** @type {any} */ player) => {
            if (!player) return '<td class="num zero">–</td>';
            const src = ui.heroIcon(player.hero);
            const hero = ui.escape(ui.heroName(player.hero));
            return `<td class="num team-${player.team}"><span class="player">${src ? `<img class="hero" src="${src}" alt="${hero}" title="${hero}">` : ''}${number(player.stats[stat])}</span></td>`;
        };
        rows.sort((a, b) => {
            const x = valueOf(a), y = valueOf(b);
            return (x === y ? 0 : sort.dir * (x - y)) || a.name.localeCompare(b.name);
        });

        root.innerHTML = `<header class="report-head"><div><h1>Parries</h1><p>${matches.length} matches</p></div></header>
          <section class="panel"><h2>Matches</h2><div class="scroll"><table>
            <thead><tr><th scope="col">Match</th><th scope="col" class="num">Length</th><th scope="col" class="num">Parries</th><th scope="col" class="num">Parry deaths</th></tr></thead>
            <tbody>${matches.map((match) => `<tr><th scope="row">${team(match, 2)} vs ${team(match, 3)} <small class="muted">${ui.escape(match.id)}</small></th><td class="num">${ui.clock(match.clock)}</td>`
                + (match.saved ? `<td class="num">${number(match.parries.length)}</td><td class="num death">${number(match.parries.filter((/** @type {any} */ parry) => parry.death).length)}</td>` : '<td colspan="2" class="num muted">No saved tallies</td>') + '</tr>').join('')}</tbody>
          </table></div></section>
          <section class="panel"><div class="segmented" role="group" aria-label="Stat">${STATS.map(([key, label]) => `<button type="button" data-stat="${key}" aria-pressed="${key === stat}">${label}</button>`).join('')}</div>
          ${rows.length ? `<div class="scroll"><table>
            <thead><tr><th scope="col">Player</th>${head('total', 'Total')}${head('average', 'Per match')}${head('played', 'Played')}${matches.map((match) => head(match.folder, ui.escape(match.id))).join('')}</tr></thead>
            <tbody>${rows.map((row) => `<tr><th scope="row">${ui.escape(row.name)}</th><td class="num"><b>${number(total(row))}</b></td><td class="num">${average(total(row) / row.in.size)}</td><td class="num">${row.in.size}</td>${matches.map(({ folder }) => cell(row.in.get(folder))).join('')}</tr>`).join('')}</tbody>
          </table></div>` : '<p class="empty">None of these matches has saved tallies.</p>'}</section>
          <p class="foot">Players are matched by Steam account. The ring around a hero is the team’s colour.${matches.some((match) => match.players.some((/** @type {any} */ player) => player.accountId === undefined)) ? ' Some of these matches were read before the app saved account IDs, so their players are matched by name. <b>More → Re-extract data</b> on the match adds the IDs.' : ''}</p>`;
    }

    root.addEventListener('click', (event) => {
        const button = /** @type {HTMLElement} */ (event.target).closest('button');
        if (button?.dataset.stat) stat = button.dataset.stat;
        else if (button?.dataset.sort) sort = sort.key === button.dataset.sort ? { key: sort.key, dir: -sort.dir } : { key: button.dataset.sort, dir: -1 };
        else return;
        draw();
    });
    m.on('$settings', draw);
    draw();
}
