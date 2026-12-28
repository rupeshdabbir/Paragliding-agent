import { useState, useCallback, useRef, useEffect } from 'react';
import { getAIHeaders, isWebAIActive, getAIModel, getAIProvider, getProviderLabel } from '../utils/aiHeaders.jsx';
import { runLocalChatAgent } from '../services/aiOrchestrator.js';
import { trackEvent } from '../utils/analytics.js';

const THINKING_STEPS = [
    'Checking wind conditions ⛰️',
    'Reading weather models...',
    'Fetching pilot sites near you 🗺️',
    'Analyzing thermals & lift 🪂',
    'Reading site wind limits...',
    'Checking wind shear & cloudbase...',
    'Calculating best launch window...',
    'Putting together your brief ✨',
];

const CLIENT_RETRY_DELAYS_MS = [800, 1500];

function getFriendlyProviderName() {
    const provider = getAIProvider();
    if (provider === 'gemini') return 'Gemini';
    if (provider === 'anthropic') return 'Claude';
    if (provider === 'openai') return 'OpenAI';
    if (provider === 'grok') return 'Grok';
    return getProviderLabel(provider) || 'Gemini';
}

function isRetryableBusyError(err) {
    if (!err) return false;
    if (err.providerBusy || err.statusCode === 503 || err.isEmptyDrop) return true;
    const m = String(err.message || '').toLowerCase();
    return (
        m.includes('503')
        || m.includes('unavailable')
        || m.includes('overloaded')
        || m.includes('high demand')
        || m.includes('api is busy')
        || m.includes('connection closed before the ai finished')
    );
}

function sleepAbortable(ms, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            const abortErr = new Error('Aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
            return;
        }
        const onAbort = () => {
            clearTimeout(timer);
            const abortErr = new Error('Aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}

function friendlyError(rawMessage, { providerBusy = false, statusCode = null } = {}) {
    const providerName = getFriendlyProviderName();
    if (providerBusy || statusCode === 503) {
        return {
            message: `${providerName} API is experiencing high demand right now — please retry in a moment.`,
            code: '503',
            providerBusy: true,
        };
    }
    if (!rawMessage) return { message: 'Something went wrong. Please try again.', code: 'unknown', providerBusy: false };
    const m = rawMessage.toLowerCase();
    if (m.includes('webgpu') || m.includes('local'))
        return { message: rawMessage, code: 'webai', providerBusy: false };
    if (m.includes('503') || m.includes('service unavailable') || m.includes('high demand') || m.includes('overloaded') || m.includes('api is busy'))
        return {
            message: `${providerName} API is experiencing high demand right now — please retry in a moment.`,
            code: '503',
            providerBusy: true,
        };
    if (m.includes('429') || m.includes('rate limit') || m.includes('quota'))
        return { message: "You've hit the API rate limit. Wait a minute, then try again.", code: '429', providerBusy: false };
    if (m.includes('401') || m.includes('unauthorized') || m.includes('invalid api key') || m.includes('no api key'))
        return { message: 'Your API key looks missing, invalid, or expired. Check your key in AI Settings.', code: 'auth', providerBusy: false };
    if (m.includes('timed out') || m.includes('timeout'))
        return { message: 'The AI stream timed out before finishing. Please retry in a moment.', code: 'timeout', providerBusy: false };
    if (m.includes('failed to fetch') || m.includes('networkerror') || m.includes('network'))
        return { message: 'Network error — check your connection and try again.', code: 'network', providerBusy: false };
    return { message: rawMessage || 'Something went wrong on our end. Please try again.', code: 'unknown', providerBusy: false };
}

const STREAM_IDLE_TIMEOUT_MS = 65_000;

/**
 * Parse a `text/event-stream` response body chunk-by-chunk with an inactivity
 * watchdog so a stalled upstream connection can NEVER leave the UI spinning forever.
 */
async function consumeSseStream(response, handlers, { controller, idleTimeoutMs = STREAM_IDLE_TIMEOUT_MS } = {}) {
    if (!response.body || typeof response.body.getReader !== 'function') {
        throw new Error('Streaming response body unavailable');
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let idleTimer = null;
    let timedOut = false;

    const resetWatchdog = () => {
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
            timedOut = true;
            controller?.abort();
            reader.cancel().catch(() => {});
        }, idleTimeoutMs);
    };

    const dispatchFrame = (rawFrame) => {
        const frame = rawFrame.trim();
        if (!frame) return;
        let eventName = 'message';
        const dataLines = [];
        for (const line of frame.split('\n')) {
            if (line.startsWith(':')) continue; // SSE comment / keepalive ping
            if (line.startsWith('event:')) eventName = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
        }
        if (dataLines.length === 0) return;
        try {
            const payload = JSON.parse(dataLines.join('\n'));
            handlers[eventName]?.(payload);
        } catch {
            // Ignore malformed partial frame
        }
    };

    resetWatchdog();
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            resetWatchdog();
            buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

            const frames = buffer.split('\n\n');
            buffer = frames.pop() || '';
            for (const frame of frames) {
                dispatchFrame(frame);
            }
        }
        // Flush any remaining buffered bytes on stream EOF
        buffer += decoder.decode().replace(/\r\n/g, '\n');
        if (buffer.trim()) {
            for (const frame of buffer.split('\n\n')) {
                dispatchFrame(frame);
            }
        }
    } catch (err) {
        if (timedOut) {
            throw new Error('Stream timed out waiting for AI response');
        }
        throw err;
    } finally {
        if (idleTimer) clearTimeout(idleTimer);
    }
}

function normalizeSeedMessages(rawList = []) {
    if (!Array.isArray(rawList) || rawList.length === 0) return [];
    const baseNow = Date.now();
    return rawList
        .filter((m) => m && typeof m.content === 'string' && m.content.trim())
        .map((m, idx) => {
            const tsVal = m.timestamp != null ? new Date(m.timestamp) : new Date(baseNow - (rawList.length - idx) * 1000);
            const iso = Number.isNaN(tsVal.getTime()) ? new Date(baseNow).toISOString() : tsVal.toISOString();
            const isUser = m.role === 'user';
            return {
                id: m.id || `seed_${baseNow}_${idx}`,
                role: isUser ? 'user' : 'model',
                content: m.content.trim(),
                timestamp: iso,
                usedModel: isUser ? undefined : m.usedModel,
                toolResults: !isUser && Array.isArray(m.toolResults) ? m.toolResults : undefined,
                isVoiceTurn: Boolean(m.isVoiceTurn),
                isSeeded: true,
            };
        });
}

export function useChat({ initialMessages = [] } = {}) {
    const [messages, setMessages] = useState(() => normalizeSeedMessages(initialMessages));
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);
    const [thinkingStep, setThinkingStep] = useState(THINKING_STEPS[0]);
    const thinkingIntervalRef = useRef(null);
    const stepIndexRef = useRef(0);
    const liveStatusReceivedRef = useRef(false);
    const abortRef = useRef(null);

    // Cycle fallback thinking steps while loading until live SSE tool status arrives
    useEffect(() => {
        if (loading) {
            stepIndexRef.current = 0;
            liveStatusReceivedRef.current = false;
            setThinkingStep(THINKING_STEPS[0]);
            thinkingIntervalRef.current = setInterval(() => {
                if (liveStatusReceivedRef.current) return;
                stepIndexRef.current = (stepIndexRef.current + 1) % THINKING_STEPS.length;
                setThinkingStep(THINKING_STEPS[stepIndexRef.current]);
            }, 1800);
        } else if (thinkingIntervalRef.current) {
            clearInterval(thinkingIntervalRef.current);
            thinkingIntervalRef.current = null;
        }
        return () => {
            if (thinkingIntervalRef.current) clearInterval(thinkingIntervalRef.current);
        };
    }, [loading]);

    useEffect(() => () => abortRef.current?.abort(), []);

    const sendMessage = useCallback(async (text, location = null, options = {}) => {
        if (!text || !String(text).trim()) return;
        const cleanText = String(text).trim();
        const { isRetry = false, replaceErrorId = null } = options;

        if (abortRef.current) abortRef.current.abort();
        const controller = new AbortController();
        abortRef.current = controller;

        const baseMessages = isRetry && replaceErrorId
            ? messages.filter((m) => m.id !== replaceErrorId)
            : messages;

        if (isRetry && replaceErrorId) {
            setMessages(baseMessages);
        } else {
            const userMessage = {
                id: `user_${Date.now()}`,
                role: 'user',
                content: cleanText,
                timestamp: new Date().toISOString(),
            };
            setMessages((prev) => [...prev, userMessage]);
        }

        setLoading(true);
        setError(null);

        // Build clean history excluding error placeholders and trailing duplicate retry turn
        const historySource = isRetry && baseMessages[baseMessages.length - 1]?.role === 'user'
            ? baseMessages.slice(0, -1)
            : baseMessages;
        const history = historySource
            .filter((m) => !m.isError)
            .map((m) => ({
                role: m.role === 'user' ? 'user' : 'model',
                content: m.content,
            }));

        try {
            trackEvent('chat_message_sent', { hasLocation: !!location, isRetry });
            const pilotProfile = localStorage.getItem('skypilot_pilot_profile') || '';

            // Branch 1: Local Browser AI (WebGPU / Chrome Gemini Nano)
            if (isWebAIActive()) {
                let parsedProfile = null;
                try { parsedProfile = pilotProfile ? JSON.parse(pilotProfile) : null; } catch { /* ignore */ }

                const streamingMsgId = `webai_${Date.now()}`;
                let addedPlaceholder = false;

                const localRes = await runLocalChatAgent({
                    message: cleanText,
                    history,
                    location,
                    pilotProfile: parsedProfile,
                    onThinkingStep: (stepLabel) => {
                        liveStatusReceivedRef.current = true;
                        setThinkingStep(stepLabel);
                    },
                    onChunk: (_delta, fullText) => {
                        if (!addedPlaceholder) {
                            addedPlaceholder = true;
                            setMessages((prev) => [
                                ...prev,
                                {
                                    id: streamingMsgId,
                                    role: 'model',
                                    content: fullText,
                                    timestamp: new Date().toISOString(),
                                    usedModel: getAIModel('webai'),
                                },
                            ]);
                        } else {
                            setMessages((prev) =>
                                prev.map((m) => (m.id === streamingMsgId ? { ...m, content: fullText } : m))
                            );
                        }
                    },
                });

                if (!addedPlaceholder) {
                    setMessages((prev) => [
                        ...prev,
                        {
                            id: streamingMsgId,
                            role: 'model',
                            content: localRes.reply,
                            toolResults: localRes.toolResults || [],
                            timestamp: new Date().toISOString(),
                            usedModel: localRes.usedModel || getAIModel('webai'),
                        },
                    ]);
                } else {
                    setMessages((prev) =>
                        prev.map((m) =>
                            m.id === streamingMsgId
                                ? {
                                    ...m,
                                    content: localRes.reply,
                                    toolResults: localRes.toolResults || [],
                                    usedModel: localRes.usedModel || getAIModel('webai'),
                                }
                                : m
                        )
                    );
                }
                return;
            }

            // Branch 2: Cloud BYOK / Free-Tier SSE Streaming Chat (`/api/chat/stream`) with 2-retry 503 resilience
            const aiHeaders = getAIHeaders();
            const activeModel = getAIModel(getAIProvider());
            const providerName = getFriendlyProviderName();
            const streamStartMs = Date.now();
            const maxClientRetries = CLIENT_RETRY_DELAYS_MS.length;

            const handleLiveStatusPayload = (payload) => {
                const statusText = payload?.message || payload?.step;
                if (statusText) {
                    liveStatusReceivedRef.current = true;
                    setThinkingStep(String(statusText));
                }
            };

            let finalResult = null;
            let lastAttemptError = null;

            for (let retryIdx = 0; retryIdx <= maxClientRetries; retryIdx++) {
                if (retryIdx > 0) {
                    liveStatusReceivedRef.current = true;
                    setThinkingStep(`${providerName} API is busy — retrying (${retryIdx}/${maxClientRetries})…`);
                    await sleepAbortable(CLIENT_RETRY_DELAYS_MS[retryIdx - 1], controller.signal);
                }

                const streamingMsgId = `cloud_${Date.now()}_${retryIdx}`;
                let addedPlaceholder = false;
                let streamedText = '';
                let streamError = null;
                let donePayload = null;

                try {
                    const res = await fetch('/api/chat/stream', {
                        method: 'POST',
                        signal: controller.signal,
                        headers: {
                            'Content-Type': 'application/json',
                            ...aiHeaders,
                            'x-pilot-profile': pilotProfile,
                        },
                        body: JSON.stringify({ message: cleanText, history, location }),
                    });

                    if (!res.ok) {
                        const errBody = await res.json().catch(() => ({}));
                        const e = new Error(errBody.error || `Server error ${res.status}`);
                        e.usedModel = errBody.usedModel;
                        e.statusCode = res.status;
                        e.providerBusy = Boolean(errBody.providerBusy) || res.status === 503;
                        throw e;
                    }

                    await consumeSseStream(
                        res,
                        {
                            status: handleLiveStatusPayload,
                            message: (payload) => {
                                if (payload?.type === 'status' || payload?.step || payload?.phase === 'retrying' || payload?.phase === 'fallback') {
                                    handleLiveStatusPayload(payload);
                                }
                            },
                            chunk: (payload) => {
                                const delta = payload?.delta || '';
                                if (!delta) return;
                                streamedText += delta;
                                if (!addedPlaceholder) {
                                    addedPlaceholder = true;
                                    setMessages((prev) => [
                                        ...prev,
                                        {
                                            id: streamingMsgId,
                                            role: 'model',
                                            content: streamedText,
                                            timestamp: new Date().toISOString(),
                                            usedModel: activeModel,
                                        },
                                    ]);
                                } else {
                                    setMessages((prev) =>
                                        prev.map((m) => (m.id === streamingMsgId ? { ...m, content: streamedText } : m))
                                    );
                                }
                            },
                            done: (payload) => {
                                donePayload = payload;
                            },
                            error: (payload) => {
                                const e = new Error(payload?.error || 'Streaming AI error');
                                e.usedModel = payload?.usedModel;
                                e.providerBusy = Boolean(payload?.providerBusy);
                                e.statusCode = payload?.statusCode || (payload?.providerBusy ? 503 : null);
                                streamError = e;
                            },
                        },
                        { controller }
                    );

                    if (streamError) throw streamError;

                    if (!donePayload && !streamedText.trim()) {
                        const dropErr = new Error('Connection closed before the AI finished responding. Please try again.');
                        dropErr.isEmptyDrop = true;
                        throw dropErr;
                    }

                    finalResult = {
                        streamingMsgId,
                        addedPlaceholder,
                        reply: donePayload?.reply || streamedText || 'No response generated.',
                        toolResults: donePayload?.toolResults || [],
                        usedModel: donePayload?.usedModel || activeModel,
                    };
                    break;
                } catch (attemptErr) {
                    if (attemptErr?.name === 'AbortError') throw attemptErr;
                    lastAttemptError = attemptErr;
                    const canRetry = retryIdx < maxClientRetries && !addedPlaceholder && isRetryableBusyError(attemptErr);
                    if (!canRetry) throw attemptErr;
                }
            }

            if (!finalResult) {
                throw lastAttemptError || new Error(`${providerName} API is experiencing high demand right now.`);
            }

            trackEvent('chat_stream_completed', {
                provider: getAIProvider(),
                model: finalResult.usedModel,
                durationMs: Date.now() - streamStartMs,
                toolCount: finalResult.toolResults.length,
            });

            if (!finalResult.addedPlaceholder) {
                setMessages((prev) => [
                    ...prev,
                    {
                        id: finalResult.streamingMsgId,
                        role: 'model',
                        content: finalResult.reply,
                        toolResults: finalResult.toolResults,
                        timestamp: new Date().toISOString(),
                        usedModel: finalResult.usedModel,
                    },
                ]);
            } else {
                setMessages((prev) =>
                    prev.map((m) =>
                        m.id === finalResult.streamingMsgId
                            ? {
                                ...m,
                                content: finalResult.reply,
                                toolResults: finalResult.toolResults,
                                usedModel: finalResult.usedModel,
                            }
                            : m
                    )
                );
            }
        } catch (err) {
            if (err.name === 'AbortError') return;
            const { message: friendlyMsg, code: errorCode, providerBusy } = friendlyError(err.message, {
                providerBusy: Boolean(err.providerBusy),
                statusCode: err.statusCode,
            });
            trackEvent('chat_stream_error', {
                provider: getAIProvider(),
                model: err.usedModel || getAIModel(getAIProvider()),
                code: errorCode,
            });
            setError(friendlyMsg);
            setMessages((prev) => [
                ...prev,
                {
                    id: `err_${Date.now()}`,
                    role: 'model',
                    content: friendlyMsg,
                    isError: true,
                    errorCode,
                    providerBusy,
                    retryPrompt: cleanText,
                    retryLocation: location,
                    timestamp: new Date().toISOString(),
                    usedModel: err.usedModel,
                },
            ]);
        } finally {
            if (abortRef.current === controller) setLoading(false);
        }
    }, [messages]);

    const retryMessage = useCallback(
        (errorMsg) => {
            if (!errorMsg?.retryPrompt || loading) return;
            sendMessage(errorMsg.retryPrompt, errorMsg.retryLocation ?? null, {
                isRetry: true,
                replaceErrorId: errorMsg.id,
            });
        },
        [loading, sendMessage]
    );

    const stopStreaming = useCallback(() => {
        abortRef.current?.abort();
        setLoading(false);
    }, []);

    const clearMessages = useCallback(() => {
        abortRef.current?.abort();
        setMessages([]);
        setError(null);
        setLoading(false);
    }, []);

    const seedMessages = useCallback((rawList = []) => {
        const normalized = normalizeSeedMessages(rawList);
        if (normalized.length === 0) return;
        setMessages((prev) => (prev.length === 0 ? normalized : prev));
    }, []);

    const appendLiveTranscripts = useCallback((turns = [], usedModel = 'gemini-live-1') => {
        if (!Array.isArray(turns) || turns.length === 0) return;
        const now = new Date().toISOString();
        setMessages((prev) => [
            ...prev,
            ...turns
                .filter((t) => t?.content && String(t.content).trim())
                .map((t, idx) => ({
                    id: `live_${Date.now()}_${idx}`,
                    role: t.role === 'user' ? 'user' : 'model',
                    content: String(t.content).trim(),
                    timestamp: now,
                    usedModel: t.role === 'user' ? undefined : usedModel,
                    isVoiceTurn: true,
                })),
        ]);
    }, []);

    return {
        messages,
        loading,
        error,
        thinkingStep,
        sendMessage,
        retryMessage,
        seedMessages,
        stopStreaming,
        clearMessages,
        appendLiveTranscripts,
    };
}
