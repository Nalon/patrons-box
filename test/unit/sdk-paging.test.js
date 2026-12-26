import assert from 'node:assert/strict';
import { test } from 'node:test';
import { everyRecord } from '../../packages/sdk/paging.js';

/** A paged read of `total` records, as the server answers it. Keeps what was asked. */
function source(total, change = () => {}) {
    const asked = [];
    const read = async ({ cursor, limit, forceRefresh }) => {
        asked.push({ cursor, limit, forceRefresh });
        const start = Number(cursor ?? 0);
        const next = start + limit;
        const page = { records: Array.from({ length: Math.min(limit, total - start) }, (_, i) => start + i), nextCursor: next < total ? String(next) : null, offset: start };
        return change(page, asked.length) ?? page;
    };
    return { asked, read };
}
const upTo = (total, from = 0) => Array.from({ length: total - from }, (_, i) => from + i);

test('everyRecord walks every page in order', async () => {
    for (const [total, pages] of [[0, 1], [1, 1], [2000, 1], [2001, 2], [4500, 3]]) {
        const { asked, read } = source(total);
        assert.deepEqual(await everyRecord(read), upTo(total));
        assert.equal(asked.length, pages);
        assert.ok(asked.every(({ limit }) => limit === 2000));
    }
    const { asked, read } = source(10);
    assert.deepEqual(await everyRecord(read, { limit: 3 }), upTo(10));
    assert.deepEqual(asked.map(({ cursor }) => cursor), [undefined, '3', '6', '9']);
});

test('everyRecord starts after a cursor, and bypasses the caches once', async () => {
    const { asked, read } = source(10);
    assert.deepEqual(await everyRecord(read, { after: '4', limit: 3, forceRefresh: true }), upTo(10, 4));
    assert.deepEqual(asked.map(({ cursor, forceRefresh }) => [cursor, forceRefresh]), [['4', true], ['7', false]]);
    assert.deepEqual(await everyRecord(source(10).read, { after: null }), upTo(10));
});

test('everyRecord rejects instead of returning part of the records', async () => {
    await assert.rejects(everyRecord(source(10).read, { limit: 3, maxPages: 3 }), /more than 3 pages of 3 records/);
    assert.equal((await everyRecord(source(9).read, { limit: 3, maxPages: 3 })).length, 9);
    // A cursor that leads back would never end.
    const stuck = source(10, (page) => { page.nextCursor = '3'; });
    await assert.rejects(everyRecord(stuck.read, { limit: 3 }), /does not move forward/);
    assert.equal(stuck.asked.length, 2);
    const circle = source(10, (page, call) => { page.nextCursor = call % 2 ? '3' : '6'; });
    await assert.rejects(everyRecord(circle.read, { limit: 3 }), /does not move forward/);
    // A server that does not understand a cursor answers with the first page again.
    const lost = source(10, (page, call) => call === 1 ? undefined : { ...page, records: [0, 1, 2], offset: 0 });
    await assert.rejects(everyRecord(lost.read, { limit: 3 }), /Invalid history cursor/);
    await assert.rejects(everyRecord(source(10, () => { throw new Error('offline'); }).read), /offline/);
});

test('everyRecord starts over when the match changes halfway, a few times', async () => {
    const changed = () => { throw Object.assign(new Error('changed'), { status: 409 }); };
    const once = source(10, (_, call) => { if (call === 2) changed(); });
    assert.deepEqual(await everyRecord(once.read, { limit: 4, forceRefresh: true }), upTo(10));
    assert.deepEqual(once.asked.map(({ cursor, forceRefresh }) => [cursor, forceRefresh]), [[undefined, true], ['4', false], [undefined, false], ['4', false], ['8', false]]);

    const always = source(10, (page) => { if (page.offset) changed(); });
    await assert.rejects(everyRecord(always.read, { limit: 4 }), { status: 409 });
    assert.equal(always.asked.length, 6);
    // The caller's cursor belongs to the old timeline, so starting over would skip records.
    const mine = source(10, changed);
    await assert.rejects(everyRecord(mine.read, { after: '4' }), { status: 409 });
    assert.equal(mine.asked.length, 1);
});
