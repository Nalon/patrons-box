const PAGE_SIZE = 2000; // the most one request returns
const MAX_PAGES = 1000;
const ATTEMPTS = 3;

/**
 * Every record of a paged read, oldest first. Rejects rather than return only some of them.
 * `read` gets `{ cursor, limit, forceRefresh }` and resolves with one page: `{ records, nextCursor }`.
 */
export async function everyRecord(read, { after, limit = PAGE_SIZE, maxPages = MAX_PAGES, forceRefresh = false } = {}) {
    for (let attempt = 1; ; attempt++) {
        try {
            return await walk(read, { after, limit, maxPages, forceRefresh: forceRefresh && attempt === 1 });
        } catch (error) {
            // The match was switched, rewound or read again halfway: start over in the new timeline. A caller's own
            // cursor belongs to the old one, so then only the caller can.
            if (error.status !== 409 || after != null || attempt === ATTEMPTS) throw error;
        }
    }
}

async function walk(read, { after, limit, maxPages, forceRefresh }) {
    const records = [];
    const seen = new Set([after]);
    let cursor = after;
    for (let pages = 0; pages < maxPages; pages++) {
        const page = await read({ cursor, limit, forceRefresh: forceRefresh && pages === 0 });
        // No page after another one starts at the first record: the server could not read the cursor.
        if (cursor != null && page.offset === 0) throw new Error('Invalid history cursor');
        for (const record of page.records) records.push(record);
        cursor = page.nextCursor;
        if (cursor == null) return records;
        if (seen.has(cursor)) throw new Error('The history cursor does not move forward');
        seen.add(cursor);
    }
    throw new Error(`The history has more than ${maxPages} pages of ${limit} records. Narrow from/to, or raise maxPages`);
}
