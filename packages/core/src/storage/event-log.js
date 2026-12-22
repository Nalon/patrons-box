// Appends every detected event to <match>/events.jsonl as soon as it is detected (not delayed by
// clock sync). This is the feed for recaps, analysis and other tools (docs/broadcast-stream.md, section 1b).
// The file is rewritten per run: after a restart the archive is re-parsed and events are regenerated.
import { createWriteStream, mkdirSync } from 'node:fs';
import path from 'node:path';

export class EventLog {
    constructor(match) {
        this.file = path.join(match, 'events.jsonl');
        mkdirSync(match, { recursive: true });
        this.out = createWriteStream(this.file, { flags: 'w' });
    }
    write(event) { if (!this.closed) this.out.write(JSON.stringify(event) + '\n'); }
    close() { this.closed = true; this.out.end(); }
}
