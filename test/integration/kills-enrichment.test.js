import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createDetectors, Engine, openDemo } from '@patrons-box/core';

for (const file of ['soultest.dem', 'livetest_partial.dem']) {
    test(`${file} kill enrichment includes ability, firstBlood, streak, and respawnDuration`, async () => {
        const engine = new Engine(createDetectors());
        const kills = [];
        engine.on('event', (event) => {
            if (event.type === 'kill') kills.push(event);
        });
        await engine.runDemo(openDemo(fileURLToPath(new URL(`../fixtures/${file}`, import.meta.url))));
        assert.ok(kills.length >= 1, 'expected at least one kill');
        for (const kill of kills) {
            assert.equal(typeof kill.victim, 'number');
            assert.ok('killer' in kill);
            assert.ok(Array.isArray(kill.assisters));
            assert.equal(typeof kill.firstBlood, 'boolean');
            assert.equal(typeof kill.victimStreak, 'number');
            assert.ok(Number.isInteger(kill.victimStreak) && kill.victimStreak >= 0);
            assert.ok(kill.killerAbilityId === null || Number.isInteger(kill.killerAbilityId));
            assert.ok(kill.killerAbility === null || typeof kill.killerAbility === 'string');
            assert.ok(kill.respawnDuration === null || (typeof kill.respawnDuration === 'number' && kill.respawnDuration > 0));
            // Existing fields remain present.
            assert.ok('souls' in kill);
            assert.ok('netWorth' in kill);
            assert.ok('victimTeam' in kill);
            assert.ok('tick' in kill);
            assert.ok('clock' in kill);
        }
        assert.ok(kills.some((kill) => kill.respawnDuration != null), 'expected respawnDuration on at least one kill');
        assert.ok(kills.some((kill) => kill.killerAbilityId != null), 'expected a killer ability id on at least one kill');
    });
}

test('soultest.dem first blood and respawn duration match fixture probe', async () => {
    const engine = new Engine(createDetectors());
    const kills = [];
    engine.on('event', (event) => {
        if (event.type === 'kill') kills.push(event);
    });
    await engine.runDemo(openDemo(fileURLToPath(new URL('../fixtures/soultest.dem', import.meta.url))));
    assert.equal(kills.length, 1);
    assert.equal(kills[0].firstBlood, true);
    assert.equal(kills[0].victimStreak, 0);
    assert.equal(kills[0].killerAbilityId, 2372182196);
    assert.equal(kills[0].respawnDuration, 8);
});
