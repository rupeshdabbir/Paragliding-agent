import { useState, useEffect, useRef } from 'react';
import {
    LocateFixed, X, Send, Square, Trash2, Wind,
    Minimize2, Maximize2, Columns, Sparkles, GripVertical, MapPin, Key
} from 'lucide-react';
import ChatMessage, { ThinkingIndicator } from '../ChatMessage.jsx';
import { useChat } from '../../hooks/useChat.js';
import { hasActiveKey, getAIModel, getAIProvider } from '../../utils/aiHeaders.jsx';

const SUGGESTED_PROMPTS = [
    { text: 'Can I fly here today?', icon: '🪂' },
    { text: 'Best sites within 35 miles?', icon: '🗺️' },
    { text: 'Wind shear & altitude winds right now?', icon: '💨' },
    { text: 'Better window to fly later?', icon: '⏰' },
];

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
    const { messages, loading, thinkingStep, sendMessage, stopStreaming, clearMessages } = useChat();
    const [input, setInput] = useState('');
    const [shareLocation, setShareLocation] = useState(true);
    const messagesEndRef = useRef(null);
    const inputRef = useRef(null);

    const [hasKey, setHasKey] = useState(() => hasActiveKey());
    const [activeModelLabel, setActiveModelLabel] = useState(() => getAIModel(getAIProvider()));

    useEffect(() => {
        const sync = () => {
            setHasKey(hasActiveKey());
            setActiveModelLabel(getAIModel(getAIProvider()));
        };
        window.addEventListener('ai-config-changed', sync);
        window.addEventListener('storage', sync);
        return () => {
            window.removeEventListener('ai-config-changed', sync);
            window.removeEventListener('storage', sync);
        };
    }, []);

    useEffect(() => { setShareLocation(true); }, [contextSite?.name]);
    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages, loading]);
    useEffect(() => {
        if (open) setTimeout(() => inputRef.current?.focus(), 300);
    }, [open]);

    const effectiveLocation = contextSite || location;

    const handleSend = async () => {
        if (!input.trim() || loading) return;
        const text = input.trim();
        setInput('');
        await sendMessage(text, shareLocation && effectiveLocation ? effectiveLocation : null);
    };

    const handleKeyDown = (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSend();
        }
    };

    const isEmpty = messages.length === 0;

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
                            <span style={{ color: loading ? 'var(--color-sky)' : 'var(--color-text-dim)', transition: 'color 0.3s ease', whiteSpace: 'nowrap', flexShrink: 0 }}>
                                {loading ? '✦ Streaming…' : 'AI Flight Advisor'}
                            </span>
                            {hasKey && (
                                <button
                                    onClick={() => window.dispatchEvent(new Event('open-settings'))}
                                    title="Click to switch AI model"
                                    style={{
                                        fontSize: '0.58rem', padding: '2px 6px', borderRadius: 4,
                                        background: 'var(--color-surface-3)', border: '1px solid var(--color-border-base)',
                                        color: 'var(--color-text-dim)', fontFamily: 'monospace',
                                        cursor: 'pointer', transition: 'all 0.2s',
                                        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 130,
                                    }}
                                >
                                    {messages[messages.length - 1]?.usedModel || activeModelLabel || 'gemini-4-helium'}
                                </button>
                            )}
                        </div>
                    </div>
                </div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0 }}>
                    {contextSite && (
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
                        <button key={w} onClick={() => setChatWidthPx(w)} title={label} style={{
                            background: chatWidthPx === w ? 'var(--color-sky-dim)' : 'var(--color-surface-3)',
                            border: `1px solid ${chatWidthPx === w ? 'rgba(0,200,255,0.35)' : 'var(--color-border-subtle)'}`,
                            borderRadius: 7, width: 26, height: 26, cursor: 'pointer',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            color: chatWidthPx === w ? 'var(--color-sky)' : 'var(--color-text-dim)',
                            transition: 'all 0.18s ease',
                        }}>{icon}</button>
                    ))}
                    {messages.length > 0 && (
                        <button onClick={clearMessages} title="Clear chat" style={{
                            background: 'transparent', border: '1px solid var(--color-border-base)',
                            borderRadius: 8, width: 30, height: 30, cursor: 'pointer',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            color: 'var(--color-text-dim)', transition: 'all 0.2s ease',
                        }}>
                            <Trash2 size={13} />
                        </button>
                    )}
                    <button onClick={onClose} style={{
                        background: 'var(--color-surface-3)', border: 'none',
                        borderRadius: 8, width: 30, height: 30, cursor: 'pointer',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        color: 'var(--color-text-secondary)',
                    }}>
                        <X size={15} />
                    </button>
                </div>
            </div>

            {/* Messages */}
            <div style={{ flex: 1, overflowY: 'auto', padding: '24px 20px', display: 'flex', flexDirection: 'column', position: 'relative' }}>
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
                            onClick={() => window.dispatchEvent(new Event('open-settings'))}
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

                {isEmpty ? (
                    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', animation: 'fade-up 0.5s ease' }}>
                        <div style={{
                            width: 60, height: 60, borderRadius: 18, marginBottom: 18,
                            background: 'linear-gradient(145deg, var(--color-hero-icon-from), var(--color-hero-icon-to))',
                            border: '1px solid var(--color-border-glow)',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            boxShadow: '0 8px 40px rgba(0,200,255,0.2)',
                            animation: 'float-gentle 5s ease-in-out infinite',
                        }}>
                            <Wind size={28} color="var(--color-sky)" strokeWidth={1.8} />
                        </div>
                        <div style={{ fontFamily: 'var(--font-heading)', fontWeight: 800, fontSize: '1.25rem', color: 'var(--color-text-heading)', marginBottom: 8, textAlign: 'center' }}>
                            {contextSite ? `Flying at ${contextSite.name}` : 'SkyPilot AI'}
                        </div>
                        <p style={{ fontSize: '0.82rem', color: 'var(--color-text-muted)', textAlign: 'center', marginBottom: 28, lineHeight: 1.65, maxWidth: 340 }}>
                            {contextSite
                                ? 'Ask me about conditions, best windows, wind shear, thermals, or safety at this site.'
                                : 'Ask me about flying conditions, nearby sites, wind at altitude, or the best time to fly.'}
                        </p>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                            {SUGGESTED_PROMPTS.map((p) => (
                                <button key={p.text} onClick={() => { setInput(p.text); inputRef.current?.focus(); }}
                                    style={{
                                        background: 'var(--color-glass-subtle-bg)', border: '1px solid var(--color-border-subtle)',
                                        borderRadius: 12, padding: '10px 12px',
                                        display: 'flex', flexDirection: 'column', gap: 5,
                                        cursor: 'pointer', textAlign: 'left', transition: 'all 0.2s ease',
                                    }}
                                >
                                    <span style={{ fontSize: '1rem' }}>{p.icon}</span>
                                    <span style={{ fontSize: '0.75rem', color: 'var(--color-text-secondary)', lineHeight: 1.3 }}>{p.text}</span>
                                </button>
                            ))}
                        </div>
                    </div>
                ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                        {messages.map((msg, i) => <ChatMessage key={msg.id || i} message={msg} />)}
                        {loading && <ThinkingIndicator step={thinkingStep} />}
                        <div ref={messagesEndRef} />
                    </div>
                )}
            </div>

            {/* Input area */}
            <div style={{
                padding: '12px 16px', borderTop: '1px solid var(--color-border-subtle)', flexShrink: 0,
                paddingBottom: isMobile ? 'max(12px, env(safe-area-inset-bottom))' : '12px',
                opacity: hasKey ? 1 : 0.4, pointerEvents: hasKey ? 'auto' : 'none',
                filter: hasKey ? 'none' : 'grayscale(100%)',
            }}>
                <button onClick={() => setShareLocation((v) => !v)} style={{
                    display: 'flex', alignItems: 'center', gap: 6,
                    padding: '4px 10px', borderRadius: 100, marginBottom: 10,
                    background: shareLocation && effectiveLocation ? 'var(--color-sky-dim)' : 'var(--color-surface-3)',
                    border: `1px solid ${shareLocation && effectiveLocation ? 'var(--color-border-glow)' : 'var(--color-border-base)'}`,
                    color: shareLocation && effectiveLocation ? 'var(--color-sky)' : 'var(--color-text-dim)',
                    fontSize: '0.73rem', cursor: 'pointer', fontWeight: 500, transition: 'all 0.2s ease',
                }}>
                    <LocateFixed size={11} />
                    {effectiveLocation && shareLocation
                        ? contextSite
                            ? `📍 ${contextSite.name}`
                            : `${effectiveLocation.lat.toFixed(3)}, ${effectiveLocation.lng.toFixed(3)}`
                        : 'Share location with AI'}
                </button>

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
                            onClick={stopStreaming}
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
                        <button onClick={handleSend} disabled={!input.trim()} style={{
                            width: 42, height: 42, borderRadius: 11, border: 'none',
                            background: input.trim() ? 'var(--color-sky-gradient)' : 'var(--color-surface-3)',
                            color: input.trim() ? '#fff' : 'var(--color-text-dim)',
                            cursor: input.trim() ? 'pointer' : 'not-allowed',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            flexShrink: 0,
                            boxShadow: input.trim() ? '0 3px 14px rgba(0,200,255,0.3)' : 'none',
                        }}>
                            <Send size={16} />
                        </button>
                    )}
                </div>
                <p style={{ fontSize: '0.65rem', color: 'var(--color-text-faint)', marginTop: 7, textAlign: 'center' }}>
                    Enter to send · Shift+Enter for new line
                </p>
            </div>
        </div>
    );
}
