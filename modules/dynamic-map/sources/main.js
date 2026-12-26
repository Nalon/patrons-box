// @ts-check
// The dynamic map source. It follows the match live, or holds the moment in the "Map time" setting. With
// ?controls=1 a slider under the map picks any moment (for a browser or an interactive OBS dock).
import { connect, ui } from '/sdk/module.js';
import { createMapView, LAYERS } from './view.js';

/** @type {import('/sdk/module.js').ModuleClient<import('../server/index.js').State>} */
const m = await connect();
ui.theme(m.options.background);
ui.fit(document.querySelector('main') ?? undefined);

const canvas = /** @type {HTMLCanvasElement} */ (document.querySelector('#map'));
const status = /** @type {HTMLElement} */ (document.querySelector('#status'));
const form = /** @type {HTMLFormElement} */ (document.querySelector('#controls'));
const slider = /** @type {HTMLInputElement} */ (document.querySelector('#time'));
const liveButton = /** @type {HTMLButtonElement} */ (document.querySelector('#live'));
const output = /** @type {HTMLOutputElement} */ (document.querySelector('#clock'));
const controls = m.options.controls === true;
form.hidden = !controls;

/** The time picked with the slider or the Map time setting; undefined while the map follows the match clock. @type {number | null | undefined} */
let shown;
const drawClock = ui.statsAsOf(m, /** @type {HTMLElement} */ (document.querySelector('#as-of')), { label: 'Map as of', at: () => (shown === undefined ? m.match?.displayClock : shown) });

const layers = () => Object.fromEntries(LAYERS.map((key) => [key, m.settings[key] !== false]));
const perspective = () => (m.settings.perspective === 2 || m.settings.perspective === 3 ? Number(m.settings.perspective) : null);
/** The browser controls override the producer's Map time until that setting changes. */
let picked;
let debounce = 0;

const view = createMapView(m, canvas, {
    layers, perspective,
    onMoment(clock, live) {
        shown = live ? undefined : clock ?? null;
        drawClock();
        const end = Math.max(0, Math.floor(m.match?.displayClock ?? 0));
        if (Number(slider.max) !== end) slider.max = String(end);
        if (!debounce) {
            slider.value = String(Math.floor(clock ?? end));
            output.textContent = ui.clock(clock);
        }
        liveButton.setAttribute('aria-pressed', String(live));
        status.textContent = m.error ?? (m.match ? '' : 'Waiting for match data');
    },
});

const setting = () => (typeof m.settings.time === 'number' ? m.settings.time : null);
let savedTime = setting();
function follow() {
    const moment = picked === undefined ? savedTime : picked;
    return (moment == null ? view.live() : view.at(moment)).catch((error) => { status.textContent = error.message; });
}

slider.addEventListener('input', () => {
    picked = Number(slider.value);
    output.textContent = ui.clock(picked);
    clearTimeout(debounce);
    debounce = setTimeout(() => { debounce = 0; follow(); }, 120);
});
liveButton.addEventListener('click', () => { clearTimeout(debounce); debounce = 0; picked = null; follow(); });
m.on('$settings', () => {
    if (setting() !== savedTime) {
        clearTimeout(debounce);
        debounce = 0;
        savedTime = setting();
        picked = undefined;
        follow();
    } else view.draw();
});
m.on('$error', () => view.draw());
await follow();
