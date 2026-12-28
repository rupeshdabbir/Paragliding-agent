import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';

const CARDINAL_TO_DEG = {
    N: 0,
    NNE: 22.5,
    NE: 45,
    ENE: 67.5,
    E: 90,
    ESE: 112.5,
    SE: 135,
    SSE: 157.5,
    S: 180,
    SSW: 202.5,
    SW: 225,
    WSW: 247.5,
    W: 270,
    WNW: 292.5,
    NW: 315,
    NNW: 337.5,
};

const DIR_KEYS_8 = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

function polarToXY(cx, cy, r, deg) {
    const rad = ((deg - 90) * Math.PI) / 180;
    return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
}

function buildSectorPath(cx, cy, r, startDeg, endDeg) {
    const [x1, y1] = polarToXY(cx, cy, r, startDeg);
    const [x2, y2] = polarToXY(cx, cy, r, endDeg);
    return `M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
}

function degToCardinal(deg) {
    if (deg == null || !Number.isFinite(Number(deg))) return '—';
    const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
    return dirs[Math.round((((Number(deg) % 360) + 360) % 360) / 22.5) % 16];
}

function extractSectors(windDirections) {
    if (!windDirections || typeof windDirections !== 'object') return [];
    const entries = Object.entries(windDirections);
    const has16 = entries.some(([k]) => !(k.toUpperCase() in { N: 1, NE: 1, E: 1, SE: 1, S: 1, SW: 1, W: 1, NW: 1 }) && k.toUpperCase() in CARDINAL_TO_DEG);
    const halfStep = has16 ? 11.25 : 22.5;

    const sectors = [];
    for (const [rawKey, rawVal] of entries) {
        const key = String(rawKey).toUpperCase().trim();
        const score = parseInt(rawVal, 10);
        if (!Number.isFinite(score) || score < 1) continue;
        const center = CARDINAL_TO_DEG[key];
        if (center == null) continue;
        sectors.push({
            key,
            score,
            start: center - halfStep,
            end: center + halfStep,
        });
    }
    return sectors;
}

/**
 * Crisp 360° SVG Launch Aspect & Wind Tactical Compass
 * - Green ideal sectors (score 2), amber marginal sectors (score 1)
 * - Spring-physics animated wind vector needle rotating smoothly along shortest angular path
 * - Shear risk badge + wind speed/gust readout in mph
 */
function TacticalCompass({
    windDirections = {},
    windDirectionsKnown = true,
    windDirDeg = null,
    windDirCardinal = null,
    windSpeedMph = null,
    windGustMph = null,
    windShear = null,
    className = '',
}) {
    const sectors = useMemo(() => extractSectors(windDirections), [windDirections]);
    const hasKnownDirs = windDirectionsKnown !== false && sectors.length > 0;

    const staticDialElements = useMemo(() => (
        <>
            {/* Subtle base disc */}
            <circle
                cx="90"
                cy="90"
                r="76"
                fill="var(--bg-surface)"
                stroke="var(--border-strong)"
                strokeWidth="2.5"
            />
            <circle
                cx="90"
                cy="90"
                r="48"
                fill="none"
                stroke="var(--border-hairline)"
                strokeWidth="1"
                strokeDasharray="3 3"
            />

            {/* Ideal (score 2) & Marginal (score 1) Launch Aspect Sectors */}
            {hasKnownDirs && (
                <g>
                    {sectors.map((s) => (
                        <path
                            key={s.key}
                            d={buildSectorPath(90, 90, 74, s.start, s.end)}
                            fill={s.score >= 2 ? 'var(--go)' : 'var(--marg)'}
                            opacity={s.score >= 2 ? 0.30 : 0.18}
                        />
                    ))}
                </g>
            )}

            {/* Cardinal N/E/S/W ticks */}
            {DIR_KEYS_8.map((dir) => {
                const deg = CARDINAL_TO_DEG[dir];
                const isMajor = dir.length === 1;
                const [x1, y1] = polarToXY(90, 90, isMajor ? 66 : 70, deg);
                const [x2, y2] = polarToXY(90, 90, 75, deg);
                return (
                    <line
                        key={dir}
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke={isMajor ? 'var(--text-muted)' : 'var(--border-hairline)'}
                        strokeWidth={isMajor ? 2 : 1.2}
                        strokeLinecap="round"
                    />
                );
            })}
            <text x="90" y="25" textAnchor="middle" fill="var(--text-muted)" fontSize="13" fontWeight="700">N</text>
            <text x="158" y="95" textAnchor="middle" fill="var(--text-muted)" fontSize="12" fontWeight="600">E</text>
            <text x="90" y="164" textAnchor="middle" fill="var(--text-muted)" fontSize="12" fontWeight="600">S</text>
            <text x="22" y="95" textAnchor="middle" fill="var(--text-muted)" fontSize="12" fontWeight="600">W</text>
        </>
    ), [hasKnownDirs, sectors]);

    // Maintain a continuous cumulative rotation angle so crossing 355° -> 5° glides 10° instead of spinning 350°
    const targetNorm = windDirDeg != null && Number.isFinite(Number(windDirDeg))
        ? ((Number(windDirDeg) % 360) + 360) % 360
        : 0;
    const prevAngleRef = useRef(targetNorm);
    const [displayAngle, setDisplayAngle] = useState(targetNorm);

    useEffect(() => {
        if (windDirDeg == null || !Number.isFinite(Number(windDirDeg))) return;
        const prev = prevAngleRef.current;
        const prevMod = ((prev % 360) + 360) % 360;
        let delta = targetNorm - prevMod;
        if (delta > 180) delta -= 360;
        if (delta < -180) delta += 360;
        const next = prev + delta;
        prevAngleRef.current = next;
        setDisplayAngle(next);
    }, [targetNorm, windDirDeg]);

    const cardinal = windDirCardinal || degToCardinal(windDirDeg);
    const roundedDeg = windDirDeg != null && Number.isFinite(Number(windDirDeg))
        ? `${Math.round(targetNorm)}°`
        : '—';

    const steadyText = windSpeedMph != null ? Math.round(Number(windSpeedMph)) : '—';
    const gustText = windGustMph != null ? Math.round(Number(windGustMph)) : null;
    const windSummary = gustText != null && gustText > Number(windSpeedMph || 0)
        ? `${steadyText} G ${gustText} mph`
        : `${steadyText} mph`;

    const shearLevel = windShear?.level || 'LOW';
    const shearPill = shearLevel === 'SEVERE'
        ? { label: 'Severe Shear', cls: 'badge-nogo' }
        : shearLevel === 'MODERATE'
            ? { label: 'Mod Shear', cls: 'badge-marg' }
            : { label: 'Low Shear', cls: 'badge-go' };

    return (
        <div
            className={`sp-elevated rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3 ${className}`}
        >
            <div className="flex items-center gap-3 min-w-0">
                <svg
                    viewBox="0 0 180 180"
                    className="w-16 h-16 shrink-0"
                    role="img"
                    aria-label={`Wind compass showing ${cardinal} ${roundedDeg} at ${windSummary}`}
                >
                    {staticDialElements}

                    {/* Spring-physics Wind Vector Needle (points from wind direction toward center/downwind) */}
                    {windDirDeg != null && (
                        <motion.g
                            animate={{ rotate: displayAngle }}
                            transition={{
                                type: 'spring',
                                stiffness: 220,
                                damping: 20,
                                mass: 0.75,
                            }}
                            style={{ originX: '90px', originY: '90px' }}
                        >
                            <line
                                x1="90"
                                y1="22"
                                x2="90"
                                y2="82"
                                stroke="var(--accent)"
                                strokeWidth="6"
                                strokeLinecap="round"
                            />
                            <polygon points="90,114 78,78 102,78" fill="var(--accent)" />
                            <circle
                                cx="90"
                                cy="90"
                                r="8"
                                fill="var(--bg-surface)"
                                stroke="var(--accent)"
                                strokeWidth="4"
                            />
                        </motion.g>
                    )}
                </svg>

                <div className="min-w-0">
                    <div
                        className="text-[11px] font-semibold uppercase tracking-wider"
                        style={{ color: 'var(--text-muted)' }}
                    >
                        Wind Axis
                    </div>
                    <div
                        className="text-base font-semibold font-mono-tab truncate"
                        style={{ color: 'var(--text-primary)' }}
                    >
                        {cardinal} {roundedDeg}
                    </div>
                    <div
                        className="text-xs font-mono-tab"
                        style={{ color: 'var(--text-secondary)' }}
                    >
                        {windSummary}
                    </div>
                    {!hasKnownDirs && (
                        <div className="text-[10.5px] mt-0.5" style={{ color: 'var(--marg)' }}>
                            Aspect unverified
                        </div>
                    )}
                </div>
            </div>

            <div className="flex flex-col items-end gap-1 shrink-0">
                <span className={`${shearPill.cls} text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap`}>
                    {shearPill.label}
                </span>
                {windShear?.speedDeltaMph > 0 && (
                    <span className="text-[11px] font-mono-tab" style={{ color: 'var(--text-muted)' }}>
                        +{Math.round(windShear.speedDeltaMph)} mph aloft
                    </span>
                )}
            </div>
        </div>
    );
}

export default memo(TacticalCompass);
