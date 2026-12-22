import assert from 'node:assert/strict';
import { test } from 'node:test';
import { statsAsOf } from '../../packages/sdk/ui.js';

test('statsAsOf follows the match clock and hides when it is off or unknown', () => {
    const listeners = {};
    const client = { match: null, on: (name, fn) => { listeners[name] = fn; } };
    globalThis.location = { search: '' };
    try {
        const element = {};
        statsAsOf(client, element);
        assert.equal(element.hidden, true);
        client.match = { displayClock: 1325 };
        listeners.$match();
        assert.equal(element.hidden, false);
        assert.equal(element.innerHTML, 'Stats as of <b>22:05</b>');

        let moment = 60;
        const draw = statsAsOf(client, element, { at: () => moment });
        assert.equal(element.innerHTML, 'Stats as of <b>1:00</b>');
        moment = 61;
        draw();
        assert.equal(element.innerHTML, 'Stats as of <b>1:01</b>');

        globalThis.location = { search: '?clock=0' };
        statsAsOf(client, element);
        assert.equal(element.hidden, true);
    } finally {
        delete globalThis.location;
    }
});
