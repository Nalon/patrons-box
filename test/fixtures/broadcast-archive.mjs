// Turns a .dem fixture into a broadcast archive (recording/fragments/), so tests can read one through the real parser
// without a recorded match. A .dem and a broadcast carry the same commands; only the framing differs
// (docs/broadcast-stream.md, section 4.1).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import snappy from 'snappyjs'; // a dependency of deadem

const FRAGMENT_TICKS = 3 * 64;
const COMPRESSED = 64;
const DEM = { STOP: 0, FILE_INFO: 2, SYNC_TICK: 3, PACKET: 7, SIGNON_PACKET: 8 };
const NET_TICK = 4;
// What makes up the game state, as opposed to events: string tables and entities.
const STATE = new Set([44, 45, 51, 55]);

/** Varints and byte strings at any bit offset, lowest bit first. */
class Bits {
    constructor(buffer = Buffer.alloc(1 << 16)) { this.buffer = buffer; this.at = 0; }

    get left() { return this.buffer.length * 8 - this.at; }

    read(count) {
        let value = 0;
        for (let i = 0; i < count; i++, this.at++) value += ((this.buffer[this.at >> 3] >> (this.at & 7)) & 1) * 2 ** i;
        return value;
    }

    write(value, count) {
        if (this.left < count) this.buffer = Buffer.concat([this.buffer, Buffer.alloc(this.buffer.length)]);
        for (let i = 0; i < count; i++, this.at++) this.buffer[this.at >> 3] |= (Math.floor(value / 2 ** i) & 1) << (this.at & 7);
    }

    readVarint() {
        for (let value = 0, shift = 0; ; shift += 7) {
            const byte = this.read(8);
            value += (byte & 127) * 2 ** shift;
            if (byte < 128) return value;
        }
    }

    writeVarint(value) {
        for (; value > 127; value = Math.floor(value / 128)) this.write((value & 127) | 128, 8);
        this.write(value, 8);
    }

    /** Message types: 4 low bits, 2 bits for the size of the rest, the rest. */
    readType() {
        const low = this.read(6);
        return (low & 15) + this.read([0, 4, 8, 28][low >> 4]) * 16;
    }

    writeType(type) {
        const rest = type >> 4;
        const size = rest === 0 ? 0 : rest < 16 ? 1 : rest < 256 ? 2 : 3;
        this.write((type & 15) | (size << 4), 6);
        this.write(rest, [0, 4, 8, 28][size]);
    }

    done() { return this.buffer.subarray(0, Math.ceil(this.at / 8)); }
}

function* commands(file) {
    const demo = readFileSync(file);
    let offset = 16;
    const varint = () => {
        for (let value = 0, shift = 0; ; shift += 7) {
            const byte = demo[offset++];
            value += (byte & 127) * 2 ** shift;
            if (byte < 128) return value;
        }
    };
    while (offset < demo.length) {
        const [flags, tick, size] = [varint(), varint(), varint()];
        const type = flags & ~COMPRESSED;
        if (offset + size > demo.length || type === DEM.STOP) return;
        let payload = demo.subarray(offset, offset += size);
        if (flags & COMPRESSED) payload = Buffer.from(snappy.uncompress(payload));
        // A .dem wraps packets in a protobuf message with one field (tag, length, data). A broadcast doesn't.
        if (type === DEM.PACKET || type === DEM.SIGNON_PACKET) {
            const wrapper = new Bits(payload.subarray(1));
            const length = wrapper.readVarint();
            const start = 1 + wrapper.at / 8;
            payload = payload.subarray(start, start + length);
        }
        yield { type, tick, payload };
    }
}

function frame({ type, tick, payload }) {
    const header = Buffer.alloc(10);
    header.writeUInt8(type, 0);
    header.writeUInt32LE(tick, 1);
    header.writeUInt32LE(payload.length, 6);
    return Buffer.concat([header, payload]);
}

/** The state left by a run of packets as one packet: what a keyframe is, without the events along the way. */
function collapse(packets) {
    const state = [];
    let tick;
    for (const { payload } of packets) {
        const bits = new Bits(payload);
        while (bits.left >= 8) {
            const type = bits.readType();
            const data = Array.from({ length: bits.readVarint() }, () => bits.read(8));
            if (type === NET_TICK) tick = { type, data };
            else if (STATE.has(type)) state.push({ type, data });
        }
    }
    const out = new Bits();
    for (const { type, data } of [tick, ...state]) {
        out.writeType(type);
        out.writeVarint(data.length);
        for (const byte of data) out.write(byte, 8);
    }
    return { ...packets.at(-1), payload: out.done() };
}

/**
 * Writes `<match>/recording/fragments/` from a demo, starting at fragment 1. `gap: { from, to }` leaves out deltas
 * `from` to `to - 1`; `keyframe: false` also leaves out the full fragment that a live recording saves after a gap.
 * @returns {{ last: number }} the last fragment
 */
export function writeBroadcastArchive(demo, match, { gap, keyframe = true } = {}) {
    const dir = path.join(match, 'recording', 'fragments');
    mkdirSync(dir, { recursive: true });
    const save = (name, list) => writeFileSync(path.join(dir, `${name}.bin`), Buffer.concat(list.map(frame)));

    const start = [];
    const fragments = [];
    let playing = false;
    for (const command of commands(demo)) {
        if (command.type === DEM.SYNC_TICK) playing = true;
        else if (playing && command.type === DEM.PACKET) (fragments[Math.floor(command.tick / FRAGMENT_TICKS) + 1] ??= []).push(command);
        else if (command.type !== DEM.FILE_INFO) start.push(command);
    }
    save('0_start', start);
    save('1_full', [fragments[1].shift()]); // the first packet has every entity
    fragments.forEach((packets, n) => { if (!gap || n < gap.from || n >= gap.to) save(`${n}_delta`, packets); });
    if (gap && keyframe) save(`${gap.to}_full`, [collapse(fragments.slice(gap.from, gap.to).flat())]);
    return { last: fragments.length - 1 };
}
