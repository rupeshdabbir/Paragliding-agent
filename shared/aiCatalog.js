/**
 * Single Source of Truth — Declarative AI Provider & Model Registry
 *
 * Shared by both `server/` (Node ESM) and `client/` (Vite ESM).
 * Adding a new cloud or client-side WebAI model requires ONLY adding an entry here.
 * All fallback chains, default models, validation checks, Settings UI cards,
 * Onboarding pickers, and WebAI cache checks read directly from this registry.
 */

export const AI_MODELS = {
    // ── Google Gemini (Cloud BYOK) ───────────────────────────────────────────
    'gemini-3.5-flash-lite': {
        id: 'gemini-3.5-flash-lite',
        providerId: 'gemini',
        executionTarget: 'server-cloud',
        name: 'Gemini 3.5 Flash-Lite',
        shortLabel: 'Gemini 3.5 Flash-Lite',
        creator: 'Google',
        badge: '★ Default · Ultra-Fast & Highest Quota',
        badgeColor: '#22c55e',
        recommended: true,
        speedRating: 5,
        reasoningRating: 4,
        costTier: 'Free Tier',
        description: 'Lowest-latency Gemini model with the most generous free-tier rate limits for rapid site checks.',
    },
    'gemini-3.8-flash': {
        id: 'gemini-3.8-flash',
        providerId: 'gemini',
        executionTarget: 'server-cloud',
        name: 'Gemini 3.8 Flash',
        shortLabel: 'Gemini 3.8 Flash',
        creator: 'Google',
        badge: '🧠 Frontier Reasoning',
        badgeColor: '#00c8ff',
        recommended: false,
        speedRating: 5,
        reasoningRating: 5,
        costTier: 'Free Tier / Low Cost',
        description: 'Latest frontier Flash model for nuanced 7-day meteorological synthesis and multi-tool agent chat.',
    },
    'gemini-3.7-flash': {
        id: 'gemini-3.7-flash',
        providerId: 'gemini',
        executionTarget: 'server-cloud',
        name: 'Gemini 3.7 Flash',
        shortLabel: 'Gemini 3.7 Flash',
        creator: 'Google',
        badge: 'Legacy Fallback',
        badgeColor: '#00c8ff',
        recommended: false,
        hiddenInPicker: true,
        speedRating: 5,
        reasoningRating: 5,
        costTier: 'Free Tier / Low Cost',
        description: 'Previous-generation Flash model retained in the fallback chain for compatibility.',
    },
    'gemini-2.5-flash': {
        id: 'gemini-2.5-flash',
        providerId: 'gemini',
        executionTarget: 'server-cloud',
        name: 'Gemini 2.5 Flash',
        shortLabel: 'Gemini 2.5 Flash',
        creator: 'Google',
        badge: 'Legacy Fallback',
        badgeColor: '#64748b',
        recommended: false,
        hiddenInPicker: true,
        speedRating: 4,
        reasoningRating: 4,
        costTier: 'Free Tier',
        description: 'Stable fallback model used automatically if newer tiers hit quota.',
    },

    // ── Client-Side WebAI (Free / On-Device) ─────────────────────────────────
    'Qwen2.5-3B-Instruct-q4f16_1-MLC': {
        id: 'Qwen2.5-3B-Instruct-q4f16_1-MLC',
        providerId: 'webai',
        executionTarget: 'client-webgpu',
        name: 'Qwen 2.5 3B Instruct',
        shortLabel: 'Qwen 2.5 3B',
        creator: 'Alibaba Cloud',
        badge: '🏆 Recommended Open-Source',
        badgeColor: '#22c55e',
        recommended: true,
        downloadSizeLabel: '~1.8 GB',
        downloadSizeMB: 1800,
        vramRequiredMB: 2505,
        speedRating: 4,
        reasoningRating: 5,
        costTier: '100% Free (WebGPU)',
        description: 'Best balance of download size, strict JSON adherence, and numerical wind-threshold reasoning.',
    },
    'chrome-built-in': {
        id: 'chrome-built-in',
        providerId: 'webai',
        executionTarget: 'client-builtin',
        name: 'Chrome Built-in AI (Gemini Nano)',
        shortLabel: 'Gemini Nano (Built-in)',
        creator: 'Google Chrome',
        badge: '⚡ Instant · 0 MB Download',
        badgeColor: '#00c8ff',
        recommended: false,
        downloadSizeLabel: '0 MB (Built-in)',
        downloadSizeMB: 0,
        vramRequiredMB: 0,
        speedRating: 5,
        reasoningRating: 4,
        costTier: '100% Free (On-Device)',
        description: 'Uses Chrome’s native on-device Prompt API (self.LanguageModel). Zero weight download required when enabled.',
    },
    'Hermes-3-Llama-3.2-3B-q4f16_1-MLC': {
        id: 'Hermes-3-Llama-3.2-3B-q4f16_1-MLC',
        providerId: 'webai',
        executionTarget: 'client-webgpu',
        name: 'Hermes 3 (Llama 3.2 3B)',
        shortLabel: 'Hermes 3 3B',
        creator: 'Nous Research / Meta',
        badge: '🛠️ Best for Agent Chat',
        badgeColor: '#a855f7',
        recommended: false,
        downloadSizeLabel: '~1.7 GB',
        downloadSizeMB: 1700,
        vramRequiredMB: 2260,
        speedRating: 4,
        reasoningRating: 5,
        costTier: '100% Free (WebGPU)',
        description: 'Fine-tuned on Llama 3.2 3B specifically for agentic instructions, tool calling, and structured reasoning.',
    },
    'Qwen2.5-1.5B-Instruct-q4f16_1-MLC': {
        id: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
        providerId: 'webai',
        executionTarget: 'client-webgpu',
        name: 'Qwen 2.5 1.5B Instruct',
        shortLabel: 'Qwen 2.5 1.5B (Lite)',
        creator: 'Alibaba Cloud',
        badge: '🪶 Ultra-Lite (<1 GB)',
        badgeColor: '#38bdf8',
        recommended: false,
        downloadSizeLabel: '~950 MB',
        downloadSizeMB: 950,
        vramRequiredMB: 1630,
        speedRating: 5,
        reasoningRating: 4,
        costTier: '100% Free (WebGPU)',
        description: 'Fast sub-1 GB download ideal for integrated GPUs, lower-memory laptops, and quick setup.',
    },
    'Phi-3.5-mini-instruct-q4f16_1-MLC': {
        id: 'Phi-3.5-mini-instruct-q4f16_1-MLC',
        providerId: 'webai',
        executionTarget: 'client-webgpu',
        name: 'Phi 3.5 Mini Instruct (3.8B)',
        shortLabel: 'Phi 3.5 Mini',
        creator: 'Microsoft',
        badge: '🧠 Max Reasoning (Pro GPU)',
        badgeColor: '#f59e0b',
        recommended: false,
        downloadSizeLabel: '~2.1 GB',
        downloadSizeMB: 2150,
        vramRequiredMB: 3672,
        speedRating: 3,
        reasoningRating: 5,
        costTier: '100% Free (WebGPU)',
        description: 'Dense 3.8B textbook-trained model that rivals 7B models on analytical synthesis for Apple Silicon & discrete GPUs.',
    },

    // ── Anthropic Claude (Cloud BYOK) ────────────────────────────────────────
    'claude-haiku-4-5-20251001': {
        id: 'claude-haiku-4-5-20251001',
        providerId: 'anthropic',
        executionTarget: 'server-cloud',
        name: 'Claude Haiku 4.5',
        shortLabel: 'Claude Haiku 4.5',
        creator: 'Anthropic',
        badge: '★ Recommended · Fast',
        badgeColor: '#f59e0b',
        recommended: true,
        speedRating: 5,
        reasoningRating: 4,
        costTier: 'Paid (Low Cost)',
        description: 'Fast, cost-effective Claude 4.5 model with sharp safety reasoning and tool calling.',
    },
    'claude-sonnet-4-5-20250929': {
        id: 'claude-sonnet-4-5-20250929',
        providerId: 'anthropic',
        executionTarget: 'server-cloud',
        name: 'Claude Sonnet 4.5',
        shortLabel: 'Claude Sonnet 4.5',
        creator: 'Anthropic',
        badge: '🧠 Deep Analysis',
        badgeColor: '#d97706',
        recommended: false,
        speedRating: 4,
        reasoningRating: 5,
        costTier: 'Paid',
        description: 'Anthropic’s flagship reasoning model for nuanced micro-meteorology and XC route assessment.',
    },

    // ── OpenAI GPT (Cloud BYOK) ──────────────────────────────────────────────
    'gpt-4.1-mini': {
        id: 'gpt-4.1-mini',
        providerId: 'openai',
        executionTarget: 'server-cloud',
        name: 'GPT-4.1 Mini',
        shortLabel: 'GPT-4.1 Mini',
        creator: 'OpenAI',
        badge: '★ Recommended · Fast',
        badgeColor: '#10b981',
        recommended: true,
        speedRating: 5,
        reasoningRating: 4,
        costTier: 'Paid (Low Cost)',
        description: 'Fast, low-latency OpenAI model with rock-solid JSON formatting and function calling.',
    },
    'gpt-4.1': {
        id: 'gpt-4.1',
        providerId: 'openai',
        executionTarget: 'server-cloud',
        name: 'GPT-4.1',
        shortLabel: 'GPT-4.1',
        creator: 'OpenAI',
        badge: '🧠 Flagship',
        badgeColor: '#059669',
        recommended: false,
        speedRating: 4,
        reasoningRating: 5,
        costTier: 'Paid',
        description: 'Full-scale GPT-4.1 model for deep multi-site synthesis.',
    },

    // ── xAI Grok (Cloud BYOK) ────────────────────────────────────────────────
    'grok-3-mini': {
        id: 'grok-3-mini',
        providerId: 'grok',
        executionTarget: 'server-cloud',
        name: 'Grok 3 Mini',
        shortLabel: 'Grok 3 Mini',
        creator: 'xAI',
        badge: '★ Recommended · Fast',
        badgeColor: '#a855f7',
        recommended: true,
        speedRating: 5,
        reasoningRating: 4,
        costTier: 'Paid (Low Cost)',
        description: 'Ultra-fast reasoning model from xAI with full tool-calling support.',
    },
    'grok-3': {
        id: 'grok-3',
        providerId: 'grok',
        executionTarget: 'server-cloud',
        name: 'Grok 3',
        shortLabel: 'Grok 3',
        creator: 'xAI',
        badge: '🧠 Flagship',
        badgeColor: '#7c3aed',
        recommended: false,
        speedRating: 4,
        reasoningRating: 5,
        costTier: 'Paid',
        description: 'xAI’s flagship large model for comprehensive atmospheric analysis.',
    },
};

export const AI_PROVIDERS = {
    webai: {
        id: 'webai',
        name: 'WebAI',
        company: 'On-Device',
        label: 'On-Device WebAI',
        track: 'local',
        requiresApiKey: false,
        badge: '100% Free · No Key',
        badgeColor: '#00c8ff',
        accentColor: '#00c8ff',
        gradient: 'linear-gradient(135deg, #00c8ff, #22c55e)',
        placeholder: '',
        storageKey: 'webaiEnabled',
        modelStorageKey: 'webaiModel',
        defaultModel: 'Qwen2.5-3B-Instruct-q4f16_1-MLC',
        keyUrl: 'https://webgpu.io/',
        keyLabel: 'WebGPU Browser Info',
        modelHint: 'Qwen2.5-3B / Gemini Nano',
        description: 'Run open-source AI models or Chrome Built-in AI directly in your browser — 100% free, private, no API key required.',
        fallbackChain: [
            'Qwen2.5-3B-Instruct-q4f16_1-MLC',
            'Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
        ],
    },
    gemini: {
        id: 'gemini',
        name: 'Gemini',
        company: 'Google',
        label: 'Google Gemini',
        track: 'cloud',
        requiresApiKey: true,
        badge: 'Free tier',
        badgeColor: '#22c55e',
        accentColor: '#4285f4',
        gradient: 'linear-gradient(135deg, #4285f4, #34a853)',
        placeholder: 'AIzaSy...',
        storageKey: 'geminiApiKey',
        modelStorageKey: 'geminiModel',
        defaultModel: 'gemini-3.5-flash-lite',
        keyUrl: 'https://aistudio.google.com/app/apikey',
        keyLabel: 'Google AI Studio',
        modelHint: 'gemini-3.5-flash-lite',
        description: 'Recommended Cloud — free tier key, Gemini 3.5 Flash-Lite (default) & 3.8 Flash with automatic fallback.',
        fallbackChain: [
            'gemini-3.5-flash-lite',
            'gemini-3.8-flash',
            'gemini-3.7-flash',
            'gemini-2.5-flash',
        ],
    },
    anthropic: {
        id: 'anthropic',
        name: 'Claude',
        company: 'Anthropic',
        label: 'Anthropic Claude',
        track: 'cloud',
        requiresApiKey: true,
        badge: 'Paid',
        badgeColor: '#f59e0b',
        accentColor: '#d97706',
        gradient: 'linear-gradient(135deg, #d97706, #f59e0b)',
        placeholder: 'sk-ant-...',
        storageKey: 'anthropicApiKey',
        modelStorageKey: 'anthropicModel',
        defaultModel: 'claude-haiku-4-5-20251001',
        keyUrl: 'https://console.anthropic.com/',
        keyLabel: 'Anthropic Console',
        modelHint: 'claude-haiku-4-5-20251001',
        description: 'Exceptional reasoning & safety analysis — supports Claude Haiku 4.5 & Sonnet 4.5.',
        fallbackChain: [
            'claude-haiku-4-5-20251001',
            'claude-sonnet-4-5-20250929',
        ],
    },
    openai: {
        id: 'openai',
        name: 'GPT',
        company: 'OpenAI',
        label: 'OpenAI GPT',
        track: 'cloud',
        requiresApiKey: true,
        badge: 'Paid',
        badgeColor: '#10b981',
        accentColor: '#059669',
        gradient: 'linear-gradient(135deg, #059669, #10b981)',
        placeholder: 'sk-...',
        storageKey: 'openaiApiKey',
        modelStorageKey: 'openaiModel',
        defaultModel: 'gpt-4.1-mini',
        keyUrl: 'https://platform.openai.com/api-keys',
        keyLabel: 'OpenAI Platform',
        modelHint: 'gpt-4.1-mini',
        description: 'Industry standard, reliable tool calling — supports GPT-4.1 Mini & GPT-4.1.',
        fallbackChain: [
            'gpt-4.1-mini',
            'gpt-4.1',
        ],
    },
    grok: {
        id: 'grok',
        name: 'Grok',
        company: 'xAI',
        label: 'xAI Grok',
        track: 'cloud',
        requiresApiKey: true,
        badge: 'Paid',
        badgeColor: '#a855f7',
        accentColor: '#7c3aed',
        gradient: 'linear-gradient(135deg, #7c3aed, #a855f7)',
        placeholder: 'xai-...',
        storageKey: 'grokApiKey',
        modelStorageKey: 'grokModel',
        defaultModel: 'grok-3-mini',
        keyUrl: 'https://console.x.ai/',
        keyLabel: 'xAI Console',
        modelHint: 'grok-3-mini',
        description: 'Ultra-fast responses, full tool calling — supports Grok 3 Mini & Grok 3.',
        fallbackChain: [
            'grok-3-mini',
            'grok-3',
        ],
    },
};

/**
 * Visible picker models grouped by providerId (excludes hiddenInPicker fallbacks).
 */
export const PROVIDER_MODELS = Object.keys(AI_PROVIDERS).reduce((acc, providerId) => {
    acc[providerId] = Object.values(AI_MODELS).filter(
        (m) => m.providerId === providerId && !m.hiddenInPicker
    );
    return acc;
}, {});

/**
 * Get the ordered fallback model list for a provider, prioritizing `preferredModel`
 * if valid for that provider.
 */
export function getProviderFallbackChain(providerId = 'gemini', preferredModel = null) {
    const provider = AI_PROVIDERS[providerId] || AI_PROVIDERS.gemini;
    const baseChain = [...(provider.fallbackChain || [provider.defaultModel])];

    if (preferredModel && AI_MODELS[preferredModel]?.providerId === provider.id) {
        return [preferredModel, ...baseChain.filter((m) => m !== preferredModel)];
    }
    return baseChain;
}

/**
 * Resolve the primary model for a provider given an optional override.
 */
export function resolveProviderModel(providerId = 'gemini', preferredModel = null) {
    const chain = getProviderFallbackChain(providerId, preferredModel);
    return chain[0];
}

/**
 * Check if an error is a quota/rate-limit/availability error that should trigger model fallback.
 */
export function isFallbackEligibleError(err) {
    const msg = (err?.message || '').toLowerCase();
    const status = err?.status || err?.statusCode;
    return (
        status === 429 ||
        status === 503 ||
        status === 404 ||
        msg.includes('429') ||
        msg.includes('quota') ||
        msg.includes('too many requests') ||
        msg.includes('rate limit') ||
        msg.includes('503') ||
        msg.includes('high demand') ||
        msg.includes('overloaded') ||
        msg.includes('404') ||
        msg.includes('not found')
    );
}
