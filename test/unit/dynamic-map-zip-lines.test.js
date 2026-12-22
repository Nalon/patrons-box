import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apply, emptyState, zipLinks } from '../../modules/dynamic-map/sources/map-state.js';

test('only zip line connections both nodes list are drawn', () => {
    const state = emptyState();
    const serial = 572 << 14; // entity handles carry a serial above the 14-bit index
    const node = (entity, position, ...next) => apply(state, 'zip_nodes', {
        type: 'entity_change', tick: 1, clock: 0, entity,
        data: { position, m_iPrimaryLane: 4, 'm_vecConnections.0000': serial + next[0], ...(next[1] && { 'm_vecConnections.0001': serial + next[1] }) },
    });
    // A line 1-2-3-4. As in match 158076848, its ends list node 3 in their unused connection.
    node(1, [-1280, -10774, 0], 2, 3);
    node(2, [-1280, -9616, 0], 1, 3);
    node(3, [-1280, -9319, 0], 2, 4);
    node(4, [-1280, -9000, 0], 3);
    node(9, [1280, 10784, 0], 8, 3);
    node(8, [1280, 9616, 0], 9);
    assert.deepEqual(zipLinks(state.zipGeo), [[1, 2], [2, 3], [3, 4], [8, 9]]);
});
