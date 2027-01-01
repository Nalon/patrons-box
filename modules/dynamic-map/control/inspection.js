// @ts-check
// Match report: the dynamic map of the selected recording. A player runs through the match or loops a segment of it,
// also while the match is still being read, and the layer toggles (starting from the module settings) are local.
import { connect, ui } from '/sdk/module.js';
import { abilityKind } from '/sdk/item-lookup.js';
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
    abilityTimerAt,
    formatCooldown,
    formatSouls,
    healthBarAt,
    itemAbilityStatesAt,
    itemTimerAt,
    playerStatsAt,
    sortTeamPlayers,
    soulsAt,
    teamColumnOrder,
    ultimateFallbackFromPlayer,
} from '../sources/player-sheet.js';
import {
    activeTimelineEvent,
    buildMatchTimeline,
    filterTimelineEvents,
    timelineBadge,
} from '../sources/timeline.js';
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
const sheetsGrid = /** @type {HTMLElement} */ (document.querySelector('#sheetsGrid'));
const timelineList = /** @type {HTMLOListElement} */ (document.querySelector('#timelineList'));
const timelineEmpty = /** @type {HTMLElement} */ (document.querySelector('#timelineEmpty'));
const timelineCats = /** @type {HTMLElement} */ (document.querySelector('#timelineCats'));
const timelineChipSlot = /** @type {HTMLElement} */ (document.querySelector('#timelineChipSlot'));
/** @type {number|null} */
let selectedPlayer = null;
/** @type {'all' | 'kill' | 'objective'} */
let timelineCategory = 'all';
/** @type {ReturnType<typeof buildMatchTimeline>} */
let timelineEvents = [];
/** @type {string|null} */
let timelineActiveId = null;
/**
 * Exact clock from a timeline-row click (may be fractional). Used for active-row
 * matching so a click on `585.265625` highlights that row even though `view.at` /
 * the scrubber seek to integer `585`. Cleared on scrubber / play / live.
 * @type {number|null}
 */
let timelineFocusClock = null;
/** Cached streams for the player sheet + timeline (soft-fail individually). */
/** @type {{ players: object[]|null, items: object[]|null, currency: object[]|null, gameEvents: object[]|null, objectives: object[]|null, kills: object[]|null, killsMissing: boolean, gameStart: number|null, key: string|null, loading: Promise<void>|null }} */
const sheetData = {
    players: null, items: null, currency: null, gameEvents: null, objectives: null,
    kills: null, killsMissing: false,
    gameStart: null, key: null, loading: null,
};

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
        paintPlayerSheets(shown);
        paintTimeline(shown);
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
select.addEventListener('change', () => { view.draw(); paintPlayerSheets(shown); paintTimeline(shown); });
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
    timelineFocusClock = null;
    const moment = Number(slider.value);
    showClock(moment);
    clearTimeout(debounce);
    debounce = setTimeout(() => { debounce = 0; view.at(moment).catch(showError); }, 120);
});
const settle = () => { clearTimeout(debounce); debounce = 0; };
liveButton.addEventListener('click', () => {
    timelineFocusClock = null;
    settle();
    view.live().catch(showError);
});
const toggle = () => {
    if (!runs()) timelineFocusClock = null;
    return (runs() ? view.pause() : view.play()).catch(showError);
};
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

m.on('$match', () => { showLength(); showPlay(); invalidateSheetData(); paintPlayerSheets(shown); paintTimeline(shown); });
m.on('$reset', () => findStart().catch(showError));
showSegment();
syncTimelineCats();

/** Soft-fail one historyAll stream to null. */
async function historyAllOrNull(/** @type {string} */ item) {
    try {
        const next = await m.historyAll(item);
        return Array.isArray(next) ? next : [...next];
    } catch {
        return null;
    }
}

function sheetCacheKey() {
    const id = m.match?.id ?? m.match?.folder ?? '';
    const saved = /** @type {any} */ (m.match)?.saved ?? '';
    return `${id}|${saved}|${location.search}`;
}

function invalidateSheetData() {
    sheetData.players = null;
    sheetData.items = null;
    sheetData.currency = null;
    sheetData.gameEvents = null;
    sheetData.objectives = null;
    sheetData.kills = null;
    sheetData.killsMissing = false;
    sheetData.gameStart = null;
    sheetData.key = null;
    sheetData.loading = null;
    selectedPlayer = null;
    timelineEvents = [];
    timelineActiveId = null;
}

async function ensureSheetData() {
    const key = sheetCacheKey();
    if (sheetData.key === key && sheetData.players) return;
    if (sheetData.loading) return sheetData.loading;
    sheetData.loading = (async () => {
        const [players, items, currency, gameEvents, objectives, kills, matchRows] = await Promise.all([
            historyAllOrNull('players'),
            historyAllOrNull('items'),
            historyAllOrNull('currency'),
            historyAllOrNull('game_events'),
            historyAllOrNull('objectives'),
            historyAllOrNull('kills'),
            historyAllOrNull('match'),
        ]);
        sheetData.players = players;
        sheetData.items = items;
        sheetData.currency = currency;
        sheetData.gameEvents = gameEvents;
        sheetData.objectives = objectives;
        sheetData.kills = kills;
        sheetData.killsMissing = kills == null;
        let gameStart = null;
        for (const row of matchRows ?? []) {
            if (row?.gameStart != null && Number.isFinite(Number(row.gameStart))) {
                gameStart = Number(row.gameStart);
                break;
            }
        }
        sheetData.gameStart = gameStart;
        sheetData.key = key;
        rebuildTimelineEvents();
        sheetData.loading = null;
    })();
    return sheetData.loading;
}

function rebuildTimelineEvents() {
    const roster = m.players?.all?.() ?? [];
    // historyAll returns [] both for "zero kills" and for older extracts that never wrote
    // the kills stream. Prefer game_events player_death when kills is null/empty and deaths exist.
    const killsRows = sheetData.killsMissing ? null : sheetData.kills;
    const deathFallback = (sheetData.gameEvents ?? []).some((row) => row?.name === 'player_death');
    const killsInput = (killsRows != null && killsRows.length > 0)
        ? killsRows
        : ((killsRows == null || deathFallback) ? null : killsRows);
    timelineEvents = buildMatchTimeline({
        kills: killsInput,
        objectives: sheetData.objectives,
        gameEvents: sheetData.gameEvents,
        players: sheetData.players,
        roster,
        heroName: (hero) => ui.heroName(hero) || null,
    });
}

function syncTimelineCats() {
    if (!timelineCats) return;
    for (const button of /** @type {NodeListOf<HTMLButtonElement>} */ (timelineCats.querySelectorAll('[data-tl-cat]'))) {
        button.setAttribute('aria-pressed', String(button.dataset.tlCat === timelineCategory));
    }
}

function syncTimelineChip() {
    if (!timelineChipSlot) return;
    if (selectedPlayer == null) {
        timelineChipSlot.hidden = true;
        timelineChipSlot.replaceChildren();
        return;
    }
    const roster = m.players?.all?.() ?? [];
    const player = roster.find((p) => Number(p.player) === selectedPlayer);
    const hero = player ? (ui.heroName(player.hero) || player.name || `Player ${selectedPlayer}`) : `Player ${selectedPlayer}`;
    timelineChipSlot.hidden = false;
    timelineChipSlot.innerHTML = `<button type="button" class="timeline-chip" id="timelineChip" aria-label="Clear player filter ${ui.escape(hero)}">`
        + `<span>${ui.escape(hero)}</span><span class="timeline-chip-x" aria-hidden="true">×</span></button>`;
}

/**
 * Compact hero portrait + name cell (reuses sheet heroIcon + monogram fallback).
 * Hover targets carry `data-player-id` (+ optional `data-clock`) so the shared
 * `ui.buildHover` popover opens on avatar/name without swallowing row click-to-jump.
 * @param {import('../sources/timeline.js').TimelineParticipant | null | undefined} person
 * @param {{ empty?: string, clock?: number|null }} [opts]
 */
function timelinePersonHtml(person, opts = {}) {
    const empty = opts.empty ?? '—';
    if (!person) {
        return `<span class="timeline-person is-empty"><span class="timeline-person-empty">${ui.escape(empty)}</span></span>`;
    }
    const name = person.name || `Player ${person.id}`;
    const heroLabel = person.heroName || '';
    const title = heroLabel ? `${name} (${heroLabel})` : name;
    const team = person.team === 2 || person.team === 3 ? person.team : 0;
    const monogram = ui.escape((heroLabel || name).trim().charAt(0).toUpperCase() || '?');
    const portrait = ui.heroIcon(/** @type {any} */ (person.heroId));
    const avatar = portrait
        ? `<img class="timeline-avatar" src="${portrait}" alt="" decoding="async"><span class="timeline-avatar-fallback" hidden aria-hidden="true">${monogram}</span>`
        : `<span class="timeline-avatar-fallback" aria-hidden="true">${monogram}</span>`;
    const clockAttr = opts.clock != null && Number.isFinite(Number(opts.clock))
        ? ` data-clock="${Number(opts.clock)}"`
        : '';
    return `<span class="timeline-person team-${team}" data-player-id="${person.id}"${clockAttr} title="${ui.escape(title)}">`
        + `<span class="timeline-avatar-wrap">${avatar}</span>`
        + `<span class="timeline-person-name">${ui.escape(name)}</span>`
        + `</span>`;
}

/**
 * Detail column: kill victim (+ ability) or objective / urn action label.
 * @param {ReturnType<typeof buildMatchTimeline>[number]} event
 */
function timelineDetailHtml(event) {
    if (event.kind === 'kill' && event.target) {
        const ability = event.ability
            ? `<span class="timeline-ability">· ${ui.escape(event.ability)}</span>`
            : '';
        return `<span class="timeline-detail-kill">`
            + `<span class="timeline-arrow" aria-hidden="true">→</span>`
            + timelinePersonHtml(event.target, { clock: event.clock })
            + ability
            + `</span>`;
    }
    const label = event.action || event.summary || event.title || 'Objective';
    return `<span class="timeline-detail-action">${ui.escape(label)}</span>`;
}

/**
 * @param {number|null|undefined} clock
 * @param {{ rebuild?: boolean }} [opts]
 */
function paintTimeline(clock, opts = {}) {
    if (!timelineList || !timelineEmpty) return;
    // Prefer the exact clicked clock (fractional BossKilled) over the floored scrubber second.
    const at = timelineFocusClock ?? (clock == null ? latest() : clock);
    const paint = () => {
        if (opts.rebuild) rebuildTimelineEvents();
        syncTimelineCats();
        syncTimelineChip();
        const filtered = filterTimelineEvents(timelineEvents, {
            category: timelineCategory,
            selectedPlayerId: selectedPlayer,
        });
        const active = activeTimelineEvent(filtered, at);
        timelineActiveId = active?.id ?? null;

        if (!filtered.length) {
            timelineList.replaceChildren();
            timelineEmpty.hidden = false;
            timelineEmpty.textContent = timelineEvents.length
                ? 'No events match this filter.'
                : 'No timeline events in this recording.';
            return;
        }
        timelineEmpty.hidden = true;
        timelineList.innerHTML = filtered.map((event) => {
            const team = event.team === 2 || event.team === 3 ? event.team : 0;
            const badge = timelineBadge(event);
            const activeClass = event.id === timelineActiveId ? ' is-active' : '';
            const soulsLabel = formatSouls(event.souls);
            const soulsHtml = soulsLabel != null
                ? `<span class="timeline-souls-value">${ui.escape(soulsLabel)}</span><span class="timeline-souls-unit" aria-hidden="true"> souls</span>`
                : `<span class="timeline-souls-empty">—</span>`;
            return `<li>`
                + `<button type="button" class="timeline-row team-${team}${activeClass}" data-tl-id="${ui.escape(event.id)}" data-tl-clock="${event.clock}" aria-current="${event.id === timelineActiveId ? 'true' : 'false'}">`
                + `<span class="timeline-clock">${ui.escape(ui.clock(event.clock))}</span>`
                + `<span class="timeline-kind">${ui.escape(badge)}</span>`
                + `<span class="timeline-actor">${timelinePersonHtml(event.actor, { clock: event.clock })}</span>`
                + `<span class="timeline-detail">${timelineDetailHtml(event)}</span>`
                + `<span class="timeline-souls">${soulsHtml}</span>`
                + `</button></li>`;
        }).join('');

        for (const img of timelineList.querySelectorAll('.timeline-avatar')) {
            wireSheetIconFallback(/** @type {HTMLImageElement} */ (img));
        }
        // Never call scrollIntoView / focus here — that pulls the page down to the
        // timeline whenever playback advances the active row.
    };
    if (sheetData.key === sheetCacheKey() && sheetData.players) paint();
    else ensureSheetData().then(paint);
}

function setSelectedPlayer(/** @type {number|null} */ id) {
    selectedPlayer = id;
    paintPlayerSheets(shown);
    paintTimeline(shown);
}

function jumpToTimelineClock(/** @type {number} */ clock) {
    settle();
    // Map / scrubber / "Map as of" stay on whole seconds; pin the exact event clock so
    // active-row matching highlights the clicked fractional BossKilled row.
    const moment = Math.max(first, Math.min(latest(), Math.floor(clock)));
    timelineFocusClock = clock;
    showClock(moment);
    slider.value = String(moment);
    paintTimeline(moment);
    view.at(moment).catch(showError);
}

/** @param {HTMLImageElement} img */
function wireSheetIconFallback(img) {
    const fallback = img.nextElementSibling;
    if (!(fallback instanceof HTMLElement)) return;
    const fail = () => { img.hidden = true; fallback.hidden = false; };
    if (img.complete && img.naturalWidth === 0 && img.getAttribute('src')) fail();
    else img.addEventListener('error', fail, { once: true });
}

/**
 * @param {{ remaining: number|null, onCooldown: boolean, charges: number|null, chargeRemaining: number|null, recharging: boolean, cooldownStart: number|null, cooldownEnd: number|null }} timer
 */
/**
 * @param {{ remaining: number|null, onCooldown: boolean, charges: number|null, chargeRemaining: number|null, recharging: boolean, cooldownStart: number|null, cooldownEnd: number|null }} timer
 * @returns {{ html: string, hasCd: boolean }}
 */
function tileTimerParts(timer) {
    const parts = [];
    const label = timer.onCooldown
        ? formatCooldown(timer.remaining)
        : (timer.recharging && (timer.charges === 0 || timer.charges == null) ? formatCooldown(timer.chargeRemaining) : null);
    const hasCd = !!label;
    if (label) {
        let pct = 100;
        if (timer.onCooldown && timer.cooldownEnd != null && timer.cooldownStart != null) {
            const span = timer.cooldownEnd - timer.cooldownStart;
            if (span > 0 && timer.remaining != null) pct = Math.max(0, Math.min(100, (timer.remaining / span) * 100));
        } else if (timer.recharging && timer.chargeRemaining != null) {
            pct = 55;
        }
        // SVG geometry attributes only — no inline style= (CSP).
        parts.push(
            `<span class="sheet-cd" aria-hidden="true">`
            + `<svg viewBox="0 0 100 100" preserveAspectRatio="none"><rect x="0" y="0" width="100" height="${pct.toFixed(1)}" fill="currentColor"></rect></svg>`
            + `<span class="sheet-cd-label">${ui.escape(label)}</span>`
            + `</span>`,
        );
    }
    if (timer.charges != null) {
        parts.push(`<span class="sheet-charge">${ui.escape(String(timer.charges))}</span>`);
    }
    return { html: parts.join(''), hasCd };
}

/** @param {{ id: number, name: string, slot?: string }} item @param {string} [extraClass] @param {{ html: string, hasCd: boolean }} [timer] */
function sheetTileHtml(item, extraClass = '', timer = { html: '', hasCd: false }) {
    const slot = item.slot === 'weapon' || item.slot === 'vitality' || item.slot === 'spirit' ? item.slot : 'other';
    const label = ui.escape(item.name || 'Item');
    const initial = ui.escape((String(item.name || '?').trim().charAt(0) || '?').toUpperCase());
    const src = ui.itemIcon(item.id);
    const icon = src
        ? `<span class="sheet-tile-icon"><img src="${src}" alt="" decoding="async"><span class="sheet-tile-fallback" hidden aria-hidden="true">${initial}</span></span>`
        : `<span class="sheet-tile-icon sheet-tile-fallback" aria-hidden="true">${initial}</span>`;
    const cls = ['sheet-tile', `is-${slot}`, timer.hasCd ? 'has-cd' : '', extraClass].filter(Boolean).join(' ');
    return `<li class="${cls}" title="${label}" aria-label="${label}">${icon}${timer.html}</li>`;
}

function emptySheetTile(extraClass = '') {
    return `<li class="sheet-tile is-empty ${extraClass}" aria-hidden="true"></li>`;
}

function lockedSheetTile() {
    return '<li class="sheet-tile is-empty is-locked" title="Locked flex slot" aria-label="Locked flex slot"></li>';
}

/**
 * @param {ReturnType<typeof ui.buildAt>} build
 * @param {Map<string, object>} states
 * @param {number} clock
 */
function sheetItemsHtml(build, states, clock) {
    const flex = Number.isFinite(Number(build.unlockedFlexSlots))
        ? Math.max(0, Math.min(3, Math.trunc(Number(build.unlockedFlexSlots))))
        : 3;
    const locked = new Set(ui.FLEX_SLOT_ORDER.slice(flex));
    const capacity = 9 + flex;
    const main = (build.mainItems ?? []).slice(0, capacity);
    /** @type {Array<object|null>} */
    const cells = Array.from({ length: 12 }, () => null);
    for (let k = 0; k < main.length; k++) {
        const cell = ui.MAIN_SLOT_ORDER[k];
        if (locked.has(cell)) break;
        cells[cell] = main[k];
    }
    const mainHtml = cells.map((item, i) => {
        if (locked.has(i)) return lockedSheetTile();
        if (!item) return emptySheetTile();
        return sheetTileHtml(item, '', tileTimerParts(itemTimerAt(item, states, clock)));
    }).join('');

    const maxActive = build.maxActiveSlots === 5 ? 5 : 4;
    const actives = (build.activeItems ?? []).slice(0, maxActive);
    const activeClass = build.isHolidayEvent ? 'sheet-actives is-holiday' : 'sheet-actives';
    const activeHtml = Array.from({ length: maxActive }, (_, i) => {
        const item = actives[i];
        if (!item) return emptySheetTile('is-active');
        return sheetTileHtml(item, 'is-active', tileTimerParts(itemTimerAt(item, states, clock)));
    }).join('');

    let holiday = '';
    if (build.isHolidayEvent) {
        const gifts = (build.holidayItems ?? []).slice(0, 4);
        const giftHtml = Array.from({ length: 4 }, (_, i) => {
            const item = gifts[i];
            if (!item) return emptySheetTile('is-holiday');
            return sheetTileHtml(item, 'is-holiday', tileTimerParts(itemTimerAt(item, states, clock)));
        }).join('');
        holiday = `<div class="sheet-holiday"><span>Holiday</span><ul class="sheet-holiday-row">${giftHtml}</ul></div>`;
    }

    return `<div class="ps-items"><div class="sheet-items"><ul class="sheet-main">${mainHtml}</ul>`
        + `<div class="sheet-items-rule" aria-hidden="true"></div>`
        + `<ul class="${activeClass}">${activeHtml}</ul></div>${holiday}</div>`;
}

/**
 * @param {ReturnType<typeof ui.buildAt>} build
 * @param {Map<string, object>} states
 * @param {number} clock
 * @param {ReturnType<typeof ultimateFallbackFromPlayer>} ultFallback
 */
function sheetAbilitiesHtml(build, states, clock, ultFallback) {
    const abilities = [...(build.abilities ?? [])];
    // Prefer catalog ultimate; else treat the 4th slot as ultimate for the fallback.
    let sawUltimate = false;
    const slots = Array.from({ length: 4 }, (_, i) => {
        const ab = abilities[i];
        if (!ab) {
            return `<div class="sheet-ability is-locked"><span class="sheet-tile is-empty" aria-hidden="true"></span>`
                + `<span class="sheet-ability-locked">—</span></div>`;
        }
        const isUlt = abilityKind(ab.id) === 'ultimate' || (!sawUltimate && i === 3 && abilities.length <= 4);
        if (isUlt) sawUltimate = true;
        const timer = abilityTimerAt({ id: ab.id, ultimate: isUlt }, states, clock, isUlt ? ultFallback : null);
        const locked = ab.unlocked === false;
        const initial = ui.escape((String(ab.name || '?').trim().charAt(0) || '?').toUpperCase());
        const src = ui.itemIcon(ab.id);
        const icon = src
            ? `<span class="sheet-tile-icon"><img src="${src}" alt="" decoding="async"><span class="sheet-tile-fallback" hidden aria-hidden="true">${initial}</span></span>`
            : `<span class="sheet-tile-icon sheet-tile-fallback" aria-hidden="true">${initial}</span>`;
        const meta = locked
            ? '<span class="sheet-ability-locked">Locked</span>'
            : `<span class="sheet-pips" data-tier="${ab.tier}" aria-label="Tier ${ab.tier}"><i></i><i></i><i></i></span>`;
        const cd = tileTimerParts(timer);
        return `<div class="sheet-ability${locked ? ' is-locked' : ''}" title="${ui.escape(ab.name)}">`
            + `<span class="sheet-tile${cd.hasCd ? ' has-cd' : ''}">${icon}${cd.html}</span>`
            + `<span class="sheet-ability-meta">${meta}</span></div>`;
    }).join('');
    return `<div class="ps-abilities"><div class="sheet-abilities">${slots}</div>`
        + `<div class="sheet-ap">AP <b>${ui.escape(String(build.totalApSpent ?? 0))}</b></div></div>`;
}

/**
 * @param {object} player roster / snapshot
 * @param {number} clock
 */
function renderPlayerCard(player, clock) {
    const playerId = Number(player.player);
    const stats = playerStatsAt(sheetData.players, playerId, clock) ?? player;
    const health = healthBarAt(stats.m_iHealth ?? player.health, stats.m_iHealthMax ?? player.maxHealth, {
        alive: stats.m_bAlive,
    });
    const souls = soulsAt(stats, sheetData.currency, playerId, clock);
    const dash = '—';
    const build = ui.buildAt(sheetData.items, playerId, clock, {
        objectives: sheetData.objectives,
        gameEvents: sheetData.gameEvents,
        team: stats.team ?? player.team ?? null,
        hero: stats.hero ?? player.hero ?? null,
    });
    const states = itemAbilityStatesAt(sheetData.items, playerId, clock);
    const ultFallback = ultimateFallbackFromPlayer(stats, sheetData.gameStart);
    const name = stats.name || player.name || `Player ${playerId}`;
    const hero = stats.hero ?? player.hero;
    const heroLabel = ui.heroName(hero) || 'Hero';
    const portrait = ui.heroIcon(hero);
    const selected = selectedPlayer === playerId;
    const team = Number(stats.team ?? player.team) || 0;
    const hpText = `${ui.number(Math.max(0, Math.round(health.health)))} / ${ui.number(Math.max(0, Math.round(health.maxHealth)))}`;

    const headIcon = portrait
        ? `<img class="sheet-hero" src="${portrait}" alt=""><span class="sheet-hero-fallback" hidden aria-hidden="true">${ui.escape(heroLabel.charAt(0).toUpperCase())}</span>`
        : `<span class="sheet-hero-fallback" aria-hidden="true">${ui.escape(heroLabel.charAt(0).toUpperCase())}</span>`;

    return `<li>`
        + `<button type="button" class="ps-card sheet-player team-${team}${health.dead ? ' is-dead' : ''}${selected ? ' is-selected' : ''}"`
        + ` data-player-id="${playerId}" aria-pressed="${selected ? 'true' : 'false'}">`
        + `<div class="ps-top">`
        + `<div class="ps-id">${headIcon}<div class="sheet-names"><strong>${ui.escape(name)}</strong>`
        + `<span>${ui.escape(heroLabel)}</span></div>`
        + `${health.dead ? '<span class="sheet-dead-badge">DEAD</span>' : ''}</div>`
        + `<div class="ps-souls">`
        + `<div class="ps-soul"><span>Total</span><b>${ui.escape(formatSouls(souls.total) ?? dash)}</b></div>`
        + `<div class="ps-soul"><span>Unspent</span><b>${ui.escape(formatSouls(souls.unspent) ?? dash)}</b></div>`
        + `<div class="ps-soul"><span>Unsecured</span><b>${ui.escape(formatSouls(souls.unsecured) ?? dash)}</b></div>`
        + `</div></div>`
        + `<div class="ps-health"><progress value="${health.dead ? 0 : health.health}" max="${Math.max(1, health.maxHealth)}" aria-label="Health"></progress>`
        + `<span class="ps-health-num">${ui.escape(hpText)}</span></div>`
        + `<div class="ps-bottom">${sheetAbilitiesHtml(build, states, clock, ultFallback)}${sheetItemsHtml(build, states, clock)}</div>`
        + `</button></li>`;
}

/** @param {number|null|undefined} clock */
function paintPlayerSheets(clock) {
    if (!sheetsGrid) return;
    const at = clock == null ? latest() : clock;
    const roster = m.players?.all?.() ?? [];
    const heroes = roster.filter((p) => p.team === 2 || p.team === 3);
    if (!heroes.length) {
        sheetsGrid.replaceChildren();
        return;
    }
    const paint = () => {
        const perspective = select.value ? Number(select.value) : null;
        const order = teamColumnOrder(perspective);
        sheetsGrid.innerHTML = order.map((team) => {
            const members = sortTeamPlayers(heroes.filter((p) => p.team === team));
            const cards = members.map((p) => renderPlayerCard(p, at)).join('');
            return `<section class="sheet-team team-${team}">`
                + `<h3>${ui.escape(ui.teamName(team, m.match))}</h3>`
                + `<ul class="sheet-list">${cards || '<li class="muted">No players</li>'}</ul>`
                + `</section>`;
        }).join('');
        for (const img of sheetsGrid.querySelectorAll('.sheet-tile-icon > img, .sheet-hero')) {
            wireSheetIconFallback(/** @type {HTMLImageElement} */ (img));
        }
    };
    if (sheetData.key === sheetCacheKey() && sheetData.players) paint();
    else ensureSheetData().then(paint);
}

sheetsGrid?.addEventListener('click', (event) => {
    const button = /** @type {HTMLElement} */ (event.target).closest?.('[data-player-id]');
    if (!(button instanceof HTMLButtonElement)) return;
    const id = Number(button.dataset.playerId);
    if (!Number.isInteger(id) || id < 1) return;
    setSelectedPlayer(selectedPlayer === id ? null : id);
});

timelineCats?.addEventListener('click', (event) => {
    const button = /** @type {HTMLElement} */ (event.target).closest?.('[data-tl-cat]');
    if (!(button instanceof HTMLButtonElement)) return;
    const next = button.dataset.tlCat;
    if (next !== 'all' && next !== 'kill' && next !== 'objective') return;
    if (next === timelineCategory) return;
    timelineCategory = next;
    paintTimeline(shown);
});

timelineChipSlot?.addEventListener('click', (event) => {
    const button = /** @type {HTMLElement} */ (event.target).closest?.('#timelineChip, .timeline-chip');
    if (!(button instanceof HTMLButtonElement)) return;
    setSelectedPlayer(null);
});

timelineList?.addEventListener('click', (event) => {
    const button = /** @type {HTMLElement} */ (event.target).closest?.('[data-tl-clock]');
    if (!(button instanceof HTMLButtonElement)) return;
    const clock = Number(button.dataset.tlClock);
    if (!Number.isFinite(clock)) return;
    jumpToTimelineClock(clock);
});

// Map Replay only: hover an alive hero portrait → build + abilities/AP at the drawn scrub clock.
// Timeline actor/victim avatar+name reuse the same popover at that event's clock.
// OBS source (`sources/main.html`) never loads this page and never gets a popover.
const hover = ui.buildHover(m);
hover.ready();
hover.bind(timelineList, {
    selector: '.timeline-person[data-player-id]',
    clock: (el) => {
        const raw = el.getAttribute('data-clock');
        if (raw == null || raw === '') return null;
        const value = Number(raw);
        return Number.isFinite(value) ? value : null;
    },
});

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
