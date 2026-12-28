/**
 * Plan B — Server-Sponsored Free Tier (`gemini-3.5-flash-lite`)
 *
 * Gives zero-setup visitors (iPhone, Android, Safari, Firefox, Chrome) fast,
 * shared-cached AI verdicts and chat using the server's `GEMINI_API_KEY` (when configured),
 * protected by:
 *  - Locked strictly to `gemini-3.5-flash-lite` (fast, ultra-low-cost Free Tier model)
 *  - Per-IP daily quota (default 12 free AI actions/day; cache hits are free)
 *  - Graceful upgrade path to user's own free Google AI Studio BYOK key for unlimited usage
 */

import NodeCache from 'node-cache';

const DEFAULT_FREE_DAILY_LIMIT = Math.max(
    1,
    parseInt(process.env.SKYPILOT_FREE_DAILY_LIMIT || '12', 10) || 12
);

const quotaCache = new NodeCache({
    stdTTL: 24 * 60 * 60, // 24 hours
    checkperiod: 600,
    maxKeys: 5000,
    useClones: false,
});

export function isServerFreeTierEnabled() {
    // Keep test isolation clean unless explicitly enabled
    if (process.env.NODE_ENV === 'test' && process.env.SKYPILOT_ENABLE_TEST_FREE_TIER !== '1') {
        return false;
    }
    return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 10);
}

export function getFreeTierConfig() {
    return {
        enabled: isServerFreeTierEnabled(),
        dailyLimit: DEFAULT_FREE_DAILY_LIMIT,
        model: 'gemini-3.5-flash-lite',
    };
}

function getClientIpKey(req) {
    const forwarded = req?.headers?.['x-forwarded-for'];
    const rawIp = typeof forwarded === 'string' && forwarded.trim()
        ? forwarded.split(',')[0].trim()
        : (req?.ip || req?.socket?.remoteAddress || 'unknown');
    const dayBucket = new Date().toISOString().slice(0, 10);
    return `free:${dayBucket}:${rawIp}`;
}

export function getFreeTierQuotaStatus(req) {
    const key = getClientIpKey(req);
    const used = Number(quotaCache.get(key) || 0);
    return {
        used,
        limit: DEFAULT_FREE_DAILY_LIMIT,
        remaining: Math.max(0, DEFAULT_FREE_DAILY_LIMIT - used),
    };
}

/**
 * Resolve effective AI credentials for a request:
 *  - If user supplied a BYOK `apiKey`: use their exact provider/model/key (unlimited).
 *  - Else if `provider !== 'webai'` and server `GEMINI_API_KEY` is configured:
 *    check daily IP quota and authorize a server-sponsored `gemini-3.5-flash-lite` call.
 */
export function resolveRequestAiCredentials(req, { apiKey, provider, preferredModel }) {
    if (apiKey && String(apiKey).trim()) {
        return {
            apiKey: String(apiKey).trim(),
            provider: provider || 'gemini',
            preferredModel: preferredModel || null,
            sponsored: false,
            quotaExceeded: false,
        };
    }

    if (provider === 'webai' || !isServerFreeTierEnabled()) {
        return {
            apiKey: null,
            provider: provider || 'gemini',
            preferredModel: preferredModel || null,
            sponsored: false,
            quotaExceeded: false,
        };
    }

    const status = getFreeTierQuotaStatus(req);
    if (status.remaining <= 0) {
        return {
            apiKey: null,
            provider: 'gemini',
            preferredModel: 'gemini-3.5-flash-lite',
            sponsored: false,
            quotaExceeded: true,
            remaining: 0,
            limit: status.limit,
        };
    }

    return {
        apiKey: process.env.GEMINI_API_KEY.trim(),
        provider: 'gemini',
        preferredModel: 'gemini-3.5-flash-lite',
        sponsored: true,
        quotaExceeded: false,
        remaining: status.remaining,
        limit: status.limit,
    };
}

/**
 * Record 1 consumed free-tier AI action (skip when served from verdict/brief cache!).
 */
export function consumeFreeTierQuota(req) {
    const key = getClientIpKey(req);
    const next = Number(quotaCache.get(key) || 0) + 1;
    quotaCache.set(key, next);
    return {
        used: next,
        limit: DEFAULT_FREE_DAILY_LIMIT,
        remaining: Math.max(0, DEFAULT_FREE_DAILY_LIMIT - next),
    };
}

export function clearFreeTierQuotaForTests() {
    quotaCache.flushAll();
}
