export const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
export const number = (value) => Number(value).toLocaleString('en-US');
export const compactNumber = (value) => Number(value) >= 1000 ? `${(Number(value) / 1000).toFixed(1).replace(/\.0$/, '')}k` : number(value);
export const clock = (seconds) => seconds == null ? '--:--' : seconds < 0 ? 'Pre-game' : `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
export const heroIcon = (hero) => Number.isInteger(Number(hero)) && Number(hero) > 0 ? `/hero/${Number(hero)}.png` : '';
export const soulIcon = () => '/sdk/soul.svg';
export const teamColor = (team) => ({ 2: '#e8a33d', 3: '#4f8fe6' })[team] ?? '#abb5c1';
export const teamName = (team, match) => match?.teamNames?.[team] ?? ({ 2: 'Hidden King', 3: 'Archmother' })[team] ?? `Team ${team}`;

export function theme(value = new URLSearchParams(location.search).get('theme')) {
    if (value && /^[a-z0-9-]+$/i.test(value)) document.body.classList.add(`theme-${value}`);
}

/**
 * "Stats as of 22:05": how current the graphic is, kept up to date in `element`. The broadcast picture and the data can
 * drift apart, so every browser source must show it; ?clock=0 hides it. `at` gives another moment than the match clock,
 * and `label` other words before the time.
 */
export function statsAsOf(client, element, { at = () => client.match?.displayClock, label = 'Stats as of' } = {}) {
    const off = new URLSearchParams(location.search).get('clock') === '0';
    const draw = () => {
        const seconds = at();
        element.hidden = off || seconds == null;
        element.innerHTML = `${escape(label)} <b>${clock(seconds)}</b>`;
    };
    client.on('$match', draw);
    client.on('$reset', draw);
    draw();
    return draw;
}

export function fit(element = document.body.firstElementChild) {
    if (!element || new URLSearchParams(location.search).get('fit') === '0') return () => {};
    const resize = () => {
        element.style.transform = '';
        const scale = Math.min(1, innerWidth / element.scrollWidth, innerHeight / element.scrollHeight);
        element.style.transformOrigin = 'top left';
        if (scale < 1) element.style.transform = `scale(${scale})`;
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    addEventListener('resize', resize);
    resize();
    return () => { observer.disconnect(); removeEventListener('resize', resize); };
}
