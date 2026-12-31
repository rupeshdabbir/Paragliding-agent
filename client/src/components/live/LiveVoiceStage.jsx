import { useState, useRef, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import * as Popover from '@radix-ui/react-popover';
import { AnimatePresence, motion } from 'motion/react';
import {
    Mic,
    MicOff,
    PhoneOff,
    Sparkles,
    MessageSquare,
    Send,
    Key,
    RefreshCw,
    Volume2,
    AlertTriangle,
    Keyboard,
    ArrowRight,
    ChevronDown,
    Check,
    Loader2,
    X,
} from 'lucide-react';
import SkyPilotAvatar from './SkyPilotAvatar.jsx';
import { useAppConfig } from '../../context/AppConfigContext.jsx';
import { LIVE_VOICE_PRESETS } from '../../hooks/useGeminiLive.js';
import {
    getStoredLiveEngine,
    engineToGeminiModel,
    isVoiceConfigured,
    markVoiceConfigured,
    previewVoice,
    stopVoicePreview,
} from '../../utils/voicePreview.js';

const ACTIVE_BARGE_CHIPS = [
    'Can I fly here right now?',
    'Compare HRRR vs ECMWF',
    'Gusts & wind shear aloft?',
    'Best window this weekend?',
];

const STARTER_PROMPTS = [
    { text: 'Where should I fly today?', hint: 'sites' },
    { text: 'Compare HRRR vs ECMWF', hint: 'weather' },
    { text: 'Best weekend window?', hint: 'thinking' },
];

function inferToolKind(activeToolStep, status) {
    if (status !== 'thinking' && !activeToolStep) return null;
    const raw = String(activeToolStep || '').toLowerCase();
    if (/lookup_site_conditions|checking site|weather|wind|gust|shear|forecast|soar|metar|observ|altitud|model|hrrr|ecmwf|\bgfs\b|\bicon\b/.test(raw)) {
        return 'weather';
    }
    if (/site|launch|nearby|search|spot|catalog|mountain/.test(raw)) {
        return 'sites';
    }
    return status === 'thinking' ? 'thinking' : null;
}

function formatTimer(secs) {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function slugifySiteId(site) {
    if (site?.id) return String(site.id);
    return String(site?.name || 'spot')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '');
}

function buildAutoBriefPrompt(briefContext, contextSite) {
    if (briefContext && (briefContext.topPickName || briefContext.headline || briefContext.region)) {
        const parts = [
            `Give me a concise 20-second spoken paragliding flight briefing for ${briefContext.region || 'my area'} today.`,
        ];
        if (briefContext.topPickName) {
            parts.push(
                `Current top launch: ${briefContext.topPickName}${briefContext.rating ? ` (${briefContext.rating})` : ''}${briefContext.windSummary ? `, ${briefContext.windSummary}` : ''}.`
            );
        }
        if (briefContext.headline) parts.push(briefContext.headline);
        if (briefContext.metarSummary) parts.push(`Live METAR: ${briefContext.metarSummary}.`);
        return parts.join(' ');
    }
    if (contextSite?.name) {
        return `Give me a concise 20-second spoken flight briefing for ${contextSite.name} right now, including wind, gusts, shear, and best window.`;
    }
    return 'Give me a concise 20-second spoken flight briefing for my area today based on the latest conditions.';
}

function PreviewWaveBars() {
    return (
        <span className="inline-flex items-end gap-[2px] h-3 shrink-0" aria-hidden="true">
            <span
                className="w-[2px] rounded-full animate-pulse"
                style={{ height: '65%', background: 'var(--accent)' }}
            />
            <span
                className="w-[2px] rounded-full animate-pulse"
                style={{ height: '100%', background: 'var(--go)', animationDelay: '120ms' }}
            />
            <span
                className="w-[2px] rounded-full animate-pulse"
                style={{ height: '55%', background: 'var(--accent)', animationDelay: '240ms' }}
            />
        </span>
    );
}

/**
 * SkyPilot v12 Live Voice Cockpit ("Muse" 60 FPS FFT orb + instant audio voice previews
 * + Radix voice popover + auto-start contextual briefing + floating live telemetry card).
 */
export default function LiveVoiceStage({
    live,
    contextSite = null,
    userLocation = null,
    variant = 'drawer', // 'drawer' | 'page'
    hideTextToggle = false,
    autoStart = false,
    briefContext = null,
    onExitToText,
    onOpenSettings,
}) {
    const navigate = useNavigate();
    const { hasServerOrUserAi, openAiUpsell } = useAppConfig();
    const [showBargeInput, setShowBargeInput] = useState(false);
    const [bargeDraft, setBargeDraft] = useState('');
    const [voiceConfigured, setVoiceConfigured] = useState(isVoiceConfigured);
    const [previewState, setPreviewState] = useState({ voice: null, phase: 'idle' });
    const [voicePopoverOpen, setVoicePopoverOpen] = useState(false);
    const [idleSceneHint, setIdleSceneHint] = useState(null);
    const [lastTelemetrySite, setLastTelemetrySite] = useState(contextSite);
    const [lastTelemetryNote, setLastTelemetryNote] = useState('');
    const [viewportDims, setViewportDims] = useState(() => {
        if (typeof window === 'undefined') return { vw: 1280, vh: 800 };
        const vv = window.visualViewport;
        return {
            vw: Math.round(vv?.width || window.innerWidth),
            vh: Math.round(vv?.height || window.innerHeight),
        };
    });

    const captionsBoxRef = useRef(null);
    const autoStartedRef = useRef(false);
    const queuedPromptRef = useRef(null);

    const {
        status,
        isActive,
        voice,
        setVoice,
        setLiveModel,
        muted,
        toggleMute,
        activeToolStep,
        captions,
        error,
        clearError,
        sessionMeta,
        elapsedSec,
        audioMetricsRef,
        startSession,
        stopSession,
        sendTextBargeIn,
    } = live;

    const isPage = variant === 'page';
    const currentEngine = getStoredLiveEngine();
    const isDuplex = (sessionMeta?.model || engineToGeminiModel(currentEngine)) === 'gemini-live-duplex-1';
    const isCompactViewport = viewportDims.vw < 640 || viewportDims.vh < 700;
    const isTabletViewport = !isCompactViewport && viewportDims.vw < 1024;
    const showFirstTimePicker = status === 'idle' && !voiceConfigured && !autoStart;

    const avatarSize = (() => {
        if (isCompactViewport) {
            if (isActive && showBargeInput) return 88;
            if (isActive) return 116;
            if (showFirstTimePicker && viewportDims.vh < 700) return 124;
            return 140;
        }
        if (isTabletViewport) {
            return isActive ? 168 : 196;
        }
        return isPage ? (isActive ? 176 : 228) : (isActive ? 152 : 188);
    })();

    useEffect(() => {
        if (typeof window === 'undefined') return undefined;
        const vv = window.visualViewport;
        const syncViewport = () => {
            const vw = Math.round(vv?.width || window.innerWidth);
            const vh = Math.round(vv?.height || window.innerHeight);
            setViewportDims((prev) => (prev.vw === vw && prev.vh === vh ? prev : { vw, vh }));
        };
        window.addEventListener('resize', syncViewport);
        vv?.addEventListener('resize', syncViewport);
        return () => {
            window.removeEventListener('resize', syncViewport);
            vv?.removeEventListener('resize', syncViewport);
        };
    }, []);

    // Keep live model & voice synced with Settings (`skypilot_live_engine`, `skypilot_live_voice`)
    useEffect(() => {
        const syncEngine = () => {
            setLiveModel(engineToGeminiModel(getStoredLiveEngine()));
        };
        const syncVoice = (e) => {
            if (e?.detail?.voice) {
                setVoice(e.detail.voice);
                setVoiceConfigured(true);
            }
        };
        syncEngine();
        window.addEventListener('live-engine-changed', syncEngine);
        window.addEventListener('live-voice-changed', syncVoice);
        return () => {
            window.removeEventListener('live-engine-changed', syncEngine);
            window.removeEventListener('live-voice-changed', syncVoice);
        };
    }, [setLiveModel, setVoice]);

    // Clear "Connect Free Gemini Key" error automatically as soon as user saves a Gemini key
    useEffect(() => {
        if (!error?.needsGeminiKey) return undefined;
        const onAiConfigChanged = () => {
            try {
                const key = (
                    localStorage.getItem('geminiApiKey')
                    || localStorage.getItem('skypilot_api_key_gemini')
                    || ''
                ).trim();
                if (key) clearError();
            } catch { /* ignore */ }
        };
        window.addEventListener('ai-config-changed', onAiConfigChanged);
        return () => window.removeEventListener('ai-config-changed', onAiConfigChanged);
    }, [error?.needsGeminiKey, clearError]);

    // Clean up any preview audio on unmount
    useEffect(() => () => stopVoicePreview(), []);

    useEffect(() => {
        if (contextSite) setLastTelemetrySite(contextSite);
    }, [contextSite]);

    useEffect(() => {
        if (activeToolStep) setLastTelemetryNote(activeToolStep);
    }, [activeToolStep]);

    useEffect(() => {
        const box = captionsBoxRef.current;
        if (box) box.scrollTop = box.scrollHeight;
    }, [captions]);

    const handleStartBriefing = useCallback(
        async (initialPrompt = null) => {
            if (!hasServerOrUserAi) {
                stopVoicePreview();
                setPreviewState({ voice: null, phase: 'idle' });
                openAiUpsell({
                    feature: 'live-voice',
                    siteName: contextSite?.name || briefContext?.topPickName || undefined,
                    prompt: initialPrompt || undefined,
                });
                return;
            }
            stopVoicePreview();
            setPreviewState({ voice: null, phase: 'idle' });
            markVoiceConfigured();
            setVoiceConfigured(true);
            if (initialPrompt) {
                queuedPromptRef.current = initialPrompt;
            }
            await startSession({
                overrideVoice: voice,
                overrideModel: engineToGeminiModel(getStoredLiveEngine()),
            });
        },
        [hasServerOrUserAi, openAiUpsell, contextSite?.name, briefContext?.topPickName, startSession, voice]
    );

    // Seamless StrictMode-safe auto-start when launched via ?autostart=1 (Dashboard "Play Voice Brief" / SpotPage "Live Voice")
    useEffect(() => {
        if (!autoStart || autoStartedRef.current || isActive || status === 'connecting') return undefined;
        const timer = window.setTimeout(() => {
            if (autoStartedRef.current || isActive || status === 'connecting') return;
            autoStartedRef.current = true;
            const hasTargetedContext = Boolean(
                (briefContext && (briefContext.topPickName || briefContext.headline || briefContext.region))
                || contextSite?.name
            );
            const briefPrompt = hasTargetedContext
                ? buildAutoBriefPrompt(briefContext, contextSite)
                : null;
            handleStartBriefing(briefPrompt);
        }, 0);
        return () => window.clearTimeout(timer);
    }, [autoStart, isActive, status, briefContext, contextSite, handleStartBriefing]);

    // Dispatch queued starter / auto-brief prompt as soon as WebRTC voice connects & enters listening
    useEffect(() => {
        if (status === 'listening' && queuedPromptRef.current) {
            const promptToSend = queuedPromptRef.current;
            queuedPromptRef.current = null;
            if (!isDuplex) {
                sendTextBargeIn(promptToSend);
            }
        }
    }, [status, isDuplex, sendTextBargeIn]);

    const runVoicePreview = (voiceId) => {
        previewVoice(voiceId, {
            onLoading: (id) => setPreviewState({ voice: id, phase: 'loading' }),
            onPlaying: (id) => setPreviewState({ voice: id, phase: 'playing' }),
            onEnd: () => setPreviewState({ voice: null, phase: 'idle' }),
        });
    };

    // Popover selection: switches voice, persists configuration, and plays real Gemini preview
    const handleSelectAndPreviewVoice = (voiceId) => {
        setVoice(voiceId);
        markVoiceConfigured();
        setVoiceConfigured(true);
        runVoicePreview(voiceId);
    };

    // First-time on-stage audition: selects & previews without hiding the chooser until user clicks Save & Start
    const handleAuditionFirstTimeVoice = (voiceId) => {
        setVoice(voiceId);
        runVoicePreview(voiceId);
    };

    const handleSendBarge = async (e) => {
        e?.preventDefault?.();
        const text = bargeDraft.trim();
        if (!text) return;
        setBargeDraft('');
        if (isCompactViewport) {
            if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
                document.activeElement.blur();
            }
            setShowBargeInput(false);
            if (typeof window !== 'undefined') window.scrollTo(0, 0);
        }
        await sendTextBargeIn(text);
    };

    const handleOpenTelemetryCockpit = async () => {
        if (!lastTelemetrySite) return;
        const spotId = slugifySiteId(lastTelemetrySite);
        if (isActive) await stopSession('open_spot_cockpit');
        navigate(`/spot/${encodeURIComponent(spotId)}`, { state: { site: lastTelemetrySite } });
    };

    const resolvedUserLocationLabel = (() => {
        if (!userLocation) return null;
        if (typeof userLocation.name === 'string' && userLocation.name.trim()) {
            return userLocation.name.trim();
        }
        const cityRegion = [userLocation.city, userLocation.region].filter(Boolean).join(', ');
        if (cityRegion) return cityRegion;
        const lat = Number(userLocation.lat);
        const lng = Number(userLocation.lng);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
            return `GPS ${lat.toFixed(2)}, ${lng.toFixed(2)}`;
        }
        return null;
    })();

    const contextLabel =
        briefContext?.topPickName
            ? `${briefContext.topPickName}${briefContext.region ? ` · ${briefContext.region}` : ''}`
            : contextSite?.name
                ? contextSite.name
                : briefContext?.region
                    ? `${briefContext.region} Brief`
                    : resolvedUserLocationLabel
                        ? resolvedUserLocationLabel
                        : 'Local Brief';

    const statusCopy = (() => {
        if (status === 'connecting') {
            return {
                title: briefContext?.topPickName
                    ? `Starting briefing for ${briefContext.topPickName}…`
                    : 'SkyPilot Co-Pilot is loading…',
                sub: 'Connecting to SkyPilot Co-Pilot for real-time voice briefing',
            };
        }
        if (status === 'reconnecting') {
            return { title: 'Reconnecting seamlessly…', sub: 'Preserving your active flight briefing' };
        }
        if (status === 'thinking') {
            return { title: 'Checking live telemetry', sub: activeToolStep || 'Running SkyPilot flight tools…' };
        }
        if (status === 'speaking') {
            return { title: `${voice} is briefing`, sub: 'Speak anytime to interrupt naturally' };
        }
        if (status === 'listening') {
            return {
                title: muted ? 'Microphone muted' : 'Listening…',
                sub: muted ? 'Tap unmute to talk' : 'Ask about winds, shear, thermals, or nearby launches',
            };
        }
        if (status === 'error') {
            return { title: 'Live Voice paused', sub: 'Resolve the notice below or switch back to text chat' };
        }
        if (briefContext?.topPickName) {
            return {
                title: `Briefing: ${contextLabel}`,
                sub: briefContext.headline || 'Tap below for a real-time spoken briefing on today’s conditions',
            };
        }
        if (contextSite?.name) {
            return {
                title: `Briefing: ${contextSite.name}`,
                sub: 'Hands-free spoken forecast, wind shear & launch alignment',
            };
        }
        return {
            title: 'SkyPilot Live Co-Pilot',
            sub: 'Hands-free real-time voice flight briefing',
        };
    })();

    const remainingDemoSec =
        sessionMeta?.sponsored && sessionMeta?.maxDurationSec
            ? Math.max(0, sessionMeta.maxDurationSec - elapsedSec)
            : null;

    const showRepeatStarters = status === 'idle' && !showFirstTimePicker;
    const showFloatingTelemetry = Boolean(isActive && (lastTelemetrySite || activeToolStep || lastTelemetryNote));

    const telemetryWind =
        lastTelemetrySite?.currentWindMph != null
            ? `${lastTelemetrySite.currentWindDir ? `${lastTelemetrySite.currentWindDir} ` : ''}${Math.round(lastTelemetrySite.currentWindMph)}${lastTelemetrySite.currentGustMph != null ? ` G ${Math.round(lastTelemetrySite.currentGustMph)}` : ''} mph`
            : null;

    const liveStatusLabel = (() => {
        if (status === 'connecting') return 'Connecting…';
        if (status === 'reconnecting') return 'Reconnecting…';
        if (status === 'thinking') return 'Checking telemetry…';
        if (status === 'speaking') return 'Live · Speaking';
        if (status === 'listening') return muted ? 'Live · Muted' : 'Live · Listening';
        return null;
    })();

    const activeToolKind = inferToolKind(activeToolStep, status);
    const effectiveSceneHint = status === 'idle' ? idleSceneHint : null;

    const sceneStatusPill = (() => {
        if (activeToolKind === 'weather' || effectiveSceneHint === 'weather') {
            return {
                text: activeToolStep || '🌬 Reading HRRR winds & gusts…',
                tone: 'accent',
            };
        }
        if (activeToolKind === 'sites' || effectiveSceneHint === 'sites') {
            return {
                text: activeToolStep || '🗺 Scanning mountain launches…',
                tone: 'go',
            };
        }
        if (status === 'thinking' || effectiveSceneHint === 'thinking') {
            return {
                text: activeToolStep || '🌀 Thermalling through your forecast…',
                tone: 'marg',
            };
        }
        if (status === 'connecting' || status === 'reconnecting') {
            return { text: '🪂 Launching voice cockpit…', tone: 'accent' };
        }
        if (status === 'listening') {
            return {
                text: muted ? '🔇 Mic muted — tap orb to unmute' : '🎙 Listening — speak anytime',
                tone: muted ? 'muted' : 'go',
            };
        }
        if (status === 'speaking') {
            return { text: `✦ ${voice} is briefing you…`, tone: 'accent' };
        }
        return null;
    })();

    const starterChips = contextSite?.name
        ? [
              { text: `Can I fly ${contextSite.name} today?`, hint: 'sites' },
              { text: 'Compare HRRR vs ECMWF', hint: 'weather' },
              { text: 'Best weekend window?', hint: 'thinking' },
          ]
        : STARTER_PROMPTS;

    return (
        <div
            className={`live-stage ${isPage ? 'is-page' : 'is-drawer'}`}
            style={{ background: 'var(--bg-surface)', color: 'var(--text-primary)' }}
        >
            {/* Slim Top Cockpit Bar: Contextual Status (Left) + Voice Picker Popover (Right) */}
            <div
                className="flex items-center justify-between gap-2 px-4 py-2.5 border-b shrink-0"
                style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-elevated)' }}
            >
                <div className="flex items-center gap-2 min-w-0">
                    {isActive || status === 'connecting' ? (
                        <span
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] font-mono-tab font-semibold shrink-0"
                            style={{
                                background: status === 'thinking' ? 'var(--marg-soft)' : 'var(--go-soft)',
                                border: `1px solid ${status === 'thinking' ? 'var(--marg-border)' : 'var(--go-border)'}`,
                                color: status === 'thinking' ? 'var(--marg)' : 'var(--go)',
                            }}
                        >
                            <span
                                className="w-1.5 h-1.5 rounded-full live-dot"
                                style={{ background: status === 'thinking' ? 'var(--marg)' : 'var(--go)' }}
                            />
                            <span>{liveStatusLabel}</span>
                        </span>
                    ) : (
                        <span
                            className="inline-flex items-center gap-1.5 text-xs font-medium truncate"
                            style={{ color: 'var(--text-secondary)' }}
                        >
                            <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ background: 'var(--accent)' }}
                            />
                            <span className="truncate">Ready · {contextLabel}</span>
                        </span>
                    )}

                    {isActive && (
                        <span
                            className="font-mono-tab text-[11px] px-2 py-0.5 rounded-md shrink-0"
                            style={{
                                background: 'var(--bg-surface)',
                                border: '1px solid var(--border-hairline)',
                                color: 'var(--text-secondary)',
                            }}
                            title={remainingDemoSec != null ? 'Free demo time remaining' : 'Session elapsed time'}
                        >
                            {remainingDemoSec != null ? `${formatTimer(remainingDemoSec)} left` : formatTimer(elapsedSec)}
                        </span>
                    )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                    {/* Radix Popover Voice Switcher with Instant Click-to-Preview */}
                    <Popover.Root open={voicePopoverOpen} onOpenChange={setVoicePopoverOpen}>
                        <Popover.Trigger asChild>
                            <button
                                type="button"
                                aria-label={`Voice persona: ${voice}`}
                                className="press inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-medium"
                                style={{
                                    background: 'var(--bg-surface)',
                                    border: '1px solid var(--border-hairline)',
                                    color: 'var(--text-primary)',
                                }}
                            >
                                <Volume2 size={12} style={{ color: 'var(--accent)' }} />
                                <span>{voice}</span>
                                {previewState.phase === 'loading' ? (
                                    <Loader2 size={12} className="animate-spin" style={{ color: 'var(--accent)' }} />
                                ) : previewState.phase === 'playing' ? (
                                    <PreviewWaveBars />
                                ) : (
                                    <ChevronDown size={12} style={{ color: 'var(--text-muted)' }} />
                                )}
                            </button>
                        </Popover.Trigger>
                        <Popover.Portal>
                            <Popover.Content
                                align="end"
                                sideOffset={8}
                                className="z-[9999] w-64 sp-glass rounded-2xl p-2 space-y-1 outline-none"
                                style={{
                                    background: 'var(--bg-surface)',
                                    border: '1px solid var(--border-strong)',
                                    boxShadow: 'var(--shadow-float)',
                                }}
                            >
                                <div
                                    className="px-2.5 py-1 flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-wider"
                                    style={{ color: 'var(--text-muted)' }}
                                >
                                    <span>Co-Pilot Voice</span>
                                    <span className="font-normal normal-case">Tap to preview</span>
                                </div>
                                {LIVE_VOICE_PRESETS.map((v) => {
                                    const selected = voice === v.id;
                                    const isLoading = previewState.voice === v.id && previewState.phase === 'loading';
                                    const isPlaying = previewState.voice === v.id && previewState.phase === 'playing';
                                    return (
                                        <button
                                            key={v.id}
                                            type="button"
                                            onClick={() => handleSelectAndPreviewVoice(v.id)}
                                            className="press w-full px-2.5 py-2 rounded-xl flex items-center justify-between gap-2 text-left"
                                            style={{
                                                background: selected ? 'var(--accent-soft)' : 'transparent',
                                                border: `1px solid ${selected ? 'var(--accent-border)' : 'transparent'}`,
                                            }}
                                        >
                                            <div className="min-w-0">
                                                <div
                                                    className="text-xs font-semibold"
                                                    style={{ color: selected ? 'var(--accent)' : 'var(--text-primary)' }}
                                                >
                                                    {v.label}
                                                </div>
                                                <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                                    {v.style}
                                                </div>
                                            </div>
                                            <div className="flex items-center gap-1.5 shrink-0">
                                                {isLoading && <Loader2 size={12} className="animate-spin" style={{ color: 'var(--accent)' }} />}
                                                {isPlaying && <PreviewWaveBars />}
                                                {selected && !isLoading && <Check size={13} style={{ color: 'var(--accent)' }} />}
                                            </div>
                                        </button>
                                    );
                                })}
                            </Popover.Content>
                        </Popover.Portal>
                    </Popover.Root>

                    {/* Only show Text Chat toggle when NOT hosted inside ChatPanel's page toggle */}
                    {!hideTextToggle && onExitToText && (
                        <button
                            type="button"
                            className="live-exit-btn press"
                            onClick={async () => {
                                stopVoicePreview();
                                if (isActive) await stopSession('switch_to_text');
                                onExitToText?.();
                            }}
                        >
                            <MessageSquare size={12} />
                            <span>Text Chat</span>
                        </button>
                    )}
                </div>
            </div>

            {/* Center Paragliding AI Canvas & Telemetry Stage */}
            <div className="live-center-stage">
                <SkyPilotAvatar
                    state={status}
                    status={status}
                    toolKind={activeToolKind}
                    previewHint={effectiveSceneHint}
                    muted={muted}
                    audioMetricsRef={audioMetricsRef}
                    size={avatarSize}
                    onClick={!isActive && status !== 'connecting' ? () => handleStartBriefing() : toggleMute}
                />

                {/* Animated Dynamic Scene Status Pill (fixed min-h prevents 0px layout shift on chip hover) */}
                <div className="min-h-[28px] flex items-center justify-center">
                    <AnimatePresence mode="wait">
                        {sceneStatusPill && (
                            <motion.div
                                key={sceneStatusPill.text}
                                initial={{ opacity: 0, y: 4, scale: 0.96 }}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                exit={{ opacity: 0, y: -4, scale: 0.96 }}
                                transition={{ duration: 0.18 }}
                                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono-tab font-medium"
                                style={{
                                    background:
                                        sceneStatusPill.tone === 'go'
                                            ? 'var(--go-soft)'
                                            : sceneStatusPill.tone === 'marg'
                                                ? 'var(--marg-soft)'
                                                : sceneStatusPill.tone === 'accent'
                                                    ? 'var(--accent-soft)'
                                                    : 'var(--bg-elevated)',
                                    border: `1px solid ${
                                        sceneStatusPill.tone === 'go'
                                            ? 'var(--go-border)'
                                            : sceneStatusPill.tone === 'marg'
                                                ? 'var(--marg-border)'
                                                : sceneStatusPill.tone === 'accent'
                                                    ? 'var(--accent-border)'
                                                    : 'var(--border-hairline)'
                                    }`,
                                    color:
                                        sceneStatusPill.tone === 'go'
                                            ? 'var(--go)'
                                            : sceneStatusPill.tone === 'marg'
                                                ? 'var(--marg)'
                                                : sceneStatusPill.tone === 'accent'
                                                    ? 'var(--accent)'
                                                    : 'var(--text-secondary)',
                                }}
                            >
                                <span>{sceneStatusPill.text}</span>
                            </motion.div>
                        )}
                    </AnimatePresence>
                </div>

                <div className="live-status-copy max-w-lg px-2">
                    <h3 className="live-status-title font-display">{statusCopy.title}</h3>
                    {!isActive && status !== 'thinking' && (
                        <p className="live-status-sub">{statusCopy.sub}</p>
                    )}
                </div>

                {/* Live Equalizer Bars while Active */}
                {isActive && (
                    <div className={`live-eq-bars is-${status} ${muted ? 'is-muted' : ''}`} aria-hidden="true">
                        <span /><span /><span /><span /><span />
                    </div>
                )}

                {/* Floating Live Telemetry Card (active session / tool execution) */}
                <AnimatePresence>
                    {showFloatingTelemetry && (
                        <motion.div
                            initial={{ opacity: 0, y: 10, scale: 0.97 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={{ opacity: 0, y: 6, scale: 0.97 }}
                            transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                            className="w-full max-w-lg ai-hero-card rounded-xl sm:rounded-2xl px-3 py-2 sm:px-4 sm:py-3 flex items-center justify-between gap-2.5 sm:gap-3 text-left shrink-0"
                        >
                            <div className="min-w-0 flex-1 space-y-0.5">
                                <div
                                    className="text-[10px] sm:text-[10.5px] font-mono-tab font-semibold uppercase tracking-wider flex items-center gap-1.5 min-w-0"
                                    style={{ color: status === 'thinking' ? 'var(--accent)' : 'var(--go)' }}
                                >
                                    <span
                                        className="w-1.5 h-1.5 rounded-full live-dot shrink-0"
                                        style={{ background: status === 'thinking' ? 'var(--accent)' : 'var(--go)' }}
                                    />
                                    <span className="truncate">
                                        {activeToolStep
                                            ? 'Live Tool Telemetry'
                                            : `Active Launch · ${lastTelemetrySite?.name || 'Telemetry'}`}
                                    </span>
                                </div>
                                <div className="text-[13px] sm:text-sm font-semibold font-display truncate">
                                    {lastTelemetrySite?.name || 'Checking regional launches…'}
                                </div>
                                <div className="text-[11px] sm:text-xs font-mono-tab truncate" style={{ color: 'var(--text-secondary)' }}>
                                    {activeToolStep
                                        || [
                                            telemetryWind,
                                            lastTelemetrySite?.rating ? `Status: ${lastTelemetrySite.rating}` : null,
                                            lastTelemetryNote && !telemetryWind ? lastTelemetryNote : null,
                                        ]
                                            .filter(Boolean)
                                            .join(' · ')
                                        || 'Live NOAA METAR & multi-altitude winds synced'}
                                </div>
                            </div>
                            {lastTelemetrySite && (
                                <button
                                    type="button"
                                    onClick={handleOpenTelemetryCockpit}
                                    className="press inline-flex items-center gap-1 px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-xl text-xs font-semibold shrink-0"
                                    style={{
                                        background: 'var(--accent-solid)',
                                        color: '#ffffff',
                                    }}
                                >
                                    <span className="sm:hidden">Cockpit</span>
                                    <span className="hidden sm:inline">Open Cockpit</span>
                                    <ArrowRight size={12} />
                                </button>
                            )}
                        </motion.div>
                    )}
                </AnimatePresence>

                {/* FIRST-TIME VISIT ONLY: Compact Voice Selection Strip with Audible Previews */}
                {showFirstTimePicker && (
                    <div
                        className="w-full max-w-lg sp-elevated rounded-2xl p-2.5 sm:p-3.5 space-y-2 sm:space-y-2.5 text-left shrink-0"
                        style={{ borderColor: 'var(--border-hairline)' }}
                    >
                        <div className="flex items-center justify-between text-[11px]">
                            <span
                                className="font-semibold uppercase tracking-wider inline-flex items-center gap-1.5"
                                style={{ color: 'var(--text-muted)' }}
                            >
                                <Volume2 size={12} style={{ color: 'var(--accent)' }} />
                                Choose your co-pilot voice once
                            </span>
                            <span style={{ color: 'var(--text-muted)' }}>Tap any voice to hear preview</span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2" role="radiogroup" aria-label="Choose voice">
                            {LIVE_VOICE_PRESETS.map((v) => {
                                const active = voice === v.id;
                                const loading = previewState.voice === v.id && previewState.phase === 'loading';
                                const playing = previewState.voice === v.id && previewState.phase === 'playing';
                                return (
                                    <button
                                        key={v.id}
                                        type="button"
                                        role="radio"
                                        aria-checked={active}
                                        onClick={() => handleAuditionFirstTimeVoice(v.id)}
                                        className="press rounded-xl px-3 py-2 text-left flex items-center justify-between gap-2"
                                        style={{
                                            background: active ? 'var(--accent-soft)' : 'var(--bg-surface)',
                                            border: `1px solid ${active ? 'var(--accent)' : 'var(--border-hairline)'}`,
                                        }}
                                    >
                                        <div className="min-w-0">
                                            <div
                                                className="text-xs font-semibold truncate"
                                                style={{ color: active ? 'var(--accent)' : 'var(--text-primary)' }}
                                            >
                                                {v.label}
                                            </div>
                                            <div className="text-[10.5px] truncate" style={{ color: 'var(--text-muted)' }}>
                                                {v.style}
                                            </div>
                                        </div>
                                        {loading ? (
                                            <Loader2 size={12} className="animate-spin shrink-0" style={{ color: 'var(--accent)' }} />
                                        ) : playing ? (
                                            <PreviewWaveBars />
                                        ) : active ? (
                                            <Check size={12} style={{ color: 'var(--accent)' }} className="shrink-0" />
                                        ) : null}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                )}

                {/* REPEAT VISITS (Clean Cinematic Stage): 3 One-Tap Spoken Starter Chips (hover previews scene!) */}
                {showRepeatStarters && (
                    <div className="flex flex-wrap items-center justify-center gap-2 max-w-lg pt-1">
                        {starterChips.map((chip) => (
                            <button
                                key={chip.text}
                                type="button"
                                onMouseEnter={() => setIdleSceneHint(chip.hint)}
                                onMouseLeave={() => setIdleSceneHint(null)}
                                onFocus={() => setIdleSceneHint(chip.hint)}
                                onBlur={() => setIdleSceneHint(null)}
                                onClick={() => {
                                    setIdleSceneHint(null);
                                    handleStartBriefing(chip.text);
                                }}
                                className="press px-3.5 py-2 rounded-full text-xs font-medium sp-elevated"
                                style={{
                                    color: 'var(--text-primary)',
                                    borderColor: idleSceneHint === chip.hint ? 'var(--accent-border)' : 'var(--border-hairline)',
                                }}
                            >
                                “{chip.text}”
                            </button>
                        ))}
                    </div>
                )}

                {/* Live Rolling 3-Row Captions (Active Session — outer bordered frame + inner scroll so text never clips top border) */}
                {isActive && (
                    <div
                        className="live-captions-box sp-elevated rounded-2xl shrink-0 mt-0.5"
                        aria-live="polite"
                    >
                        <div ref={captionsBoxRef} className="live-captions-scroll">
                            {captions.length === 0 ? (
                                <div className="live-captions-empty">
                                    {contextSite?.name
                                        ? `Try saying: “Can I fly at ${contextSite.name} right now?”`
                                        : 'Try saying: “What are the best flyable sites near me today?”'}
                                </div>
                            ) : (
                                captions.map((c) => (
                                    <div key={c.id} className={`live-caption-row is-${c.source} ${c.isFinal ? 'is-final' : 'is-interim'}`}>
                                        <span className="live-caption-speaker font-mono-tab">
                                            {c.source === 'user' ? 'You' : 'SkyPilot'}
                                        </span>
                                        <span className="live-caption-text">{c.text}</span>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                )}

                {/* Quick 1-Tap Barge-In Chips (live-1 only) */}
                {isActive && !isDuplex && (
                    <div className="live-barge-chips">
                        {ACTIVE_BARGE_CHIPS.map((prompt) => (
                            <button
                                key={prompt}
                                type="button"
                                className="live-barge-chip press"
                                onClick={() => sendTextBargeIn(prompt)}
                            >
                                {prompt}
                            </button>
                        ))}
                    </div>
                )}

                {/* Error / Key Required Banner */}
                {error && (
                    <div className="live-error-card" role="alert">
                        <div className="live-error-head">
                            <AlertTriangle size={14} />
                            <span>
                                {error.isMicError
                                    ? 'Microphone Required'
                                    : error.needsGeminiKey
                                        ? 'Connect Free Gemini Key'
                                        : 'Live Connection Issue'}
                            </span>
                        </div>
                        <p className="live-error-msg">{error.message}</p>
                        <div className="live-error-actions">
                            {error.needsGeminiKey && onOpenSettings && (
                                <button
                                    type="button"
                                    className="live-error-primary press"
                                    onClick={() =>
                                        onOpenSettings({
                                            tab: 'ai',
                                            aiTab: 'cloud',
                                            aiProvider: 'gemini',
                                            aiHint: 'Gemini Live Voice requires a free Google AI Studio API key (20 free sessions/day). Paste your key below to connect.',
                                            onAiSuccess: () => {
                                                clearError();
                                            },
                                        })
                                    }
                                >
                                    <Key size={12} /> Open AI Settings
                                </button>
                            )}
                            <button
                                type="button"
                                className="live-error-secondary press"
                                onClick={() => {
                                    clearError();
                                    handleStartBriefing();
                                }}
                            >
                                <RefreshCw size={12} /> Try Again
                            </button>
                        </div>
                    </div>
                )}
            </div>

            {/* Optional Silent Text Barge-In Input Bar (live-1) */}
            {isActive && !isDuplex && showBargeInput && (
                <form className="live-barge-form" onSubmit={handleSendBarge}>
                    <input
                        type="text"
                        value={bargeDraft}
                        onChange={(e) => setBargeDraft(e.target.value)}
                        placeholder="Interrupt with a quick question…"
                        className="live-barge-input text-[16px] sm:text-sm"
                        autoFocus
                    />
                    <button
                        type="submit"
                        onMouseDown={(e) => e.preventDefault()}
                        className="live-barge-send press"
                        disabled={!bargeDraft.trim()}
                        aria-label="Send interruption"
                    >
                        <Send size={14} />
                    </button>
                    <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                            if (document.activeElement instanceof HTMLElement) {
                                document.activeElement.blur();
                            }
                            setShowBargeInput(false);
                            window.scrollTo(0, 0);
                        }}
                        className="live-barge-close press"
                        aria-label="Close typing"
                        title="Close typing"
                    >
                        <X size={14} />
                    </button>
                </form>
            )}

            {/* Bottom Thumb-Friendly Control Dock */}
            <div className="live-dock">
                {isActive ? (
                    <>
                        <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            className={`live-dock-btn press ${muted ? 'is-muted' : ''}`}
                            onClick={toggleMute}
                            aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
                            title={muted ? 'Unmute microphone' : 'Mute microphone'}
                        >
                            {muted ? <MicOff size={19} /> : <Mic size={19} />}
                            <span>{muted ? 'Unmute' : 'Mute'}</span>
                        </button>

                        <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            className="live-dock-hangup press"
                            onClick={() => stopSession('user')}
                            aria-label="End live voice session"
                        >
                            <PhoneOff size={20} />
                            <span>End Live</span>
                        </button>

                        {!isDuplex ? (
                            <button
                                type="button"
                                onMouseDown={(e) => e.preventDefault()}
                                className={`live-dock-btn press ${showBargeInput ? 'is-active' : ''}`}
                                onClick={() => setShowBargeInput((v) => !v)}
                                aria-label="Type a quick interruption"
                                title="Type a quick interruption"
                            >
                                <Keyboard size={19} />
                                <span>Type</span>
                            </button>
                        ) : (
                            <div className="live-dock-spacer" />
                        )}
                    </>
                ) : (
                    <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        className="live-dock-start press ai-pill-brand"
                        disabled={status === 'connecting'}
                        onClick={() => handleStartBriefing()}
                    >
                        <Mic size={18} />
                        <span>
                            {status === 'connecting'
                                ? 'Connecting…'
                                : showFirstTimePicker
                                    ? `Save ${voice} & Start Briefing`
                                    : 'Start Live Voice Briefing'}
                        </span>
                    </button>
                )}
            </div>
        </div>
    );
}
