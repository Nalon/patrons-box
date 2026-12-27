// @ts-check
// Builds the dynamic map's game state in match order and saves a keyframe of it every KEYFRAME seconds of match
// clock. A page shows any moment by loading the last keyframe at or before it and replaying the records after the
// keyframe's tick (sources/main.js). The static zip line geometry goes in the module state (m.state.zipGeo).
//
// Hero keyframes carry `z` via snapshot()/apply() once positions rows include it. Older stored keyframes that
// omit `z` stay valid: motion and render treat missing z as unknown until the next positions record arrives.
import { apply, emptyState, ITEMS, settle, snapshot } from '../sources/map-state.js';

const KEYFRAME = 10; // match seconds between keyframes

/** @typedef {{ zipGeo: ReturnType<typeof emptyState>['zipGeo'], keyframeSeconds: number }} State  what pages read as m.state */

/** @param {import('/sdk/module.js').LogicApi} mod */
export default function setup(mod) {
    let state = emptyState();
    let bucket = null;
    let zipDirty = false;
    let hasKeyframe = false;

    const publish = () => mod.setState({ zipGeo: state.zipGeo, keyframeSeconds: KEYFRAME });

    for (const item of ITEMS) {
        mod.on(item, (record) => {
            const clock = record.clock;
            if (record.tick > state.tick && zipDirty) {
                publish();
                zipDirty = false;
            }
            if (clock != null && record.tick > state.tick) {
                const next = Math.floor(clock / KEYFRAME);
                // Close the previous tick before saving, including its pregame data on the first frame.
                if (state.clock != null && (!hasKeyframe || next !== bucket)) {
                    settle(state);
                    mod.emit('keyframe', { state: snapshot(state) }, state.tick);
                    hasKeyframe = true;
                }
                bucket = next;
            }
            if (item === 'zip_nodes') {
                const data = record.data ?? {};
                zipDirty ||= record.type === 'entity_removed' || !state.zipGeo[record.entity] ||
                    ['position', 'm_iPrimaryLane', 'm_vecConnections.0000', 'm_vecConnections.0001'].some((key) => key in data);
            }
            apply(state, item, record);
        });
    }

    mod.reset(() => { state = emptyState(); bucket = null; hasKeyframe = false; zipDirty = false; publish(); });
}
