/**
 * SkyPilot v12 Bounded In-Memory SWR Cache (`fastCache.js`)
 *
 * - 2-minute default TTL for instant (`0ms`) navigation across Map ↔ Dashboard ↔ Spot ↔ Chat
 * - Deduplicates simultaneous in-flight GET requests (StrictMode-safe: one caller aborting never breaks another)
 * - Bounded LRU max size (`100` entries) so memory never grows unbounded
 */

const DEFAULT_TTL_MS = 120_000;
const MAX_ENTRIES = 100;

/** @type {Map<string, { data: any, ts: number }>} */
const cacheStore = new Map();

/** @type {Map<string, Promise<any>>} */
const inFlight = new Map();

function createAbortError() {
    const err = new Error('The operation was aborted.');
    err.name = 'AbortError';
    return err;
}

function touchEntry(key, entry) {
    cacheStore.delete(key);
    cacheStore.set(key, entry);
}

function evictIfNeeded() {
    while (cacheStore.size > MAX_ENTRIES) {
        const oldestKey = cacheStore.keys().next().value;
        if (oldestKey === undefined) break;
        cacheStore.delete(oldestKey);
    }
}

/**
 * Read a cached JSON payload if present and within `ttlMs` (0ms synchronous hit).
 */
export function getCachedJson(url, ttlMs = DEFAULT_TTL_MS) {
    if (!url) return null;
    const entry = cacheStore.get(url);
    if (!entry) return null;
    if (ttlMs > 0 && Date.now() - entry.ts > ttlMs) {
        cacheStore.delete(url);
        return null;
    }
    touchEntry(url, entry);
    return entry.data;
}

/**
 * Write a JSON payload into the bounded LRU cache.
 */
export function setCachedJson(url, data) {
    if (!url) return data;
    touchEntry(url, { data, ts: Date.now() });
    evictIfNeeded();
    return data;
}

/**
 * Evict cached entries matching `prefix` (or clear entire cache when omitted).
 */
export function invalidateCache(prefix = '') {
    if (!prefix) {
        cacheStore.clear();
        inFlight.clear();
        return;
    }
    for (const key of [...cacheStore.keys()]) {
        if (key.startsWith(prefix)) cacheStore.delete(key);
    }
    for (const key of [...inFlight.keys()]) {
        if (key.startsWith(prefix)) inFlight.delete(key);
    }
}

/**
 * Fetch JSON with 2-minute SWR in-memory caching + simultaneous in-flight deduplication.
 * Callers may pass an `AbortSignal`; aborting rejects only that caller without cancelling
 * shared in-flight requests for other mounted components or StrictMode remounts.
 */
export async function cachedFetchJson(
    url,
    { ttlMs = DEFAULT_TTL_MS, headers = undefined, signal = undefined, force = false, cacheKey = url } = {}
) {
    if (signal?.aborted) {
        throw createAbortError();
    }

    if (!force) {
        const hit = getCachedJson(cacheKey, ttlMs);
        if (hit !== null) return hit;
    }

    let promise = !force ? inFlight.get(cacheKey) : null;
    if (!promise) {
        promise = fetch(url, headers ? { headers } : undefined)
            .then(async (res) => {
                const text = await res.text().catch(() => '');
                let data = null;
                if (text) {
                    try {
                        data = JSON.parse(text);
                    } catch {
                        data = null;
                    }
                }
                if (!res.ok) {
                    const err = new Error(data?.error || `Request failed (${res.status})`);
                    err.status = res.status;
                    err.body = data;
                    throw err;
                }
                setCachedJson(cacheKey, data);
                return data;
            })
            .finally(() => {
                if (inFlight.get(cacheKey) === promise) {
                    inFlight.delete(cacheKey);
                }
            });
        inFlight.set(cacheKey, promise);
    }

    if (!signal) {
        return promise;
    }

    return new Promise((resolve, reject) => {
        if (signal.aborted) {
            reject(createAbortError());
            return;
        }
        const onAbort = () => reject(createAbortError());
        signal.addEventListener('abort', onAbort, { once: true });
        promise.then(
            (val) => {
                signal.removeEventListener('abort', onAbort);
                if (signal.aborted) reject(createAbortError());
                else resolve(val);
            },
            (err) => {
                signal.removeEventListener('abort', onAbort);
                reject(err);
            }
        );
    });
}
