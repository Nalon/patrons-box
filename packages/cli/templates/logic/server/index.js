// @ts-check
// A Logic script runs inside the tool, once per match, in match order. It is rebuilt from stored data for past
// matches and after a rewind, so keep every bit of state in variables that reset() clears.
// Types: /sdk/module.d.ts (packages/sdk/module.d.ts in the repository). Data fields: docs/data-reference.md.

const BIG_PURCHASE = 3000; // souls: tier 3 items and up

/** @typedef {{ kills: number, purchases: number, spent: number }} Tally */
/** @typedef {{ players: Record<string, Tally>, bigPurchases: number }} State  What pages read as m.state: they name this type, so keep it up to date. */

/** @param {import('/sdk/module.js').LogicApi} mod */
export default function setup(mod) {
    /** @type {State['players']} */
    let players = {};
    let bigPurchases = 0;

    const row = (/** @type {number} */ player) => (players[player] ??= { kills: 0, purchases: 0, spent: 0 });
    const publish = () => mod.setState({ players, bigPurchases });

    mod.on('kills', (kill) => {
        if (kill.killer == null) return;
        row(kill.killer).kills++;
        publish();
    });

    mod.on('items', (record) => {
        if (record.player == null) return;
        if (record.type === 'item_purchased') {
            const entry = row(record.player);
            entry.purchases++;
            entry.spent += record.cost ?? 0;
            if ((record.cost ?? 0) >= BIG_PURCHASE) {
                bigPurchases++;
                // Saved with the match; pages (and other modules) read it as "<module id>.big_purchase".
                mod.emit('big_purchase', { player: record.player, item: record.item, name: record.name, cost: record.cost }, record.tick);
            }
            publish();
        } else if (record.type === 'item_sold') {
            row(record.player).purchases--;
            publish();
        }
    });

    mod.reset(() => { players = {}; bigPurchases = 0; publish(); });

    // Producer actions from control/panel.html. They are saved and replayed with the match.
    mod.command('reset', () => { players = {}; bigPurchases = 0; publish(); });

    mod.export('tally', (state) => {
        const lines = ['player,kills,purchases,spent'];
        for (const [player, entry] of Object.entries(state?.players ?? {})) lines.push([player, entry.kills, entry.purchases, entry.spent].join(','));
        return `${lines.join('\n')}\n`;
    });
}
