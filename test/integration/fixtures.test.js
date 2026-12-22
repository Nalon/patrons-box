import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createDetectors, Engine, openDemo } from '@patrons-box/core';

for (const { file, amount } of [
    { file: 'soultest.dem', amount: 126 },
    { file: 'livetest_partial.dem', amount: 1430 },
]) {
    test(`${file} parses the recorded soul-bag pickup`, async () => {
        const engine = new Engine(createDetectors());
        const events = [];
        engine.on('event', (event) => events.push(event));
        const input = fileURLToPath(new URL(`../fixtures/${file}`, import.meta.url));
        await engine.runDemo(openDemo(input));
        assert.ok(events.some((event) => event.type === 'bag_drop' && event.amount === amount), 'expected a bag drop');
        assert.ok(events.some((event) => event.type === 'bag_claim' && event.amount === amount && event.outcome === 'stolen' && event.confirmed), 'expected a confirmed steal');
    });
}
