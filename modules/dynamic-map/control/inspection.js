// @ts-check
// Match report: the dynamic map of the selected recording, with a slider over the whole match and local
// layer toggles (starting from the module settings).
import { connect, ui } from '/sdk/module.js';
import { createMapView, LAYERS } from '../sources/view.js';

const theme = new URLSearchParams(location.search).get('theme');
document.documentElement.dataset.theme = theme === 'hidden-king' ? theme : 'archmother';

const m = await connect();
const canvas = /** @type {HTMLCanvasElement} */ (document.querySelector('#map'));
const slider = /** @type {HTMLInputElement} */ (document.querySelector('#time'));
const output = /** @type {HTMLOutputElement} */ (document.querySelector('#clock'));
const status = /** @type {HTMLElement} */ (document.querySelector('#status'));
const fieldset = /** @type {HTMLFieldSetElement} */ (document.querySelector('#layers'));
const select = /** @type {HTMLSelectElement} */ (document.querySelector('#perspective'));
const liveButton = /** @type {HTMLButtonElement} */ (document.querySelector('#live'));
const headClock = /** @type {HTMLElement} */ (document.querySelector('#headClock'));
const teams = /** @type {HTMLElement} */ (document.querySelector('#teams'));
const showTeams = () => {
    if (m.match) teams.innerHTML = `<span class="t2">${ui.escape(ui.teamName(2, m.match))}</span> vs <span class="t3">${ui.escape(ui.teamName(3, m.match))}</span>`;
};
const showClock = (/** @type {number | null | undefined} */ clock) => { output.textContent = ui.clock(clock); headClock.textContent = ui.clock(clock); };

const NAMES = {
    showPatron: 'Patron', showWeakenedPatron: 'Weakened Patron', showShrines: 'Shrines', showZiplines: 'Zip lines', showWalkers: 'Walkers',
    showGuardians: 'Guardians', showBaseGuardians: 'Base Guardians', showShops: 'Shops', showCamps: 'Neutral camps', showSinners: "Sinner's Sacrifice",
    showBuffs: 'Bridge buffs', showSecretShops: 'Secret shops', showMidBoss: 'Mid Boss', showRejuvenator: 'Rejuvenator', showRift: 'Unstable Rift',
    showTroopers: 'Troopers', showRiftTroopers: 'Rift troopers', showUrn: 'Urn', showRemMinions: "Rem's helpers on troopers", showAllies: 'Allies',
    showEnemies: 'Enemies', showDestroyed: 'Destroyed objectives',
};
/** @type {Record<string, boolean>} */
const chosen = Object.fromEntries(LAYERS.map((key) => [key, m.settings[key] !== false]));
fieldset.insertAdjacentHTML('beforeend', LAYERS.map((key) =>
    `<label><input type="checkbox" data-layer="${key}" ${chosen[key] ? 'checked' : ''}> ${ui.escape(NAMES[key] ?? key)}</label>`).join(''));
if (m.settings.perspective === 2 || m.settings.perspective === 3) select.value = String(m.settings.perspective);
let debounce = 0;

const view = createMapView(m, canvas, {
    layers: () => chosen,
    perspective: () => (select.value ? Number(select.value) : null),
    onMoment(clock, live) {
        const end = Math.max(0, Math.floor(m.match?.displayClock ?? 0));
        if (Number(slider.max) !== end) slider.max = String(end);
        if (!debounce) {
            slider.value = String(Math.floor(clock ?? end));
            showClock(clock);
        }
        showTeams();
        liveButton.setAttribute('aria-pressed', String(live));
        status.textContent = m.error ?? (m.match ? '' : 'No match selected');
    },
});

fieldset.addEventListener('change', (event) => {
    const box = /** @type {HTMLInputElement} */ (event.target);
    if (box.dataset.layer) { chosen[box.dataset.layer] = box.checked; view.draw(); }
});
select.addEventListener('change', () => view.draw());
const showError = (error) => { status.textContent = error.message; };
slider.addEventListener('input', () => {
    const moment = Number(slider.value);
    showClock(moment);
    clearTimeout(debounce);
    debounce = setTimeout(() => { debounce = 0; view.at(moment).catch(showError); }, 120);
});
liveButton.addEventListener('click', () => { clearTimeout(debounce); debounce = 0; view.live().catch(showError); });
await view.live().catch(showError);
