import { Sparkles } from 'lucide-react';
import { RATING_COLOR, RATING_BG, RATING_ICON } from './forecastConstants.jsx';

export default function DaySummaryCard({ day, label, active, onClick, aiVerdict }) {
    const displayRating = (aiVerdict && !aiVerdict._fallback) ? aiVerdict.rating : day.dayRating;
    const aiPowered = aiVerdict && !aiVerdict._fallback;
    const color = RATING_COLOR[displayRating] || RATING_COLOR.NO_GO;

    return (
        <button onClick={onClick} style={{
            flex: 1, padding: '13px', borderRadius: 14, cursor: 'pointer', textAlign: 'left',
            background: active
                ? `linear-gradient(135deg, ${RATING_BG[displayRating] || 'var(--color-glass-subtle-bg)'}, var(--color-glass-bg))`
                : 'var(--color-glass-subtle-bg)',
            border: `1px solid ${active ? color + '55' : 'var(--color-border-subtle)'}`,
            transition: 'all 0.22s ease',
            boxShadow: active ? `0 0 20px ${color}22` : 'none',
        }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <span style={{ fontSize: '0.73rem', fontWeight: 700, color: active ? 'var(--color-text-heading)' : 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    {label}
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    {aiPowered ? (
                        <span title="AI-powered verdict" style={{ display: 'inline-flex', alignItems: 'center', gap: 3, background: 'var(--color-sky-dim)', border: '1px solid rgba(0,200,255,0.25)', borderRadius: 100, padding: '1px 6px', fontSize: '0.58rem', fontWeight: 700, color: 'var(--color-sky)' }}>
                            <Sparkles size={8} /> AI
                        </span>
                    ) : (
                        <span title="Instant deterministic weather rule rating" style={{ display: 'inline-flex', alignItems: 'center', background: 'var(--color-surface-3)', border: '1px solid var(--color-border-subtle)', borderRadius: 100, padding: '1px 6px', fontSize: '0.56rem', fontWeight: 700, color: 'var(--color-text-dim)', letterSpacing: '0.04em' }}>
                            RULE
                        </span>
                    )}
                    {RATING_ICON[displayRating]}
                </div>
            </div>
            <div style={{ fontSize: '1.05rem', fontWeight: 800, color, fontFamily: 'var(--font-heading)', marginBottom: 3 }}>
                {displayRating === 'GO' ? '✓ GO' : displayRating === 'MARGINAL' ? '~ MARGINAL' : '✗ NO-GO'}
            </div>
            {aiPowered && aiVerdict.siteModeLabel && (
                <div style={{ fontSize: '0.68rem', color: 'var(--color-text-muted)', fontStyle: 'italic' }}>
                    {aiVerdict.siteModeLabel}
                </div>
            )}
            <div style={{ fontSize: '0.67rem', color: 'var(--color-text-dim)', marginTop: 5 }}>
                avg {day.avgWindMph} mph · {day.flyableDaylightHours}/{day.totalDaylightHours} hrs
            </div>
        </button>
    );
}
