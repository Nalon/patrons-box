import { decodeBase64UrlUtf8, esc } from '/static/control-ui.js';

const meta = document.querySelector('meta[name="patrons-box-inspection-shell"]');
const config = JSON.parse(decodeBase64UrlUtf8(meta.content));
const { moduleId, moduleName, pages, current, match, theme } = config;
const themeName = theme === 'hidden-king' ? 'hidden-king' : 'archmother';

document.documentElement.dataset.theme = themeName;
document.title = `${moduleName} · Match reports`;

const title = document.querySelector('#shell-title');
const matchLabel = document.querySelector('#shell-match');
const nav = document.querySelector('#shell-nav');
const frame = document.querySelector('#shell-frame');
const back = document.querySelector('#shell-back');

title.textContent = moduleName;
const compared = new URLSearchParams(location.search).get('matches');
matchLabel.textContent = match ? `Match ${match}` : compared ? `${compared.split(',').length} matches` : 'No match selected';
back.href = match
    ? `/matches/${encodeURIComponent(match)}?theme=${encodeURIComponent(themeName)}`
    : compared ? `/matches/compare?matches=${encodeURIComponent(compared)}` : '/matches';
back.textContent = match ? '← Match' : compared ? '← Compare matches' : '← Matches';

// Page-specific query params (e.g. `matches=` for a comparison) travel into the embedded page.
const carried = new URLSearchParams(location.search);
for (const key of ['embed', 'page', 'match', 'theme']) carried.delete(key);

function pageUrl(route) {
    const url = new URL(`/m/${moduleId}/${route}`, location.origin);
    for (const [key, value] of carried) url.searchParams.append(key, value);
    if (match) url.searchParams.set('match', match);
    url.searchParams.set('theme', themeName);
    return url;
}

function embedUrl(route) {
    const url = pageUrl(route);
    url.searchParams.set('embed', '1');
    return url;
}

function renderNav(active) {
    if (pages.length < 2) {
        nav.hidden = true;
        nav.replaceChildren();
        return;
    }
    nav.hidden = false;
    nav.innerHTML = pages.map(({ title: label, route }) => {
        const href = pageUrl(route);
        const selected = route === active;
        return `<a class="shell-tab" href="${esc(href.pathname + href.search)}" aria-current="${selected ? 'page' : 'false'}">${esc(label)}</a>`;
    }).join('');
}

function show(route) {
    const page = pages.find((entry) => entry.route === route) ?? pages[0];
    if (!page) return;
    renderNav(page.route);
    frame.title = page.title;
    const next = embedUrl(page.route).href;
    if (frame.src !== next) frame.src = next;
    const share = pageUrl(page.route);
    if (`${location.pathname}${location.search}` !== `${share.pathname}${share.search}`) {
        history.replaceState(null, '', share.pathname + share.search);
    }
}

const initial = pages.find((entry) => entry.route === current)?.route
    ?? pages.find((entry) => entry.id === current)?.route
    ?? pages[0]?.route;

show(initial);

nav.addEventListener('click', (event) => {
    const link = event.target.closest('a.shell-tab');
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const url = new URL(link.href);
    const route = url.pathname.split('/').pop();
    history.pushState(null, '', url.pathname + url.search);
    show(route);
});

addEventListener('popstate', () => {
    const route = location.pathname.split('/').pop();
    show(route === 'inspect' ? pages[0]?.route : route);
});
