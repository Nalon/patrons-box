import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { deadlockApi, fetchReplay, replayFile } from '@patrons-box/core';

function prepare(t, answer) {
    const data = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-fetch-'));
    t.after(() => rmSync(data, { recursive: true, force: true }));
    const requests = [];
    const previousAttempts = deadlockApi.maxAttempts;
    const previousSleep = deadlockApi._sleep;
    deadlockApi.maxAttempts = 1; // keep status-mapping checks snappy; backoff is covered in deadlock-api.test.js
    deadlockApi._sleep = async () => {};
    t.after(() => {
        deadlockApi.maxAttempts = previousAttempts;
        deadlockApi._sleep = previousSleep;
    });
    t.mock.method(globalThis, 'fetch', async (url) => {
        requests.push(String(url));
        return answer(String(url).includes('deadlock-api') ? 'lookup' : 'replay');
    });
    return { data, requests };
}
const found = () => Response.json({ cluster_id: 1, replay_salt: 2 });

test('fetchReplay errors carry the HTTP status that describes them', async (t) => {
    let answers;
    const { data } = prepare(t, (kind) => answers[kind]());
    const network = () => { throw new TypeError('fetch failed'); };
    const status = (code) => () => new Response('', { status: code });
    for (const [expected, reply] of [
        [429, { lookup: status(429) }], [404, { lookup: status(404) }], [502, { lookup: status(500) }], [502, { lookup: network }],
        [502, { lookup: () => new Response('<html>') }], [404, { lookup: () => Response.json({}) }],
        [404, { lookup: found, replay: status(404) }], [404, { lookup: found, replay: status(410) }], [502, { lookup: found, replay: status(502) }], [502, { lookup: found, replay: network }],
        [502, { lookup: found, replay: () => new Response(new ReadableStream({ pull(controller) { controller.error(new Error('cut off')); } })) }],
    ]) {
        answers = reply;
        await assert.rejects(fetchReplay(data, 5), (error) => error.status === expected && error.message.length > 0, JSON.stringify([expected, Object.keys(reply)]));
        assert.deepEqual(readdirSync(path.join(data, '_replays')), [], 'nothing half-downloaded stays');
    }
    await assert.rejects(fetchReplay(data, 'x'), { status: 400 });
});

test('two callers that want the same replay share one download', async (t) => {
    const { data, requests } = prepare(t, (kind) => (kind === 'lookup' ? found() : new Response('replay')));
    const seen = [[], []];
    const files = await Promise.all(seen.map((stages) => fetchReplay(data, 5, ({ stage }) => stages.push(stage))));
    assert.deepEqual(files, [replayFile(data, 5), replayFile(data, 5)]);
    assert.equal(readFileSync(files[0], 'utf8'), 'replay');
    assert.equal(requests.length, 2, 'one lookup, one download');
    assert.match(requests[0], /disable_steam=true/);
    for (const stages of seen) assert.deepEqual([stages[0], stages.at(-1)], ['lookup', 'ready']);

    await fetchReplay(data, 5);
    assert.equal(requests.length, 2, 'it is on disk now');
});
