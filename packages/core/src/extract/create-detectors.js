import { KillDetector } from './kills.js';
import { RosterDetector } from './roster.js';
import { SoulBagDetector } from './soul-bags.js';

export function createDetectors() {
    // Add new detectors here: every one of them feeds the same event stream.
    return [new RosterDetector(), new SoulBagDetector(), new KillDetector()];
}
