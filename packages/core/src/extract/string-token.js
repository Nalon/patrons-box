// CUtlStringToken: the game's 32-bit MurmurHash2 of a lower-case internal name (seed 0x31415926).
// Item and ability IDs in ItemPurchaseNotification, AbilitiesChanged, Damage and m_nSubclassID are these hashes.
export function stringToken(name, seed = 0x31415926) {
    const data = Buffer.from(String(name).toLowerCase());
    const m = 0x5bd1e995;
    let length = data.length;
    let hash = (seed ^ length) >>> 0;
    let offset = 0;
    while (length >= 4) {
        let k = data.readUInt32LE(offset);
        k = Math.imul(k, m);
        k ^= k >>> 24;
        k = Math.imul(k, m);
        hash = Math.imul(hash, m) ^ k;
        offset += 4;
        length -= 4;
    }
    /* eslint-disable no-fallthrough */
    switch (length) {
        case 3: hash ^= data[offset + 2] << 16;
        case 2: hash ^= data[offset + 1] << 8;
        case 1: hash ^= data[offset]; hash = Math.imul(hash, m);
    }
    /* eslint-enable no-fallthrough */
    hash ^= hash >>> 13;
    hash = Math.imul(hash, m);
    hash ^= hash >>> 15;
    return hash >>> 0;
}
