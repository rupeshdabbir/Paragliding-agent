import { getAIHeaders } from './aiHeaders.jsx';
import { toast } from '../components/UpdateToast.jsx';

export const LIVE_ENGINE_KEY = 'skypilot_live_engine';
export const LIVE_MODEL_KEY = 'skypilot_live_model';
export const LIVE_VOICE_KEY = 'skypilot_live_voice';
export const LIVE_VOICE_CONFIGURED_KEY = 'skypilot_live_voice_configured';

const PREVIEW_TIMEOUT_MS = 9000;

const audioBlobUrlCache = new Map();
let activeAudioEl = null;
let activePreviewAbort = null;
let activePreviewToken = 0;

export function getStoredLiveEngine() {
    try {
        const stored = localStorage.getItem(LIVE_ENGINE_KEY);
        if (stored === 'duplex-1') return 'duplex-1';
        if (stored === 'live-1') return 'live-1';
        if (localStorage.getItem(LIVE_MODEL_KEY) === 'gemini-live-duplex-1') return 'duplex-1';
    } catch { /* ignore */ }
    return 'live-1';
}

export function engineToGeminiModel(engine) {
    return engine === 'duplex-1' ? 'gemini-live-duplex-1' : 'gemini-live-1';
}

export function setStoredLiveEngine(engine) {
    const clean = engine === 'duplex-1' ? 'duplex-1' : 'live-1';
    try {
        localStorage.setItem(LIVE_ENGINE_KEY, clean);
        localStorage.setItem(LIVE_MODEL_KEY, engineToGeminiModel(clean));
    } catch { /* ignore */ }
    if (typeof window !== 'undefined') {
        window.dispatchEvent(
            new CustomEvent('live-engine-changed', {
                detail: { engine: clean, model: engineToGeminiModel(clean) },
            })
        );
    }
    return clean;
}

export function isVoiceConfigured() {
    try {
        return localStorage.getItem(LIVE_VOICE_CONFIGURED_KEY) === '1';
    } catch {
        return false;
    }
}

export function markVoiceConfigured() {
    try {
        localStorage.setItem(LIVE_VOICE_CONFIGURED_KEY, '1');
    } catch { /* ignore */ }
}

export function stopVoicePreview() {
    activePreviewToken += 1;
    if (activePreviewAbort) {
        activePreviewAbort.abort();
        activePreviewAbort = null;
    }
    if (activeAudioEl) {
        try {
            activeAudioEl.pause();
            activeAudioEl.currentTime = 0;
        } catch { /* ignore */ }
        activeAudioEl = null;
    }
}

function playBlobUrl(url, token, onDone) {
    return new Promise((resolve) => {
        try {
            const audio = new Audio(url);
            activeAudioEl = audio;
            const cleanup = () => {
                if (activeAudioEl === audio) activeAudioEl = null;
                if (token === activePreviewToken) onDone?.();
                resolve(true);
            };
            audio.onended = cleanup;
            audio.onerror = () => {
                if (activeAudioEl === audio) activeAudioEl = null;
                resolve(false);
            };
            const p = audio.play();
            if (p && typeof p.catch === 'function') {
                p.catch(() => {
                    if (activeAudioEl === audio) activeAudioEl = null;
                    resolve(false);
                });
            }
        } catch {
            resolve(false);
        }
    });
}

function base64ToBlobUrl(base64, mimeType = 'audio/wav') {
    const binStr = atob(base64);
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) {
        bytes[i] = binStr.charCodeAt(i);
    }
    return URL.createObjectURL(new Blob([bytes], { type: mimeType }));
}

/**
 * Play an authentic Gemini TTS voice preview for a SkyPilot Co-Pilot persona.
 * - Instant 0ms replay from in-memory `Blob` cache after first synthesis
 * - Calls `POST /api/live/voice-preview` with a 9000ms timeout
 * - Never fakes a robotic browser speechSynthesis voice; shows an honest info toast if unavailable
 */
export async function previewVoice(voiceId, { onLoading, onPlaying, onEnd } = {}) {
    stopVoicePreview();
    const token = activePreviewToken;

    const finish = () => {
        if (token === activePreviewToken) onEnd?.(voiceId);
    };

    // 1. Instant 0ms in-memory replay if already synthesized this session
    if (audioBlobUrlCache.has(voiceId)) {
        onPlaying?.(voiceId);
        const played = await playBlobUrl(audioBlobUrlCache.get(voiceId), token, finish);
        if (played || token !== activePreviewToken) return;
    }

    // 2. Fetch real Gemini TTS sample from backend (9s timeout for cold synthesis)
    onLoading?.(voiceId);
    const controller = new AbortController();
    activePreviewAbort = controller;
    const timeoutId = window.setTimeout(() => controller.abort(), PREVIEW_TIMEOUT_MS);

    try {
        const aiHeaders = getAIHeaders();
        let directGeminiKey = '';
        try {
            directGeminiKey = (
                localStorage.getItem('geminiApiKey') ||
                localStorage.getItem('skypilot_api_key_gemini') ||
                ''
            ).trim();
        } catch { /* ignore */ }
        const res = await fetch('/api/live/voice-preview', {
            method: 'POST',
            signal: controller.signal,
            headers: {
                'Content-Type': 'application/json',
                ...aiHeaders,
                ...(directGeminiKey ? { 'x-gemini-api-key': directGeminiKey } : {}),
            },
            body: JSON.stringify({ voice: voiceId }),
        });

        window.clearTimeout(timeoutId);
        if (token !== activePreviewToken) return;

        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        if (res.ok && contentType.startsWith('audio/')) {
            const blob = await res.blob();
            if (token !== activePreviewToken) return;
            const url = URL.createObjectURL(blob);
            audioBlobUrlCache.set(voiceId, url);
            onPlaying?.(voiceId);
            const played = await playBlobUrl(url, token, finish);
            if (played) return;
        } else if (res.ok && contentType.includes('application/json')) {
            const data = await res.json().catch(() => null);
            if (token !== activePreviewToken) return;

            if (data?.ok && data?.audioBase64) {
                const url = base64ToBlobUrl(data.audioBase64, data.mimeType || 'audio/wav');
                audioBlobUrlCache.set(voiceId, url);
                onPlaying?.(voiceId);
                const played = await playBlobUrl(url, token, finish);
                if (played) return;
            }
        }
    } catch {
        window.clearTimeout(timeoutId);
        if (token !== activePreviewToken) return;
    } finally {
        if (activePreviewAbort === controller) activePreviewAbort = null;
    }

    // 3. Honest toast when preview audio isn't available (never fake robot speechSynthesis)
    if (token === activePreviewToken) {
        finish();
        toast.info(`Voice preview unavailable right now — start a live briefing to hear ${voiceId}`);
    }
}
