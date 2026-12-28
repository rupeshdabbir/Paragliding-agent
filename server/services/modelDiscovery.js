/**
 * Live Cloud Provider Model Discovery Service
 *
 * Queries each cloud provider's official `/models` REST endpoint using the user's
 * BYOK API key, filters out non-chat models (embeddings, audio, image, video, TTS),
 * ranks newest/highest-capability models first, and caches results for 30 minutes.
 *
 * Result: Whenever Google, Anthropic, OpenAI, or xAI ships a new model, it shows up
 * automatically in SkyPilot's AI Model Studio without any code changes or redeploys.
 */

import crypto from 'node:crypto';
import NodeCache from 'node-cache';
import { AI_MODELS, AI_PROVIDERS, PROVIDER_MODELS, isModelFreeTierFriendly } from '../config/aiCatalog.js';

const discoveryCache = new NodeCache({
    stdTTL: 30 * 60, // 30 minutes
    checkperiod: 300,
    maxKeys: 200,
    useClones: false,
});

const FETCH_TIMEOUT_MS = 8000;

/** @returns {Error & { status: number }} */
function createHttpError(message, status) {
    return Object.assign(new Error(message), { status });
}

function keyHash(apiKey) {
    return crypto.createHash('sha256').update(String(apiKey || '')).digest('hex').slice(0, 12);
}

/**
 * Extract numeric version score from a model ID for descending sort
 * (e.g. "gemini-helium" -> 450, "gemini-4-neon" -> 440, "gemini-3.8-flash" -> 308).
 */
export function extractVersionRank(id = '') {
    const clean = String(id).toLowerCase();
    // Element-named Gemini 4+ generation models (prefer versioned gemini-4-helium first)
    if (clean === 'gemini-4-helium') return 455;
    if (clean.includes('helium')) return 450;
    if (clean.includes('neon')) return 440;
    if (clean.includes('carbon')) return 430;
    if (clean.includes('hydrogen')) return 420;

    // Match patterns like 6.3, 5-6, 4.20, 3.8, 2.5
    const match = clean.match(/(?:^|[-_a-z])(\d+)(?:[.-](\d{1,2}))?(?:[-_]|$)/);
    if (!match) return 0;
    const major = parseInt(match[1], 10) || 0;
    const minor = match[2] ? parseInt(match[2], 10) : 0;
    return major * 100 + minor;
}

/**
 * Infer a clean capability tier pill from a model ID/name.
 */
function inferTier(id = '', name = '') {
    const s = `${id} ${name}`.toLowerCase();
    if (s.includes('3.5-flash-lite')) {
        return { tier: 'Recommended', badge: 'Recommended · Fastest Free Tier', badgeColor: '#22c55e' };
    }
    if (s.includes('helium')) {
        return { tier: 'Reasoning', badge: 'Free Tier · Smart Fallback', badgeColor: '#10b981' };
    }
    if (s.includes('neon') || s.includes('carbon')) {
        return { tier: 'Frontier', badge: 'Frontier · Paid Tier', badgeColor: '#00c8ff' };
    }
    if (s.includes('lite') || s.includes('mini') || s.includes('haiku') || s.includes('nano') || s.includes('luna') || s.includes('terra')) {
        return { tier: 'Fast', badge: 'Fast · High Quota', badgeColor: '#22c55e' };
    }
    if (s.includes('opus') || s.includes('pro') || s.includes('astra') || s.includes('fable') || s.includes('ultra')) {
        return { tier: 'Flagship', badge: 'Flagship', badgeColor: '#a855f7' };
    }
    if (s.includes('reason') || s.includes('think') || /\bo[1345]\b/.test(s)) {
        return { tier: 'Reasoning', badge: 'Reasoning', badgeColor: '#00c8ff' };
    }
    return { tier: 'Balanced', badge: 'Balanced', badgeColor: '#0ea5e9' };
}

/**
 * Format a clean human-readable display name from a raw model ID if the provider omits one.
 */
export function humanizeModelId(id = '') {
    return String(id)
        .replace(/^models\//, '')
        .split('-')
        .map((part) => {
            if (/^gpt$/i.test(part)) return 'GPT';
            if (/^\d/.test(part)) return part;
            return part.charAt(0).toUpperCase() + part.slice(1);
        })
        .join(' ')
        .replace(/\bGPT (\d)/g, 'GPT-$1');
}

function enrichModel(providerId, raw) {
    const known = AI_MODELS[raw.id];
    const inferred = inferTier(raw.id, raw.name || '');
    return {
        id: raw.id,
        providerId,
        executionTarget: 'server-cloud',
        name: known?.name || raw.name || humanizeModelId(raw.id),
        shortLabel: known?.shortLabel || raw.name || humanizeModelId(raw.id),
        creator: AI_PROVIDERS[providerId]?.company || providerId,
        tier: known?.tier || inferred.tier,
        badge: known?.badge || inferred.badge,
        badgeColor: known?.badgeColor || inferred.badgeColor,
        recommended: Boolean(known?.recommended),
        freeTier: providerId === 'gemini' ? isModelFreeTierFriendly(raw.id) : Boolean(known?.freeTier),
        description: known?.description || raw.description || `Live ${AI_PROVIDERS[providerId]?.name || providerId} model available on your account.`,
        createdAt: raw.createdAt || 0,
        source: 'live',
    };
}

// ─── Provider-Specific Parsers & Filters ─────────────────────────────────────

const GEMINI_EXCLUDE = /embedding|imagen|veo|tts|aqa|bison|gecko|robotics|computer-use|audio|live|gemma|learnlm|vision-only|001$|exp-0/i;

export function parseGeminiModels(payload) {
    const list = Array.isArray(payload?.models) ? payload.models : [];
    const seen = new Set();
    const models = [];

    for (const m of list) {
        const id = String(m.name || '').replace(/^models\//, '').trim();
        if (!id || !id.startsWith('gemini-')) continue;
        if (GEMINI_EXCLUDE.test(id)) continue;
        const methods = m.supportedGenerationMethods || [];
        if (methods.length > 0 && !methods.includes('generateContent')) continue;
        if (seen.has(id)) continue;
        seen.add(id);

        models.push(enrichModel('gemini', {
            id,
            name: m.displayName || humanizeModelId(id),
            description: (m.description || '').slice(0, 140),
        }));
    }

    models.sort((a, b) => {
        // 1. Recommended default model (Gemini 3.5 Flash-Lite) always leads
        if (a.recommended !== b.recommended) return a.recommended ? -1 : 1;
        const aDefault = a.id === 'gemini-3.5-flash-lite' ? 1 : 0;
        const bDefault = b.id === 'gemini-3.5-flash-lite' ? 1 : 0;
        if (aDefault !== bDefault) return bDefault - aDefault;
        // 2. Newest generation / version rank
        const vDiff = extractVersionRank(b.id) - extractVersionRank(a.id);
        if (vDiff !== 0) return vDiff;
        // 3. Free-tier friendly Flash-Lite / Flash tie-breaker
        const aFree = isModelFreeTierFriendly(a.id) ? 1 : 0;
        const bFree = isModelFreeTierFriendly(b.id) ? 1 : 0;
        if (aFree !== bFree) return bFree - aFree;
        return a.id.localeCompare(b.id);
    });

    // If Google omits 3.5-flash-lite in a project, promote the fastest free-tier Flash-Lite / Flash model
    if (models.length > 0 && !models.some((m) => m.recommended)) {
        const bestFreeIdx = models.findIndex((m) => m.id.includes('flash-lite'));
        const pickIdx = bestFreeIdx >= 0
            ? bestFreeIdx
            : Math.max(0, models.findIndex((m) => isModelFreeTierFriendly(m.id)));
        models[pickIdx] = {
            ...models[pickIdx],
            recommended: true,
            badge: 'Recommended · Fastest Free Tier',
        };
    }

    return models.slice(0, 15);
}

export function parseAnthropicModels(payload) {
    const list = Array.isArray(payload?.data) ? payload.data : [];
    const seen = new Set();
    const models = [];

    for (const m of list) {
        const id = String(m.id || '').trim();
        if (!id || !id.startsWith('claude-')) continue;
        if (seen.has(id)) continue;
        seen.add(id);

        models.push(enrichModel('anthropic', {
            id,
            name: m.display_name || humanizeModelId(id),
            createdAt: m.created_at ? Date.parse(m.created_at) || 0 : 0,
        }));
    }

    models.sort((a, b) => {
        if (a.recommended !== b.recommended) return a.recommended ? -1 : 1;
        if (b.createdAt !== a.createdAt) return b.createdAt - a.createdAt;
        return extractVersionRank(b.id) - extractVersionRank(a.id);
    });

    return models.slice(0, 15);
}

const OPENAI_INCLUDE = /^(gpt-|o[1345](?:[-.]|$)|chatgpt-)/i;
const OPENAI_EXCLUDE = /audio|realtime|transcribe|tts|whisper|dall-e|embedding|moderation|instruct|search|image|babbage|davinci|sora|codex-mini/i;
const DATED_SNAPSHOT = /-\d{4}-\d{2}-\d{2}$|-\d{4}$/;

export function parseOpenAIModels(payload) {
    const list = Array.isArray(payload?.data) ? payload.data : [];
    const allIds = new Set(list.map((m) => String(m.id || '').trim()));
    const seen = new Set();
    const models = [];

    for (const m of list) {
        const id = String(m.id || '').trim();
        if (!id || !OPENAI_INCLUDE.test(id) || OPENAI_EXCLUDE.test(id)) continue;
        // Skip dated snapshot when canonical non-dated alias exists
        const canonical = id.replace(DATED_SNAPSHOT, '');
        if (canonical !== id && allIds.has(canonical)) continue;
        if (seen.has(id)) continue;
        seen.add(id);

        models.push(enrichModel('openai', {
            id,
            createdAt: (Number(m.created) || 0) * 1000,
        }));
    }

    models.sort((a, b) => {
        if (a.recommended !== b.recommended) return a.recommended ? -1 : 1;
        const vDiff = extractVersionRank(b.id) - extractVersionRank(a.id);
        if (vDiff !== 0) return vDiff;
        return b.createdAt - a.createdAt;
    });

    return models.slice(0, 15);
}

const GROK_EXCLUDE = /image|video|imagine|vision-only|embedding|tts|audio/i;

export function parseGrokModels(payload) {
    const list = Array.isArray(payload?.data) ? payload.data : [];
    const seen = new Set();
    const models = [];

    for (const m of list) {
        const id = String(m.id || '').trim();
        if (!id || !id.toLowerCase().startsWith('grok-')) continue;
        if (GROK_EXCLUDE.test(id)) continue;
        if (seen.has(id)) continue;
        seen.add(id);

        models.push(enrichModel('grok', {
            id,
            createdAt: (Number(m.created) || 0) * 1000,
        }));
    }

    models.sort((a, b) => {
        if (a.recommended !== b.recommended) return a.recommended ? -1 : 1;
        const vDiff = extractVersionRank(b.id) - extractVersionRank(a.id);
        if (vDiff !== 0) return vDiff;
        return b.createdAt - a.createdAt;
    });

    return models.slice(0, 15);
}

// ─── Main Discovery Entry Point ──────────────────────────────────────────────

async function fetchJsonWithTimeout(url, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
        const res = await fetch(url, { ...options, signal: controller.signal });
        return res;
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Discover live models from a cloud provider using the user's API key.
 * Throws an error with `.status = 401` if the API key is rejected.
 */
export async function discoverProviderModels(providerId, apiKey, { forceRefresh = false } = {}) {
    const provider = String(providerId || '').toLowerCase().trim();
    const fallbackModels = (PROVIDER_MODELS[provider] || []).map((m) => ({ ...m, source: 'catalog' }));

    if (!AI_PROVIDERS[provider]) {
        throw createHttpError(`Unknown provider: ${provider}`, 400);
    }

    if (provider === 'webai' || !apiKey || !String(apiKey).trim()) {
        return {
            provider,
            models: fallbackModels,
            source: 'catalog',
            fetchedAt: Date.now(),
        };
    }

    const trimmedKey = String(apiKey).trim();
    const cKey = `models:${provider}:${keyHash(trimmedKey)}`;
    if (!forceRefresh) {
        const cached = discoveryCache.get(cKey);
        if (cached) return cached;
    }

    let res;
    if (provider === 'gemini') {
        res = await fetchJsonWithTimeout(
            `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(trimmedKey)}&pageSize=100`
        );
    } else if (provider === 'anthropic') {
        res = await fetchJsonWithTimeout('https://api.anthropic.com/v1/models?limit=50', {
            headers: {
                'x-api-key': trimmedKey,
                'anthropic-version': '2023-06-01',
            },
        });
    } else if (provider === 'openai') {
        res = await fetchJsonWithTimeout('https://api.openai.com/v1/models', {
            headers: { Authorization: `Bearer ${trimmedKey}` },
        });
    } else if (provider === 'grok') {
        res = await fetchJsonWithTimeout('https://api.x.ai/v1/models', {
            headers: { Authorization: `Bearer ${trimmedKey}` },
        });
    }

    if (res.status === 401 || res.status === 403 || (provider === 'gemini' && res.status === 400)) {
        throw createHttpError(`Invalid ${AI_PROVIDERS[provider].label} API Key`, 401);
    }

    if (!res.ok) {
        // Non-auth upstream failure: degrade gracefully to curated catalog
        console.warn(`[modelDiscovery] ${provider} /models returned HTTP ${res.status}, using curated catalog.`);
        return {
            provider,
            models: fallbackModels,
            source: 'catalog',
            fetchedAt: Date.now(),
        };
    }

    const payload = await res.json();
    let liveModels = [];
    if (provider === 'gemini') liveModels = parseGeminiModels(payload);
    else if (provider === 'anthropic') liveModels = parseAnthropicModels(payload);
    else if (provider === 'openai') liveModels = parseOpenAIModels(payload);
    else if (provider === 'grok') liveModels = parseGrokModels(payload);

    // Ensure at least one model is marked recommended for visual hierarchy
    if (liveModels.length > 0 && !liveModels.some((m) => m.recommended)) {
        liveModels[0] = { ...liveModels[0], recommended: true, badge: 'Latest · Recommended' };
    }

    const result = {
        provider,
        models: liveModels.length > 0 ? liveModels : fallbackModels,
        source: liveModels.length > 0 ? 'live' : 'catalog',
        fetchedAt: Date.now(),
    };

    discoveryCache.set(cKey, result);
    return result;
}
