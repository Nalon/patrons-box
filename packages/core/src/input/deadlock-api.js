// Narrow HTTP client for the community Deadlock API (api.deadlock-api.com).
// Every runtime call to that host should go through DeadlockApi so timeouts, Retry-After
// backoff, and query defaults (disable_steam on salt previews) live in one place.
// Steam Community vanity XML is separate (resolveSteamVanity) — it is not this API.

const DEFAULT_BASE = 'https://api.deadlock-api.com';
const DEFAULT_TIMEOUT_MS = 30_000;
const RETRY_STATUSES = new Set([429, 503, 504]);

/** Interactive (resolve/preview) total sleep budget before failing fast. */
export const INTERACTIVE_MAX_BACKOFF_MS = 10_000;
/** Background queue downloads may wait longer on 429/503/504. */
export const BACKGROUND_MAX_BACKOFF_MS = 120_000;

/** SteamID64 = account_id + this offset (Valve's standard conversion). */
export const STEAM_ID64_OFFSET = 76561197960265728n;

const failed = (status, message, extras = {}) => Object.assign(new Error(message, { cause: extras.cause }), {
    status,
    code: extras.code,
    retryAfterSeconds: extras.retryAfterSeconds,
    logDetail: extras.logDetail,
});

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Parse Retry-After as seconds or HTTP-date; returns milliseconds, or null when missing/invalid. */
export function parseRetryAfter(value, now = Date.now()) {
    if (value == null || value === '') return null;
    const text = String(value).trim();
    if (/^\d+$/.test(text)) {
        const seconds = Number(text);
        return Number.isFinite(seconds) && seconds >= 0 ? Math.min(seconds * 1000, 120_000) : null;
    }
    const when = Date.parse(text);
    if (!Number.isFinite(when)) return null;
    return Math.max(0, Math.min(when - now, 120_000));
}

export function accountIdToSteamId64(accountId) {
    const id = typeof accountId === 'bigint' ? accountId : BigInt(String(accountId).trim());
    if (id < 0n) throw failed(400, 'account ID must be a non-negative integer');
    return (id + STEAM_ID64_OFFSET).toString();
}

export function steamId64ToAccountId(steamId64) {
    const id = typeof steamId64 === 'bigint' ? steamId64 : BigInt(String(steamId64).trim());
    const account = id - STEAM_ID64_OFFSET;
    if (account < 0n) throw failed(400, 'SteamID64 is below the account ID range');
    return account.toString();
}

function buildUrl(base, path, query) {
    const url = new URL(path.replace(/^\//, ''), base.endsWith('/') ? base : `${base}/`);
    if (query && typeof query === 'object') {
        for (const [key, value] of Object.entries(query)) {
            if (value == null || value === '') continue;
            url.searchParams.set(key, String(value));
        }
    }
    return url;
}

function rateLimited(retryAfterMs, logDetail) {
    const retryAfterSeconds = Math.max(1, Math.ceil((retryAfterMs ?? 30_000) / 1000));
    return failed(429, `The upstream API is rate limiting requests. Try again in ${retryAfterSeconds} s.`, {
        code: 'rate_limited',
        retryAfterSeconds,
        logDetail,
    });
}

/**
 * Deadlock API adapter. Inject `fetch` in tests; production uses globalThis.fetch.
 * Replacing this host later should only require changing this module's callers' wiring.
 */
export class DeadlockApi {
    /**
     * @param {{
     *   baseUrl?: string,
     *   timeoutMs?: number,
     *   fetch?: typeof fetch,
     *   maxAttempts?: number,
     *   maxBackoffMs?: number,
     *   sleep?: (ms: number) => Promise<void>,
     * }} [options]
     */
    constructor(options = {}) {
        this.baseUrl = options.baseUrl ?? DEFAULT_BASE;
        this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
        this.maxAttempts = options.maxAttempts ?? 4;
        this.maxBackoffMs = options.maxBackoffMs ?? INTERACTIVE_MAX_BACKOFF_MS;
        this._fetch = options.fetch;
        this._sleep = options.sleep ?? sleep;
    }

    fetchImpl(...args) {
        const run = this._fetch ?? globalThis.fetch;
        return run(...args);
    }

    /**
     * GET (or other method) against the Deadlock API with timeout and Retry-After backoff.
     * Interactive calls (default) cap total sleep around 10 s and fail fast when Retry-After
     * exceeds the remaining budget. Background downloads pass a larger `maxBackoffMs`.
     */
    async request(path, {
        query,
        method = 'GET',
        headers,
        timeoutMs = this.timeoutMs,
        maxAttempts = this.maxAttempts,
        maxBackoffMs = this.maxBackoffMs,
        signal,
    } = {}) {
        const url = buildUrl(this.baseUrl, path, query);
        let attempt = 0;
        let slept = 0;
        let lastError;
        while (attempt < maxAttempts) {
            attempt += 1;
            const timed = signal ?? AbortSignal.timeout(timeoutMs);
            let response;
            try {
                response = await this.fetchImpl(url, { method, headers, signal: timed });
            } catch (error) {
                lastError = failed(502, `could not reach the Deadlock API (${error.message})`, {
                    code: 'upstream_unavailable',
                    cause: error,
                    logDetail: error.message,
                });
                const wait = Math.min(250 * (2 ** (attempt - 1)), 8_000);
                const remaining = maxBackoffMs - slept;
                if (attempt >= maxAttempts || wait > remaining) throw lastError;
                await this._sleep(wait);
                slept += wait;
                continue;
            }
            if (RETRY_STATUSES.has(response.status)) {
                const retryAfterMs = parseRetryAfter(response.headers.get('retry-after'))
                    ?? Math.min(250 * (2 ** (attempt - 1)), 8_000);
                const remaining = maxBackoffMs - slept;
                const failFast = attempt >= maxAttempts || retryAfterMs > remaining || remaining <= 0;
                if (failFast) {
                    // Real 429s (and fail-fast when Retry-After exceeds the budget) surface as
                    // rate_limited. Exhausted 503/504 without a long Retry-After stay 502.
                    if (response.status === 429 || retryAfterMs > remaining || remaining <= 0) {
                        throw rateLimited(retryAfterMs, `Deadlock API ${path} answered HTTP ${response.status}`);
                    }
                    throw failed(
                        502,
                        `Deadlock API ${path} answered HTTP ${response.status}`,
                        {
                            code: 'upstream_unavailable',
                            logDetail: `Deadlock API ${path} answered HTTP ${response.status}`,
                        },
                    );
                }
                await this._sleep(retryAfterMs);
                slept += retryAfterMs;
                continue;
            }
            return response;
        }
        throw lastError ?? failed(502, 'could not reach the Deadlock API', { code: 'upstream_unavailable' });
    }

    async requestJson(path, options) {
        const response = await this.request(path, options);
        if (!response.ok) {
            if (response.status === 429) {
                throw rateLimited(
                    parseRetryAfter(response.headers.get('retry-after')),
                    `Deadlock API ${path} answered HTTP 429`,
                );
            }
            throw failed(
                response.status === 404 || response.status === 410 ? 404 : 502,
                `Deadlock API ${path} answered HTTP ${response.status}`,
                {
                    code: response.status === 404 || response.status === 410 ? 'not_found' : 'upstream_unavailable',
                    logDetail: `Deadlock API ${path} answered HTTP ${response.status}`,
                },
            );
        }
        try {
            return await response.json();
        } catch (error) {
            throw failed(502, `the Deadlock API sent an answer that can't be read (${error.message})`, {
                code: 'upstream_unavailable',
                cause: error,
                logDetail: error.message,
            });
        }
    }

    /**
     * Match replay salts. Always passes disable_steam=true.
     * Preview/interactive callers should pass `{ interactive: true }` for the 10 s backoff cap;
     * background downloads omit it and may wait longer.
     */
    async matchSalts(matchId, { disableSteam = true, timeoutMs, interactive = false } = {}) {
        const id = String(matchId ?? '').trim();
        if (!/^\d{1,12}$/.test(id)) throw failed(400, 'match ID must be a number, e.g. 151783842');
        const query = disableSteam ? { disable_steam: 'true' } : undefined;
        const response = await this.request(`/v1/matches/${id}/salts`, {
            query,
            timeoutMs,
            maxBackoffMs: interactive ? INTERACTIVE_MAX_BACKOFF_MS : BACKGROUND_MAX_BACKOFF_MS,
        });
        if (response.status === 429) {
            throw rateLimited(
                parseRetryAfter(response.headers.get('retry-after')),
                `Deadlock API /v1/matches/${id}/salts answered HTTP 429`,
            );
        }
        if (!response.ok) {
            throw failed(
                response.status === 404 || response.status === 410 ? 404 : 502,
                `no replay found for match ${id} (Deadlock API: HTTP ${response.status}). Download it in the game client and load the .dem file instead`,
                {
                    code: response.status === 404 || response.status === 410 ? 'not_found' : 'upstream_unavailable',
                    logDetail: `Deadlock API /v1/matches/${id}/salts answered HTTP ${response.status}`,
                },
            );
        }
        try {
            return await response.json();
        } catch (error) {
            throw failed(502, `the Deadlock API sent an answer that can't be read (${error.message})`, {
                code: 'upstream_unavailable',
                cause: error,
                logDetail: error.message,
            });
        }
    }

    /** Newest-first match history for one account. No pagination. */
    async playerMatchHistory(accountId, options) {
        const id = String(accountId ?? '').trim();
        if (!/^\d{1,12}$/.test(id)) throw failed(400, 'account ID must be a number');
        const data = await this.requestJson(`/v1/players/${id}/match-history`, {
            maxBackoffMs: INTERACTIVE_MAX_BACKOFF_MS,
            ...options,
        });
        return Array.isArray(data) ? data : [];
    }

    /** Steam persona cards for one or more account IDs. */
    async steamProfiles(accountIds, options) {
        const ids = [...new Set((Array.isArray(accountIds) ? accountIds : [accountIds])
            .map((value) => String(value ?? '').trim())
            .filter((value) => /^\d{1,12}$/.test(value)))];
        if (!ids.length) return [];
        const data = await this.requestJson('/v1/players/steam', {
            maxBackoffMs: INTERACTIVE_MAX_BACKOFF_MS,
            ...options,
            query: { account_ids: ids.join(',') },
        });
        return Array.isArray(data) ? data : [];
    }

    /** Fuzzy persona search. */
    async steamSearch(searchQuery, { limit = 20, minMatchesPlayedLast30d = 0, ...options } = {}) {
        const q = String(searchQuery ?? '').trim();
        if (!q) return [];
        const data = await this.requestJson('/v1/players/steam-search', {
            maxBackoffMs: INTERACTIVE_MAX_BACKOFF_MS,
            ...options,
            query: {
                search_query: q,
                limit,
                min_matches_played_last_30d: minMatchesPlayedLast30d,
            },
        });
        return Array.isArray(data) ? data : [];
    }

    /** Public hero list (asset catalogue). */
    async assetsHeroes(options) {
        const data = await this.requestJson('/v1/assets/heroes', {
            timeoutMs: options?.timeoutMs ?? 10_000,
            maxBackoffMs: BACKGROUND_MAX_BACKOFF_MS,
            ...options,
        });
        return Array.isArray(data) ? data : [];
    }

    /** Public item / ability list (asset catalogue). */
    async assetsItems(options) {
        const data = await this.requestJson('/v1/assets/items', {
            timeoutMs: options?.timeoutMs ?? 10_000,
            maxBackoffMs: BACKGROUND_MAX_BACKOFF_MS,
            ...options,
        });
        return Array.isArray(data) ? data : [];
    }
}

/** Shared process-wide client. Tests should construct their own DeadlockApi with a mock fetch. */
export const deadlockApi = new DeadlockApi();

/**
 * Resolve a Steam vanity URL slug via Steam Community public profile XML.
 * Unknown vanity returns `{ error: '…' }` (HTTP 200 with `<error>`).
 * Rate limits throw status 429 with `code: 'rate_limited'` and `retryAfterSeconds`.
 * @returns {Promise<{ steamId64: string } | { error: string, code?: string }>}
 */
export async function resolveSteamVanity(vanity, { fetch: fetchImpl, timeoutMs = 15_000 } = {}) {
    const slug = String(vanity ?? '').trim().replace(/^\/+|\/+$/g, '');
    if (!slug || /[^\w-]/.test(slug)) {
        return { error: 'That Steam vanity name is not valid.', code: 'bad_request' };
    }
    const run = fetchImpl ?? ((...args) => globalThis.fetch(...args));
    const url = `https://steamcommunity.com/id/${encodeURIComponent(slug)}/?xml=1`;
    let response;
    try {
        response = await run(url, {
            headers: { accept: 'application/xml,text/xml,*/*' },
            signal: AbortSignal.timeout(timeoutMs),
        });
    } catch (error) {
        throw failed(502, `could not reach Steam Community (${error.message})`, {
            code: 'upstream_unavailable',
            cause: error,
            logDetail: error.message,
        });
    }
    if (response.status === 429) {
        const retryAfterMs = parseRetryAfter(response.headers.get('retry-after')) ?? 30_000;
        throw rateLimited(retryAfterMs, `Steam Community vanity lookup answered HTTP 429`);
    }
    const text = await response.text();
    const err = /<error><!\[CDATA\[(.*?)\]\]><\/error>|<error>(.*?)<\/error>/i.exec(text);
    if (err) {
        return { error: 'No Steam profile matches that vanity URL.', code: 'vanity_not_found' };
    }
    const id = /<steamID64>(\d{10,20})<\/steamID64>/i.exec(text);
    if (!id) {
        if (!response.ok) {
            throw failed(502, `Steam Community answered HTTP ${response.status}`, {
                code: 'upstream_unavailable',
                logDetail: `Steam Community vanity lookup answered HTTP ${response.status}`,
            });
        }
        return { error: 'No Steam profile matches that vanity URL.', code: 'vanity_not_found' };
    }
    return { steamId64: id[1] };
}
