// @ts-check
import { connect, ui } from '/sdk/module.js';
import { compareMatches } from './compare.js';
import { renderReport } from './render.js';

const theme = new URLSearchParams(location.search).get('theme');
document.documentElement.dataset.theme = theme === 'hidden-king' ? theme : 'archmother';

const root = /** @type {HTMLElement} */ (document.getElementById('root'));

/** @type {import('/sdk/module.js').ModuleClient<any>} */
const m = await connect();

try {
    if (m.matches.length > 1) {
        await compareMatches(m, root);
    } else {
        const hover = ui.buildHover(m);
        hover.bind(root);
        const draw = () => {
            root.innerHTML = renderReport(m.state, {
                teamNames: m.match?.teamNames,
                matchClock: m.match?.displayClock,
                id: m.match?.id,
            }, m.settings.account, { interactive: true });
            if (m.error) {
                root.insertAdjacentHTML('afterbegin', `<p class="empty" role="status">${ui.escape(m.error)}</p>`);
            }
        };
        for (const event of ['$state', '$settings', '$match', '$error', '$reset']) m.on(event, draw);
        draw();
    }
} catch (error) {
    root.innerHTML = `<p class="empty" role="status">${ui.escape(error?.message ?? String(error))}</p>`;
}
