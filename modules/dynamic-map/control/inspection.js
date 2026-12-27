// @ts-check
// Match report: the dynamic map of the selected recording. A player runs through the match or loops a segment of it,
// also while the match is still being read, and the layer toggles (starting from the module settings) are local.
import { connect, ui } from '/sdk/module.js';
import {
    LAYER_KEYS,
    anyLayerOn,
    groupedLayerKeys,
    toggleAllAriaLabel,
    toggleAllLabel,
    toggleLayers,
} from '../sources/layers.js';
import { parseClock } from '../sources/playback.js';
import {
    canReset,
    canZoomIn,
    canZoomOut,
    formatScale,
    panBy,
    resetViewport,
    screenToMap,
    zoomByButton,
    zoomByWheel,
} from '../sources/viewport.js';
import { createMapView } from '../sources/view.js';

const theme = new URLSearchParams(location.search).get('theme');
document.documentElement.dataset.theme = theme === 'hidden-king' ? theme : 'archmother';

/** @type {import('/sdk/module.js').ModuleClient<import('../server/index.js').State>} */
const m = await connect();
const canvas = /** @type {HTMLCanvasElement} */ (document.querySelector('#map'));
const slider = /** @type {HTMLInputElement} */ (document.querySelector('#time'));
const output = /** @type {HTMLOutputElement} */ (document.querySelector('#clock'));
const status = /** @type {HTMLElement} */ (document.querySelector('#status'));
const toggles = /** @type {HTMLElement} */ (document.querySelector('#layers'));
const toggleAll = /** @type {HTMLButtonElement} */ (document.querySelector('#toggleAll'));
const select = /** @type {HTMLSelectElement} */ (document.querySelector('#perspective'));
const liveButton = /** @type {HTMLButtonElement} */ (document.querySelector('#live'));
const headClock = /** @type {HTMLElement} */ (document.querySelector('#headClock'));
const teams = /** @type {HTMLElement} */ (document.querySelector('#teams'));
const showTeams = () => {
    if (m.match) teams.innerHTML = `<span class="team-2 team-name">${ui.escape(ui.teamName(2, m.match))}</span> vs <span class="team-3 team-name">${ui.escape(ui.teamName(3, m.match))}</span>`;
};
const showClock = (/** @type {number | null | undefined} */ clock) => { output.textContent = ui.clock(clock); headClock.textContent = ui.clock(clock); };

const NAMES = {
    showPatron: 'Patron', showWeakenedPatron: 'Weakened Patron', showShrines: 'Shrines', showZiplines: 'Zip lines', showWalkers: 'Walkers',
    showGuardians: 'Guardians', showBaseGuardians: 'Base Guardians', showShops: 'Shops', showCamps: 'Neutral camps', showSinners: "Sinner's Sacrifice",
    showBuffs: 'Bridge buffs', showSecretShops: 'Secret shops', showMidBoss: 'Mid Boss', showRejuvenator: 'Rejuvenator', showRift: 'Unstable Rift',
    showTroopers: 'Troopers', showRiftTroopers: 'Rift troopers', showUrn: 'Urn', showRemMinions: "Rem's helpers on troopers", showAllies: 'Allies',
    showEnemies: 'Enemies', showDestroyed: 'Destroyed objectives', showHealthBars: 'Health bars',
};
/** @type {Record<string, boolean>} */
const chosen = Object.fromEntries(LAYER_KEYS.map((key) => [key, m.settings[key] !== false]));
const groups = groupedLayerKeys(LAYER_KEYS);
toggles.insertAdjacentHTML('beforeend', groups.map((group) => {
    const headingId = `show-${group.id}`;
    const pills = group.keys.map((key) =>
        `<label class="latch"><input type="checkbox" data-layer="${key}" ${chosen[key] ? 'checked' : ''}> ${ui.escape(NAMES[key] ?? key)}</label>`).join('');
    return `<section class="layer-group" data-group="${ui.escape(group.id)}" aria-labelledby="${headingId}">` +
        `<div class="group-head">` +
        `<h3 id="${headingId}">${ui.escape(group.title)}</h3>` +
        `<button type="button" class="quiet" data-toggle-group="${ui.escape(group.id)}" aria-label="${ui.escape(toggleAllAriaLabel(true, group.title))}">Hide all</button>` +
        `</div>` +
        `<div class="controls">${pills}</div>` +
        `</section>`;
}).join(''));
if (m.settings.perspective === 2 || m.settings.perspective === 3) select.value = String(m.settings.perspective);
const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const mapLayerGroup = /** @type {HTMLElement} */ (document.querySelector('#mapLayer'));
/** Local Map Replay vertical layer; OBS `/m/dynamic-map/map` always stays on ground. */
/** @type {'ground' | 'subway' | 'rat'} */
let mapLayer = 'ground';
const syncMapLayer = () => {
    for (const button of /** @type {NodeListOf<HTMLButtonElement>} */ (mapLayerGroup.querySelectorAll('[data-map-layer]'))) {
        button.setAttribute('aria-pressed', String(button.dataset.mapLayer === mapLayer));
    }
};
syncMapLayer();
let failure = '';
const showError = (/** @type {any} */ error) => { status.textContent = failure = error.message; };
let debounce = 0;
let playing = false;
let following = true;
/** The moment on the map. */
let shown = 0;
/** What to play. `to` is null for the end of the match, which can still move. */
let segment = { from: 0, to: /** @type {number | null} */ (null), loop: false };
/** Where the recording begins, in whole seconds. */
let first = 0;
const latest = () => Math.max(0, Math.floor(m.match?.displayClock ?? 0));

/** Map Replay zoom/pan in canvas / IMAGE space. The OBS source never wires this. */
let viewport = resetViewport();
const view = createMapView(m, canvas, {
    layers: () => chosen,
    perspective: () => (select.value ? Number(select.value) : null),
    mapLayer: () => mapLayer,
    viewport: () => viewport,
    onMoment(clock, live) {
        following = live;
        shown = clock ?? latest();
        showLength();
        if (!debounce) {
            slider.value = String(Math.floor(shown));
            showClock(clock);
        }
        showTeams();
        liveButton.setAttribute('aria-pressed', String(live));
        showPlay();
        status.textContent = m.error ?? (m.match ? failure : 'No match selected');
    },
    onPlayback(now, error) {
        playing = now;
        showPlay();
        if (error) showError(error); else if (now) failure = '';
    },
});

const zoomOut = /** @type {HTMLButtonElement} */ (document.querySelector('#zoomOut'));
const zoomIn = /** @type {HTMLButtonElement} */ (document.querySelector('#zoomIn'));
const zoomReset = /** @type {HTMLButtonElement} */ (document.querySelector('#zoomReset'));

function syncZoomUi() {
    zoomOut.disabled = !canZoomOut(viewport);
    zoomIn.disabled = !canZoomIn(viewport);
    zoomReset.disabled = !canReset(viewport);
    zoomReset.textContent = formatScale(viewport.scale);
    canvas.classList.toggle('is-zoomed', viewport.scale > 1 + 1e-9);
}

function setViewport(next) {
    viewport = next;
    syncZoomUi();
    view.draw();
}

syncZoomUi();

/** Sync checkbox lamps and every Hide all / Show all label with `chosen`. */
function syncLayerControls() {
    for (const box of /** @type {NodeListOf<HTMLInputElement>} */ (toggles.querySelectorAll('input[data-layer]'))) {
        box.checked = !!chosen[box.dataset.layer];
    }
    const masterOn = anyLayerOn(chosen, LAYER_KEYS);
    toggleAll.textContent = toggleAllLabel(masterOn);
    toggleAll.setAttribute('aria-label', toggleAllAriaLabel(masterOn));
    for (const group of groups) {
        const button = /** @type {HTMLButtonElement | null} */ (toggles.querySelector(`[data-toggle-group="${group.id}"]`));
        if (!button) continue;
        const on = anyLayerOn(chosen, group.keys);
        button.textContent = toggleAllLabel(on);
        button.setAttribute('aria-label', toggleAllAriaLabel(on, group.title));
    }
}
syncLayerControls();

function applyLayerKeys(/** @type {ReadonlyArray<string>} */ keys) {
    toggleLayers(chosen, keys);
    syncLayerControls();
    view.draw();
}

/** Following a match that still runs is playing too: the button pauses it. */
const runs = () => playing || following && view.growing;
function showPlay() {
    $('playLabel').textContent = runs() ? 'Pause' : 'Play';
    $('play').firstElementChild.textContent = runs() ? '❚❚' : '▶';
}

/** The length can grow while the match is being read. */
function showLength() {
    const end = latest();
    if (Number(slider.max) === end) return;
    slider.max = String(end);
    $('length').textContent = ui.clock(end);
    showSegment();
}

function showSegment() {
    const end = latest();
    const { from, to, loop } = segment;
    const set = from > first || to != null;
    const part = (/** @type {number} */ clock) => String(end > first ? (clock - first) / (end - first) : 0);
    for (const [id, value] of /** @type {const} */ ([['fromHandle', from], ['toHandle', to ?? end]])) {
        $(id).min = String(first);
        $(id).max = String(end);
        $(id).value = String(value);
    }
    // At the far right both handles meet: keep the one that can still move on top.
    $('fromHandle').style.zIndex = from > (first + end) / 2 ? '1' : '';
    $('segment').style.setProperty('--start', part(from));
    $('segment').style.setProperty('--stop', part(to ?? end));
    $('segment').classList.toggle('set', set);
    if (document.activeElement !== $('from')) $('from').value = ui.clock(from);
    if (document.activeElement !== $('to')) $('to').value = ui.clock(to ?? end);
    $('loop').setAttribute('aria-pressed', String(loop));
    $('clear').hidden = !set;
}

/** Change what is played, at least one second long. The side that did not change makes room. */
function setSegment(change) {
    const end = latest();
    let { from, to, loop } = { ...segment, ...change };
    const clamp = (/** @type {number} */ value) => Math.min(end, Math.max(first, Math.floor(value)));
    from = clamp(from);
    to = to == null || clamp(to) >= end ? null : clamp(to);
    if ('from' in change) { from = Math.min(from, Math.max(first, end - 1)); if (to != null && to <= from) to = null; }
    else if (to != null && to <= from) { to = Math.max(first + 1, to); from = first; }
    segment = { from, to, loop };
    view.segment(from, to, loop);
    showSegment();
}
/** Choosing a start or an end means rewatching it, so that turns the loop on. */
const setSide = (/** @type {{ from?: number, to?: number | null }} */ side) => setSegment({ ...side, loop: true });

toggles.addEventListener('change', (event) => {
    const box = /** @type {HTMLInputElement} */ (event.target);
    if (box.dataset.layer) { chosen[box.dataset.layer] = box.checked; syncLayerControls(); view.draw(); }
});
toggles.addEventListener('click', (event) => {
    const button = /** @type {HTMLElement} */ (event.target).closest?.('[data-toggle-group]');
    if (!(button instanceof HTMLButtonElement)) return;
    const group = groups.find((entry) => entry.id === button.dataset.toggleGroup);
    if (group) applyLayerKeys(group.keys);
});
toggleAll.addEventListener('click', () => applyLayerKeys(LAYER_KEYS));
select.addEventListener('change', () => view.draw());
mapLayerGroup.addEventListener('click', (event) => {
    const button = /** @type {HTMLElement} */ (event.target).closest?.('[data-map-layer]');
    if (!(button instanceof HTMLButtonElement)) return;
    const next = button.dataset.mapLayer;
    if (next !== 'ground' && next !== 'subway' && next !== 'rat') return;
    if (next === mapLayer) return;
    mapLayer = next;
    syncMapLayer();
    view.draw();
});
slider.addEventListener('input', () => {
    const moment = Number(slider.value);
    showClock(moment);
    clearTimeout(debounce);
    debounce = setTimeout(() => { debounce = 0; view.at(moment).catch(showError); }, 120);
});
const settle = () => { clearTimeout(debounce); debounce = 0; };
liveButton.addEventListener('click', () => { settle(); view.live().catch(showError); });
const toggle = () => (runs() ? view.pause() : view.play()).catch(showError);
$('play').addEventListener('click', toggle);
$('speed').addEventListener('change', () => view.speed(Number($('speed').value)));

$('fromHandle').addEventListener('input', () => setSide({ from: Math.min(Number($('fromHandle').value), (segment.to ?? latest()) - 1) }));
$('toHandle').addEventListener('input', () => setSide({ to: Math.max(Number($('toHandle').value), segment.from + 1) }));
$('setFrom').addEventListener('click', () => setSide({ from: shown }));
$('setTo').addEventListener('click', () => setSide({ to: shown }));
for (const side of /** @type {const} */ (['from', 'to'])) {
    $(side).addEventListener('change', () => {
        const clock = parseClock($(side).value);
        if (clock != null) setSide({ [side]: clock });
        $(side).blur(); // shows the time that counts, also after a typing mistake
        showSegment();
    });
}
$('loop').addEventListener('click', () => setSegment({ loop: !segment.loop }));
$('clear').addEventListener('click', () => setSegment({ from: first, to: null, loop: false }));

document.addEventListener('keydown', (event) => {
    const on = /** @type {HTMLElement} */ (event.target);
    if (event.ctrlKey || event.metaKey || event.altKey || event.repeat || on.matches('input[type="text"], select')) return;
    // Space already presses a focused button or checkbox.
    if (event.key === ' ' && !on.matches('button, input[type="checkbox"]')) { event.preventDefault(); toggle(); }
    else if (event.key === '[') setSide({ from: shown });
    else if (event.key === ']') setSide({ to: shown });
});

/** Start at the beginning of the recording, which is not 0:00 when the app joined the match in progress. */
async function findStart() {
    const whole = segment.from === first;
    first = Math.ceil(await view.start());
    slider.min = String(first);
    $('since').textContent = first > 0 ? `Recorded from ${ui.clock(first)}` : '';
    setSegment(whole || segment.from < first ? { from: first } : {});
}

m.on('$match', () => { showLength(); showPlay(); });
m.on('$reset', () => findStart().catch(showError));
showSegment();

// Map Replay only: hover an alive hero portrait → build + abilities/AP at the drawn scrub clock.
// OBS source (`sources/main.html`) never loads this page and never gets a popover.
const hover = ui.buildHover(m);
hover.ready();

/** Convert a pointer event into canvas buffer space (before the zoom/pan transform). */
const canvasPoint = (/** @type {Pick<MouseEvent, 'clientX' | 'clientY'>} */ event) => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
        x: (event.clientX - rect.left) * (canvas.width / rect.width),
        y: (event.clientY - rect.top) * (canvas.height / rect.height),
        clientX: event.clientX,
        clientY: event.clientY,
    };
};

/** @type {{ pointerId: number, x: number, y: number } | null} */
let drag = null;

/** Hit-test in logical IMAGE space by inverting the same viewport transform render.js applies. */
function hoverAt(/** @type {MouseEvent} */ event) {
    if (drag) { hover.hide(); return; }
    const pt = canvasPoint(event);
    if (!pt) { hover.hide(); return; }
    const map = screenToMap(viewport, pt.x, pt.y);
    const player = ui.hitTestHero(view.heroHits, map.x, map.y);
    if (player == null) { hover.hide(); return; }
    const at = view.clock;
    hover.show(player, {
        clock: at == null ? null : at,
        anchor: { clientX: pt.clientX, clientY: pt.clientY },
    });
}

zoomOut.addEventListener('click', () => {
    hover.hide();
    setViewport(zoomByButton(viewport, { direction: -1, width: canvas.width, height: canvas.height }));
});
zoomIn.addEventListener('click', () => {
    hover.hide();
    setViewport(zoomByButton(viewport, { direction: 1, width: canvas.width, height: canvas.height }));
});
zoomReset.addEventListener('click', () => {
    hover.hide();
    setViewport(resetViewport());
});

canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    hover.hide();
    const pt = canvasPoint(event);
    if (!pt) return;
    setViewport(zoomByWheel(viewport, {
        x: pt.x,
        y: pt.y,
        deltaY: event.deltaY,
        width: canvas.width,
        height: canvas.height,
    }));
}, { passive: false });
canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || viewport.scale <= 1 + 1e-9) return;
    hover.hide();
    drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    canvas.classList.add('is-grabbing');
    canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) {
        hoverAt(event);
        return;
    }
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dx = (event.clientX - drag.x) * (canvas.width / rect.width);
    const dy = (event.clientY - drag.y) * (canvas.height / rect.height);
    drag = { pointerId: drag.pointerId, x: event.clientX, y: event.clientY };
    setViewport(panBy(viewport, { dx, dy, width: canvas.width, height: canvas.height }));
});
const endDrag = (/** @type {PointerEvent} */ event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag = null;
    canvas.classList.remove('is-grabbing');
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
};
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);
canvas.addEventListener('dblclick', (event) => {
    event.preventDefault();
    hover.hide();
    setViewport(resetViewport());
});
canvas.addEventListener('mouseleave', () => { if (!drag) hover.hide(); });

await Promise.all([view.live(), findStart()]).catch(showError);
