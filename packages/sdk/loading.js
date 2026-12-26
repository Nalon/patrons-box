// "Loading" indicator for inspection and control pages. Broadcast sources never use it: it would show on air.
const FIRST_DELAY = 200;    // quick loads show nothing
const LATER_DELAY = 500;    // after the page has shown once, only slow reads are worth a mention
const SETTLE = 150;         // pages load items one after another: stay up between them
const SLOW = 8000;

// With /sdk/tokens.css on the page, the indicator takes its colours and font.
const css = `
#patrons-box-loading { position: fixed; inset: 0; z-index: 2147483646; display: grid; place-items: center; pointer-events: none; background: var(--scrim, rgb(12 9 8 / 55%)); }
#patrons-box-loading[hidden] { display: none; }
#patrons-box-loading > div { display: grid; grid-template-columns: auto auto; align-items: center; gap: 4px 12px; max-width: 80vw; padding: 14px 20px; border: 1px solid var(--seam-strong, rgb(255 255 255 / 18%)); border-radius: var(--radius, 12px); color: var(--text, #f7efe8); background: var(--raised, #1b1412); font: 600 15px/1.4 var(--font, system-ui, sans-serif); }
#patrons-box-loading i { grid-row: span 2; width: 22px; height: 22px; box-sizing: border-box; border: 3px solid var(--seam-strong, rgb(255 255 255 / 22%)); border-top-color: var(--accent, #ffab40); border-radius: 50%; animation: patrons-box-spin .8s linear infinite; }
#patrons-box-loading small { font-weight: 400; font-size: 12px; opacity: .75; }
#patrons-box-loading small:empty { display: none; }
#patrons-box-loading.later { inset: 10px 10px auto auto; background: none; }
#patrons-box-loading.later > div { padding: 7px 12px; font-size: 13px; }
#patrons-box-loading.later i { width: 14px; height: 14px; border-width: 2px; }
@keyframes patrons-box-spin { to { transform: rotate(1turn); } }
@media (prefers-reduced-motion: reduce) { #patrons-box-loading i { animation-duration: 4s; } }
`;

/** Returns `track(promise)`: the indicator shows while any tracked promise is pending. */
export function loadingIndicator(text) {
    const style = document.createElement('style');
    style.textContent = css;
    const root = document.createElement('div');
    root.id = 'patrons-box-loading';
    root.setAttribute('role', 'status');
    root.hidden = true;
    const card = document.createElement('div');
    const label = document.createElement('span');
    const hint = document.createElement('small');
    card.append(document.createElement('i'), label, hint);
    root.append(card);
    // Outside <body>, so a page that redraws its whole body keeps it.
    document.documentElement.append(style, root);

    let pending = 0;
    let first = true;
    let started = 0;
    let ended = -Infinity;
    let timer;
    let slow;
    const show = () => {
        label.textContent = text;
        root.classList.toggle('later', !first);
        root.hidden = false;
        slow ??= setTimeout(() => { hint.textContent = 'Still working. A match takes longest the first time it is opened.'; }, SLOW);
    };
    const hide = () => {
        first = false;
        root.hidden = true;
        hint.textContent = '';
        clearTimeout(slow);
        slow = undefined;
    };
    return async (promise) => {
        // Reads that follow each other closely count as one load, timed from its start.
        if (++pending === 1) {
            clearTimeout(timer);
            started = performance.now() - ended < SETTLE ? started : performance.now();
            if (root.hidden) timer = setTimeout(show, (first ? FIRST_DELAY : LATER_DELAY) - (performance.now() - started));
        }
        try { return await promise; } finally {
            if (--pending === 0) { ended = performance.now(); clearTimeout(timer); timer = setTimeout(hide, SETTLE); }
        }
    };
}
