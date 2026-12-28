import { useRef, useEffect } from 'react';
import { LocateFixed, Send, Square, Trash2, Wind, Sparkles, Key, User, AudioLines } from 'lucide-react';
import ChatMessage, { ThinkingIndicator } from './ChatMessage.jsx';

const DRAWER_PROMPTS = [
    { text: 'Can I fly here today?', icon: '🪂' },
    { text: 'Best sites within 35 miles?', icon: '🗺️' },
    { text: 'Wind shear & altitude winds right now?', icon: '💨' },
    { text: 'Better window to fly later?', icon: '⏰' },
];

const PAGE_PROMPTS = [
    { text: 'Can I fly today near me?', icon: '📍', category: 'Conditions' },
    { text: 'Best sites within 35 miles?', icon: '🗺️', category: 'Sites' },
    { text: 'Wind shear & altitude winds right now?', icon: '💨', category: 'Wind' },
    { text: 'Better time window to fly today?', icon: '⏰', category: 'Timing' },
    { text: 'Can I do kiting right now?', icon: '🪁', category: 'Kiting' },
    { text: 'Is it safe to fly in thermals today?', icon: '☀️', category: 'Safety' },
];

/**
 * Shared Chat conversation surface used by BOTH `ChatDrawer` (map side drawer)
 * and `pages/Chat.jsx` (standalone `/chat` route) so streaming, Stop controls,
 * Wake-AI gating, and prompts never drift across surfaces.
 */
export default function ChatPanel({
    variant = 'drawer', // 'drawer' | 'page'
    messages,
    loading,
    thinkingStep,
    input,
    setInput,
    onSend,
    onStop,
    onClear,
    hasKey,
    onOpenSettings,
    shareLocation,
    onToggleLocation,
    locationLoading = false,
    effectiveLocation = null,
    contextSite = null,
    isMobile = false,
    autoFocus = false,
    // Page-variant optional extras
    hasProfile = false,
    profileSummary = '',
    onOpenProfile = null,
    activeEngineLabel = '',
    // Gemini Live Voice integration
    liveMode = false,
    liveActive = false,
    onEnterLive = null,
    liveStageNode = null,
}) {
    const isPage = variant === 'page';
    const isEmpty = messages.length === 0;
    const messagesEndRef = useRef(null);
    const inputRef = useRef(null);

    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages, loading]);

    useEffect(() => {
        if (autoFocus) {
            const t = setTimeout(() => inputRef.current?.focus(), 260);
            return () => clearTimeout(t);
        }
    }, [autoFocus]);

    const handleKeyDown = (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            onSend();
        }
    };

    const prompts = isPage ? PAGE_PROMPTS : DRAWER_PROMPTS;

    // Render full-bleed Gemini Live Muse cockpit when live voice mode is active
    if (liveMode && liveStageNode) {
        return liveStageNode;
    }

    return (
        <>
            {/* Messages viewport */}
            <div style={{
                flex: 1,
                overflowY: 'auto',
                padding: isPage ? '24px 0' : '24px 20px',
                display: 'flex',
                flexDirection: 'column',
                position: 'relative',
            }}>
                {loading && (
                    <div style={{
                        position: 'absolute', top: 0, left: 0, right: 0, height: 2,
                        background: 'var(--color-border-subtle)', overflow: 'hidden', zIndex: 10,
                    }}>
                        <div style={{
                            position: 'absolute', top: 0, left: 0, height: '100%', width: '35%',
                            background: 'linear-gradient(90deg, transparent, var(--color-sky), rgba(0,200,255,0.5), transparent)',
                            animation: 'shimmer-slide 1.6s ease-in-out infinite',
                        }} />
                    </div>
                )}

                {!hasKey && (
                    <div style={{
                        position: 'absolute', inset: 0,
                        background: 'var(--color-surface-overlay)', backdropFilter: 'blur(12px)',
                        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                        zIndex: 100, padding: 30, textAlign: 'center',
                    }}>
                        <div style={{
                            width: 64, height: 64, borderRadius: 20, marginBottom: 20,
                            background: 'linear-gradient(145deg, var(--color-hero-icon-from), var(--color-hero-icon-to))',
                            border: '1px solid var(--color-border-glow)',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            boxShadow: '0 8px 40px rgba(0,200,255,0.2)',
                            animation: 'float-gentle 5s ease-in-out infinite',
                        }}>
                            <Sparkles size={32} color="var(--color-sky)" strokeWidth={1.8} />
                        </div>
                        <h3 style={{ fontFamily: 'var(--font-heading)', fontSize: '1.4rem', fontWeight: 800, color: 'var(--color-text-heading)', margin: '0 0 12px 0' }}>
                            Wake SkyPilot
                        </h3>
                        <p style={{ fontSize: '0.9rem', color: 'var(--color-text-muted)', lineHeight: 1.6, marginBottom: 26, maxWidth: 320 }}>
                            Connect a Cloud API key (Gemini offers a free tier) or choose free Local Browser AI to unlock live streaming flight advice.
                        </p>
                        <button
                            type="button"
                            onClick={onOpenSettings}
                            style={{
                                padding: '14px 24px', borderRadius: 100, border: 'none',
                                background: 'var(--color-sky-gradient)', color: '#fff',
                                fontSize: '0.95rem', fontWeight: 700, cursor: 'pointer',
                                display: 'flex', alignItems: 'center', gap: 8,
                                boxShadow: '0 6px 20px rgba(0,200,255,0.3)',
                            }}
                        >
                            <Key size={16} /> Open AI Model Studio
                        </button>
                    </div>
                )}

                <div style={isPage ? { maxWidth: 760, width: '100%', margin: '0 auto', padding: '0 16px', flex: 1, display: 'flex', flexDirection: 'column' } : { flex: 1, display: 'flex', flexDirection: 'column' }}>
                    {isEmpty ? (
                        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', animation: 'fade-up 0.5s ease', paddingTop: isPage ? 20 : 0 }}>
                            <div style={{
                                width: isPage ? 72 : 60, height: isPage ? 72 : 60, borderRadius: isPage ? 22 : 18, marginBottom: isPage ? 24 : 18,
                                background: 'linear-gradient(145deg, var(--color-hero-icon-from), var(--color-hero-icon-to))',
                                border: '1px solid var(--color-border-glow)',
                                display: 'flex', alignItems: 'center', justifyContent: 'center',
                                boxShadow: '0 8px 40px rgba(0,200,255,0.2)',
                                animation: 'float-gentle 5s ease-in-out infinite',
                            }}>
                                <Wind size={isPage ? 34 : 28} color="var(--color-sky)" strokeWidth={1.8} />
                            </div>
                            <div style={{
                                fontFamily: 'var(--font-heading)', fontWeight: 800,
                                fontSize: isPage ? 'clamp(1.6rem, 5vw, 2.1rem)' : '1.25rem',
                                color: 'var(--color-text-heading)', marginBottom: 8, textAlign: 'center',
                            }}>
                                {contextSite ? `Flying at ${contextSite.name}` : isPage ? 'Your AI Flight Advisor' : 'SkyPilot AI'}
                            </div>
                            <p style={{
                                fontSize: isPage ? '0.94rem' : '0.82rem', color: 'var(--color-text-muted)',
                                textAlign: 'center', marginBottom: onEnterLive ? 16 : (isPage ? 32 : 24), lineHeight: 1.6, maxWidth: isPage ? 420 : 340,
                            }}>
                                {contextSite
                                    ? 'Ask me about conditions, kiting, best windows, wind shear, thermals, or safety at this site.'
                                    : 'Ask me about flying conditions, nearby sites, wind at altitude, or the best time to fly.'}
                            </p>
                            {onEnterLive && (
                                <button
                                    type="button"
                                    className="live-hero-cta"
                                    onClick={onEnterLive}
                                >
                                    <AudioLines size={16} />
                                    <span>Talk Live with SkyPilot</span>
                                </button>
                            )}
                            <div className={isPage ? 'prompt-chip-grid' : undefined} style={isPage ? { width: '100%', maxWidth: 520 } : { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                                {prompts.map((p) => (
                                    <button
                                        key={p.text}
                                        type="button"
                                        onClick={() => { setInput(p.text); inputRef.current?.focus(); }}
                                        style={{
                                            background: 'var(--color-glass-subtle-bg)', border: '1px solid var(--color-border-subtle)',
                                            borderRadius: 12, padding: '10px 12px',
                                            display: 'flex', flexDirection: isPage ? 'row' : 'column', alignItems: isPage ? 'center' : 'flex-start', gap: isPage ? 10 : 5,
                                            cursor: 'pointer', textAlign: 'left', transition: 'all 0.2s ease',
                                        }}
                                    >
                                        <span style={{ fontSize: '1.05rem', flexShrink: 0 }}>{p.icon}</span>
                                        <div>
                                            <div style={{ fontSize: isPage ? '0.82rem' : '0.75rem', color: 'var(--color-text-secondary)', fontWeight: 500, lineHeight: 1.3 }}>{p.text}</div>
                                            {p.category && <div style={{ fontSize: '0.68rem', color: 'var(--color-text-dim)', marginTop: 2 }}>{p.category}</div>}
                                        </div>
                                    </button>
                                ))}
                            </div>
                        </div>
                    ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: isPage ? 20 : 16 }}>
                            {messages.map((msg, i) => <ChatMessage key={msg.id || i} message={msg} />)}
                            {loading && <ThinkingIndicator step={thinkingStep} />}
                            <div ref={messagesEndRef} />
                        </div>
                    )}
                </div>
            </div>

            {/* Composer bar */}
            <div style={{
                padding: isPage ? '14px 16px' : '12px 16px',
                borderTop: '1px solid var(--color-border-subtle)',
                flexShrink: 0,
                background: isPage ? 'var(--color-surface-overlay)' : 'transparent',
                backdropFilter: isPage ? 'blur(24px)' : 'none',
                paddingBottom: (isMobile || isPage) ? 'max(12px, env(safe-area-inset-bottom))' : '12px',
                opacity: hasKey ? 1 : 0.4,
                pointerEvents: hasKey ? 'auto' : 'none',
                filter: hasKey ? 'none' : 'grayscale(100%)',
            }}>
                <div style={isPage ? { maxWidth: 760, margin: '0 auto' } : undefined}>
                    <div style={{ display: 'flex', gap: 8, marginBottom: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                        <button
                            type="button"
                            onClick={onToggleLocation}
                            style={{
                                display: 'flex', alignItems: 'center', gap: 6,
                                padding: '4px 10px', borderRadius: 100,
                                background: shareLocation && effectiveLocation ? 'var(--color-sky-dim)' : 'var(--color-surface-3)',
                                border: `1px solid ${shareLocation && effectiveLocation ? 'var(--color-border-glow)' : 'var(--color-border-base)'}`,
                                color: shareLocation && effectiveLocation ? 'var(--color-sky)' : 'var(--color-text-dim)',
                                fontSize: '0.73rem', cursor: 'pointer', fontWeight: 500, transition: 'all 0.2s ease',
                            }}
                        >
                            {locationLoading
                                ? <div style={{ width: 11, height: 11, border: '2px solid var(--color-sky)', borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
                                : <LocateFixed size={11} />}
                            {effectiveLocation && shareLocation
                                ? contextSite
                                    ? `📍 ${contextSite.name}`
                                    : `${effectiveLocation.lat.toFixed(3)}, ${effectiveLocation.lng.toFixed(3)}`
                                : 'Share location with AI'}
                        </button>

                        {isPage && messages.length > 0 && onClear && (
                            <button
                                type="button"
                                onClick={onClear}
                                style={{
                                    display: 'flex', alignItems: 'center', gap: 5,
                                    padding: '4px 10px', borderRadius: 100,
                                    background: 'transparent', border: '1px solid var(--color-border-base)',
                                    color: 'var(--color-text-dim)', fontSize: '0.73rem', cursor: 'pointer',
                                }}
                            >
                                <Trash2 size={11} /> Clear
                            </button>
                        )}

                        {isPage && onOpenProfile && (
                            <button
                                type="button"
                                onClick={onOpenProfile}
                                style={{
                                    display: 'flex', alignItems: 'center', gap: 5,
                                    padding: '4px 10px', borderRadius: 100,
                                    background: hasProfile ? 'var(--color-surface-3)' : 'transparent',
                                    border: `1px solid ${hasProfile ? 'var(--color-border-base)' : 'var(--color-border-subtle)'}`,
                                    color: hasProfile ? 'var(--color-text-secondary)' : 'var(--color-text-dim)',
                                    fontSize: '0.73rem', cursor: 'pointer',
                                }}
                            >
                                <User size={11} />
                                {hasProfile ? profileSummary : 'Set Pilot Profile'}
                            </button>
                        )}

                        {isPage && activeEngineLabel && (
                            <button
                                type="button"
                                onClick={onOpenSettings}
                                style={{
                                    marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 5,
                                    fontSize: '0.7rem', color: 'var(--color-text-dim)',
                                    background: 'transparent', border: 'none', cursor: 'pointer', padding: '2px 6px',
                                }}
                            >
                                <Sparkles size={10} /> Powered by {activeEngineLabel}
                            </button>
                        )}
                    </div>

                    <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
                        <textarea
                            ref={inputRef}
                            value={input}
                            onChange={(e) => setInput(e.target.value)}
                            onKeyDown={handleKeyDown}
                            placeholder="Ask about conditions, sites, or weather..."
                            rows={1}
                            style={{
                                flex: 1, background: 'var(--color-input-bg)',
                                border: '1px solid var(--color-border-base)',
                                borderRadius: 13, padding: '11px 14px',
                                color: 'var(--color-text-primary)', fontFamily: 'var(--font-body)', fontSize: '0.88rem',
                                resize: 'none', outline: 'none', lineHeight: 1.5,
                                maxHeight: 100, overflowY: 'auto', transition: 'border-color 0.2s ease',
                            }}
                        />
                        {loading ? (
                            <button
                                type="button"
                                onClick={onStop}
                                title="Stop streaming"
                                aria-label="Stop streaming"
                                style={{
                                    width: 42, height: 42, borderRadius: 11,
                                    border: '1px solid var(--color-rating-nogo-border)',
                                    background: 'var(--color-rating-nogo-bg)',
                                    color: 'var(--color-no-go)',
                                    cursor: 'pointer',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    flexShrink: 0,
                                }}
                            >
                                <Square size={14} fill="currentColor" />
                            </button>
                        ) : (
                            <>
                                {onEnterLive && (
                                    <button
                                        type="button"
                                        onClick={onEnterLive}
                                        title="Switch to SkyPilot Live Voice"
                                        aria-label="Start SkyPilot Live Voice"
                                        style={{
                                            width: 42, height: 42, borderRadius: 11,
                                            border: `1px solid ${liveActive ? 'var(--color-rating-go-border)' : 'var(--color-border-glow)'}`,
                                            background: liveActive ? 'var(--color-rating-go-bg)' : 'var(--color-sky-dim)',
                                            color: liveActive ? 'var(--color-go)' : 'var(--color-sky)',
                                            cursor: 'pointer',
                                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                                            flexShrink: 0,
                                            transition: 'all 0.18s ease',
                                        }}
                                    >
                                        <AudioLines size={17} />
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={onSend}
                                    disabled={!input.trim()}
                                    style={{
                                        width: 42, height: 42, borderRadius: 11, border: 'none',
                                        background: input.trim() ? 'var(--color-sky-gradient)' : 'var(--color-surface-3)',
                                        color: input.trim() ? '#fff' : 'var(--color-text-dim)',
                                        cursor: input.trim() ? 'pointer' : 'not-allowed',
                                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                                        flexShrink: 0,
                                        boxShadow: input.trim() ? '0 3px 14px rgba(0,200,255,0.3)' : 'none',
                                    }}
                                >
                                    <Send size={16} />
                                </button>
                            </>
                        )}
                    </div>
                    <p style={{ fontSize: '0.65rem', color: 'var(--color-text-faint)', marginTop: 7, textAlign: 'center' }}>
                        Enter to send · Shift+Enter for new line
                    </p>
                </div>
            </div>
        </>
    );
}
