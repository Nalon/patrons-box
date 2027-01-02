// @ts-check
/**
 * SteamID64 / Deadlock account-id helpers for module settings and roster matching.
 *
 * Deadlock `players.accountId` is the 32-bit Steam account id as text (not SteamID64).
 * Settings may accept either form; convert with the public SteamID64 offset.
 */

/** Steam universe offset: SteamID64 = accountId + STEAM_ID64_OFFSET. */
export const STEAM_ID64_OFFSET = 76561197960265728n;

/**
 * Parse a SteamID64 or account-id string/number into the account-id string used in extracts.
 * Returns null when the value is empty or not a positive integer (or SteamID64 in range).
 * @param {unknown} value
 * @returns {string | null}
 */
export function parseAccountId(value) {
    if (value == null) return null;
    const raw = String(value).trim();
    if (!raw || !/^\d+$/.test(raw)) return null;
    let id;
    try {
        id = BigInt(raw);
    } catch {
        return null;
    }
    if (id <= 0n) return null;
    // SteamID64 for individual accounts sits above the universe offset.
    if (id >= STEAM_ID64_OFFSET) id -= STEAM_ID64_OFFSET;
    if (id <= 0n || id > 0xffffffffn) return null;
    return id.toString();
}

/**
 * SteamID64 string for an account id, or null when invalid.
 * @param {unknown} accountId
 * @returns {string | null}
 */
export function toSteamId64(accountId) {
    const account = parseAccountId(accountId);
    if (account == null) return null;
    return (BigInt(account) + STEAM_ID64_OFFSET).toString();
}

/** Default tracked player for I Hate Supertf (Steam account 85809870 / SteamID64 76561198046075598). */
export const DEFAULT_TRACKED_ACCOUNT_ID = '85809870';
export const DEFAULT_TRACKED_STEAM_ID64 = '76561198046075598';
