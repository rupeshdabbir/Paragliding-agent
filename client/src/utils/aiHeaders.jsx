/**
 * Declarative AI Provider & Model Registry + Live Model Discovery Cache + Header Utilities (Client)
 *
 * Driven directly by `shared/aiCatalog.js` (single source of truth).
 * Cloud providers also live-discover newly released models via `POST /api/models`
 * and cache them in `localStorage` so new models appear automatically without redeploys.
 */
import {
    AI_MODELS,
    AI_PROVIDERS,
    PROVIDER_MODELS,
    DEPRECATED_MODEL_ALIASES,
    isSafeModelId,
    normalizeModelId,
} from '../../../shared/aiCatalog.js';

export { PROVIDER_MODELS, DEPRECATED_MODEL_ALIASES, isSafeModelId, normalizeModelId };

export const ALL_MODELS_MAP = AI_MODELS;

const LIVE_MODELS_CACHE_PREFIX = 'skypilot_live_models_v1:';
const LIVE_MODELS_TTL_MS = 30 * 60 * 1000; // 30 minutes

const PROVIDER_ICONS = {
    gemini: (
        <svg viewBox="0 0 24 24" fill="currentColor" width="20" height="20">
            <path d="M21.5 12a9.5 9.5 0 0 1-9.5 9.5A9.5 9.5 0 0 1 2.5 12 9.5 9.5 0 0 1 12 2.5 9.5 9.5 0 0 1 21.5 12ZM14.5 12.5l2.25 1.25-2.25 1.25L13.25 17.25l-1.25-2.25L9.75 13.75l2.25-1.25L13.25 9.5l1.25 3z" />
        </svg>
    ),
    anthropic: (
        <svg viewBox="0 0 24 24" fill="currentColor" width="20" height="20">
            <path d="M12 2L2 22h20L12 2zm0 4.5l6.5 13h-13L12 6.5zM12 11l-3 6h6l-3-6z" />
        </svg>
    ),
    openai: (
        <svg viewBox="0 0 24 24" fill="currentColor" width="20" height="20">
            <path d="M22.28 11.23a8.88 8.88 0 0 0-1.84-6.42A8.85 8.85 0 0 0 13.9 1.5c-4.66 0-8.45 3.79-8.45 8.45 0 .72.1 1.42.27 2.1A8.88 8.88 0 0 0 7.56 18.5a8.85 8.85 0 0 0 6.54 3.32c4.66 0 8.45-3.79 8.45-8.45 0-.72-.1-1.42-.27-2.14zM12 2.58a7.35 7.35 0 0 1 5.37 2.4l-4.22 4.22-3.8-3.8A7.26 7.26 0 0 1 12 2.58zM4.6 10a7.35 7.35 0 0 1 2.4-5.37l3.8 3.8-1.5 1.5H4.81c-.13-.67-.21-1.35-.21-2.03zm7.4 11.42a7.35 7.35 0 0 1-5.37-2.4l4.22-4.22 3.8 3.8a7.26 7.26 0 0 1-2.65 2.82zm7.4-4.04c-.6.6-1.3 1.07-2.07 1.36l-3.8-3.8 1.5-1.5h4.48c.13.67.21 1.35.21 2.03a7.35 7.35 0 0 1-2.4 5.37v-3.46z" />
        </svg>
    ),
    grok: (
        <span style={{ fontSize: '1.2rem', lineHeight: 1, fontFamily: 'serif', fontWeight: 900, fontStyle: 'italic', letterSpacing: '-0.08em' }}>X</span>
    ),
    webai: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="20" height="20">
            <rect x="4" y="4" width="16" height="16" rx="3" />
            <rect x="9" y="9" width="6" height="6" rx="1" />
            <path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3" />
        </svg>
    ),
};

export const PROVIDERS = Object.values(AI_PROVIDERS).map((provider) => ({
    ...provider,
    models: PROVIDER_MODELS[provider.id] || [],
    icon: PROVIDER_ICONS[provider.id] || null,
}));

export const CLOUD_PROVIDERS = PROVIDERS.filter((p) => p.track === 'cloud');

// ─── Live Model Discovery Cache ──────────────────────────────────────────────

export function getCachedLiveModels(providerId) {
    try {
        const raw = localStorage.getItem(LIVE_MODELS_CACHE_PREFIX + providerId);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed?.models) || parsed.models.length === 0) return null;
        const filtered = parsed.models.filter((m) => m?.id && !DEPRECATED_MODEL_ALIASES[m.id]);
        if (filtered.length === 0) return null;
        return {
            models: filtered,
            source: parsed.source || 'live',
            fetchedAt: parsed.fetchedAt || 0,
            isStale: Date.now() - (parsed.fetchedAt || 0) > LIVE_MODELS_TTL_MS,
        };
    } catch {
        return null;
    }
}

export function saveLiveModels(providerId, models, { source = 'live', fetchedAt = Date.now() } = {}) {
    if (!providerId || !Array.isArray(models) || models.length === 0) return;
    try {
        localStorage.setItem(
            LIVE_MODELS_CACHE_PREFIX + providerId,
            JSON.stringify({ models, source, fetchedAt })
        );
    } catch {
        // Ignore storage quota errors
    }
}

export function clearLiveModelsCache(providerId) {
    try {
        localStorage.removeItem(LIVE_MODELS_CACHE_PREFIX + providerId);
    } catch {
        // Ignore
    }
}

/**
 * Fetch the latest available models from a cloud provider via `/api/models`.
 */
export async function fetchProviderModels(providerId, apiKey, { forceRefresh = false, signal } = {}) {
    const res = await fetch('/api/models', {
        method: 'POST',
        signal,
        headers: {
            'Content-Type': 'application/json',
            'x-ai-provider': providerId,
            'x-ai-api-key': apiKey || '',
        },
        body: JSON.stringify({ provider: providerId, forceRefresh }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        const err = new Error(data.error || `Model discovery failed (${res.status})`);
        err.status = res.status;
        throw err;
    }
    if (Array.isArray(data.models) && data.models.length > 0 && data.source === 'live') {
        saveLiveModels(providerId, data.models, { source: data.source, fetchedAt: data.fetchedAt });
    }
    return data;
}

// ─── Provider & Model Storage Helpers ────────────────────────────────────────

export function getAIProvider() {
    return (localStorage.getItem('aiProvider') || 'gemini').toLowerCase();
}

export function getProviderConfig(providerId = getAIProvider()) {
    return PROVIDERS.find((p) => p.id === providerId) || PROVIDERS.find((p) => p.id === 'gemini');
}

export function getAIModel(providerId = getAIProvider()) {
    const provider = getProviderConfig(providerId);
    const rawSaved = (localStorage.getItem(provider.modelStorageKey) || '').trim();
    const saved = normalizeModelId(DEPRECATED_MODEL_ALIASES[rawSaved.toLowerCase()] || rawSaved);

    if (!saved) return provider.defaultModel;

    // Auto-migrate deprecated alias (e.g. legacy `gemini-3.7-flash` -> `gemini-3.5-flash-lite`)
    if (saved !== rawSaved) {
        try { localStorage.setItem(provider.modelStorageKey, saved); } catch { /* ignore */ }
    }

    // For local WebAI, enforce our curated high-capability roster (auto-migrating legacy weak models)
    if (provider.id === 'webai') {
        if (provider.models.some((m) => m.id === saved)) return saved;
        return provider.defaultModel;
    }

    // For cloud providers, honor any safe live-discovered or custom model ID
    if (isSafeModelId(saved)) {
        return saved;
    }
    return provider.defaultModel;
}

export function setAIModel(providerId, modelId) {
    const provider = getProviderConfig(providerId);
    const normalized = normalizeModelId(modelId);
    if (provider && normalized && isSafeModelId(normalized)) {
        localStorage.setItem(provider.modelStorageKey, normalized);
        notifyAIConfigChanged();
    }
}

export function setAIProviderAndModel(providerId, modelId = null) {
    localStorage.setItem('aiProvider', providerId);
    if (providerId === 'webai') {
        localStorage.setItem('webaiEnabled', 'true');
    }
    const normalized = modelId ? normalizeModelId(modelId) : null;
    if (normalized && isSafeModelId(normalized)) {
        const provider = getProviderConfig(providerId);
        if (provider) {
            localStorage.setItem(provider.modelStorageKey, normalized);
        }
    }
    notifyAIConfigChanged();
}

export function notifyAIConfigChanged() {
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('ai-config-changed', {
            detail: { provider: getAIProvider(), model: getAIModel() },
        }));
    }
}

export function getActiveKey() {
    const provider = getAIProvider();
    if (provider === 'webai') return 'webai-local';
    const keyMap = {
        gemini: localStorage.getItem('geminiApiKey'),
        grok: localStorage.getItem('grokApiKey'),
        anthropic: localStorage.getItem('anthropicApiKey'),
        openai: localStorage.getItem('openaiApiKey'),
    };
    return (keyMap[provider] || '').trim();
}

export function hasActiveKey() {
    const provider = getAIProvider();
    if (provider === 'webai') {
        return localStorage.getItem('webaiEnabled') === 'true';
    }
    return getActiveKey().length > 0;
}

export const isAIConfigured = hasActiveKey;

export function isWebAIActive() {
    return getAIProvider() === 'webai' && localStorage.getItem('webaiEnabled') === 'true';
}

export function getAIHeaders() {
    const provider = getAIProvider();
    const model = getAIModel(provider);
    const key = provider === 'webai' ? '' : getActiveKey();
    return {
        'x-ai-provider': provider,
        'x-ai-model': model,
        'x-ai-api-key': key,
        'x-gemini-api-key': provider === 'gemini' ? key : '',
    };
}

export function getProviderLabel(provider) {
    return AI_PROVIDERS[provider]?.label || provider;
}

export function getModelInfo(modelId) {
    const normalized = normalizeModelId(modelId);
    return ALL_MODELS_MAP[normalized] || null;
}

/**
 * Look up model metadata from live discovered cache first, then static catalog,
 * then synthesize a clean display object for custom/newly released cloud IDs.
 * Always normalizes deprecated aliases (`DEPRECATED_MODEL_ALIASES`) first so stale
 * localStorage values like `gemini-3.7-flash` display cleanly as `Gemini 3.5 Flash-Lite`.
 */
export function getModelMeta(providerId, modelId) {
    const rawId = typeof modelId === 'string' ? modelId.trim() : '';
    const normalizedId = normalizeModelId(DEPRECATED_MODEL_ALIASES[rawId.toLowerCase()] || rawId);

    if (providerId && normalizedId) {
        const live = getCachedLiveModels(providerId);
        const liveMatch = live?.models?.find((m) => m.id === normalizedId);
        if (liveMatch) return liveMatch;
    }
    if (normalizedId && ALL_MODELS_MAP[normalizedId]) {
        return ALL_MODELS_MAP[normalizedId];
    }
    if (normalizedId && providerId && providerId !== 'webai') {
        const pretty = normalizedId
            .split('-')
            .map((part) => (/^gpt$/i.test(part) ? 'GPT' : /^\d/.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1)))
            .join(' ')
            .replace(/\bGPT (\d)/g, 'GPT-$1');
        return {
            id: normalizedId,
            providerId,
            name: pretty,
            shortLabel: pretty,
            badge: 'Live',
            source: 'custom',
        };
    }
    const list = PROVIDER_MODELS[providerId] || [];
    return list.find((m) => m.id === normalizedId) || list[0] || null;
}
