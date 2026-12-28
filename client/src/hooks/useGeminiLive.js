import { useState, useRef, useCallback, useEffect } from 'react';
import { getAIHeaders } from '../utils/aiHeaders.jsx';
import { trackEvent } from '../utils/analytics.js';
import {
    normalizeLocationObject,
    readCachedLastLocation,
    fetchEdgeLocation,
} from './useGeolocation.js';

export const LIVE_VOICE_PRESETS = [
    { id: 'Fola', label: 'Fola', style: 'Warm & Crisp' },
    { id: 'Kore', label: 'Kore', style: 'Calm & Technical' },
    { id: 'Puck', label: 'Puck', style: 'Upbeat Coach' },
    { id: 'Aoede', label: 'Aoede', style: 'Smooth & Clear' },
    { id: 'Charon', label: 'Charon', style: 'Deep Dispatch' },
    { id: 'Fenrir', label: 'Fenrir', style: 'Concise' },
];

const TOOL_STATUS_LABELS = {
    get_paragliding_sites: 'Scanning nearby launch sites…',
    get_weather_forecast: 'Reading multi-altitude winds & soaring data…',
    analyze_flying_conditions: 'Evaluating launch alignment, gusts & shear…',
    lookup_site_conditions: 'Checking site, models & live METAR…',
};

const STORAGE_VOICE_KEY = 'skypilot_live_voice';
const STORAGE_MODEL_KEY = 'skypilot_live_model';

function readStoredVoice() {
    try {
        const saved = localStorage.getItem(STORAGE_VOICE_KEY);
        if (saved && LIVE_VOICE_PRESETS.some((v) => v.id === saved)) return saved;
    } catch { /* ignore */ }
    return 'Fola';
}

function readStoredLiveModel() {
    try {
        const saved = localStorage.getItem(STORAGE_MODEL_KEY);
        if (saved === 'gemini-live-duplex-1') return 'gemini-live-duplex-1';
    } catch { /* ignore */ }
    return 'gemini-live-1';
}

/**
 * Real-time Gemini Live WebRTC hook (`v1beta` Live Interactions API).
 *
 * - Mints short-lived interaction-scoped ephemeral `auth_token` via `POST /api/live/session`
 *   (raw `GEMINI_API_KEY` never leaves the server).
 * - Connects browser directly to Google over WebRTC (`InteractionWebRTCTransport`, lazy-loaded).
 * - Feeds dual Web Audio `AnalyserNode` FFT bands (mic + remote Gemini voice) into `audioMetricsRef`
 *   at 60 FPS with zero React re-renders so `SkyPilotAvatar` animates silk-smoothly.
 * - Executes live SkyPilot tool calls (`POST /api/live/tool`) over the WebRTC DataChannel.
 */
export function useGeminiLive({ location = null, history = [], onTranscriptCommit = null } = {}) {
    const [status, setStatus] = useState('idle'); // 'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking' | 'reconnecting' | 'error'
    const [voice, setVoiceState] = useState(readStoredVoice);
    const [liveModel, setLiveModelState] = useState(readStoredLiveModel);
    const [muted, setMuted] = useState(false);
    const [activeToolStep, setActiveToolStep] = useState('');
    const [captions, setCaptions] = useState([]); // Rolling 3-row live captions: [{ id, source, text, isFinal }]
    const [error, setError] = useState(null); // { message, needsGeminiKey, quotaExceeded }
    const [sessionMeta, setSessionMeta] = useState(null); // { interactionId, model, voice, sponsored, maxDurationSec, quotaRemaining }
    const [elapsedSec, setElapsedSec] = useState(0);

    // 60 FPS mutable audio telemetry read by Canvas avatar without React re-renders
    const audioMetricsRef = useRef({
        micLevel: 0,
        agentLevel: 0,
        bands: [0, 0, 0, 0, 0], // [sub, bass, mid, presence, brilliance]
    });

    const sessionRef = useRef(null);
    const transportRef = useRef(null);
    const mediaStreamRef = useRef(null);
    const audioElRef = useRef(null);
    const audioCtxRef = useRef(null);
    const micAnalyserRef = useRef(null);
    const agentAnalyserRef = useRef(null);
    const remoteConnectedRef = useRef(false);
    const rafRef = useRef(null);
    const timerRef = useRef(null);
    const abortRef = useRef(null);
    const sessionInfoRef = useRef(null);
    const captionsMapRef = useRef(new Map());
    const committedTurnsRef = useRef([]);
    const statusRef = useRef('idle');
    const onTranscriptCommitRef = useRef(onTranscriptCommit);
    const locationRef = useRef(location);
    const historyRef = useRef(history);

    useEffect(() => {
        onTranscriptCommitRef.current = onTranscriptCommit;
        locationRef.current = location;
        historyRef.current = history;
    });

    const setStatusSynced = useCallback((next) => {
        statusRef.current = next;
        setStatus(next);
    }, []);

    const setVoice = useCallback((v) => {
        setVoiceState(v);
        try { localStorage.setItem(STORAGE_VOICE_KEY, v); } catch { /* ignore */ }
    }, []);

    const setLiveModel = useCallback((m) => {
        const clean = m === 'gemini-live-duplex-1' ? 'gemini-live-duplex-1' : 'gemini-live-1';
        setLiveModelState(clean);
        try { localStorage.setItem(STORAGE_MODEL_KEY, clean); } catch { /* ignore */ }
    }, []);

    const attachRemoteAudioAnalyser = useCallback((remoteStream) => {
        if (!remoteStream || remoteConnectedRef.current || !audioCtxRef.current) return;
        const audioTracks = remoteStream.getAudioTracks?.() || [];
        if (audioTracks.length === 0) return;
        try {
            const ctx = audioCtxRef.current;
            const streamForAnalyser = new MediaStream(audioTracks);
            const src = ctx.createMediaStreamSource(streamForAnalyser);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 256;
            analyser.smoothingTimeConstant = 0.72;
            src.connect(analyser);
            agentAnalyserRef.current = analyser;
            remoteConnectedRef.current = true;
        } catch {
            // Non-fatal: avatar still animates smoothly via state cues
        }
    }, []);

    const startAudioMeterLoop = useCallback(() => {
        if (rafRef.current) cancelAnimationFrame(rafRef.current);
        const micBins = new Uint8Array(64);
        const agentBins = new Uint8Array(128);
        let speakingHoldFrames = 0;

        const tick = () => {
            // Lazily connect remote audio analyser if transport attached stream after connect
            if (!remoteConnectedRef.current && transportRef.current?.remoteMediaStream) {
                attachRemoteAudioAnalyser(transportRef.current.remoteMediaStream);
            }

            let targetMic = 0;
            if (micAnalyserRef.current && !muted) {
                micAnalyserRef.current.getByteFrequencyData(micBins);
                let sum = 0;
                for (let i = 1; i < 24; i++) sum += micBins[i];
                targetMic = Math.min(1, (sum / (23 * 255)) * 2.4);
            }

            let targetAgent = 0;
            const nextBands = [0, 0, 0, 0, 0];
            if (agentAnalyserRef.current) {
                agentAnalyserRef.current.getByteFrequencyData(agentBins);
                const ranges = [[1, 4], [4, 12], [12, 28], [28, 56], [56, 96]];
                ranges.forEach(([s, e], bIdx) => {
                    let total = 0;
                    for (let i = s; i < e; i++) total += agentBins[i];
                    nextBands[bIdx] = Math.min(1, (total / ((e - s) * 255)) * 1.9);
                });
                targetAgent = Math.min(1, (nextBands[0] * 0.25 + nextBands[1] * 0.35 + nextBands[2] * 0.25 + nextBands[3] * 0.15) * 1.35);

                // Smoothly reflect live remote voice activity on WebRTC tracks (where audio comes over RTP, not WS events)
                if (targetAgent > 0.08) {
                    speakingHoldFrames = 14;
                    if (statusRef.current === 'listening') {
                        setStatusSynced('speaking');
                    }
                } else if (speakingHoldFrames > 0) {
                    speakingHoldFrames--;
                    if (speakingHoldFrames === 0 && statusRef.current === 'speaking') {
                        setStatusSynced('listening');
                    }
                }
            }

            const prev = audioMetricsRef.current;
            prev.micLevel = prev.micLevel * 0.68 + targetMic * 0.32;
            prev.agentLevel = prev.agentLevel * 0.65 + targetAgent * 0.35;
            for (let i = 0; i < 5; i++) {
                prev.bands[i] = prev.bands[i] * 0.62 + nextBands[i] * 0.38;
            }

            rafRef.current = requestAnimationFrame(tick);
        };

        rafRef.current = requestAnimationFrame(tick);
    }, [attachRemoteAudioAnalyser, muted, setStatusSynced]);

    const cleanupResources = useCallback(async ({ commitTranscripts = true, revokeToken = true } = {}) => {
        if (rafRef.current) {
            cancelAnimationFrame(rafRef.current);
            rafRef.current = null;
        }
        if (timerRef.current) {
            clearInterval(timerRef.current);
            timerRef.current = null;
        }
        if (abortRef.current) {
            abortRef.current.abort();
            abortRef.current = null;
        }

        const activeSession = sessionRef.current;
        sessionRef.current = null;
        transportRef.current = null;
        remoteConnectedRef.current = false;
        micAnalyserRef.current = null;
        agentAnalyserRef.current = null;

        audioMetricsRef.current.micLevel = 0;
        audioMetricsRef.current.agentLevel = 0;
        audioMetricsRef.current.bands = [0, 0, 0, 0, 0];

        if (activeSession) {
            try {
                await activeSession.complete?.();
            } catch {
                try { activeSession.detach?.(); } catch { /* ignore */ }
            }
        }

        // Stop every microphone track immediately so browser mic indicator turns off
        if (mediaStreamRef.current) {
            mediaStreamRef.current.getTracks().forEach((t) => {
                try { t.stop(); } catch { /* ignore */ }
            });
            mediaStreamRef.current = null;
        }

        if (audioElRef.current) {
            try {
                audioElRef.current.pause();
                audioElRef.current.srcObject = null;
            } catch { /* ignore */ }
        }

        if (audioCtxRef.current) {
            try { await audioCtxRef.current.close(); } catch { /* ignore */ }
            audioCtxRef.current = null;
        }

        // Best-effort revoke ephemeral auth token on server
        const info = sessionInfoRef.current;
        sessionInfoRef.current = null;
        if (revokeToken && info?.interactionId && info?.authToken) {
            const geminiKey = (localStorage.getItem('geminiApiKey') || '').trim();
            fetch('/api/live/revoke', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(geminiKey ? { 'x-gemini-api-key': geminiKey } : {}),
                },
                body: JSON.stringify({
                    interactionId: info.interactionId,
                    authToken: info.authToken,
                }),
            }).catch(() => {});
        }

        // Commit finalized voice transcripts into ChatPanel history so nothing is lost
        if (commitTranscripts && committedTurnsRef.current.length > 0 && onTranscriptCommitRef.current) {
            const turns = [...committedTurnsRef.current];
            committedTurnsRef.current = [];
            onTranscriptCommitRef.current(turns, info?.model || 'gemini-live-1');
        } else {
            committedTurnsRef.current = [];
        }
    }, []);

    const stopSession = useCallback(async (reason = 'user') => {
        await cleanupResources({ commitTranscripts: true, revokeToken: true });
        setActiveToolStep('');
        setMuted(false);
        setElapsedSec(0);
        if (reason === 'demo_limit') {
            setError({
                message: 'Your 2-minute free Live Voice demo ended. Connect a free Google AI Studio key in AI Model Studio for full unlimited-length sessions (20/day free).',
                needsGeminiKey: true,
                quotaExceeded: false,
            });
            setStatusSynced('error');
        } else {
            setStatusSynced('idle');
        }
        trackEvent('live_voice_ended', { reason });
    }, [cleanupResources, setStatusSynced]);

    const upsertCaption = useCallback((event) => {
        const tid = event.transcript_id || `${event.source || 'model'}_${Date.now()}`;
        const source = event.source === 'user' ? 'user' : 'model';
        const chunkText = String(event.text || event.delta || '');
        const isFinal = event.event_type === 'output.transcript.stop' || event.transcription_type === 'final';

        const prev = captionsMapRef.current.get(tid);
        let nextText = prev?.text || '';
        if (event.event_type === 'output.transcript.start') {
            nextText = chunkText;
        } else if (event.event_type === 'output.transcript.delta') {
            nextText = nextText + chunkText;
        } else if (chunkText) {
            nextText = chunkText.length >= nextText.length ? chunkText : nextText;
        }

        const updated = {
            id: tid,
            source,
            text: nextText.trim(),
            isFinal,
            updatedAt: Date.now(),
        };
        captionsMapRef.current.set(tid, updated);

        if (isFinal && updated.text) {
            const alreadyCommitted = committedTurnsRef.current.some((t) => t.id === tid);
            if (!alreadyCommitted) {
                committedTurnsRef.current.push({
                    id: tid,
                    role: source === 'user' ? 'user' : 'model',
                    content: updated.text,
                });
            }
        }

        // Keep 3 most recent non-empty caption rows (ideal for rolling captions & Duplex overlap)
        const list = [...captionsMapRef.current.values()]
            .filter((c) => c.text.length > 0)
            .sort((a, b) => a.updatedAt - b.updatedAt)
            .slice(-3);
        setCaptions(list);
    }, []);

    const handleToolCallEvent = useCallback(async (session, event) => {
        const callId = event.call_id || event.id;
        const name = event.name;
        const args = event.arguments || event.args || {};
        if (!callId || !name) return;

        setStatusSynced('thinking');
        setActiveToolStep(TOOL_STATUS_LABELS[name] || `Running ${name}…`);

        try {
            const pilotProfile = localStorage.getItem('skypilot_pilot_profile') || '';
            const res = await fetch('/api/live/tool', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(pilotProfile ? { 'x-pilot-profile': pilotProfile } : {}),
                },
                body: JSON.stringify({ name, args }),
            });
            const data = await res.json().catch(() => ({ ok: false, error: 'Tool response invalid' }));
            if (sessionRef.current === session) {
                await session.send({
                    event_type: 'function_result',
                    call_id: callId,
                    name,
                    is_error: !data.ok,
                    result: data.ok ? data.result : { error: data.error || 'Tool failed' },
                });
            }
        } catch (err) {
            if (sessionRef.current === session) {
                await session.send({
                    event_type: 'function_result',
                    call_id: callId,
                    name,
                    is_error: true,
                    result: { error: err.message || 'Tool execution failed' },
                }).catch(() => {});
            }
        } finally {
            setActiveToolStep('');
            if (statusRef.current === 'thinking') {
                setStatusSynced('listening');
            }
        }
    }, [setStatusSynced]);

    const startSession = useCallback(async ({ overrideVoice = null, overrideModel = null } = {}) => {
        await cleanupResources({ commitTranscripts: false, revokeToken: false });
        setError(null);
        setCaptions([]);
        captionsMapRef.current.clear();
        committedTurnsRef.current = [];
        setActiveToolStep('');
        setMuted(false);
        setElapsedSec(0);
        setStatusSynced('connecting');

        const targetVoice = overrideVoice || voice;
        const targetModel = overrideModel || liveModel;
        const controller = new AbortController();
        abortRef.current = controller;

        try {
            // 1. Request microphone with hardware AEC/NS/AGC before WebRTC negotiation
            if (!navigator?.mediaDevices?.getUserMedia) {
                throw Object.assign(
                    new Error('Microphone access is unavailable in this browser context (requires HTTPS or localhost).'),
                    { isMicError: true }
                );
            }

            let mediaStream;
            try {
                mediaStream = await navigator.mediaDevices.getUserMedia({
                    audio: {
                        echoCancellation: true,
                        noiseSuppression: true,
                        autoGainControl: true,
                    },
                });
            } catch (micErr) {
                const denied = micErr?.name === 'NotAllowedError' || micErr?.name === 'PermissionDeniedError';
                throw Object.assign(
                    new Error(
                        denied
                            ? 'Microphone permission was denied. Allow mic access in your browser bar to talk with SkyPilot Live.'
                            : `Could not access microphone: ${micErr?.message || 'device unavailable'}`
                    ),
                    { isMicError: true }
                );
            }

            if (controller.signal.aborted) {
                mediaStream.getTracks().forEach((t) => t.stop());
                return;
            }
            mediaStreamRef.current = mediaStream;

            // 2. Initialize Web Audio context inside the user click gesture for 60 FPS FFT metering
            try {
                const AudioCtx = window.AudioContext || window.webkitAudioContext;
                if (AudioCtx) {
                    const ctx = new AudioCtx();
                    if (ctx.state === 'suspended') await ctx.resume();
                    audioCtxRef.current = ctx;

                    const micSrc = ctx.createMediaStreamSource(mediaStream);
                    const micAnalyser = ctx.createAnalyser();
                    micAnalyser.fftSize = 128;
                    micAnalyser.smoothingTimeConstant = 0.7;
                    micSrc.connect(micAnalyser);
                    micAnalyserRef.current = micAnalyser;
                }
            } catch {
                // Non-fatal: voice still works even if Web Audio visualization is unavailable
            }

            // 3. Resolve location (prop -> fast 1200ms Edge Geo -> cached GPS) before minting session
            let resolvedLocation = normalizeLocationObject(locationRef.current);
            if (!resolvedLocation) {
                resolvedLocation =
                    (await fetchEdgeLocation({ timeoutMs: 1200, signal: controller.signal }))
                    || readCachedLastLocation();
            }
            const locationPayload = resolvedLocation
                ? {
                    lat: resolvedLocation.lat,
                    lng: resolvedLocation.lng,
                    ...(resolvedLocation.name ? { name: resolvedLocation.name } : {}),
                }
                : null;

            // 4. Mint ephemeral interaction token from SkyPilot Express backend (keeps API key on server)
            const aiHeaders = getAIHeaders();
            const directGeminiKey = (
                localStorage.getItem('geminiApiKey')
                || localStorage.getItem('skypilot_api_key_gemini')
                || ''
            ).trim();
            const pilotProfile = localStorage.getItem('skypilot_pilot_profile') || '';

            const res = await fetch('/api/live/session', {
                method: 'POST',
                signal: controller.signal,
                headers: {
                    'Content-Type': 'application/json',
                    ...aiHeaders,
                    ...(directGeminiKey ? { 'x-gemini-api-key': directGeminiKey } : {}),
                    ...(pilotProfile ? { 'x-pilot-profile': pilotProfile } : {}),
                },
                body: JSON.stringify({
                    model: targetModel,
                    voice: targetVoice,
                    location: locationPayload,
                    history: (historyRef.current || []).slice(-6).map((m) => ({
                        role: m.role === 'user' ? 'user' : 'model',
                        content: String(m.content || '').slice(0, 600),
                    })),
                }),
            });

            const sessionData = await res.json().catch(() => ({}));
            if (!res.ok) {
                throw Object.assign(new Error(sessionData.error || `Live session error (${res.status})`), {
                    needsGeminiKey: Boolean(sessionData.needsGeminiKey),
                    quotaExceeded: Boolean(sessionData.quotaExceeded),
                });
            }

            if (controller.signal.aborted) return;

            sessionInfoRef.current = sessionData;
            setSessionMeta(sessionData);

            // 4. Lazy-load @google/genai WebRTC transport (0 KB until user clicks Live Voice!)
            const { GoogleGenAI, InteractionWebRTCTransport } = await import('@google/genai');
            if (controller.signal.aborted) return;

            // Create hidden playback <audio> element if not mounted
            if (!audioElRef.current) {
                const audioEl = document.createElement('audio');
                audioEl.autoplay = true;
                audioEl.playsInline = true;
                audioElRef.current = audioEl;
            }

            const buildTransport = () => new InteractionWebRTCTransport({
                mediaStream,
                audioElement: audioElRef.current,
                onPeerConnection: (pc) => {
                    pc.addEventListener('track', (ev) => {
                        const remoteStream = ev.streams?.[0] || (ev.track ? new MediaStream([ev.track]) : null);
                        if (remoteStream) attachRemoteAudioAnalyser(remoteStream);
                    });
                },
            });

            const clientAi = new GoogleGenAI({ apiKey: sessionData.authToken, apiVersion: 'v1beta' });
            let transport = buildTransport();
            transportRef.current = transport;

            let session = await clientAi.interactions.connect(
                sessionData.interactionId,
                { transport, api_version: 'v1beta' },
                { timeout_ms: 25_000 }
            );
            if (controller.signal.aborted) {
                await session.complete?.().catch(() => {});
                return;
            }
            sessionRef.current = session;
            setStatusSynced('listening');
            startAudioMeterLoop();

            trackEvent('live_voice_started', {
                model: sessionData.model,
                voice: sessionData.voice,
                sponsored: Boolean(sessionData.sponsored),
                hasSite: Boolean(locationRef.current?.name),
            });

            // Session elapsed timer + optional sponsored demo time limit
            const startMs = Date.now();
            timerRef.current = setInterval(() => {
                const secs = Math.floor((Date.now() - startMs) / 1000);
                setElapsedSec(secs);
                if (sessionData.maxDurationSec && secs >= sessionData.maxDurationSec) {
                    stopSession('demo_limit');
                }
            }, 1000);

            // 5. Event receive loop (supports seamless mid-call reconnection)
            const consumeEvents = async (activeSess) => {
                for await (const event of activeSess.receive()) {
                    if (sessionRef.current !== activeSess) break;
                    const type = event?.event_type;

                    if (type === 'interaction.connected') {
                        setStatusSynced('listening');
                    } else if (type === 'output.audio.start') {
                        setStatusSynced('speaking');
                    } else if (type === 'output.audio.stop') {
                        if (statusRef.current === 'speaking') setStatusSynced('listening');
                    } else if (type === 'output.interrupted') {
                        setStatusSynced('listening');
                    } else if (type === 'interaction.status_update') {
                        if (event.status === 'idle' && statusRef.current !== 'idle') {
                            setActiveToolStep('');
                            setStatusSynced('listening');
                        } else if (event.status === 'failed') {
                            throw new Error(event.error?.message || 'Live session encountered a server error.');
                        }
                    } else if (
                        type === 'output.transcript.start' ||
                        type === 'output.transcript.delta' ||
                        type === 'output.transcript.stop'
                    ) {
                        upsertCaption(event);
                    } else if (type === 'function_call') {
                        handleToolCallEvent(activeSess, event);
                    } else if (type === 'interaction.requires_reconnection') {
                        // Keep MediaStream tracks alive, detach, and reconnect seamlessly to same interaction.id
                        setStatusSynced('reconnecting');
                        activeSess.detach?.();
                        remoteConnectedRef.current = false;
                        transport = buildTransport();
                        transportRef.current = transport;
                        const reconnected = await clientAi.interactions.connect(
                            sessionData.interactionId,
                            { transport, api_version: 'v1beta' },
                            { timeout_ms: 25_000 }
                        );
                        sessionRef.current = reconnected;
                        setStatusSynced('listening');
                        return consumeEvents(reconnected);
                    } else if (type === 'error') {
                        throw new Error(event.error?.message || event.message || 'Live Voice connection error');
                    }
                }
            };

            await consumeEvents(session);

            // Stream ended naturally
            if (sessionRef.current === session) {
                await cleanupResources({ commitTranscripts: true, revokeToken: false });
                setStatusSynced('idle');
            }
        } catch (err) {
            if (controller.signal.aborted) return;
            await cleanupResources({ commitTranscripts: true, revokeToken: true });
            setError({
                message: err?.message || 'Could not start SkyPilot Co-Pilot voice session.',
                needsGeminiKey: Boolean(err?.needsGeminiKey),
                quotaExceeded: Boolean(err?.quotaExceeded),
                isMicError: Boolean(err?.isMicError),
            });
            setStatusSynced('error');
        }
    }, [
        attachRemoteAudioAnalyser,
        cleanupResources,
        handleToolCallEvent,
        liveModel,
        setStatusSynced,
        startAudioMeterLoop,
        stopSession,
        upsertCaption,
        voice,
    ]);

    const toggleMute = useCallback(() => {
        setMuted((prev) => {
            const next = !prev;
            try {
                transportRef.current?.setAudioEnabled?.(!next);
            } catch {
                // Fallback direct track toggle
                mediaStreamRef.current?.getAudioTracks?.().forEach((t) => { t.enabled = !next; });
            }
            return next;
        });
    }, []);

    /**
     * Text barge-in (`mode: "immediate"` on `gemini-live-1`): interrupts active model speech
     * immediately and triggers an instant spoken answer for the typed/tapped prompt.
     */
    const sendTextBargeIn = useCallback(async (text) => {
        const clean = String(text || '').trim();
        if (!clean || !sessionRef.current) return false;
        if (sessionInfoRef.current?.model === 'gemini-live-duplex-1') return false;
        try {
            upsertCaption({
                transcript_id: `text_${Date.now()}`,
                source: 'user',
                text: clean,
                transcription_type: 'final',
                event_type: 'output.transcript.stop',
            });
            await sessionRef.current.send({
                event_type: 'input',
                content: [{ type: 'text', text: clean }],
                mode: 'immediate',
            });
            return true;
        } catch (err) {
            console.warn('[useGeminiLive] Text barge-in failed:', err.message);
            return false;
        }
    }, [upsertCaption]);

    // Ensure full mic & WebRTC teardown on component unmount
    useEffect(() => {
        return () => {
            cleanupResources({ commitTranscripts: false, revokeToken: true });
        };
    }, [cleanupResources]);

    return {
        status,
        isActive: status !== 'idle' && status !== 'error',
        voice,
        setVoice,
        liveModel,
        setLiveModel,
        muted,
        toggleMute,
        activeToolStep,
        captions,
        error,
        clearError: () => { setError(null); setStatusSynced('idle'); },
        sessionMeta,
        elapsedSec,
        audioMetricsRef,
        startSession,
        stopSession,
        sendTextBargeIn,
    };
}
