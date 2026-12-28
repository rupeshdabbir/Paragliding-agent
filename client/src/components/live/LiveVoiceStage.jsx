import { useState, useRef, useEffect } from 'react';
import {
    Mic, MicOff, PhoneOff, Radio, Sparkles, MessageSquare,
    Send, Key, RefreshCw, MapPin, Volume2, AlertTriangle, Keyboard, ShieldCheck
} from 'lucide-react';
import SkyPilotAvatar from './SkyPilotAvatar.jsx';
import { LIVE_VOICE_PRESETS } from '../../hooks/useGeminiLive.js';

const COCKPIT_CHIPS = [
    'Can I fly here right now?',
    'Gusts & wind shear aloft?',
    'Better site nearby?',
    'Best window tomorrow?',
];

function formatTimer(secs) {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * World-class Gemini Live Voice Cockpit ("Muse" persona + live captions + tool status + barge-in).
 * Renders inside BOTH `ChatDrawer` (map sidebar / mobile sheet) and `/chat` (full-page advisor).
 */
export default function LiveVoiceStage({
    live,
    contextSite = null,
    variant = 'drawer', // 'drawer' | 'page'
    onExitToText,
    onOpenSettings,
}) {
    const [showBargeInput, setShowBargeInput] = useState(false);
    const [bargeDraft, setBargeDraft] = useState('');
    const captionsEndRef = useRef(null);

    const {
        status,
        isActive,
        voice,
        setVoice,
        liveModel,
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
    const isDuplex = (sessionMeta?.model || liveModel) === 'gemini-live-duplex-1';
    const avatarSize = isPage ? 256 : 204;

    useEffect(() => {
        captionsEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [captions]);

    const handleSendBarge = async (e) => {
        e?.preventDefault?.();
        const text = bargeDraft.trim();
        if (!text) return;
        setBargeDraft('');
        await sendTextBargeIn(text);
    };

    const statusCopy = (() => {
        if (status === 'connecting') return { title: 'Connecting to Gemini Live…', sub: 'Establishing low-latency WebRTC voice cockpit' };
        if (status === 'reconnecting') return { title: 'Reconnecting seamlessly…', sub: 'Preserving your active flight briefing' };
        if (status === 'thinking') return { title: 'Checking live telemetry', sub: activeToolStep || 'Running SkyPilot flight tools…' };
        if (status === 'speaking') return { title: 'SkyPilot is speaking', sub: 'Speak anytime to interrupt naturally' };
        if (status === 'listening') return { title: muted ? 'Microphone muted' : 'Listening…', sub: muted ? 'Tap unmute to talk' : 'Ask about winds, shear, thermals, or nearby launches' };
        if (status === 'error') return { title: 'Live Voice paused', sub: 'Resolve the notice below or switch back to text chat' };
        return { title: 'SkyPilot Live Co-Pilot', sub: 'Hands-free real-time voice briefing powered by Gemini Live' };
    })();

    const remainingDemoSec = sessionMeta?.sponsored && sessionMeta?.maxDurationSec
        ? Math.max(0, sessionMeta.maxDurationSec - elapsedSec)
        : null;

    return (
        <div className={`live-stage ${isPage ? 'is-page' : 'is-drawer'}`}>
            {/* Top Cockpit HUD */}
            <div className="live-hud-bar">
                <div className="live-hud-left">
                    <span className={`live-status-pill is-${status}`}>
                        <span className="live-status-dot" />
                        {isActive ? (isDuplex ? 'DUPLEX LIVE' : 'LIVE') : 'VOICE READY'}
                    </span>
                    {isActive && (
                        <span className="live-timer-pill" title={remainingDemoSec != null ? 'Free demo time remaining' : 'Session elapsed time'}>
                            {remainingDemoSec != null ? `${formatTimer(remainingDemoSec)} left` : formatTimer(elapsedSec)}
                        </span>
                    )}
                    {contextSite?.name && (
                        <span className="live-site-pill" title={contextSite.name}>
                            <MapPin size={10} />
                            <span>{contextSite.name}</span>
                        </span>
                    )}
                </div>
                <button
                    type="button"
                    className="live-exit-btn"
                    onClick={async () => {
                        if (isActive) await stopSession('switch_to_text');
                        onExitToText?.();
                    }}
                >
                    <MessageSquare size={12} />
                    <span>Text Chat</span>
                </button>
            </div>

            {/* Center Muse Avatar & Telemetry Stage */}
            <div className="live-center-stage">
                <SkyPilotAvatar
                    status={status}
                    muted={muted}
                    audioMetricsRef={audioMetricsRef}
                    size={avatarSize}
                    onClick={!isActive && status !== 'connecting' ? () => startSession() : toggleMute}
                />

                <div className="live-status-copy">
                    <h3 className="live-status-title">{statusCopy.title}</h3>
                    {status === 'thinking' ? (
                        <div className="live-tool-chip">
                            <Sparkles size={12} />
                            <span>{statusCopy.sub}</span>
                        </div>
                    ) : (
                        <p className="live-status-sub">{statusCopy.sub}</p>
                    )}
                </div>

                {/* Live Equalizer Bars while Active */}
                {isActive && (
                    <div className={`live-eq-bars is-${status} ${muted ? 'is-muted' : ''}`} aria-hidden="true">
                        <span /><span /><span /><span /><span />
                    </div>
                )}

                {/* Pre-Call Voice & Mode Picker (shown when idle) */}
                {status === 'idle' && (
                    <div className="live-setup-card">
                        <div className="live-setup-section">
                            <div className="live-setup-label">
                                <Volume2 size={11} /> Co-Pilot Voice
                            </div>
                            <div className="live-voice-grid" role="radiogroup" aria-label="Choose voice">
                                {LIVE_VOICE_PRESETS.map((v) => {
                                    const active = voice === v.id;
                                    return (
                                        <button
                                            key={v.id}
                                            type="button"
                                            role="radio"
                                            aria-checked={active}
                                            className={`live-voice-chip ${active ? 'is-selected' : ''}`}
                                            onClick={() => setVoice(v.id)}
                                        >
                                            <span className="live-voice-name">{v.label}</span>
                                            <span className="live-voice-style">{v.style}</span>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        <div className="live-setup-section">
                            <div className="live-setup-label">
                                <Radio size={11} /> Conversation Engine
                            </div>
                            <div className="live-mode-row" role="radiogroup" aria-label="Conversation engine">
                                <button
                                    type="button"
                                    role="radio"
                                    aria-checked={liveModel === 'gemini-live-1'}
                                    className={`live-mode-btn ${liveModel === 'gemini-live-1' ? 'is-selected' : ''}`}
                                    onClick={() => setLiveModel('gemini-live-1')}
                                >
                                    <span className="live-mode-top">
                                        <strong>Live 1</strong>
                                        <span className="live-mode-badge is-free">Free · 20/day</span>
                                    </span>
                                    <span className="live-mode-desc">Stable voice + instant text barge-in</span>
                                </button>
                                <button
                                    type="button"
                                    role="radio"
                                    aria-checked={liveModel === 'gemini-live-duplex-1'}
                                    className={`live-mode-btn ${liveModel === 'gemini-live-duplex-1' ? 'is-selected' : ''}`}
                                    onClick={() => setLiveModel('gemini-live-duplex-1')}
                                >
                                    <span className="live-mode-top">
                                        <strong>Duplex 1</strong>
                                        <span className="live-mode-badge">Preview</span>
                                    </span>
                                    <span className="live-mode-desc">Overlapping natural backchannels</span>
                                </button>
                            </div>
                            {liveModel === 'gemini-live-duplex-1' && (
                                <p className="live-privacy-note">
                                    <ShieldCheck size={11} /> Continuous mic capture active only while in call — end call when finished.
                                </p>
                            )}
                        </div>
                    </div>
                )}

                {/* Live Rolling 3-Row Captions (Active Session) */}
                {isActive && (
                    <div className="live-captions-box" aria-live="polite">
                        {captions.length === 0 ? (
                            <div className="live-captions-empty">
                                {contextSite?.name
                                    ? `Try saying: “Can I fly at ${contextSite.name} right now?”`
                                    : 'Try saying: “What are the best flyable sites near me today?”'}
                            </div>
                        ) : (
                            captions.map((c) => (
                                <div key={c.id} className={`live-caption-row is-${c.source} ${c.isFinal ? 'is-final' : 'is-interim'}`}>
                                    <span className="live-caption-speaker">{c.source === 'user' ? 'You' : 'SkyPilot'}</span>
                                    <span className="live-caption-text">{c.text}</span>
                                </div>
                            ))
                        )}
                        <div ref={captionsEndRef} />
                    </div>
                )}

                {/* Quick 1-Tap Barge-In Chips (gemini-live-1 only — Duplex does not support discrete text input) */}
                {isActive && !isDuplex && (
                    <div className="live-barge-chips">
                        {COCKPIT_CHIPS.map((prompt) => (
                            <button
                                key={prompt}
                                type="button"
                                className="live-barge-chip"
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
                            <span>{error.isMicError ? 'Microphone Required' : error.needsGeminiKey ? 'Connect Free Gemini Key' : 'Live Connection Issue'}</span>
                        </div>
                        <p className="live-error-msg">{error.message}</p>
                        <div className="live-error-actions">
                            {error.needsGeminiKey && onOpenSettings && (
                                <button type="button" className="live-error-primary" onClick={onOpenSettings}>
                                    <Key size={12} /> Open AI Model Studio
                                </button>
                            )}
                            <button
                                type="button"
                                className="live-error-secondary"
                                onClick={() => { clearError(); startSession(); }}
                            >
                                <RefreshCw size={12} /> Try Again
                            </button>
                        </div>
                    </div>
                )}
            </div>

            {/* Optional Silent Text Barge-In Input Bar (gemini-live-1) */}
            {isActive && !isDuplex && showBargeInput && (
                <form className="live-barge-form" onSubmit={handleSendBarge}>
                    <input
                        type="text"
                        value={bargeDraft}
                        onChange={(e) => setBargeDraft(e.target.value)}
                        placeholder="Interrupt with a quick question…"
                        className="live-barge-input"
                        autoFocus
                    />
                    <button type="submit" className="live-barge-send" disabled={!bargeDraft.trim()} aria-label="Send interruption">
                        <Send size={14} />
                    </button>
                </form>
            )}

            {/* Bottom Thumb-Friendly Control Dock */}
            <div className="live-dock">
                {isActive ? (
                    <>
                        <button
                            type="button"
                            className={`live-dock-btn ${muted ? 'is-muted' : ''}`}
                            onClick={toggleMute}
                            aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
                            title={muted ? 'Unmute microphone' : 'Mute microphone'}
                        >
                            {muted ? <MicOff size={19} /> : <Mic size={19} />}
                            <span>{muted ? 'Unmute' : 'Mute'}</span>
                        </button>

                        <button
                            type="button"
                            className="live-dock-hangup"
                            onClick={() => stopSession('user')}
                            aria-label="End live voice session"
                        >
                            <PhoneOff size={20} />
                            <span>End Live</span>
                        </button>

                        {!isDuplex ? (
                            <button
                                type="button"
                                className={`live-dock-btn ${showBargeInput ? 'is-active' : ''}`}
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
                        className="live-dock-start"
                        disabled={status === 'connecting'}
                        onClick={() => startSession()}
                    >
                        <Mic size={18} />
                        <span>{status === 'connecting' ? 'Connecting…' : 'Start Live Voice Briefing'}</span>
                    </button>
                )}
            </div>
        </div>
    );
}
