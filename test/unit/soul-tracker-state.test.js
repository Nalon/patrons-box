import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createDetectors, Engine, openDemo, StandardExtractor } from '@patrons-box/core';
import { BagStats } from '../../modules/soul-tracker/server/bag-stats.js';
import setup from '../../modules/soul-tracker/server/index.js';

const fixture = fileURLToPath(new URL('../fixtures/soultest.dem', import.meta.url));

/** The Logic API as the host gives it, with `read()` for what a page, save or export would get. */
function host() {
    const handlers = new Map();
    const commands = new Map();
    const app = { published: null };
    setup({
        on: (item, handler) => handlers.set(item, handler),
        reset: (handler) => { app.reset = handler; },
        command: (name, run) => commands.set(name, run),
        export: (name, run) => { app[name] = run; },
        setState: (state) => { app.published = state; },
    });
    app.send = (item, event) => handlers.get(item)?.(event);
    app.command = (name, data, event) => commands.get(name)(data, event);
    app.read = () => (typeof app.published === 'function' ? app.published() : app.published);
    return app;
}

test('the soul tracker builds its state only when it is read, with the same tallies', async (t) => {
    const events = [];
    const engine = new Engine(createDetectors());
    new StandardExtractor(engine, (item, event) => events.push([item, event]), { items: ['match', 'players', 'kills', 'soul_bags'] });
    await engine.runDemo(openDemo(fixture));
    assert.ok(events.some(([item]) => item === 'soul_bags'));

    const snapshot = t.mock.method(BagStats.prototype, 'snapshot');
    const tracker = host();
    const reference = new BagStats();
    for (const [item, event] of events) {
        tracker.send(item, event);
        if (item !== 'match' || event.type === 'match') reference.apply(event);
    }
    assert.equal(snapshot.mock.callCount(), 0, 'no state is built while events arrive');

    const same = () => {
        const expected = reference.snapshot();
        assert.deepEqual(tracker.read(), expected);
        assert.equal(tracker.tallies(tracker.read(), { 2: 'A', 3: 'B' }), reference.csv({ 2: 'A', 3: 'B' }));
        return expected;
    };
    const { players } = same();
    assert.ok(players.some(({ dropped }) => dropped > 0), 'the fixture has soul bags');

    const at = { tick: 1e6, clock: 900 };
    const correction = { player: players[0].player, field: 'stolen', delta: 250 };
    tracker.command('tally_correction', correction, at);
    reference.apply({ ...correction, type: 'tally_correction', ...at });
    assert.notDeepEqual(same().players, players);
    tracker.command('tally_reset', {}, at);
    reference.apply({ type: 'tally_reset', ...at });
    same();

    // A rebuild starts over: the state must follow the new tallies, not the ones it was announced with.
    tracker.reset();
    assert.deepEqual(tracker.read(), new BagStats().snapshot());
});
