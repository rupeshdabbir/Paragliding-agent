import { useState } from 'react';
import { RefreshCw, Sparkles, User } from 'lucide-react';
import { FlyabilityBadge } from '../FlyabilityBadge.jsx';
import { formatProfileSummary, isProfileComplete } from '../../hooks/usePilotProfile.js';
import { getAIProvider, PROVIDERS } from '../../utils/aiHeaders.jsx';
import { RATING_COLOR, RATING_BG, RATING_BORDER } from './forecastConstants.jsx';

const SITE_MODE_CONFIG = {
    thermaling: { label: 'Thermaling Day', icon: '☀️' },
    ridgeSoaring: { label: 'Ridge Soaring Day', icon: '🌬️' },
    sledRide: { label: 'Sled Ride Day', icon: '🎿' },
    mixed: { label: 'Mixed Conditions', icon: '⛅' },
    noFly: { label: 'Non-Flyable', icon: '🚫' },
    unknown: { label: 'Analyzing...', icon: '🤖' },
};

export default function AiVerdictCard({ verdict }) {
    const [expanded, setExpanded] = useState(false);
    if (!verdict) return null;

    const ratingColor = RATING_COLOR[verdict.rating] || RATING_COLOR.NO_GO;
    const ratingBg = RATING_BG[verdict.rating] || 'var(--color-surface-3)';
    const ratingBorder = RATING_BORDER[verdict.rating] || 'var(--color-border-base)';
    const modeConf = SITE_MODE_CONFIG[verdict.siteMode] || SITE_MODE_CONFIG.unknown;
    const activeProvider = PROVIDERS.find((p) => p.id === getAIProvider());

    let profileSummary = null;
    try {
        const stored = localStorage.getItem('skypilot_pilot_profile');
        const profile = stored ? JSON.parse(stored) : null;
        profileSummary = profile && isProfileComplete(profile) ? formatProfileSummary(profile) : null;
    } catch {
        profileSummary = null;
    }

    return (
        <div style={{
            background: ratingBg,
            border: `1px solid ${ratingBorder}`,
            borderRadius: 16, padding: '16px', marginBottom: 4,
            boxShadow: `0 0 32px ${ratingColor}18`,
            position: 'relative', overflow: 'hidden',
        }}>
            <div style={{
                position: 'absolute', top: 0, left: 0, right: 0, height: 2,
                background: `linear-gradient(90deg, transparent, ${ratingColor}, transparent)`,
                opacity: 0.6,
            }} />

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                    <div style={{
                        width: 32, height: 32, borderRadius: 10,
                        background: 'var(--color-sky-gradient)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        boxShadow: '0 3px 12px rgba(0,200,255,0.35)', flexShrink: 0,
                    }}>
                        <Sparkles size={15} color="#fff" fill="#fff" />
                    </div>
                    <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, lineHeight: 1 }}>
                            <span style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--color-text-muted)', letterSpacing: '0.07em', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: 4 }}>
                                {verdict._deterministic ? 'Instant Weather Brief' : 'SkyPilot AI'}
                                {!verdict._deterministic && activeProvider && (
                                    <span style={{ color: activeProvider.accentColor, display: 'inline-flex', alignItems: 'center', width: 12, height: 12, opacity: 0.85 }}>
                                        {activeProvider.icon}
                                    </span>
                                )}
                            </span>
                            {verdict.usedModel && (
                                <button
                                    onClick={() => window.dispatchEvent(new Event('open-settings'))}
                                    title="Click to switch AI model"
                                    style={{
                                        fontSize: '0.52rem', padding: '1px 6px', borderRadius: 4,
                                        background: 'var(--color-surface-3)', border: '1px solid var(--color-border-base)',
                                        color: 'var(--color-text-dim)', fontFamily: 'monospace', cursor: 'pointer',
                                    }}
                                >
                                    {verdict.usedModel}{verdict._freeTier ? ' · free' : ''}
                                </button>
                            )}
                        </div>
                        <div style={{ fontSize: '0.88rem', fontWeight: 700, color: 'var(--color-text-heading)', marginTop: 3 }}>
                            {verdict.headline}
                        </div>
                        {profileSummary && (
                            <button
                                onClick={() => window.dispatchEvent(new Event('open-pilot-profile'))}
                                title="Tailored for your pilot profile — click to edit"
                                style={{
                                    marginTop: 6, display: 'inline-flex', alignItems: 'center', gap: 5,
                                    background: 'var(--color-surface-3)', border: '1px solid var(--color-border-base)',
                                    borderRadius: 100, padding: '3px 9px',
                                    fontSize: '0.63rem', fontWeight: 600, color: 'var(--color-text-secondary)', cursor: 'pointer',
                                }}
                            >
                                <User size={10} />
                                {profileSummary}
                            </button>
                        )}
                    </div>
                </div>
                <div style={{ flexShrink: 0, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
                    <FlyabilityBadge rating={verdict.rating} />
                    {verdict._isCached && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4, color: 'var(--color-text-dim)', fontSize: '0.65rem' }}
                            title={verdict._cachedAt ? `Generated at ${new Date(verdict._cachedAt).toLocaleTimeString()}` : 'Served from cache'}>
                            <RefreshCw size={10} color="var(--color-text-dim)" /> Cached
                        </div>
                    )}
                </div>
            </div>

            <div style={{ display: 'flex', gap: 7, marginBottom: 12, flexWrap: 'wrap' }}>
                <span style={{
                    display: 'inline-flex', alignItems: 'center', gap: 5,
                    background: 'var(--color-surface-3)', border: '1px solid var(--color-border-base)',
                    borderRadius: 100, padding: '4px 10px', fontSize: '0.73rem', fontWeight: 600, color: 'var(--color-text-heading)',
                }}>
                    {modeConf.icon} {verdict.siteModeLabel || modeConf.label}
                </span>
                {verdict.bestWindow && (
                    <span style={{
                        display: 'inline-flex', alignItems: 'center', gap: 5,
                        background: 'var(--color-rating-go-bg)', border: '1px solid var(--color-rating-go-border)',
                        borderRadius: 100, padding: '4px 10px', fontSize: '0.73rem', fontWeight: 600, color: 'var(--color-go)',
                    }}>
                        🕐 Best: {verdict.bestWindow}
                    </span>
                )}
                {verdict.confidence && (
                    <span style={{
                        display: 'inline-flex', alignItems: 'center',
                        background: 'var(--color-surface-3)', border: '1px solid var(--color-border-subtle)',
                        borderRadius: 100, padding: '4px 10px', fontSize: '0.68rem', color: 'var(--color-text-dim)',
                    }}>
                        Confidence: {verdict.confidence}
                    </span>
                )}
            </div>

            <div style={{ fontSize: '0.78rem', color: 'var(--color-text-secondary)', lineHeight: 1.6, marginBottom: verdict.siteTypeExplanation || verdict.safetyNotes?.length ? 10 : 0 }}>
                {verdict._fallback && verdict._error ? (
                    <div style={{
                        color: 'var(--color-warning-text)', padding: '8px 12px', background: 'rgba(245,158,11,0.08)',
                        borderRadius: 8, border: '1px solid rgba(245,158,11,0.2)', wordBreak: 'break-word',
                    }}>
                        <span style={{ display: 'block', fontWeight: 600, marginBottom: 4 }}>Error:</span>
                        {(() => {
                            const errStr = String(verdict._error).toLowerCase();
                            if (errStr.includes('401') || errStr.includes('403') || errStr.includes('api key')) return 'Invalid API Key. Please update your key in AI Model Studio.';
                            if (errStr.includes('429') || errStr.includes('rate limit')) return 'Rate limited — please wait a minute and try again.';
                            if (errStr.includes('503') || errStr.includes('overloaded')) return 'AI service is currently overloaded. Please try again later.';
                            return 'Something went wrong connecting to the AI provider. Please check your settings.';
                        })()}
                    </div>
                ) : (
                    verdict.reasoning
                )}
            </div>

            {(verdict.siteTypeExplanation || verdict.safetyNotes?.length > 0) && (
                <>
                    <button onClick={() => setExpanded((e) => !e)} style={{
                        background: 'none', border: 'none', color: 'var(--color-sky)',
                        fontSize: '0.72rem', fontWeight: 600, cursor: 'pointer', padding: '4px 0',
                        display: 'flex', alignItems: 'center', gap: 4,
                    }}>
                        {expanded ? '▲ Less' : '▼ More details'}
                    </button>
                    {expanded && (
                        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
                            {verdict.siteTypeExplanation && (
                                <div style={{ fontSize: '0.74rem', color: 'var(--color-text-muted)', lineHeight: 1.5 }}>
                                    <strong style={{ color: 'var(--color-text-secondary)' }}>Why this mode today:</strong> {verdict.siteTypeExplanation}
                                </div>
                            )}
                            {verdict.safetyNotes?.length > 0 && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                    {verdict.safetyNotes.map((note, i) => (
                                        <div key={i} style={{ display: 'flex', gap: 6, fontSize: '0.72rem', color: 'var(--color-warning-text)' }}>
                                            <span style={{ flexShrink: 0 }}>⚠️</span> {note}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}
                </>
            )}
        </div>
    );
}
