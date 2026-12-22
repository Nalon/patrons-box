import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createDetectors, Engine, openDemo, StandardExtractor } from '@patrons-box/core';

function extractObjectives(file) {
    const engine = new Engine(createDetectors());
    const objectives = [];
    new StandardExtractor(engine, (item, event) => {
        if (item === 'objectives') objectives.push(event);
    });
    return engine.runDemo(openDemo(fileURLToPath(new URL(`../fixtures/${file}`, import.meta.url)))).then(() => objectives);
}

test('livetest_partial.dem emits urn_spawn for the grounded Idol', async () => {
    const objectives = await extractObjectives('livetest_partial.dem');
    const existing = objectives.filter((e) => e.type === 'objective' || e.type === 'objective_state');
    const urn = objectives.filter((e) => String(e.type).startsWith('urn_'));
    assert.ok(existing.length > 0, 'existing objective records still present');
    assert.ok(urn.some((e) => e.type === 'urn_spawn'), 'expected urn_spawn');
    for (const event of urn) {
        assert.ok('carrier' in event);
        assert.ok('carrierTeam' in event);
        assert.ok('urnPos' in event);
        assert.ok('dropOffPos' in event);
        assert.ok('currencyValue' in event);
        assert.ok('tick' in event);
        assert.ok('clock' in event);
    }
    const spawn = urn.find((e) => e.type === 'urn_spawn');
    assert.equal(spawn.carrier, null);
    assert.equal(spawn.currencyValue, 950);
    assert.ok(spawn.urnPos && Number.isInteger(spawn.urnPos.x));
});

test('soultest.dem has no Idol pickup and emits no urn lifecycle', async () => {
    const objectives = await extractObjectives('soultest.dem');
    const urn = objectives.filter((e) => String(e.type).startsWith('urn_'));
    assert.equal(urn.length, 0);
    assert.ok(objectives.some((e) => e.type === 'objective' || e.type === 'objective_state'));
});
