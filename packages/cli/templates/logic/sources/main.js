// @ts-check
// Types: /sdk/module.d.ts (packages/sdk/module.d.ts in the repository). Data fields: docs/data-reference.md.
import { connect, ui } from '/sdk/module.js';

/** @type {import('/sdk/module.js').ModuleClient<import('../server/index.js').State>} */
const m = await connect();
ui.theme(m.options.theme);
ui.fit(document.querySelector('main') ?? undefined);

const rows = /** @type {HTMLElement} */ (document.querySelector('#players'));
const list = /** @type {HTMLElement} */ (document.querySelector('#purchases'));
ui.statsAsOf(m, /** @type {HTMLElement} */ (document.querySelector('#clock'))); // "Stats as of 22:05": every on-air graphic shows it
const status = /** @type {HTMLElement} */ (document.querySelector('#status'));
const BIG = `${m.id}.big_purchase`; // this module's own server events

/** @type {Array<Record<string, any>>} */
let purchases = [];

function draw() {
    const tally = m.state?.players ?? {};
    const players = m.players.all().sort((a, b) => (tally[b.player]?.spent ?? 0) - (tally[a.player]?.spent ?? 0));
    rows.innerHTML = players.map((p) => {
        const entry = tally[p.player] ?? { kills: 0, purchases: 0, spent: 0 };
        const icon = ui.heroIcon(p.hero);
        return `<tr class="team-${p.team}"><td>${icon ? `<img alt="${ui.escape(ui.heroName(p.hero))}" src="${icon}">` : ''}${ui.escape(p.name)}</td>
            <td>${entry.kills}</td><td>${entry.purchases}</td><td>${ui.compactNumber(entry.spent)}</td></tr>`;
    }).join('');
    const minimum = Number(m.settings.bigPurchase) || 0;
    list.innerHTML = purchases.filter((p) => p.cost >= minimum).slice(-4).reverse()
        .map((p) => `<li>${ui.clock(p.clock)} · <b>${ui.escape(m.players.get(p.player)?.name ?? `Player ${p.player}`)}</b> bought ${ui.escape(ui.itemName(p.item))} (${ui.number(p.cost)})</li>`).join('');
    status.hidden = players.length > 0 && !m.error;
    status.textContent = m.error ?? (m.match ? 'Waiting for players' : 'Waiting for match data');
}

async function catchUp() {
    purchases = await m.history(BIG, { limit: 20 });
    draw();
}

m.on(BIG, (record) => { purchases = [...purchases, record].slice(-20); draw(); });
m.on('$state', draw);
m.on('$settings', draw);
m.on('$match', draw);
m.on('$error', draw);
m.on('$reset', () => { catchUp().catch(draw); });
await catchUp().catch(draw);
