import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connect } from '../../packages/sdk/module.js';
import { settingValue } from '../../packages/server/src/modules/loader.js';
import setup from '../../modules/soul-tracker/server/index.js';

test('player settings accept any controller slot ≥ 1 (no fixed max of 12)', () => {
    const def = { type: 'player' };
    assert.equal(settingValue(def, 1), true);
    assert.equal(settingValue(def, 12), true);
    assert.equal(settingValue(def, 13), true);
    assert.equal(settingValue(def, 99), true);
    assert.equal(settingValue(def, null), true);
    assert.equal(settingValue(def, 0), false);
    assert.equal(settingValue(def, -1), false);
    assert.equal(settingValue(def, 1.5), false);
    assert.equal(settingValue(def, '13'), false);
});

test('soul-tracker tally_correction accepts player 13', () => {
    /** @type {((data: any) => any) | undefined} */
    let validate;
    setup({
        on() {},
        reset() {},
        command(name, _run, check) { if (name === 'tally_correction') validate = check; },
        export() {},
        setState() {},
    });
    assert.ok(validate);
    assert.deepEqual(validate({ player: 13, field: 'stolen', delta: 50 }), { player: 13, field: 'stolen', delta: 50 });
    assert.deepEqual(validate({ player: 1, field: 'stolen', delta: -3 }), { player: 1, field: 'stolen', delta: -3 });
    assert.throws(() => validate({ player: 0, field: 'stolen', delta: 1 }), /select a player/);
    assert.throws(() => validate({ player: 13, field: 'stolen', delta: 0 }), /delta/);
});

/** Enough of a document for the SDK option parser. */
function fakeDocument(config) {
    const element = () => ({ style: {}, classList: { toggle() {} }, append() {}, setAttribute() {}, remove() {} });
    return {
        querySelector: () => ({ content: config }), createElement: element, documentElement: element(), body: element(),
    };
}

test('SDK player option parses controller slots above 12 from the URL', async (t) => {
    const config = Buffer.from(JSON.stringify({
        token: 'test',
        source: 'player',
        options: [{ key: 'player', label: 'Player', type: 'player', values: [['', 'From settings']] }],
    }), 'utf8').toString('base64url');
    const previous = { document: globalThis.document, location: globalThis.location, fetch: globalThis.fetch };
    t.after(() => {
        globalThis.document = previous.document;
        globalThis.location = previous.location;
        globalThis.fetch = previous.fetch;
    });
    globalThis.document = fakeDocument(config);
    globalThis.location = new URL('http://127.0.0.1/m/parry-tracker/player?player=13');
    globalThis.fetch = async () => ({
        ok: true,
        async json() { return { demo: true, match: null, state: null, settings: {}, players: [], clock: null }; },
    });
    const m = await connect();
    t.after(() => m.close());
    assert.equal(m.options.player, 13);
    globalThis.location = new URL('http://127.0.0.1/m/parry-tracker/player?player=0');
    const rejected = await connect();
    t.after(() => rejected.close());
    assert.equal(rejected.options.player, '');
});
