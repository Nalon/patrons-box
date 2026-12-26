// @ts-check
// Match report: per-player kill / purchase / spend tally for the selected recording.
import { connect, ui } from '/sdk/module.js';

const theme = new URLSearchParams(location.search).get('theme');
document.documentElement.dataset.theme = theme === 'hidden-king' ? theme : 'archmother';

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));

try {
    /** @type {import('/sdk/module.js').ModuleClient<import('../server/index.js').State>} */
    const m = await connect();
    const teamName = (/** @type {number} */ team) => `<span class="team-name">${ui.escape(ui.teamName(team, m.match) || `Team ${team}`)}</span>`;
    const stat = (/** @type {string} */ label, /** @type {string} */ value, note = '') =>
        `<div class="stat"><span class="label">${label}</span><b>${value}</b><small>${note}</small></div>`;

    function render() {
        const tally = m.state?.players ?? {};
        const rows = m.players.all().map((player) => ({ player, ...(tally[player.player] ?? { kills: 0, purchases: 0, spent: 0 }) }))
            .sort((a, b) => b.spent - a.spent);
        const sum = (/** @type {'kills' | 'purchases' | 'spent'} */ key) => rows.reduce((total, row) => total + row[key], 0);
        const most = Math.max(...rows.map((row) => row.spent));

        $('teams').innerHTML = m.match ? `<span class="team-2">${teamName(2)}</span> vs <span class="team-3">${teamName(3)}</span> · to ${ui.clock(m.match.displayClock)}` : '';
        $('summary').innerHTML = stat('Kills', ui.number(sum('kills'))) + stat('Items bought', ui.number(sum('purchases')))
            + stat('Souls spent', ui.compactNumber(sum('spent')))
            + stat('Big purchases', ui.number(m.state?.bigPurchases ?? 0), `from ${ui.number(Number(m.settings.bigPurchase) || 0)} souls`);
        $('players').innerHTML = [2, 3].map((team) => `<tr class="group team-${team}"><th scope="rowgroup" colspan="5">${teamName(team)}</th></tr>`
            + rows.filter(({ player }) => player.team === team).map(({ player, kills, purchases, spent }) => {
                const icon = ui.heroIcon(player.hero);
                return `<tr class="team-${team}">
                    <th scope="row"><span class="player">${icon ? `<img class="hero" src="${icon}" alt="">` : ''}<span>${ui.escape(player.name)}</span></span></th>
                    <td class="muted">${ui.escape(ui.heroName(player.hero))}</td>
                    <td class="num">${kills}</td><td class="num">${purchases}</td><td class="num${spent && spent === most ? ' top' : ''}">${ui.number(spent)}</td></tr>`;
            }).join('')).join('');

        $('summary').hidden = $('tally').hidden = !rows.length;
        $('status').hidden = rows.length > 0 && !m.error;
        $('status').textContent = m.error ?? 'No player tallies for this match.';
    }

    for (const event of ['$state', '$match', '$settings', '$error']) m.on(event, render);
    render();
} catch (error) {
    $('status').textContent = error.message;
}
