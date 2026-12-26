// Loaded into the server with `--import`: answers the replay lookup and download from a JSON file, so tests decide what
// Valve and the Deadlock API say and nothing is downloaded. Read on every request, so a test can change its mind.
//   { "lookup": <reply>, "replay": <reply> }, a reply being { status?, json?, file? } or { "network": "<error message>" }
import { readFileSync } from 'node:fs';

const real = globalThis.fetch;

globalThis.fetch = async (input, options) => {
    const { hostname } = new URL(String(input));
    const kind = hostname === 'api.deadlock-api.com' ? 'lookup' : hostname.endsWith('.valve.net') ? 'replay' : null;
    if (!kind) return real(input, options);
    const { network, status = 200, json, file } = JSON.parse(readFileSync(process.env.STUB_REPLAY_FETCH, 'utf8'))[kind];
    if (network) throw new TypeError(network);
    return new Response(file ? readFileSync(file) : JSON.stringify(json ?? {}), { status });
};
