/**
 * Smart Per-Key Model Health & Adaptive Fallback Circuit Breaker
 *
 * Prevents repeated wasted round-trips to rate-limited (429), overloaded (503),
 * or tier-restricted (e.g., paid-only `gemini-4-neon` on a Free Tier key) models.
 *
 * Scoped per `(provider, apiKeyHash, modelId)` in a bounded `NodeCache` so:
 * - Free Tier keys automatically learn to skip paid-only models (`limit: 0` / `403` / billing)
 *   for 30 minutes and cascade straight from `gemini-helium` -> `gemini-3.5-flash-lite`.
 * - Paid Tier keys seamlessly use `gemini-helium` -> `gemini-4-neon` -> Flash-Lite.
 * - Rate-limited models cool down briefly (~2 min) and automatically recover.
 */

import crypto from 'node:crypto';
import NodeCache from 'node-cache';
import {
    getProviderFallbackChain,
    classifyFallbackError,
    isModelFreeTierFriendly,
} from '../config/aiCatalog.js';

const healthCache = new NodeCache({
    stdTTL: 30 * 60,
    checkperiod: 120,
    maxKeys: 1000,
    useClones: false,
});

function hashKey(apiKey) {
    if (!apiKey) return 'env';
    return crypto.createHash('sha256').update(String(apiKey).trim()).digest('hex').slice(0, 12);
}

function modelHealthKey(provider, apiKey, modelId) {
    return `mh:${provider}:${hashKey(apiKey)}:${modelId}`;
}

function freeTierFlagKey(provider, apiKey) {
    return `ft:${provider}:${hashKey(apiKey)}`;
}

/**
 * Record a fallback-eligible failure for a specific `(provider, apiKey, modelId)`.
 * Returns the classification object `{ eligible, reason, cooldownSeconds }`.
 */
export function recordModelFailure(provider, apiKey, modelId, err) {
    const info = classifyFallbackError(err);
    if (!info.eligible || info.cooldownSeconds <= 0) return info;

    const now = Date.now();
    const entry = {
        reason: info.reason,
        failedAt: now,
        expiresAt: now + info.cooldownSeconds * 1000,
    };

    try {
        healthCache.set(modelHealthKey(provider, apiKey, modelId), entry, info.cooldownSeconds);

        // If a paid-only Gemini model hits a tier/billing/quota-0 gate, mark this key
        // as free-tier-bounded so other paid-only models are deprioritized for 30 min.
        if (
            provider === 'gemini' &&
            info.reason === 'tier_or_unavailable' &&
            !isModelFreeTierFriendly(modelId)
        ) {
            healthCache.set(freeTierFlagKey(provider, apiKey), true, 30 * 60);
        }
    } catch {
        // Ignore maxKeys cache pressure
    }

    return info;
}

/**
 * Clear any cooldown for a model that just succeeded.
 */
export function recordModelSuccess(provider, apiKey, modelId) {
    try {
        healthCache.del(modelHealthKey(provider, apiKey, modelId));
        if (provider === 'gemini' && !isModelFreeTierFriendly(modelId)) {
            healthCache.del(freeTierFlagKey(provider, apiKey));
        }
    } catch {
        // Ignore
    }
}

/**
 * Compute the smartly ordered fallback chain for `(provider, preferredModel, apiKey)`:
 * 1. Healthy models come first (preserving user preference & catalog order).
 * 2. On Gemini keys detected as Free-Tier-bounded, free-tier-friendly fallback models
 *    (`gemini-helium`, `gemini-3.5-flash-lite`, `gemini-3.8-flash`, etc.) are placed
 *    ahead of paid-only models (`gemini-4-neon`, `gemini-4-carbon`) so fallbacks are instant.
 * 3. Cooling-down models are placed at the end (ordered by earliest expiry) so the chain
 *    never deadlocks even if every model recently hit a burst limit.
 */
export function getSmartFallbackChain(provider = 'gemini', preferredModel = null, apiKey = null) {
    const baseChain = getProviderFallbackChain(provider, preferredModel);
    const isFreeTierKey = provider === 'gemini' && Boolean(healthCache.get(freeTierFlagKey(provider, apiKey)));

    const healthyPrimary = [];
    const healthyPaidSecondary = [];
    const coolingDown = [];

    for (const modelId of baseChain) {
        const state = healthCache.get(modelHealthKey(provider, apiKey, modelId));
        if (state) {
            coolingDown.push({ modelId, expiresAt: state.expiresAt || 0 });
        } else if (isFreeTierKey && !isModelFreeTierFriendly(modelId)) {
            healthyPaidSecondary.push(modelId);
        } else {
            healthyPrimary.push(modelId);
        }
    }

    coolingDown.sort((a, b) => a.expiresAt - b.expiresAt);

    return [
        ...healthyPrimary,
        ...healthyPaidSecondary,
        ...coolingDown.map((c) => c.modelId),
    ];
}

/**
 * Reset in-memory health state (used by automated tests).
 */
export function clearModelHealth() {
    healthCache.flushAll();
}
