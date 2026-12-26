// @ts-check
import { connect } from '/sdk/module.js';

const theme = new URLSearchParams(location.search).get('theme');
document.documentElement.dataset.theme = theme === 'hidden-king' ? theme : 'archmother';

const module = await connect();
const form = document.querySelector('#correct');
const status = document.querySelector('#status');
const reset = document.querySelector('#reset');
const confirmReset = document.querySelector('#confirm-reset');

function populate() {
    const selected = form.elements.player.value;
    form.elements.player.replaceChildren(...module.players.all().map((p) => new Option(p.name ?? `Player ${p.player}`, p.player)));
    if ([...form.elements.player.options].some(({ value }) => value === selected)) form.elements.player.value = selected;
    const enabled = !!module.match && !module.error;
    for (const element of [...form.elements, reset, confirmReset]) element.disabled = !enabled;
    if (!enabled) status.textContent = module.error ?? 'Waiting for a live match';
}

async function command(name, data) {
    try { await module.command(name, data); status.textContent = 'Tallies updated'; }
    catch (error) { status.textContent = error.message; }
}
document.querySelector('#apply').addEventListener('click', () => {
    if (!form.reportValidity()) return;
    const { player, field, delta } = form.elements;
    command('tally_correction', { player: Number(player.value), field: field.value, delta: Number(delta.value) });
});
reset.addEventListener('click', () => { confirmReset.hidden = !confirmReset.hidden; });
confirmReset.addEventListener('click', () => { confirmReset.hidden = true; command('tally_reset', {}); });
module.on('$reset', populate);
module.on('$error', populate);
module.on('players', (event) => { if (event.type === 'player') populate(); });
populate();
