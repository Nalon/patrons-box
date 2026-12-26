// @ts-check
// Types: /sdk/module.d.ts (packages/sdk/module.d.ts in the repository). Data fields: docs/data-reference.md.
// Template: rewrite module.json's description, title and size, README.md, assets/demo.json and test/expect.json for your graphic.
import { connect, ui } from '/sdk/module.js';

const m = await connect();
ui.theme(m.options.theme);
ui.fit(document.querySelector('main') ?? undefined);

const rows = /** @type {HTMLElement} */ (document.querySelector('#players'));
ui.statsAsOf(m, /** @type {HTMLElement} */ (document.querySelector('#clock'))); // "Stats as of 22:05": every on-air graphic shows it
const last = /** @type {HTMLElement} */ (document.querySelector('#last'));
const status = /** @type {HTMLElement} */ (document.querySelector('#status'));

/** @param {number | null | undefined} id */
const playerName = (id) => ui.escape(m.players.get(id ?? 0)?.name ?? (id == null ? 'Unknown' : `Player ${id}`));

// `players` fires for every stat change (many per second). Draw at most once per frame.
let queued = false;
function redraw() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; draw(); });
}

function draw() {
    const team = Number(m.options.team) || null;
    const players = m.players.all()
        .filter((p) => !team || p.team === team)
        .sort((a, b) => (b.m_iGoldNetWorth ?? 0) - (a.m_iGoldNetWorth ?? 0));
    rows.innerHTML = players.map((p) => {
        const icon = ui.heroIcon(p.hero);
        return `<tr class="team-${p.team}${p.m_bAlive === false ? ' dead' : ''}">
            <td>${icon ? `<img alt="${ui.escape(ui.heroName(p.hero))}" src="${icon}">` : ''}${ui.escape(p.name)}</td>
            <td>${p.m_iPlayerKills ?? 0} / ${p.m_iDeaths ?? 0} / ${p.m_iPlayerAssists ?? 0}</td>
            <td>${ui.compactNumber(p.m_iGoldNetWorth ?? 0)}</td></tr>`;
    }).join('');
    status.hidden = players.length > 0 && !m.error;
    status.textContent = m.error ?? (m.match ? 'Waiting for players' : 'Waiting for match data');
}

/** @param {import('/sdk/module.js').KillsRecord | undefined} kill */
function showKill(kill) {
    last.innerHTML = kill ? `${ui.clock(kill.clock)} · <b>${playerName(kill.killer)}</b> killed ${playerName(kill.victim)}${kill.souls ? ` · ${ui.number(kill.souls)} souls` : ''}` : '';
}

// The latest kill so far: on load, and whenever the timeline changes (match switched, pinned or rewound).
async function catchUp() {
    draw();
    showKill((await m.history('kills', { limit: 1 })).at(-1));
}

m.on('players', redraw);
m.on('kills', showKill);
m.on('$match', redraw);
m.on('$error', redraw);
m.on('$reset', () => { catchUp().catch(draw); });
await catchUp().catch(draw);
