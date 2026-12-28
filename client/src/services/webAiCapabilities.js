/**
 * Detects Chrome Built-in AI (Gemini Nano via the Prompt API `LanguageModel`).
 * Runs natively out-of-process in Chrome Desktop (zero 4 GB WebLLM downloads, zero tab freezes).
 */

const BUILTIN_MODEL_ID = 'gemini-nano';

let cachedCapabilities = null;

function getLanguageModelApi() {
    if (typeof self === 'undefined') return null;
    if ('LanguageModel' in self && typeof self.LanguageModel?.availability === 'function') {
        return self.LanguageModel;
    }
    return null;
}

/**
 * Inspect browser support for Chrome Built-in AI (Gemini Nano).
 * Returns `{ supported, availability, anySupported, recommendedModelId, recommendationReason }`.
 */
export async function detectWebAiCapabilities({ forceRefresh = false } = {}) {
    if (cachedCapabilities && !forceRefresh) {
        return cachedCapabilities;
    }

    const result = {
        supported: false,
        availability: 'unavailable', // 'available' | 'downloadable' | 'downloading' | 'unavailable'
        anySupported: false,
        recommendedModelId: BUILTIN_MODEL_ID,
        recommendationReason:
            'Chrome Built-in Gemini Nano is available on Chrome Desktop (138+, 16 GB RAM). On iPhone, Safari, or Firefox, use Cloud AI (Gemini 3.5 Flash-Lite free tier) or the built-in Instant Weather Brief.',
    };

    const api = getLanguageModelApi();
    if (!api) {
        cachedCapabilities = result;
        return result;
    }

    try {
        const availability = await api.availability({
            expectedOutputs: [{ type: 'text', languages: ['en'] }],
        });
        result.availability = String(availability || 'unavailable');
        result.supported = availability === 'available' || availability === 'downloadable' || availability === 'downloading';
        result.anySupported = result.supported;

        if (availability === 'available') {
            result.recommendationReason = 'Chrome Gemini Nano is already installed in your browser — ready for instant, free on-device summaries with zero tab hangs.';
        } else if (availability === 'downloadable' || availability === 'downloading') {
            result.recommendationReason = 'Your Chrome browser supports Gemini Nano — Chrome will download it once in the background when you activate.';
        } else {
            result.recommendationReason = 'Chrome detected, but Gemini Nano is unavailable on this device (requires Chrome Desktop 138+ with >=16 GB RAM & >=22 GB free disk). Use Cloud AI (Gemini 3.5 Flash-Lite free tier) instead.';
        }
    } catch {
        result.supported = false;
        result.anySupported = false;
        result.availability = 'unavailable';
    }

    cachedCapabilities = result;
    return result;
}
