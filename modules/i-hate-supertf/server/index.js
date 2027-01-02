// @ts-check
// I Hate Supertf: playful hate-watch tallies for one Steam account across a match.
// State is keyed per account so changing the tracked-player setting never forces a recompute.
import { HateEngine } from './engine.js';

/** @param {import('/sdk/module.js').LogicApi} mod */
export default function setup(mod) {
    let engine = new HateEngine();
    const save = () => mod.setState(() => engine.snapshot());

    for (const stream of ['match', 'players', 'modifiers', 'soul_bags', 'abilities_used', 'damage', 'kills', 'items', 'objectives']) {
        mod.on(stream, (record) => {
            if (engine.apply(stream, record)) save();
        });
    }

    // Empty extracts are still present: mark them so stats show 0, not "unavailable".
    mod.extractedStreams((names) => {
        if (engine.markExtracted(names)) save();
    });

    mod.reset(() => {
        engine = new HateEngine();
        save();
    });

    mod.export('hate', (state) => JSON.stringify(state ?? {}, null, 2));
    save();
}

/** @typedef {ReturnType<HateEngine['snapshot']>} State */
export {};
