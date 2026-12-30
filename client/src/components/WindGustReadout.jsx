import { Wind } from 'lucide-react';

/**
 * Custom aviation turbulence / gust-surge spike icon paired with Lucide `Wind`
 * so steady flow and gust surge are immediately distinguishable at a glance.
 */
export function GustSurgeIcon({ size = 14, className = '', style }) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={className}
            style={style}
            aria-hidden="true"
        >
            <path d="M2 12h4l2.5-6 3 12 2.5-6H22" />
            <path d="M19 9l3 3-3 3" />
        </svg>
    );
}

/**
 * Compute semantic gust-spread severity tone using SkyPilot's canonical 3-layer CSS tokens.
 * @param {number|null|undefined} windMph
 * @param {number|null|undefined} gustMph
 * @returns {{ spread: number, tone: 'go' | 'marg' | 'nogo', colorVar: string, softVar: string, borderVar: string }}
 */
export function getGustSpreadTone(windMph, gustMph) {
    const w = Number.isFinite(Number(windMph)) ? Math.round(Number(windMph)) : 0;
    const g = Number.isFinite(Number(gustMph)) ? Math.round(Number(gustMph)) : w;
    const spread = Math.max(0, g - w);

    if (spread >= 10 || g >= 25) {
        return {
            spread,
            tone: 'nogo',
            colorVar: 'var(--nogo)',
            softVar: 'var(--nogo-soft)',
            borderVar: 'var(--nogo-border)',
        };
    }
    if (spread >= 6 || g >= 19) {
        return {
            spread,
            tone: 'marg',
            colorVar: 'var(--marg)',
            softVar: 'var(--marg-soft)',
            borderVar: 'var(--marg-border)',
        };
    }
    return {
        spread,
        tone: 'go',
        colorVar: 'var(--go)',
        softVar: 'var(--go-soft)',
        borderVar: 'var(--go-border)',
    };
}

function formatCompassText(windDir, windDeg) {
    const parts = [];
    if (windDir && typeof windDir === 'string') {
        parts.push(windDir.trim());
    }
    if (windDeg != null && Number.isFinite(Number(windDeg))) {
        const deg = Math.round(((Number(windDeg) % 360) + 360) % 360);
        parts.push(`${deg}°`);
    }
    return parts.join(' ');
}

/**
 * Unified SkyPilot v12.2 Wind + Gust Surge aviation instrument readout.
 * - `variant="tiles"`: 2-column side-by-side instrument tiles (Map Quick-Look Flight Card)
 * - `variant="dashboard"`: Hairline-divided Wind Now / Gust Now + optional Today Daylight Peak footer (Dashboard Hero)
 * - `variant="inline"`: Compact single-row mono telemetry readout (3-Pillar Reality / tight strips)
 */
export default function WindGustReadout({
    windMph,
    gustMph,
    windDir = '',
    windDeg = null,
    variant = 'tiles',
    timeLabel = 'now',
    dayAvgMph = null,
    dayPeakGustMph = null,
    className = '',
}) {
    const windVal = windMph != null && Number.isFinite(Number(windMph)) ? Math.round(Number(windMph)) : null;
    const gustVal = gustMph != null && Number.isFinite(Number(gustMph)) ? Math.round(Number(gustMph)) : null;
    const hasSpread = windVal != null && gustVal != null;
    const spreadInfo = getGustSpreadTone(windVal ?? 0, gustVal ?? windVal ?? 0);
    const compassText = formatCompassText(windDir, windDeg);

    if (variant === 'inline') {
        return (
            <span
                className={`inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-mono-tab ${className}`}
                style={{ color: 'var(--text-primary)' }}
            >
                <span className="inline-flex items-center gap-1 whitespace-nowrap">
                    <Wind size={12} className="shrink-0" style={{ color: 'var(--accent)' }} aria-hidden="true" />
                    <span className="font-semibold">{windVal != null ? `${windVal} mph` : '—'}</span>
                    {windDir && (
                        <span style={{ color: 'var(--text-secondary)' }}>{windDir}</span>
                    )}
                </span>
                <span style={{ color: 'var(--border-strong)' }} aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 whitespace-nowrap">
                    <GustSurgeIcon size={12} className="shrink-0" style={{ color: spreadInfo.colorVar }} />
                    <span className="font-semibold">{gustVal != null ? `${gustVal} mph` : '—'}</span>
                    {hasSpread && (
                        <span className="font-semibold" style={{ color: spreadInfo.colorVar }}>
                            (+{spreadInfo.spread})
                        </span>
                    )}
                </span>
            </span>
        );
    }

    if (variant === 'dashboard') {
        const hasPeakFooter = dayPeakGustMph != null && Number.isFinite(Number(dayPeakGustMph));
        const hasDayAvg = dayAvgMph != null && Number.isFinite(Number(dayAvgMph));

        return (
            <div className={`space-y-2.5 min-w-0 ${className}`}>
                <div className="grid grid-cols-2 gap-3 items-start">
                    {/* Left: Wind Now */}
                    <div className="min-w-0 space-y-1">
                        <div
                            className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider whitespace-nowrap"
                            style={{ color: 'var(--text-muted)' }}
                        >
                            <Wind size={13} className="shrink-0" style={{ color: 'var(--accent)' }} aria-hidden="true" />
                            <span>Wind Now</span>
                        </div>
                        <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 font-mono-tab">
                            <span
                                className="text-lg sm:text-xl font-bold leading-none whitespace-nowrap"
                                style={{ color: 'var(--text-primary)' }}
                            >
                                {windVal != null ? `${windVal} mph` : '—'}
                            </span>
                            {compassText && (
                                <span
                                    className="text-xs font-semibold leading-none whitespace-nowrap"
                                    style={{ color: 'var(--accent)' }}
                                >
                                    {compassText}
                                </span>
                            )}
                        </div>
                    </div>

                    {/* Right: Gust Now */}
                    <div
                        className="min-w-0 space-y-1 border-l pl-3"
                        style={{ borderColor: 'var(--border-hairline)' }}
                    >
                        <div
                            className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider whitespace-nowrap"
                            style={{ color: 'var(--text-muted)' }}
                        >
                            <GustSurgeIcon size={13} className="shrink-0" style={{ color: spreadInfo.colorVar }} />
                            <span>Gust Now</span>
                        </div>
                        <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 font-mono-tab">
                            <span
                                className="text-lg sm:text-xl font-bold leading-none whitespace-nowrap"
                                style={{ color: 'var(--text-primary)' }}
                            >
                                {gustVal != null ? `${gustVal} mph` : '—'}
                            </span>
                            {hasSpread && (
                                <span
                                    className="text-xs font-semibold leading-none whitespace-nowrap"
                                    style={{ color: spreadInfo.colorVar }}
                                >
                                    +{spreadInfo.spread}
                                </span>
                            )}
                        </div>
                    </div>
                </div>

                {hasPeakFooter && (
                    <div
                        className="pt-2 border-t flex items-center justify-between gap-2 text-[11px] font-mono-tab"
                        style={{ borderColor: 'var(--border-hairline)' }}
                    >
                        <span className="truncate" style={{ color: 'var(--text-muted)' }}>
                            Today Daylight Peak
                        </span>
                        <span
                            className="font-semibold whitespace-nowrap shrink-0"
                            style={{ color: 'var(--text-secondary)' }}
                        >
                            {hasDayAvg ? `${Math.round(Number(dayAvgMph))} avg · ` : ''}G {Math.round(Number(dayPeakGustMph))} mph
                        </span>
                    </div>
                )}
            </div>
        );
    }

    // Default: `variant="tiles"` (Map Quick-Look Flight Card)
    return (
        <div className={`grid grid-cols-2 gap-2.5 min-w-0 ${className}`}>
            {/* Left — Steady Wind Tile */}
            <div className="sp-elevated rounded-xl px-2.5 py-2.5 flex flex-col justify-between gap-1.5 min-w-0">
                <div className="min-h-[20px] flex items-center justify-between gap-1">
                    <span
                        className="inline-flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wider shrink-0"
                        style={{ color: 'var(--text-muted)' }}
                    >
                        <Wind size={13} className="shrink-0" style={{ color: 'var(--accent)' }} aria-hidden="true" />
                        <span>WIND</span>
                    </span>
                    {compassText && (
                        <span
                            className="px-1.5 py-0.5 rounded text-[10px] font-mono-tab font-semibold leading-none whitespace-nowrap shrink-0"
                            style={{
                                background: 'var(--accent-soft)',
                                border: '1px solid var(--accent-border)',
                                color: 'var(--accent)',
                            }}
                        >
                            {compassText}
                        </span>
                    )}
                </div>

                <div className="flex items-baseline gap-1.5 min-w-0">
                    <span
                        className="text-2xl font-bold font-mono-tab leading-none shrink-0"
                        style={{ color: 'var(--text-primary)' }}
                    >
                        {windVal != null ? windVal : '—'}
                    </span>
                    <span
                        className="text-[11px] font-mono-tab leading-none whitespace-nowrap truncate"
                        style={{ color: 'var(--text-muted)' }}
                    >
                        mph steady
                    </span>
                </div>
            </div>

            {/* Right — Gust Surge Tile */}
            <div className="sp-elevated rounded-xl px-2.5 py-2.5 flex flex-col justify-between gap-1.5 min-w-0">
                <div className="min-h-[20px] flex items-center justify-between gap-1">
                    <span
                        className="inline-flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wider shrink-0"
                        style={{ color: 'var(--text-muted)' }}
                    >
                        <GustSurgeIcon size={13} className="shrink-0" style={{ color: spreadInfo.colorVar }} />
                        <span>GUSTS</span>
                    </span>
                    {hasSpread && (
                        <span
                            title={`+${spreadInfo.spread} mph gust spread`}
                            className="px-1.5 py-0.5 rounded text-[10px] font-mono-tab font-semibold leading-none whitespace-nowrap shrink-0"
                            style={{
                                background: spreadInfo.softVar,
                                border: `1px solid ${spreadInfo.borderVar}`,
                                color: spreadInfo.colorVar,
                            }}
                        >
                            +{spreadInfo.spread} mph
                        </span>
                    )}
                </div>

                <div className="flex items-baseline gap-1.5 min-w-0">
                    <span
                        className="text-2xl font-bold font-mono-tab leading-none shrink-0"
                        style={{
                            color: gustVal != null && spreadInfo.tone !== 'go'
                                ? spreadInfo.colorVar
                                : 'var(--text-primary)',
                        }}
                    >
                        {gustVal != null ? gustVal : '—'}
                    </span>
                    <span
                        className="text-[11px] font-mono-tab leading-none whitespace-nowrap truncate"
                        style={{ color: 'var(--text-muted)' }}
                    >
                        mph {timeLabel}
                    </span>
                </div>
            </div>
        </div>
    );
}
