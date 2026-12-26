// @ts-check
import { connect } from '/sdk/module.js';

const theme = new URLSearchParams(location.search).get('theme');
document.documentElement.dataset.theme = theme === 'hidden-king' ? theme : 'archmother';

const m = await connect();
const summary = /** @type {HTMLElement} */ (document.querySelector('#summary'));
const draw = () => {
    const players = Object.values(m.state?.players ?? {});
    summary.textContent = `${players.reduce((sum, p) => sum + p.purchases, 0)} items bought, ${m.state?.bigPurchases ?? 0} big purchases`;
};
/** @type {HTMLElement} */ (document.querySelector('#reset')).onclick = () => m.command('reset').catch((error) => { summary.textContent = error.message; });
m.on('$state', draw);
draw();
