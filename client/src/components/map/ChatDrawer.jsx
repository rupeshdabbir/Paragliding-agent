import { useState, useEffect } from 'react';
import {
    X, Trash2, Wind, Minimize2, Maximize2, Columns, GripVertical, MapPin, AudioLines
} from 'lucide-react';
import ChatPanel from '../ChatPanel.jsx';
import LiveVoiceStage from '../live/LiveVoiceStage.jsx';
import { useChat } from '../../hooks/useChat.js';
import { useGeminiLive } from '../../hooks/useGeminiLive.js';
import { readCachedLastLocation } from '../../hooks/useGeolocation.js';
import { useAppConfig } from '../../context/AppConfigContext.jsx';
import {
    getStoredLiveEngine,
    engineToGeminiModel,
    markVoiceConfigured,
    stopVoicePreview,
} from '../../utils/voicePreview.js';

export default function ChatDrawer({
    open,
    onClose,
    location,
    contextSite,
    isMobile,
    chatWidthPx,
    setChatWidthPx,
    onDragStart,
}) {
    const { messages, loading, thinkingStep, sendMessage, retryMessage, stopStreaming, clearMessages, appendLiveTranscripts } = useChat();
    const { hasServerOrUserAi, model: activeModelLabel, openSettings, openAiUpsell } = useAppConfig();
    const [input, setInput] = useState('');
    const [shareLocation, setShareLocation] = useState(true);
    const [liveMode, setLiveMode] = useState(false);

    useEffect(() => { setShareLocation(true); }, [contextSite?.name]);

    const effectiveLocation = contextSite || location || readCachedLastLocation();
    const live = useGeminiLive({
        location: shareLocation && effectiveLocation ? effectiveLocation : null,
        history: messages,
        onTranscriptCommit: appendLiveTranscripts,
    });

    // Ensure mic & WebRTC tear down cleanly whenever drawer closes
    useEffect(() => {
        if (!open && live.isActive) {
            live.stopSession('drawer_closed');
        }
        if (!open) setLiveMode(false);
    }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

    const handleSendPrompt = async (promptText) => {
        const text = String(promptText || '').trim();
        if (!text || loading) return;
        await sendMessage(text, shareLocation && effectiveLocation ? effectiveLocation : null);
    };

    const handleSend = async () => {
        if (!input.trim() || loading) return;
        const text = input.trim();
        setInput('');
        await handleSendPrompt(text);
    };

    const handleEnterLive = (options = {}) => {
        const { autoStart = true } = options && typeof options === 'object' ? options : {};
        if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
        }
        if (typeof window !== 'undefined') {
            window.scrollTo(0, 0);
        }

        const startCallNow = () => {
            setLiveMode(true);
            stopVoicePreview();
            markVoiceConfigured();
            if (!live.isActive && live.status !== 'connecting') {
                live.startSession({
                    overrideVoice: live.voice,
                    overrideModel: engineToGeminiModel(getStoredLiveEngine()),
                });
            }
        };

        if (autoStart && !hasServerOrUserAi) {
            openAiUpsell({
                feature: 'live-voice',
                siteName: contextSite?.name || undefined,
                onConnected: startCallNow,
            });
            return;
        }

        if (autoStart) {
            startCallNow();
        } else {
            setLiveMode(true);
        }
    };

    return (
        <div
            className={`chat-drawer ${isMobile ? 'is-mobile' : 'is-desktop'} ${open ? 'is-open' : ''}`}
            style={!isMobile ? { width: `min(${chatWidthPx}px, calc(100vw - 24px))` } : undefined}
        >
            {!isMobile && open && (
                <div
                    onMouseDown={onDragStart}
                    style={{
                        position: 'absolute', left: -12, top: '50%', transform: 'translateY(-50%)',
                        width: 24, height: 80, cursor: 'col-resize', zIndex: 10,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}
                >
                    <div
                        style={{
                            width: 14, height: 56, borderRadius: 8,
                            background: 'rgba(0,136,204,0.35)',
                            border: '1px solid var(--color-border-strong)',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            transition: 'all 0.2s ease',
                        }}
                        onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(0,136,204,0.75)'; e.currentTarget.style.width = '18px'; }}
                        onMouseLeave={(e) => { e.currentTarget.style.background = 'rgba(0,136,204,0.35)'; e.currentTarget.style.width = '14px'; }}
                    >
                        <GripVertical size={11} color="#fff" />
                    </div>
                </div>
            )}

            {/* Header */}
            <div style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
                padding: '14px 16px 12px', borderBottom: '1px solid var(--color-border-subtle)',
                flexShrink: 0,
            }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                    <div style={{
                        width: 34, height: 34, borderRadius: 10, flexShrink: 0,
                        background: 'var(--color-sky-gradient)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        boxShadow: loading ? '0 0 0 0 rgba(0,200,255,0)' : '0 3px 12px rgba(0,200,255,0.35)',
                        animation: loading ? 'thinking-glow 1.4s ease-in-out infinite' : 'none',
                    }}>
                        <Wind size={16} color="#fff" />
                    </div>
                    <div style={{ minWidth: 0 }}>
                        <div style={{ fontFamily: 'var(--font-heading)', fontWeight: 700, fontSize: '0.95rem', color: 'var(--color-text-heading)', whiteSpace: 'nowrap' }}>
                            Sky<span style={{ color: 'var(--color-sky)' }}>Pilot</span>
                        </div>
                        <div style={{ fontSize: '0.7rem', color: 'var(--color-text-dim)', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'nowrap', minWidth: 0 }}>
                            <span style={{ color: (loading || live.isActive) ? 'var(--color-sky)' : 'var(--color-text-dim)', transition: 'color 0.3s ease', whiteSpace: 'nowrap', flexShrink: 0 }}>
                                {live.isActive ? '✦ Live Voice' : loading ? '✦ Streaming…' : 'AI Flight Advisor'}
                            </span>
                            {hasServerOrUserAi && !liveMode && (
                                <button
                                    type="button"
                                    onClick={openSettings}
                                    title={`Active model: ${messages[messages.length - 1]?.usedModel || activeModelLabel || 'gemini-3.5-flash-lite'} — click to switch`}
                                    style={{
                                        fontSize: '0.58rem', padding: '2px 6px', borderRadius: 4,
                                        background: 'var(--color-surface-3)', border: '1px solid var(--color-border-base)',
                                        color: 'var(--color-text-dim)', fontFamily: 'monospace',
                                        cursor: 'pointer', transition: 'all 0.2s',
                                        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 112,
                                    }}
                                >
                                    {(messages[messages.length - 1]?.usedModel || activeModelLabel || '3.5-flash-lite').replace(/^gemini-/, '')}
                                </button>
                            )}
                        </div>
                    </div>
                </div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0 }}>
                    {!liveMode && (
                        <button
                            type="button"
                            className={`live-launch-pill ${live.isActive ? 'is-live' : ''}`}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => handleEnterLive({ autoStart: true })}
                            title="Start SkyPilot Live Voice Call"
                        >
                            <AudioLines size={12} />
                            <span>Live</span>
                        </button>
                    )}
                    {contextSite && !liveMode && !isMobile && (
                        <div style={{
                            display: 'flex', alignItems: 'center', gap: 5,
                            padding: '3px 8px', borderRadius: 100, maxWidth: 130,
                            background: 'var(--color-sky-dim)', border: '1px solid rgba(0,200,255,0.2)',
                            fontSize: '0.65rem', fontWeight: 600, color: 'var(--color-sky)',
                            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                        }}>
                            <MapPin size={9} style={{ flexShrink: 0 }} />
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{contextSite.name}</span>
                        </div>
                    )}
                    {!isMobile && [[440, <Minimize2 size={12} />, 'Compact'], [680, <Columns size={12} />, 'Wide'], [940, <Maximize2 size={12} />, 'Expand']].map(([w, icon, label]) => (
                        <button key={w} type="button" onClick={() => setChatWidthPx(w)} title={label} style={{
                            background: chatWidthPx === w ? 'var(--color-sky-dim)' : 'var(--color-surface-3)',
                            border: `1px solid ${chatWidthPx === w ? 'rgba(0,200,255,0.35)' : 'var(--color-border-subtle)'}`,
                            borderRadius: 7, width: 26, height: 26, cursor: 'pointer',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            color: chatWidthPx === w ? 'var(--color-sky)' : 'var(--color-text-dim)',
                            transition: 'all 0.18s ease',
                        }}>{icon}</button>
                    ))}
                    {messages.length > 0 && (
                        <button type="button" onClick={clearMessages} title="Clear chat" style={{
                            background: 'transparent', border: '1px solid var(--color-border-base)',
                            borderRadius: 8, width: 30, height: 30, cursor: 'pointer',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            color: 'var(--color-text-dim)', transition: 'all 0.2s ease',
                        }}>
                            <Trash2 size={13} />
                        </button>
                    )}
                    <button type="button" onClick={onClose} style={{
                        background: 'var(--color-surface-3)', border: 'none',
                        borderRadius: 8, width: 30, height: 30, cursor: 'pointer',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        color: 'var(--color-text-secondary)',
                    }}>
                        <X size={15} />
                    </button>
                </div>
            </div>

            <ChatPanel
                variant="drawer"
                messages={messages}
                loading={loading}
                thinkingStep={thinkingStep}
                input={input}
                setInput={setInput}
                onSend={handleSend}
                onSendPrompt={handleSendPrompt}
                onRetry={retryMessage}
                onStop={stopStreaming}
                onClear={clearMessages}
                hasKey={hasServerOrUserAi}
                onOpenSettings={openSettings}
                onOpenUpsell={openAiUpsell}
                shareLocation={shareLocation}
                onToggleLocation={() => setShareLocation((v) => !v)}
                effectiveLocation={effectiveLocation}
                contextSite={contextSite}
                isMobile={isMobile}
                autoFocus={open && !liveMode && !isMobile}
                liveMode={liveMode}
                liveActive={live.isActive}
                onEnterLive={handleEnterLive}
                liveStageNode={
                    <LiveVoiceStage
                        live={live}
                        contextSite={contextSite}
                        userLocation={shareLocation ? effectiveLocation : null}
                        variant="drawer"
                        onExitToText={() => setLiveMode(false)}
                        onOpenSettings={openSettings}
                    />
                }
            />
        </div>
    );
}
