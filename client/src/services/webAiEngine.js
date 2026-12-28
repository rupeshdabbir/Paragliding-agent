/**
 * Chrome Built-in AI Engine (Gemini Nano via `LanguageModel` Prompt API).
 *
 * Replaces heavy multi-GB WebGPU/WebLLM tab downloads with Chrome's native
 * out-of-process Gemini Nano engine — zero tab freezes, streaming output,
 * and structured JSON constraint support with graceful fallback.
 */

import { detectWebAiCapabilities } from './webAiCapabilities.js';

const BUILTIN_MODEL_ID = 'gemini-nano';

const state = {
    status: 'idle', // 'idle' | 'loading' | 'ready' | 'generating' | 'error'
    activeModelId: null,
    progress: 0, // 0..1
    progressText: '',
    error: null,
};

const listeners = new Set();

function updateState(patch) {
    Object.assign(state, patch);
    for (const listener of listeners) {
        try {
            listener({ ...state });
        } catch {
            // ignore listener errors
        }
    }
}

export function getWebAiState() {
    return { ...state };
}

export function subscribeWebAiState(listener) {
    listeners.add(listener);
    listener({ ...state });
    return () => listeners.delete(listener);
}

function getLanguageModelApi() {
    if (typeof self !== 'undefined' && 'LanguageModel' in self && typeof self.LanguageModel?.create === 'function') {
        return self.LanguageModel;
    }
    return null;
}

/**
 * Strip markdown code fences and parse JSON cleanly (with partial-day salvage).
 */
export function parseJsonSafely(rawText) {
    if (!rawText || typeof rawText !== 'string') {
        throw new Error('Empty response from Chrome Gemini Nano');
    }
    const cleaned = rawText
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();

    try {
        return JSON.parse(cleaned);
    } catch {
        const firstBrace = cleaned.indexOf('{');
        const lastBrace = cleaned.lastIndexOf('}');
        if (firstBrace !== -1 && lastBrace > firstBrace) {
            try {
                return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
            } catch {
                // fall through to partial salvage
            }
        }
        const days = {};
        const dayRegex = /"(\d{4}-\d{2}-\d{2})"\s*:\s*(\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\})/g;
        let match;
        while ((match = dayRegex.exec(cleaned)) !== null) {
            try {
                days[match[1]] = JSON.parse(match[2]);
            } catch {
                // skip incomplete object
            }
        }
        if (Object.keys(days).length > 0) return { days };
        throw new Error('Chrome Gemini Nano returned malformed JSON');
    }
}

/**
 * Create a fresh, isolated Chrome `LanguageModel` session with download progress reporting.
 */
async function createNanoSession({ systemPrompt = '', temperature = 0.2, topK = 3 } = {}) {
    const api = getLanguageModelApi();
    if (!api) {
        throw new Error(
            'Chrome Built-in Gemini Nano is not available in this browser. Use Cloud AI (Gemini 3.5 Flash-Lite free tier) or the built-in Instant Weather Brief.'
        );
    }

    const caps = await detectWebAiCapabilities();
    if (!caps.supported) {
        throw new Error(caps.recommendationReason);
    }

    updateState({
        status: 'loading',
        activeModelId: BUILTIN_MODEL_ID,
        progress: caps.availability === 'available' ? 0.9 : 0.05,
        progressText:
            caps.availability === 'available'
                ? 'Starting Chrome Gemini Nano...'
                : 'Downloading Chrome Gemini Nano in background...',
        error: null,
    });

    const createOpts = {
        temperature,
        topK,
        expectedOutputs: [{ type: 'text', languages: ['en'] }],
        ...(systemPrompt ? { initialPrompts: [{ role: 'system', content: systemPrompt }] } : {}),
        monitor(m) {
            m.addEventListener('downloadprogress', (e) => {
                const loaded = typeof e.loaded === 'number' ? e.loaded : 0;
                updateState({
                    status: 'loading',
                    activeModelId: BUILTIN_MODEL_ID,
                    progress: loaded,
                    progressText: `Downloading Chrome Gemini Nano (${Math.round(loaded * 100)}%)...`,
                    error: null,
                });
            });
        },
    };

    const session = await api.create(createOpts);
    await detectWebAiCapabilities({ forceRefresh: true });
    updateState({
        status: 'ready',
        activeModelId: BUILTIN_MODEL_ID,
        progress: 1,
        progressText: 'Chrome Gemini Nano ready',
        error: null,
    });
    return session;
}

/**
 * Pre-warm / verify Chrome Gemini Nano availability (triggered on user activation click).
 */
export async function ensureModelLoaded() {
    let session = null;
    try {
        session = await createNanoSession({ temperature: 0.2 });
        return { type: 'chrome-nano', modelId: BUILTIN_MODEL_ID };
    } catch (err) {
        updateState({
            status: 'error',
            activeModelId: BUILTIN_MODEL_ID,
            progress: 0,
            progressText: '',
            error: err.message || 'Chrome Gemini Nano could not initialize',
        });
        throw err;
    } finally {
        try { session?.destroy?.(); } catch { /* ignore */ }
    }
}

/**
 * Generates structured JSON using Chrome Gemini Nano (`responseConstraint` JSON Schema with automatic unconstrained fallback).
 */
export async function generateStructuredJson({
    systemPrompt,
    userPrompt,
    schema = null,
    temperature = 0.2,
}) {
    let session = null;
    try {
        session = await createNanoSession({ systemPrompt, temperature });
        updateState({
            status: 'generating',
            activeModelId: BUILTIN_MODEL_ID,
            progressText: 'Summarizing conditions with Chrome Gemini Nano...',
        });

        let raw = '';
        if (schema) {
            try {
                raw = await session.prompt(userPrompt, { responseConstraint: schema });
                return { data: parseJsonSafely(raw), usedModel: BUILTIN_MODEL_ID };
            } catch (constraintErr) {
                console.warn('[webAiEngine] Chrome Nano schema constraint failed, retrying plain JSON prompt:', constraintErr.message);
            }
        }

        raw = await session.prompt(userPrompt);
        return { data: parseJsonSafely(raw), usedModel: BUILTIN_MODEL_ID };
    } catch (err) {
        updateState({
            status: 'error',
            activeModelId: BUILTIN_MODEL_ID,
            error: err.message || 'Chrome Gemini Nano inference failed',
        });
        throw err;
    } finally {
        try { session?.destroy?.(); } catch { /* ignore */ }
        updateState({
            status: 'ready',
            activeModelId: BUILTIN_MODEL_ID,
            progress: 1,
            progressText: 'Chrome Gemini Nano ready',
        });
    }
}

/**
 * Streams a conversational reply using Chrome Gemini Nano (`promptStreaming`).
 */
export async function generateChatStream({
    messages = [],
    temperature = 0.4,
    onChunk,
}) {
    let session = null;
    try {
        const systemMsg = messages.find((m) => m.role === 'system')?.content || '';
        const historyMsgs = messages
            .filter((m) => m.role !== 'system')
            .slice(0, -1)
            .map((m) => `${m.role === 'assistant' ? 'SkyPilot' : 'Pilot'}: ${m.content}`)
            .join('\n');
        const lastUser = messages[messages.length - 1]?.content || '';
        const composedPrompt = historyMsgs
            ? `Recent conversation:\n${historyMsgs}\n\nPilot: ${lastUser}`
            : lastUser;

        session = await createNanoSession({ systemPrompt: systemMsg, temperature });
        updateState({
            status: 'generating',
            activeModelId: BUILTIN_MODEL_ID,
            progressText: 'Generating response with Chrome Gemini Nano...',
        });

        let fullReply = '';
        if (typeof session.promptStreaming === 'function') {
            const stream = session.promptStreaming(composedPrompt);
            for await (const chunk of stream) {
                const text = String(chunk || '');
                // Chrome's promptStreaming yields incremental deltas in current builds,
                // or full accumulated text in older builds — handle both cleanly!
                const delta = text.startsWith(fullReply) && fullReply.length > 0
                    ? text.slice(fullReply.length)
                    : text;
                if (delta) {
                    fullReply += delta;
                    if (onChunk) onChunk(delta, fullReply);
                }
            }
        } else {
            fullReply = String((await session.prompt(composedPrompt)) || '');
            if (fullReply && onChunk) onChunk(fullReply, fullReply);
        }

        return {
            reply: fullReply.trim() || 'No response generated.',
            usedModel: BUILTIN_MODEL_ID,
        };
    } catch (err) {
        updateState({
            status: 'error',
            activeModelId: BUILTIN_MODEL_ID,
            error: err.message || 'Chrome Gemini Nano chat failed',
        });
        throw err;
    } finally {
        try { session?.destroy?.(); } catch { /* ignore */ }
        updateState({
            status: 'ready',
            activeModelId: BUILTIN_MODEL_ID,
            progress: 1,
            progressText: 'Chrome Gemini Nano ready',
        });
    }
}
