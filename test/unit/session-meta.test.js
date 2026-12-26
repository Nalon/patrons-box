import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Session } from '@patrons-box/server/session';

function broadcast(t) {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-session-'));
    const session = new Session({ kind: 'broadcast', input: '123_456', dataDir, cdnBase: 'http://127.0.0.1:9/tv', moduleRegistry: { modules: new Map() } });
    session.agent.stream = () => null; // no network
    t.after(async () => { await session.stop(); rmSync(dataDir, { recursive: true, force: true }); });
    return { session, meta: () => JSON.parse(readFileSync(path.join(session.dir, 'meta.json'), 'utf8')) };
}

test('the timer saves meta.json only while the match runs, and module state always', (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const { session } = broadcast(t);
    const writeMeta = t.mock.method(session, 'writeMeta');
    const save = t.mock.method(session.modules, 'save');
    for (const [state, writes] of [['waiting', 3], ['streaming', 3], ['ended', 0], ['finished', 0], ['error', 0]]) {
        session._setStatus({ state });
        writeMeta.mock.resetCalls();
        save.mock.resetCalls();
        t.mock.timers.tick(3000);
        assert.equal(writeMeta.mock.callCount(), writes, state);
        assert.equal(save.mock.callCount(), 3, state);
    }
});

test('what a broadcast parses after it reports its end is saved', async (t) => {
    const { session, meta } = broadcast(t);
    session.engine.runBroadcast = async () => {
        session._setStatus({ state: 'ended' });
        assert.equal(meta().players, 0);
        session.engine.roster.set(1, { index: 1, name: 'Rook', team: 2 });
    };
    await session.run();
    assert.equal(meta().state, 'ended');
    assert.equal(meta().players, 1);
});
