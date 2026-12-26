// @ts-check
import { BagStats } from './bag-stats.js';

export default function setup(mod) {
    let stats = new BagStats();
    const save = () => mod.setState(() => stats.snapshot());
    const tally = (event) => { if (stats.apply(event)) save(); };
    const manual = (type, data, event) => {
        stats.apply({ ...data, type, tick: event.tick, clock: event.clock });
        save();
    };

    mod.on('match', (event) => { if (event.type === 'match') tally(event); });
    mod.on('players', (event) => { if (event.type === 'player') tally(event); });
    mod.on('kills', tally);
    mod.on('soul_bags', tally);
    mod.reset(() => { stats = new BagStats(); save(); });
    mod.command('tally_reset', (data, event) => manual('tally_reset', data, event), () => ({}));
    mod.command('tally_correction', (data, event) => manual('tally_correction', data, event), ({ player, field, delta } = {}) => {
        BagStats.checkCorrection(field);
        if (!Number.isInteger(player) || player < 1 || player > 12) throw new Error('select a player from 1 to 12');
        if (!Number.isFinite(delta) || !delta) throw new Error('delta must be a non-zero number');
        return { player, field, delta };
    });
    mod.export('tallies', BagStats.csvFrom);
    save();
}
