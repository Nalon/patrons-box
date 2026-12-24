// The frame around a report opened as a page of its own: its module's report tabs and the match picker.
// The app owns it, so every module's report gets the same picker, limited to what the report declares ("matches").
import { clockText, decodeBase64UrlUtf8, esc, request } from '/static/control-ui.js';

const meta = document.querySelector('meta[name="patrons-box-inspection-shell"]');
const config = JSON.parse(decodeBase64UrlUtf8(meta.content));
const { moduleId, moduleName, pages, current, inputs, theme } = config;
const themeName = theme === 'hidden-king' ? 'hidden-king' : 'archmother';
document.documentElement.dataset.theme = themeName;

const $ = (id) => document.getElementById(id);
const nav = $('shell-nav');
const frame = $('shell-frame');
const picker = $('picker');
const search = $('picker-search');

/** The selected match folders. A report that shows one match uses the first; the rest wait for a report that shows several. */
let selection = config.matches ?? [];
let active = pages[0];
/** @type {any[]} */
let matches = [];
let players = new Map();
let ticked = new Set();
let left = config.left ?? 0;

// Page-specific query params travel into the embedded page. The selection is written by pageUrl().
const carried = new URLSearchParams(location.search);
for (const key of ['embed', 'page', 'match', 'matches', 'theme']) carried.delete(key);

const shown = (page) => page.matches === 'many' ? selection : selection.slice(0, 1);

function pageUrl(page) {
    const url = new URL(`/m/${moduleId}/${page.route}`, location.origin);
    for (const [key, value] of carried) url.searchParams.append(key, value);
    const folders = shown(page);
    if (folders.length) url.searchParams.set(folders.length > 1 ? 'matches' : 'match', folders.join(','));
    url.searchParams.set('theme', themeName);
    return url;
}

function embedUrl(page) {
    const url = pageUrl(page);
    url.searchParams.set('embed', '1');
    return url;
}

const idOf = (match) => String(match.id).split('_')[0]; // a broadcast's ID carries its stream key
const teams = (match) => `${match.teamNames?.[2] ?? 'Hidden King'} vs ${match.teamNames?.[3] ?? 'Archmother'}`;
const startedAt = (match) => Number(match.updatedAt ?? match.startedAt) || 0;
const day = (match) => startedAt(match) ? new Date(startedAt(match)).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '';

function renderNav() {
    nav.hidden = pages.length < 2;
    document.body.classList.toggle('one-report', pages.length < 2);
    nav.innerHTML = pages.length < 2 ? '' : pages.map((page) => {
        const href = pageUrl(page);
        return `<a class="shell-tab" href="${esc(href.pathname + href.search)}" data-route="${esc(page.route)}" aria-current="${page === active ? 'page' : 'false'}">${esc(page.title)}</a>`;
    }).join('');
}

function renderHeader() {
    const folders = shown(active);
    const only = folders.length === 1 ? matches.find(({ folder }) => folder === folders[0]) : null;
    const name = pages.length > 1 || moduleName === active.title ? moduleName : `${moduleName} · ${active.title}`;
    $('shell-title').textContent = name;
    document.title = `${name} · Match reports`;
    $('shell-match').textContent = folders.length > 1 ? `${folders.length} matches`
        : only ? `${teams(only)} · ${idOf(only)}`
            : folders.length ? `Match ${folders[0]}` : active.matches === 'many' ? 'Choose matches' : 'Choose a match';
    const back = $('shell-back');
    back.href = folders.length > 1 ? `/matches/compare?matches=${encodeURIComponent(folders.join(','))}`
        : folders.length ? `/matches/${encodeURIComponent(folders[0])}` : '/matches';
    back.textContent = folders.length > 1 ? '← Compare matches' : folders.length ? '← Match' : '← Matches';

    const notes = [];
    if (selection.length > folders.length) notes.push(`${active.title} shows one match at a time: this is the first of the ${selection.length} selected.`);
    if (left) notes.push(`${left} of the matches in the address can’t be shown here: missing, not read yet, still active, or a kind of recording ${moduleName} doesn’t read.`);
    $('shell-note').textContent = notes.join(' ');
    $('shell-note').hidden = !notes.length;
}

/** Draw the active report. `push` adds a step to the browser history. */
function show({ push = false } = {}) {
    renderNav();
    renderHeader();
    frame.title = active.title;
    const empty = !selection.length;
    $('shell-empty').hidden = !empty;
    frame.hidden = empty;
    const next = embedUrl(active).href;
    // Replaced rather than assigned: the frame must not add steps of its own to the browser history.
    if (!empty && frame.dataset.shown !== next) {
        frame.dataset.shown = next;
        frame.contentWindow.location.replace(next);
    }
    const share = pageUrl(active);
    const address = share.pathname + share.search;
    history[push ? 'pushState' : 'replaceState']({ selection, route: active.route }, '', address);
}

// ---- match picker --------------------------------------------------------------------------------

/** Why a match can't be picked, '' when it can, or null when it isn't listed at all. */
function obstacle(match) {
    if (match.state === 'downloaded') return null;
    if (inputs?.length && !inputs.includes(match.kind === 'demo' ? 'replay' : 'cdn')) return null;
    if (match.live && active.matches === 'many' && [...ticked].some((folder) => folder !== match.folder)) return 'The active match can only be shown on its own';
    if (!match.live && active.matches === 'many' && matches.some((other) => other.live && ticked.has(other.folder))) return 'Untick the active match first';
    return '';
}

function renderPicker() {
    const many = active.matches === 'many';
    const terms = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const listed = matches.filter((match) => obstacle(match) !== null);
    const found = listed.filter((match) => {
        const text = [match.id, match.folder, match.teamNames?.[2], match.teamNames?.[3], ...(match.tags ?? []), match.series, match.opponent, match.notes, ...(players.get(match.folder) ?? [])]
            .filter(Boolean).join(' \u0000 ').toLowerCase();
        return terms.every((term) => text.includes(term));
    });
    const focused = document.activeElement?.closest?.('#picker-list [data-folder]')?.dataset.folder;
    $('picker-title').textContent = many ? 'Choose matches' : 'Choose a match';
    $('picker-hint').textContent = many ? `${active.title} can show several matches together.` : `${active.title} shows one match at a time.`;
    $('picker-list').innerHTML = found.map((match) => {
        const why = obstacle(match);
        const chosen = ticked.has(match.folder);
        const details = [`Match ${idOf(match)}`, day(match), Number.isFinite(match.matchClock) ? clockText(match.matchClock) : '', match.kind === 'demo' ? 'Replay' : 'Broadcast', match.series, ...(match.tags ?? [])].filter(Boolean).join(' · ');
        const text = `<span class="picker-text"><strong>${esc(teams(match))}${match.live ? ' <span class="chip">Active</span>' : ''}</strong><small>${esc(why || details)}</small></span>`;
        return many
            ? `<li><label class="picker-row check${why ? ' off' : ''}"><input type="checkbox" data-folder="${esc(match.folder)}"${chosen ? ' checked' : ''}${why ? ' disabled' : ''}>${text}</label></li>`
            : `<li><button type="button" class="picker-row" data-folder="${esc(match.folder)}" aria-pressed="${chosen}">${text}</button></li>`;
    }).join('') || `<li class="picker-none">${listed.length ? 'No match fits this search.' : `No stored match that ${esc(moduleName)} can read yet.`}</li>`;
    if (focused) $('picker-list').querySelector(`[data-folder="${CSS.escape(focused)}"]`)?.focus();
    $('picker-foot').hidden = !many;
    $('picker-count').textContent = `${ticked.size} selected`;
    $('picker-clear').hidden = !ticked.size;
    $('picker-show').disabled = !ticked.size;
    $('picker-show').textContent = ticked.size > 1 ? `Show ${ticked.size} matches` : 'Show match';
}

async function loadMatches() {
    matches = (await request('/api/matches')).matches.sort((a, b) => startedAt(b) - startedAt(a));
}

function choose(folders) {
    picker.close();
    left = 0;
    selection = folders;
    show({ push: true });
}

async function openPicker() {
    ticked = new Set(shown(active));
    search.value = '';
    renderPicker();
    picker.showModal();
    search.focus();
    try {
        await loadMatches();
        // Matches that are gone can't be unticked in the list.
        ticked = new Set([...ticked].filter((folder) => matches.some((match) => match.folder === folder)));
        renderPicker();
        // Player names take longer the first time, so the list is usable before they arrive.
        players = new Map((await request('/api/matches/search-index')).matches.map((entry) => [entry.folder, entry.players ?? []]));
        renderPicker();
    } catch (error) {
        $('picker-hint').textContent = `Could not read the match list: ${error.message}`;
    }
}

$('shell-pick').addEventListener('click', openPicker);
$('shell-empty-pick').addEventListener('click', openPicker);
$('picker-close').addEventListener('click', () => picker.close());
picker.addEventListener('click', (event) => { if (event.target === picker) picker.close(); }); // the backdrop
search.addEventListener('input', renderPicker);
$('picker-clear').addEventListener('click', () => { ticked.clear(); renderPicker(); });
$('picker-show').addEventListener('click', () => choose([...ticked]));
$('picker-list').addEventListener('click', (event) => {
    const row = event.target.closest('button[data-folder]');
    if (row) choose([row.dataset.folder]);
});
$('picker-list').addEventListener('change', (event) => {
    const { folder } = event.target.dataset;
    if (event.target.checked) ticked.add(folder); else ticked.delete(folder);
    renderPicker();
});

nav.addEventListener('click', (event) => {
    const link = event.target.closest('a.shell-tab');
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    active = pages.find(({ route }) => route === link.dataset.route) ?? active;
    show({ push: true });
});

addEventListener('popstate', ({ state }) => {
    if (!state?.route) return;
    selection = state.selection;
    active = pages.find(({ route }) => route === state.route) ?? pages[0];
    left = 0;
    show();
});

active = pages.find(({ route }) => route === current) ?? pages[0];
show();
loadMatches().then(renderHeader, () => {}); // team names for the header; the report doesn't wait for them
