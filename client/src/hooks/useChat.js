import { useState, useCallback, useRef, useEffect } from 'react';
import { getAIHeaders, isWebAIActive, getAIModel, getAIProvider } from '../utils/aiHeaders.jsx';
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

function friendlyError(rawMessage) {
    if (!rawMessage) return { message: 'Something went wrong. Please try again.', code: 'unknown' };
    const m = rawMessage.toLowerCase();
    if (m.includes('webgpu') || m.includes('local'))
        return { message: rawMessage, code: 'webai' };
    if (m.includes('503') || m.includes('service unavailable') || m.includes('high demand'))
        return { message: 'The AI model is under very high demand right now. This is temporary — try again in a moment.', code: '503' };
    if (m.includes('429') || m.includes('rate limit') || m.includes('quota'))
        return { message: "You've hit the API rate limit. Wait a minute, then try again.", code: '429' };
    if (m.includes('401') || m.includes('unauthorized') || m.includes('invalid api key') || m.includes('no api key'))
        return { message: 'Your API key looks missing, invalid, or expired. Check your key in AI Model Studio.', code: 'auth' };
    if (m.includes('timed out') || m.includes('timeout'))
        return { message: 'The AI stream timed out before finishing. Try again or switch to a faster model in AI Model Studio.', code: 'timeout' };
    if (m.includes('failed to fetch') || m.includes('networkerror') || m.includes('network'))
        return { message: 'Network error — check your connection and try again.', code: 'network' };
    return { message: rawMessage || 'Something went wrong on our end. Please try again.', code: 'unknown' };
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

export function useChat() {
    const [messages, setMessages] = useState([]);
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

    const sendMessage = useCallback(async (text, location = null) => {
        if (!text.trim()) return;

        if (abortRef.current) abortRef.current.abort();
        const controller = new AbortController();
        abortRef.current = controller;

        const userMessage = {
            role: 'user',
            content: text,
            timestamp: new Date().toISOString(),
        };

        setMessages((prev) => [...prev, userMessage]);
        setLoading(true);
        setError(null);

        const history = messages.map((m) => ({
            role: m.role === 'user' ? 'user' : 'model',
            content: m.content,
        }));

        try {
            trackEvent('chat_message_sent', { hasLocation: !!location });
            const pilotProfile = localStorage.getItem('skypilot_pilot_profile') || '';

            // Branch 1: Local Browser AI (WebGPU)
            if (isWebAIActive()) {
                let parsedProfile = null;
                try { parsedProfile = pilotProfile ? JSON.parse(pilotProfile) : null; } catch { /* ignore */ }

                const streamingMsgId = `webai_${Date.now()}`;
                let addedPlaceholder = false;

                const localRes = await runLocalChatAgent({
                    message: text,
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

            // Branch 2: Cloud BYOK SSE Streaming Chat (`/api/chat/stream`)
            const aiHeaders = getAIHeaders();
            const res = await fetch('/api/chat/stream', {
                method: 'POST',
                signal: controller.signal,
                headers: {
                    'Content-Type': 'application/json',
                    ...aiHeaders,
                    'x-pilot-profile': pilotProfile,
                },
                body: JSON.stringify({ message: text, history, location }),
            });

            if (!res.ok) {
                const err = await res.json().catch(() => ({}));
                const e = new Error(err.error || `Server error ${res.status}`);
                e.usedModel = err.usedModel;
                throw e;
            }

            const streamingMsgId = `cloud_${Date.now()}`;
            let addedPlaceholder = false;
            let streamedText = '';
            let streamError = null;
            let donePayload = null;
            const activeModel = getAIModel(getAIProvider());
            const streamStartMs = Date.now();

            await consumeSseStream(
                res,
                {
                    status: (payload) => {
                        if (payload?.step) {
                            liveStatusReceivedRef.current = true;
                            setThinkingStep(payload.step);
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
                        streamError = e;
                    },
                },
                { controller }
            );

            if (streamError) throw streamError;

            if (!donePayload && !streamedText.trim()) {
                throw new Error('Connection closed before the AI finished responding. Please try again.');
            }

            const finalReply = donePayload?.reply || streamedText || 'No response generated.';
            const finalToolResults = donePayload?.toolResults || [];
            const finalModel = donePayload?.usedModel || activeModel;

            trackEvent('chat_stream_completed', {
                provider: getAIProvider(),
                model: finalModel,
                durationMs: Date.now() - streamStartMs,
                toolCount: finalToolResults.length,
            });

            if (!addedPlaceholder) {
                setMessages((prev) => [
                    ...prev,
                    {
                        role: 'model',
                        content: finalReply,
                        toolResults: finalToolResults,
                        timestamp: new Date().toISOString(),
                        usedModel: finalModel,
                    },
                ]);
            } else {
                setMessages((prev) =>
                    prev.map((m) =>
                        m.id === streamingMsgId
                            ? { ...m, content: finalReply, toolResults: finalToolResults, usedModel: finalModel }
                            : m
                    )
                );
            }
        } catch (err) {
            if (err.name === 'AbortError') return;
            const { message: friendlyMsg, code: errorCode } = friendlyError(err.message);
            trackEvent('chat_stream_error', {
                provider: getAIProvider(),
                model: err.usedModel || getAIModel(getAIProvider()),
                code: errorCode,
            });
            setError(friendlyMsg);
            setMessages((prev) => [
                ...prev,
                {
                    role: 'model',
                    content: friendlyMsg,
                    isError: true,
                    errorCode,
                    timestamp: new Date().toISOString(),
                    usedModel: err.usedModel,
                },
            ]);
        } finally {
            if (abortRef.current === controller) setLoading(false);
        }
    }, [messages]);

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

    return { messages, loading, error, thinkingStep, sendMessage, stopStreaming, clearMessages, appendLiveTranscripts };
}
