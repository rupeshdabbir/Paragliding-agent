/**
 * Single Source of Truth — Declarative AI Provider & Curated Model Registry
 *
 * Shared by both `server/` (Node ESM) and `client/` (Vite ESM).
 *
 * Maintenance model:
 * - Cloud providers auto-discover the latest models live from each provider's
 *   official `/models` API via `POST /api/models` (and during key validation).
 * - The entries below serve as (a) curated pre-key defaults, (b) resilient
 *   offline/fallback chains, and (c) the strictly curated 2-model Local WebAI roster.
 * - `getProviderFallbackChain()` honors ANY valid dynamically discovered or
 *   custom cloud model ID first, falling back to the curated chain on 404/429/503.
 */

export const AI_MODELS = {
    // ── Google Gemini (Cloud BYOK — Helium-First Free-Tier Optimized) ────────
    'gemini-4-helium': {
        id: 'gemini-4-helium',
        providerId: 'gemini',
        executionTarget: 'server-cloud',
        name: 'Gemini 4 Helium',
        shortLabel: 'Gemini 4 Helium',
        creator: 'Google',
        tier: 'Recommended',
        badge: 'Recommended · Best Free Tier',
        badgeColor: '#22c55e',
        recommended: true,
        freeTier: true,
        speedRating: 5,
        reasoningRating: 5,
        costTier: 'Free Tier',
        description: 'Best overall Gemini model available on the Free Tier — 1M context, fast reasoning, and smart auto-fallback.',
    },
    'gemini-helium': {
        id: 'gemini-helium',
        providerId: 'gemini',
        executionTarget: 'server-cloud',
        name: 'Gemini Helium',
        shortLabel: 'Gemini Helium',
        creator: 'Google',
        tier: 'Fast',
        badge: 'Free Tier Alias',
        badgeColor: '#22c55e',
        recommended: false,
        freeTier: true,
        hiddenInPicker: true,
        speedRating: 5,
        reasoningRating: 5,
        costTier: 'Free Tier',
        description: 'Alias fallback for Gemini Helium in projects exposing the unversioned model ID.',
    },
    'gemini-4-neon': {
        id: 'gemini-4-neon',
        providerId: 'gemini',
        executionTarget: 'server-cloud',
        name: 'Gemini 4 Neon',
        shortLabel: 'Gemini 4 Neon',
        creator: 'Google',
        tier: 'Frontier',
        badge: 'Frontier · Paid Tier',
        badgeColor: '#00c8ff',
        recommended: false,
        freeTier: false,
        speedRating: 4,
        reasoningRating: 5,
        costTier: 'Paid Tier',
        description: 'Frontier reasoning for paid API keys; smart fallback auto-cascades to Free Tier models if billing is not enabled.',
    },
    'gemini-3.5-flash-lite': {
        id: 'gemini-3.5-flash-lite',
        providerId: 'gemini',
        executionTarget: 'server-cloud',
        name: 'Gemini 3.5 Flash-Lite',
        shortLabel: 'Gemini 3.5 Flash-Lite',
        creator: 'Google',
        tier: 'Fast',
        badge: 'Free Tier · High Quota',
        badgeColor: '#10b981',
        recommended: false,
        freeTier: true,
        speedRating: 5,
        reasoningRating: 4,
        costTier: 'Free Tier',
        description: 'Ultra-fast responses with the highest Google AI Studio free-tier quota — primary high-volume fallback.',
    },
    'gemini-3.8-flash': {
        id: 'gemini-3.8-flash',
        providerId: 'gemini',
        executionTarget: 'server-cloud',
        name: 'Gemini 3.8 Flash',
        shortLabel: 'Gemini 3.8 Flash',
        creator: 'Google',
        tier: 'Reasoning',
        badge: 'Fast Flash',
        badgeColor: '#38bdf8',
        recommended: false,
        freeTier: true,
        speedRating: 5,
        reasoningRating: 5,
        costTier: 'Free Tier / Low Cost',
        description: 'Fast Flash model for nuanced 7-day meteorological synthesis and multi-tool chat.',
    },
    'gemini-3.1-flash-lite': {
        id: 'gemini-3.1-flash-lite',
        providerId: 'gemini',
        executionTarget: 'server-cloud',
        name: 'Gemini 3.1 Flash-Lite',
        shortLabel: 'Gemini 3.1 Flash-Lite',
        creator: 'Google',
        tier: 'Legacy',
        badge: 'Free Tier Fallback',
        badgeColor: '#64748b',
        recommended: false,
        freeTier: true,
        hiddenInPicker: true,
        speedRating: 5,
        reasoningRating: 4,
        costTier: 'Free Tier',
        description: 'Secondary Free Tier Flash-Lite model retained in the smart fallback chain.',
    },
    'gemini-2.5-flash': {
        id: 'gemini-2.5-flash',
        providerId: 'gemini',
        executionTarget: 'server-cloud',
        name: 'Gemini 2.5 Flash',
        shortLabel: 'Gemini 2.5 Flash',
        creator: 'Google',
        tier: 'Legacy',
        badge: 'Legacy Fallback',
        badgeColor: '#64748b',
        recommended: false,
        freeTier: true,
        hiddenInPicker: true,
        speedRating: 4,
        reasoningRating: 4,
        costTier: 'Free Tier',
        description: 'Proven Free Tier fallback model used automatically if newer tiers hit quota.',
    },

    // ── Anthropic Claude (Cloud BYOK — Curated Defaults & Fallbacks) ─────────
    'claude-sonnet-5-6': {
        id: 'claude-sonnet-5-6',
        providerId: 'anthropic',
        executionTarget: 'server-cloud',
        name: 'Claude Sonnet 5.6',
        shortLabel: 'Sonnet 5.6',
        creator: 'Anthropic',
        tier: 'Balanced',
        badge: 'Recommended',
        badgeColor: '#f59e0b',
        recommended: true,
        speedRating: 5,
        reasoningRating: 5,
        costTier: 'Paid',
        description: 'Balanced speed and deep meteorological safety reasoning with strong tool calling.',
    },
    'claude-haiku-5-5': {
        id: 'claude-haiku-5-5',
        providerId: 'anthropic',
        executionTarget: 'server-cloud',
        name: 'Claude Haiku 5.5',
        shortLabel: 'Haiku 5.5',
        creator: 'Anthropic',
        tier: 'Fast',
        badge: 'Ultra-Fast',
        badgeColor: '#fbbf24',
        recommended: false,
        speedRating: 5,
        reasoningRating: 4,
        costTier: 'Paid (Low Cost)',
        description: 'Low-latency, cost-efficient Claude model for quick site checks.',
    },
    'claude-opus-5-6': {
        id: 'claude-opus-5-6',
        providerId: 'anthropic',
        executionTarget: 'server-cloud',
        name: 'Claude Opus 5.6',
        shortLabel: 'Opus 5.6',
        creator: 'Anthropic',
        tier: 'Flagship',
        badge: 'Flagship',
        badgeColor: '#d97706',
        recommended: false,
        speedRating: 4,
        reasoningRating: 5,
        costTier: 'Paid (Premium)',
        description: 'Top-tier Claude reasoning for complex XC planning and micro-meteorology.',
    },
    'claude-haiku-4-5-20251001': {
        id: 'claude-haiku-4-5-20251001',
        providerId: 'anthropic',
        executionTarget: 'server-cloud',
        name: 'Claude Haiku 4.5',
        shortLabel: 'Haiku 4.5',
        creator: 'Anthropic',
        tier: 'Legacy',
        badge: 'Legacy Fallback',
        badgeColor: '#64748b',
        recommended: false,
        hiddenInPicker: true,
        speedRating: 5,
        reasoningRating: 4,
        costTier: 'Paid (Low Cost)',
        description: 'Previous-generation Claude Haiku retained for automatic fallback.',
    },
    'claude-sonnet-4-5-20250929': {
        id: 'claude-sonnet-4-5-20250929',
        providerId: 'anthropic',
        executionTarget: 'server-cloud',
        name: 'Claude Sonnet 4.5',
        shortLabel: 'Sonnet 4.5',
        creator: 'Anthropic',
        tier: 'Legacy',
        badge: 'Legacy Fallback',
        badgeColor: '#64748b',
        recommended: false,
        hiddenInPicker: true,
        speedRating: 4,
        reasoningRating: 5,
        costTier: 'Paid',
        description: 'Previous-generation Claude Sonnet retained for automatic fallback.',
    },

    // ── OpenAI GPT (Cloud BYOK — Curated Defaults & Fallbacks) ───────────────
    'gpt-6.2-sol': {
        id: 'gpt-6.2-sol',
        providerId: 'openai',
        executionTarget: 'server-cloud',
        name: 'GPT-6.2 Sol',
        shortLabel: 'GPT-6.2 Sol',
        creator: 'OpenAI',
        tier: 'Balanced',
        badge: 'Recommended',
        badgeColor: '#10b981',
        recommended: true,
        speedRating: 5,
        reasoningRating: 5,
        costTier: 'Paid',
        description: 'Balanced everyday OpenAI model with reliable tool calling and structured verdicts.',
    },
    'gpt-6.1-terra': {
        id: 'gpt-6.1-terra',
        providerId: 'openai',
        executionTarget: 'server-cloud',
        name: 'GPT-6.1 Terra',
        shortLabel: 'GPT-6.1 Terra',
        creator: 'OpenAI',
        tier: 'Fast',
        badge: 'Fast',
        badgeColor: '#34d399',
        recommended: false,
        speedRating: 5,
        reasoningRating: 4,
        costTier: 'Paid (Low Cost)',
        description: 'Fast, efficient OpenAI model for responsive chat and forecast checks.',
    },
    'gpt-6.3-astra': {
        id: 'gpt-6.3-astra',
        providerId: 'openai',
        executionTarget: 'server-cloud',
        name: 'GPT-6.3 Astra',
        shortLabel: 'GPT-6.3 Astra',
        creator: 'OpenAI',
        tier: 'Flagship',
        badge: 'Flagship',
        badgeColor: '#059669',
        recommended: false,
        speedRating: 4,
        reasoningRating: 5,
        costTier: 'Paid (Premium)',
        description: 'Flagship OpenAI reasoning model for deep multi-site atmospheric analysis.',
    },
    'gpt-4.1-mini': {
        id: 'gpt-4.1-mini',
        providerId: 'openai',
        executionTarget: 'server-cloud',
        name: 'GPT-4.1 Mini',
        shortLabel: 'GPT-4.1 Mini',
        creator: 'OpenAI',
        tier: 'Legacy',
        badge: 'Legacy Fallback',
        badgeColor: '#64748b',
        recommended: false,
        hiddenInPicker: true,
        speedRating: 5,
        reasoningRating: 4,
        costTier: 'Paid (Low Cost)',
        description: 'Stable OpenAI fallback model.',
    },
    'gpt-4.1': {
        id: 'gpt-4.1',
        providerId: 'openai',
        executionTarget: 'server-cloud',
        name: 'GPT-4.1',
        shortLabel: 'GPT-4.1',
        creator: 'OpenAI',
        tier: 'Legacy',
        badge: 'Legacy Fallback',
        badgeColor: '#64748b',
        recommended: false,
        hiddenInPicker: true,
        speedRating: 4,
        reasoningRating: 5,
        costTier: 'Paid',
        description: 'Stable OpenAI fallback model.',
    },

    // ── xAI Grok (Cloud BYOK — Curated Defaults & Fallbacks) ─────────────────
    'grok-4.7': {
        id: 'grok-4.7',
        providerId: 'grok',
        executionTarget: 'server-cloud',
        name: 'Grok 4.7',
        shortLabel: 'Grok 4.7',
        creator: 'xAI',
        tier: 'Flagship',
        badge: 'Recommended',
        badgeColor: '#a855f7',
        recommended: true,
        speedRating: 5,
        reasoningRating: 5,
        costTier: 'Paid',
        description: 'Current xAI flagship model for rapid flight reasoning and agent tool calling.',
    },
    'grok-4.20-0309-reasoning': {
        id: 'grok-4.20-0309-reasoning',
        providerId: 'grok',
        executionTarget: 'server-cloud',
        name: 'Grok 4.20 Reasoning',
        shortLabel: 'Grok 4.20',
        creator: 'xAI',
        tier: 'Reasoning',
        badge: 'Deep Reasoning',
        badgeColor: '#7c3aed',
        recommended: false,
        speedRating: 4,
        reasoningRating: 5,
        costTier: 'Paid',
        description: '1M-context Grok reasoning model for detailed multi-day weather synthesis.',
    },
    'grok-3-mini': {
        id: 'grok-3-mini',
        providerId: 'grok',
        executionTarget: 'server-cloud',
        name: 'Grok 3 Mini',
        shortLabel: 'Grok 3 Mini',
        creator: 'xAI',
        tier: 'Legacy',
        badge: 'Legacy Fallback',
        badgeColor: '#64748b',
        recommended: false,
        hiddenInPicker: true,
        speedRating: 5,
        reasoningRating: 4,
        costTier: 'Paid (Low Cost)',
        description: 'Previous-generation Grok fallback model.',
    },
    'grok-3': {
        id: 'grok-3',
        providerId: 'grok',
        executionTarget: 'server-cloud',
        name: 'Grok 3',
        shortLabel: 'Grok 3',
        creator: 'xAI',
        tier: 'Legacy',
        badge: 'Legacy Fallback',
        badgeColor: '#64748b',
        recommended: false,
        hiddenInPicker: true,
        speedRating: 4,
        reasoningRating: 5,
        costTier: 'Paid',
        description: 'Previous-generation Grok fallback model.',
    },

    // ── Local Browser AI (FREE Fallback — Strictly Curated to 2 Capable Models)
    'Qwen3-4B-q4f16_1-MLC': {
        id: 'Qwen3-4B-q4f16_1-MLC',
        providerId: 'webai',
        executionTarget: 'client-webgpu',
        name: 'Qwen 3 4B',
        shortLabel: 'Qwen 3 4B (Local)',
        creator: 'Alibaba Cloud',
        tier: 'Balanced',
        badge: 'Recommended · Most Laptops',
        badgeColor: '#10b981',
        recommended: true,
        downloadSizeLabel: '~2.4 GB',
        downloadSizeMB: 2400,
        vramRequiredMB: 3432,
        speedRating: 4,
        reasoningRating: 5,
        costTier: 'FREE (On-Device)',
        description: 'High-accuracy 4B model with strong wind math and structured safety verdicts. Runs smoothly on most WebGPU laptops.',
    },
    'Qwen3-8B-q4f16_1-MLC': {
        id: 'Qwen3-8B-q4f16_1-MLC',
        providerId: 'webai',
        executionTarget: 'client-webgpu',
        name: 'Qwen 3 8B',
        shortLabel: 'Qwen 3 8B (Local)',
        creator: 'Alibaba Cloud',
        tier: 'Flagship',
        badge: 'Max Local Accuracy · Pro GPU',
        badgeColor: '#0ea5e9',
        recommended: false,
        downloadSizeLabel: '~4.5 GB',
        downloadSizeMB: 4500,
        vramRequiredMB: 5696,
        speedRating: 3,
        reasoningRating: 5,
        costTier: 'FREE (On-Device)',
        description: 'Near-cloud-grade 8B reasoning for Apple Silicon & discrete GPUs when you want maximum safety accuracy offline.',
    },
};

export const AI_PROVIDERS = {
    gemini: {
        id: 'gemini',
        name: 'Gemini',
        company: 'Google',
        label: 'Google Gemini',
        track: 'cloud',
        requiresApiKey: true,
        supportsLiveDiscovery: true,
        badge: 'Free tier',
        badgeColor: '#22c55e',
        accentColor: '#4285f4',
        gradient: 'linear-gradient(135deg, #4285f4, #34a853)',
        placeholder: 'AIzaSy...',
        storageKey: 'geminiApiKey',
        modelStorageKey: 'geminiModel',
        defaultModel: 'gemini-4-helium',
        keyUrl: 'https://aistudio.google.com/app/apikey',
        keyLabel: 'Google AI Studio',
        modelHint: 'gemini-4-helium',
        description: 'Free tier available — defaults to Gemini 4 Helium with smart fallback to Neon & Flash-Lite models.',
        fallbackChain: [
            'gemini-4-helium',
            'gemini-helium',
            'gemini-4-neon',
            'gemini-3.5-flash-lite',
            'gemini-3.8-flash',
            'gemini-3.1-flash-lite',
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
        supportsLiveDiscovery: true,
        badge: 'Paid',
        badgeColor: '#f59e0b',
        accentColor: '#d97706',
        gradient: 'linear-gradient(135deg, #d97706, #f59e0b)',
        placeholder: 'sk-ant-...',
        storageKey: 'anthropicApiKey',
        modelStorageKey: 'anthropicModel',
        defaultModel: 'claude-sonnet-5-6',
        keyUrl: 'https://console.anthropic.com/',
        keyLabel: 'Anthropic Console',
        modelHint: 'claude-sonnet-5-6',
        description: 'Sharp safety reasoning & tool use — auto-discovers the latest Claude models live.',
        fallbackChain: [
            'claude-sonnet-5-6',
            'claude-haiku-5-5',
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
        supportsLiveDiscovery: true,
        badge: 'Paid',
        badgeColor: '#10b981',
        accentColor: '#059669',
        gradient: 'linear-gradient(135deg, #059669, #10b981)',
        placeholder: 'sk-...',
        storageKey: 'openaiApiKey',
        modelStorageKey: 'openaiModel',
        defaultModel: 'gpt-6.2-sol',
        keyUrl: 'https://platform.openai.com/api-keys',
        keyLabel: 'OpenAI Platform',
        modelHint: 'gpt-6.2-sol',
        description: 'Reliable structured outputs & tool use — auto-discovers the latest GPT models live.',
        fallbackChain: [
            'gpt-6.2-sol',
            'gpt-6.1-terra',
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
        supportsLiveDiscovery: true,
        badge: 'Paid',
        badgeColor: '#a855f7',
        accentColor: '#7c3aed',
        gradient: 'linear-gradient(135deg, #7c3aed, #a855f7)',
        placeholder: 'xai-...',
        storageKey: 'grokApiKey',
        modelStorageKey: 'grokModel',
        defaultModel: 'grok-4.7',
        keyUrl: 'https://console.x.ai/',
        keyLabel: 'xAI Console',
        modelHint: 'grok-4.7',
        description: 'High-speed reasoning & tool calling — auto-discovers the latest Grok models live.',
        fallbackChain: [
            'grok-4.7',
            'grok-4.20-0309-reasoning',
            'grok-3-mini',
            'grok-3',
        ],
    },
    webai: {
        id: 'webai',
        name: 'Local AI',
        company: 'In-Browser · FREE',
        label: 'Local Browser AI (FREE)',
        track: 'local',
        requiresApiKey: false,
        supportsLiveDiscovery: false,
        badge: 'FREE · No Key',
        badgeColor: '#10b981',
        accentColor: '#10b981',
        gradient: 'linear-gradient(135deg, #10b981, #0ea5e9)',
        placeholder: '',
        storageKey: 'webaiEnabled',
        modelStorageKey: 'webaiModel',
        defaultModel: 'Qwen3-4B-q4f16_1-MLC',
        keyUrl: 'https://webgpu.io/',
        keyLabel: 'WebGPU Browser Info',
        modelHint: 'Qwen 3 4B / 8B',
        description: 'Free fallback option running 100% locally on your GPU — zero API keys, private, curated to 2 high-capability models.',
        fallbackChain: [
            'Qwen3-4B-q4f16_1-MLC',
            'Qwen3-8B-q4f16_1-MLC',
        ],
    },
};

/**
 * Visible curated picker models grouped by providerId (excludes hiddenInPicker fallbacks).
 */
export const PROVIDER_MODELS = Object.keys(AI_PROVIDERS).reduce((acc, providerId) => {
    acc[providerId] = Object.values(AI_MODELS).filter(
        (m) => m.providerId === providerId && !m.hiddenInPicker
    );
    return acc;
}, {});

/**
 * Safe model ID validator for dynamically discovered or custom user-supplied cloud model IDs.
 */
export function isSafeModelId(modelId) {
    return typeof modelId === 'string' && /^[a-zA-Z0-9._:/-]{2,120}$/.test(modelId.trim());
}

/**
 * Get the ordered fallback model list for a provider, prioritizing `preferredModel`.
 *
 * For cloud providers, ANY safe dynamically discovered or custom model ID is
 * honored first (so newly released models work immediately with zero code changes),
 * backed by the provider's curated fallbackChain if the primary returns 404/429/503.
 *
 * For `webai`, only verified curated local models are accepted.
 */
export function getProviderFallbackChain(providerId = 'gemini', preferredModel = null) {
    const provider = AI_PROVIDERS[providerId] || AI_PROVIDERS.gemini;
    const baseChain = [...(provider.fallbackChain || [provider.defaultModel])];
    const trimmed = typeof preferredModel === 'string' ? preferredModel.trim() : '';

    if (!trimmed || !isSafeModelId(trimmed)) {
        return baseChain;
    }

    if (provider.id === 'webai') {
        if (AI_MODELS[trimmed]?.providerId === 'webai') {
            return [trimmed, ...baseChain.filter((m) => m !== trimmed)];
        }
        return baseChain;
    }

    // Reject if the model clearly belongs to a different known provider
    const knownMeta = AI_MODELS[trimmed];
    if (knownMeta && knownMeta.providerId !== provider.id) {
        return baseChain;
    }

    return [trimmed, ...baseChain.filter((m) => m !== trimmed)];
}

/**
 * Resolve the primary model for a provider given an optional override.
 */
export function resolveProviderModel(providerId = 'gemini', preferredModel = null) {
    const chain = getProviderFallbackChain(providerId, preferredModel);
    return chain[0];
}

/**
 * Heuristic check for whether a Gemini model is typically accessible on the Free Tier
 * (used by smart fallback & live discovery ranking).
 */
export function isModelFreeTierFriendly(modelId = '') {
    const id = String(modelId || '').toLowerCase();
    const known = AI_MODELS[modelId];
    if (known && typeof known.freeTier === 'boolean') return known.freeTier;
    if (id.includes('neon') || id.includes('carbon') || id.includes('ultra') || id.includes('-pro')) {
        return false;
    }
    return id.includes('helium') || id.includes('hydrogen') || id.includes('flash');
}

/**
 * Classify a provider error to drive smart adaptive fallback & per-key cooldowns.
 *
 * Returns `{ eligible: boolean, reason: string, cooldownSeconds: number }`:
 * - `auth` (eligible: false): invalid API key — fail fast, never cascade.
 * - `tier_or_unavailable` (eligible: true, 30 min cooldown): 404, billing/paid-tier gate,
 *   limit: 0 quota, or model-level 403 permission error.
 * - `rate_limit` (eligible: true, 2 min cooldown): 429 / RPM / TPM / RESOURCE_EXHAUSTED.
 * - `overloaded` (eligible: true, 90s cooldown): 503 / 504 / high demand / capacity.
 */
export function classifyFallbackError(err) {
    const rawMsg = [
        err?.message || '',
        err?.errorDetails ? JSON.stringify(err.errorDetails) : '',
    ].join(' ');
    const msg = rawMsg.toLowerCase();
    const status = Number(err?.status || err?.statusCode || 0);

    // Never fall back on bad credentials / invalid API key
    if (
        status === 401 ||
        msg.includes('api_key_invalid') ||
        msg.includes('api key not valid') ||
        msg.includes('invalid api key') ||
        msg.includes('incorrect api key') ||
        msg.includes('invalid x-api-key') ||
        msg.includes('authentication_error')
    ) {
        return { eligible: false, reason: 'auth', cooldownSeconds: 0 };
    }

    // Paid-tier gate, zero free-tier quota, or missing/retired model -> 30 min cooldown
    const isTierOrMissing =
        status === 404 ||
        status === 403 ||
        msg.includes('404') ||
        msg.includes('not found') ||
        msg.includes('limit: 0') ||
        msg.includes('free_tier') ||
        msg.includes('free tier') ||
        msg.includes('paid tier') ||
        msg.includes('billing') ||
        msg.includes('permission_denied') ||
        msg.includes('permission denied') ||
        msg.includes('does not have access') ||
        msg.includes('not supported for generatecontent');

    if (isTierOrMissing) {
        return { eligible: true, reason: 'tier_or_unavailable', cooldownSeconds: 30 * 60 };
    }

    // Transient rate limit / quota exhaustion -> respect retry hint or default 2 min cooldown
    if (
        status === 429 ||
        msg.includes('429') ||
        msg.includes('quota') ||
        msg.includes('too many requests') ||
        msg.includes('rate limit') ||
        msg.includes('resource_exhausted')
    ) {
        let cooldownSeconds = 120;
        const retryMatch = msg.match(/retry(?:\s+in|\s+after|delay["']?:\s*["']?)?\s*(\d{1,3})\s*s/);
        if (retryMatch) {
            cooldownSeconds = Math.max(30, Math.min(300, parseInt(retryMatch[1], 10)));
        }
        return { eligible: true, reason: 'rate_limit', cooldownSeconds };
    }

    // Temporary upstream overload / capacity spike -> 90s cooldown
    if (
        status === 503 ||
        status === 504 ||
        msg.includes('503') ||
        msg.includes('504') ||
        msg.includes('high demand') ||
        msg.includes('overloaded') ||
        msg.includes('temporarily unavailable') ||
        msg.includes('service unavailable') ||
        msg.includes('capacity')
    ) {
        return { eligible: true, reason: 'overloaded', cooldownSeconds: 90 };
    }

    return { eligible: false, reason: 'unknown', cooldownSeconds: 0 };
}

/**
 * Check if an error is a quota/rate-limit/tier/availability error that should trigger model fallback.
 */
export function isFallbackEligibleError(err) {
    return classifyFallbackError(err).eligible;
}
