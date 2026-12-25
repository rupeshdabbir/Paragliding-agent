import { useState } from 'react';
import { Info } from 'lucide-react';

export function AslTooltip({ altitude, leftOffset = 180 }) {
    const [visible, setVisible] = useState(false);
    return (
        <>
            <div
                onMouseEnter={() => setVisible(true)}
                onMouseLeave={() => setVisible(false)}
                onClick={() => setVisible((v) => !v)}
                style={{ cursor: 'help', display: 'flex', alignItems: 'center', color: 'var(--color-text-dim)', marginTop: -2 }}
            >
                <Info size={12} />
            </div>
            {visible && (
                <div style={{
                    position: 'absolute', left: leftOffset, top: -10, width: 220,
                    background: 'var(--color-surface-overlay)', border: '1px solid var(--color-border-base)',
                    borderRadius: 10, padding: '10px 12px', fontSize: '0.7rem', color: 'var(--color-text-primary)',
                    boxShadow: 'var(--color-elevation-md)', zIndex: 100, lineHeight: 1.4,
                    backdropFilter: 'blur(12px)', pointerEvents: 'none',
                }}>
                    <strong style={{ color: 'var(--color-sky)' }}>Above Sea Level</strong><br />
                    Wind altitudes are calculated by adding the site&apos;s launch altitude ({altitude}ft) to the AGL forecast models.
                </div>
            )}
        </>
    );
}

export function ExpandableDescription({ text, maxLength = 150 }) {
    const [isExpanded, setIsExpanded] = useState(false);
    if (!text) return null;

    if (text.length <= maxLength) {
        return (
            <div style={{ fontSize: '0.74rem', color: 'var(--color-text-secondary)', marginBottom: 8, lineHeight: 1.45, maxWidth: '96%', wordBreak: 'break-word' }}>
                <strong style={{ color: 'var(--color-text-secondary)' }}>Takeoff:</strong> {text}
            </div>
        );
    }

    const displayText = isExpanded ? text : text.slice(0, maxLength) + '...';
    return (
        <div style={{ fontSize: '0.74rem', color: 'var(--color-text-secondary)', marginBottom: 8, lineHeight: 1.45, maxWidth: '96%', wordBreak: 'break-word' }}>
            <strong style={{ color: 'var(--color-text-secondary)' }}>Takeoff:</strong> {displayText}
            <button
                onClick={(e) => { e.stopPropagation(); setIsExpanded(!isExpanded); }}
                style={{
                    background: 'none', border: 'none', padding: 0, marginTop: 4,
                    color: 'var(--color-sky)', fontSize: '0.74rem', fontWeight: 600,
                    cursor: 'pointer', display: 'block',
                }}
            >
                {isExpanded ? 'Show less' : 'Show more'}
            </button>
        </div>
    );
}

export default function WindAltBar({ hours, baseAlt = 0 }) {
    const daylight = (hours || []).filter((h) => h.hour >= 9 && h.hour <= 18);
    if (daylight.length === 0) return null;
    const avg = (arr) => arr.reduce((a, b) => a + (b || 0), 0) / Math.max(arr.length, 1);

    const alts = [
        { label: `${baseAlt + 33}ft`, values: daylight.map((h) => h.windSpeed10m) },
        { label: `${baseAlt + 262}ft`, values: daylight.map((h) => h.windSpeed80m) },
        { label: `${baseAlt + 394}ft`, values: daylight.map((h) => h.windSpeed120m) },
        { label: `${baseAlt + 591}ft`, values: daylight.map((h) => h.windSpeed180m) },
    ].filter((a) => a.values.some((v) => v != null));

    const maxSpeed = Math.max(...alts.flatMap((a) => a.values.filter(Boolean)), 1);

    return (
        <div style={{ display: 'flex', gap: 8 }}>
            {alts.map(({ label, values }, idx) => {
                const avgSpeed = avg(values.filter(Boolean));
                const pct = (avgSpeed / maxSpeed) * 100;
                const cssColorVar = avgSpeed > 22 ? 'var(--color-no-go)' : avgSpeed > 12 ? 'var(--color-marginal)' : 'var(--color-go)';
                const cssHalfVar = avgSpeed > 22 ? 'var(--color-no-go-half)' : avgSpeed > 12 ? 'var(--color-marginal-half)' : 'var(--color-go-half)';

                return (
                    <div key={label} style={{ flex: 1, textAlign: 'center' }}>
                        <div style={{ position: 'relative', height: 64, background: 'var(--color-surface-3)', borderRadius: 8, overflow: 'hidden', marginBottom: 6 }}>
                            <div style={{
                                position: 'absolute', bottom: 0, left: 0, width: '100%', height: `${pct}%`,
                                background: `linear-gradient(to top, ${cssColorVar}, ${cssHalfVar})`,
                                transition: `height 0.8s ease ${idx * 0.08}s`,
                            }} />
                        </div>
                        <div style={{ fontSize: '0.8rem', fontWeight: 700, color: cssColorVar }}>{Math.round(avgSpeed)}</div>
                        <div style={{ fontSize: '0.62rem', color: 'var(--color-text-faint)', marginTop: 1 }}>mph · {label}</div>
                    </div>
                );
            })}
        </div>
    );
}
