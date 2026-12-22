/* global document */
import { connect, ui } from '/sdk/module.js';

const module = await connect();
ui.statsAsOf(module, document.querySelector('#clock'));
const match = document.querySelector('#match');
const inputs = document.querySelector('#inputs');
const aim = document.querySelector('#aim');

function showMatch() {
    match.textContent = module.match ? `Match ${module.match.id}` : 'Waiting for a match';
}

function showInput(record) {
    if (record) inputs.textContent = `Player ${record.player} · command ${record.command}`;
}

function showAim(record) {
    if (record) aim.textContent = `Hero ${record.entity} · aim ${record.data.m_angEyeAngles.map((angle) => angle.toFixed(1)).join(', ')}`;
}

async function refresh() {
    showMatch();
    const [input, view] = await Promise.all([module.history('inputs', { limit: 1 }), module.history('aim', { limit: 1 })]);
    showInput(input[0]);
    showAim(view[0]);
}

module.on('inputs', showInput);
module.on('aim', showAim);
module.on('$match', showMatch);
module.on('$reset', refresh);
await refresh();
