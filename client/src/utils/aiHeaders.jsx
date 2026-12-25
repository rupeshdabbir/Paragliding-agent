/**
 * Declarative AI Provider & Model Registry + Header/Storage Utilities (Client)
 *
 * Driven directly by `shared/aiCatalog.js` (single source of truth).
 * Never duplicate model metadata here — edit `shared/aiCatalog.js` instead.
 */
import {
    AI_MODELS,
    AI_PROVIDERS,
    PROVIDER_MODELS,
} from '../../../shared/aiCatalog.js';

export { PROVIDER_MODELS };

export const ALL_MODELS_MAP = AI_MODELS;

const PROVIDER_ICONS = {
    webai: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="22" height="22">
            <rect x="4" y="4" width="16" height="16" rx="3" />
            <rect x="9" y="9" width="6" height="6" rx="1" />
            <path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3" />
        </svg>
    ),
    gemini: (
        <svg viewBox="0 0 24 24" fill="currentColor" width="24" height="24">
            <path d="M21.5 12a9.5 9.5 0 0 1-9.5 9.5A9.5 9.5 0 0 1 2.5 12 9.5 9.5 0 0 1 12 2.5 9.5 9.5 0 0 1 21.5 12ZM14.5 12.5l2.25 1.25-2.25 1.25L13.25 17.25l-1.25-2.25L9.75 13.75l2.25-1.25L13.25 9.5l1.25 3z" />
        </svg>
    ),
    anthropic: (
        <svg viewBox="0 0 24 24" fill="currentColor" width="24" height="24">
            <path d="M12 2L2 22h20L12 2zm0 4.5l6.5 13h-13L12 6.5zM12 11l-3 6h6l-3-6z" />
        </svg>
    ),
    openai: (
        <svg viewBox="0 0 24 24" fill="currentColor" width="24" height="24">
            <path d="M22.28 11.23a8.88 8.88 0 0 0-1.84-6.42A8.85 8.85 0 0 0 13.9 1.5c-4.66 0-8.45 3.79-8.45 8.45 0 .72.1 1.42.27 2.1A8.88 8.88 0 0 0 7.56 18.5a8.85 8.85 0 0 0 6.54 3.32c4.66 0 8.45-3.79 8.45-8.45 0-.72-.1-1.42-.27-2.14zM12 2.58a7.35 7.35 0 0 1 5.37 2.4l-4.22 4.22-3.8-3.8A7.26 7.26 0 0 1 12 2.58zM4.6 10a7.35 7.35 0 0 1 2.4-5.37l3.8 3.8-1.5 1.5H4.81c-.13-.67-.21-1.35-.21-2.03zm7.4 11.42a7.35 7.35 0 0 1-5.37-2.4l4.22-4.22 3.8 3.8a7.26 7.26 0 0 1-2.65 2.82zm7.4-4.04c-.6.6-1.3 1.07-2.07 1.36l-3.8-3.8 1.5-1.5h4.48c.13.67.21 1.35.21 2.03a7.35 7.35 0 0 1-2.4 5.37v-3.46z" />
        </svg>
    ),
    grok: (
        <div style={{ fontSize: '1.4rem', lineHeight: 1, fontFamily: 'serif', fontWeight: 900, fontStyle: 'italic', letterSpacing: '-0.1em' }}>X</div>
    ),
};

export const PROVIDERS = Object.values(AI_PROVIDERS).map((provider) => ({
    ...provider,
    models: PROVIDER_MODELS[provider.id] || [],
    icon: PROVIDER_ICONS[provider.id] || null,
}));

export const CLOUD_PROVIDERS = PROVIDERS.filter((p) => p.track === 'cloud');

export function getAIProvider() {
    return (localStorage.getItem('aiProvider') || 'gemini').toLowerCase();
}

export function getProviderConfig(providerId = getAIProvider()) {
    return PROVIDERS.find((p) => p.id === providerId) || PROVIDERS.find((p) => p.id === 'gemini');
}

export function getAIModel(providerId = getAIProvider()) {
    const provider = getProviderConfig(providerId);
    const saved = localStorage.getItem(provider.modelStorageKey);
    if (saved && provider.models.some((m) => m.id === saved)) {
        return saved;
    }
    return provider.defaultModel;
}

export function setAIModel(providerId, modelId) {
    const provider = getProviderConfig(providerId);
    if (provider && modelId) {
        localStorage.setItem(provider.modelStorageKey, modelId);
        notifyAIConfigChanged();
    }
}

export function setAIProviderAndModel(providerId, modelId = null) {
    localStorage.setItem('aiProvider', providerId);
    if (providerId === 'webai') {
        localStorage.setItem('webaiEnabled', 'true');
    }
    if (modelId) {
        const provider = getProviderConfig(providerId);
        if (provider) {
            localStorage.setItem(provider.modelStorageKey, modelId);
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

/**
 * Returns true if the active AI provider is ready to use:
 * - For `webai`: true if the user activated WebAI (`webaiEnabled === 'true'`)
 * - For cloud providers: true if the user has saved a non-empty API key for that provider
 */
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
    return ALL_MODELS_MAP[modelId] || null;
}

export function getModelMeta(providerId, modelId) {
    if (modelId && ALL_MODELS_MAP[modelId]) {
        return ALL_MODELS_MAP[modelId];
    }
    const list = PROVIDER_MODELS[providerId] || [];
    return list.find((m) => m.id === modelId) || list[0] || null;
}
