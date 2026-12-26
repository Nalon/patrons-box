// @ts-check
// Match report: per-player kill / purchase / spend tally for the selected recording.
import { connect, ui } from '/sdk/module.js';

const theme = new URLSearchParams(location.search).get('theme');
document.documentElement.dataset.theme = theme === 'hidden-king' ? theme : 'archmother';
if (window.self === window.top) document.documentElement.dataset.layout = 'full';

const status = /** @type {HTMLElement} */ (document.querySelector('#status'));
const table = /** @type {HTMLTableElement} */ (document.querySelector('table'));
const rows = /** @type {HTMLElement} */ (document.querySelector('#players'));
const summary = /** @type {HTMLElement} */ (document.querySelector('#summary'));

try {
    /** @type {import('/sdk/module.js').ModuleClient<import('../server/index.js').State>} */
    const m = await connect();

    function render() {
        const tally = m.state?.players ?? {};
        const players = m.players.all().sort((a, b) => a.team - b.team || (tally[b.player]?.spent ?? 0) - (tally[a.player]?.spent ?? 0));
        rows.innerHTML = players.map((player) => {
            const entry = tally[player.player] ?? { kills: 0, purchases: 0, spent: 0 };
            const team = ui.escape(ui.teamName(player.team, m.match) || `Team ${player.team}`);
            return `<tr style="--team:${ui.teamColor(player.team)}"><td>${ui.escape(player.name)}<small>${team}</small></td>
                <td>${entry.kills}</td><td>${entry.purchases}</td><td>${ui.compactNumber(entry.spent)}</td></tr>`;
        }).join('');
        table.hidden = !players.length;
        summary.hidden = !players.length;
        summary.textContent = `${m.state?.bigPurchases ?? 0} big purchases (from ${Number(m.settings.bigPurchase) || 0} souls)`;
        status.hidden = players.length > 0 && !m.error;
        status.textContent = m.error ?? 'No player tallies for this match.';
    }

    for (const event of ['$state', '$match', '$settings', '$error']) m.on(event, render);
    render();
} catch (error) {
    status.textContent = error.message;
}
