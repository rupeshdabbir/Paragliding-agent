import { memo, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { ChevronLeft, ChevronRight, Layers, CheckCircle2, AlertTriangle, Compass } from 'lucide-react';
import SiteGuideCard from '../forecast/SiteGuideCard.jsx';
import { formatSupportedWindDirections } from '../../../../shared/pilotProfile.js';

const WG_COLUMN_COUNT = 12;

function formatShortHourLabel(isoTime) {
    if (!isoTime || typeof isoTime !== 'string') return '';
    try {
        const datePart = isoTime.slice(0, 10);
        const hr = parseInt(isoTime.slice(11, 13), 10);
        const d = new Date(`${datePart}T12:00:00`);
        const wk = d.toLocaleDateString('en-US', { weekday: 'short' });
        const hrStr = hr === 0 ? '12 AM' : hr === 12 ? '12 PM' : hr > 12 ? `${hr - 12} PM` : `${hr} AM`;
        return `${wk} ${hrStr}`;
    } catch {
        return isoTime.slice(11, 16);
    }
}

function isNightIso(isoTime) {
    if (!isoTime || typeof isoTime !== 'string') return false;
    const hr = parseInt(isoTime.slice(11, 13), 10);
    return Number.isFinite(hr) && (hr < 6 || hr >= 20);
}

function getWindgramCellBg(mode, level, blhAslFt, isNight = false) {
    const spd = Number(level?.windSpeedMph ?? 0);
    if (mode === 'wind') {
        if (spd < 10) return 'var(--th-neutral)';
        if (spd < 16) return 'var(--go-soft)';
        if (spd < 24) return 'var(--th-weak)';
        if (spd < 32) return 'var(--th-mod)';
        return 'var(--th-strong)';
    }

    // No solar convective thermals at night or well above the boundary layer mixing top
    if (isNight) return 'var(--th-stable)';
    if (blhAslFt != null && level?.altitudeFt != null && level.altitudeFt > blhAslFt + 500) {
        return 'var(--th-stable)';
    }

    // Backend `thermalPotential` is a 0–100 lapse-rate instability index from Open-Meteo pressure levels
    const tp = level?.thermalPotential;
    if (tp != null && Number.isFinite(Number(tp))) {
        const val = Number(tp);
        if (val >= 82) return 'var(--th-strong)';
        if (val >= 65) return 'var(--th-mod)';
        if (val >= 45) return 'var(--th-weak)';
        if (val >= 22) return 'var(--th-neutral)';
        return 'var(--th-stable)';
    }

    if (blhAslFt != null && level?.altitudeFt != null && level.altitudeFt <= blhAslFt) {
        return 'var(--th-weak)';
    }
    return 'var(--th-stable)';
}

function ratingBadgeClass(rating) {
    if (rating === 'GO') return 'badge-go';
    if (rating === 'MARGINAL') return 'badge-marg';
    return 'badge-nogo';
}

/**
 * Live Emagram / Atmospheric Sounding SVG
 * Plots ambient Temp, Dewpoint, Rising Parcel (Dry Adiabat), shaded Thermal Zone,
 * dashed LCL Cloud Base, Takeoff Altitude tick, and right-hand Wind Vector Column (mph).
 */
const EmagramSvg = memo(function EmagramSvg({ vpHour, launchElevFt = 0, isNight = false }) {
    const validLevels = useMemo(() => {
        if (!vpHour?.levels?.length) return [];
        return [...vpHour.levels]
            .filter((l) => l.altitudeFt != null && l.tempF != null)
            .sort((a, b) => a.altitudeFt - b.altitudeFt);
    }, [vpHour]);

    if (validLevels.length < 2) {
        return (
            <div className="py-12 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                Sounding data unavailable for this hour.
            </div>
        );
    }

    const W = 380;
    const H = 286;
    const padL = 44;
    const padR = 72;
    const padT = 16;
    const padB = 28;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const minLevelAlt = Math.min(launchElevFt || 0, validLevels[0].altitudeFt);
    const maxLevelAlt = Math.max(10000, validLevels[validLevels.length - 1].altitudeFt + 400);
    const altRange = Math.max(2000, maxLevelAlt - minLevelAlt);

    const yAlt = (ft) => padT + plotH - ((Math.max(minLevelAlt, Math.min(ft, maxLevelAlt)) - minLevelAlt) / altRange) * plotH;

    // Gather all temperatures to auto-fit X axis cleanly for any season/climate
    const sfcTempF = vpHour.surfaceTempF ?? validLevels[0].tempF;
    const sfcAltFt = Math.max(launchElevFt || 0, validLevels[0].altitudeFt);

    // Rising parcel: dry adiabat ~5.4 °F per 1,000 ft with daytime convective surface trigger only
    const maxThermalPotential = Math.max(0, ...validLevels.map((l) => Number(l.thermalPotential ?? 0)));
    const triggerBoost = isNight ? 0 : (maxThermalPotential >= 65 ? 2.4 : maxThermalPotential >= 45 ? 1.2 : 0);

    const parcelTemps = validLevels.map((l) => {
        const deltaKft = Math.max(0, (l.altitudeFt - sfcAltFt) / 1000);
        return sfcTempF + triggerBoost - deltaKft * 5.4;
    });

    const allTemps = [
        ...validLevels.map((l) => l.tempF),
        ...validLevels.map((l) => l.dewpointF).filter((v) => v != null),
        ...parcelTemps,
    ];
    const rawMinT = Math.min(...allTemps);
    const rawMaxT = Math.max(...allTemps);
    const minT = Math.floor((rawMinT - 6) / 10) * 10;
    const maxT = Math.ceil((rawMaxT + 6) / 10) * 10;
    const tempSpan = Math.max(20, maxT - minT);

    const xTemp = (f) => padL + ((f - minT) / tempSpan) * plotW;

    const tempPts = validLevels.map((l) => [xTemp(l.tempF), yAlt(l.altitudeFt)]);
    const dewPts = validLevels
        .filter((l) => l.dewpointF != null)
        .map((l) => [xTemp(l.dewpointF), yAlt(l.altitudeFt)]);
    const parcelPts = validLevels.map((l, idx) => [xTemp(parcelTemps[idx]), yAlt(l.altitudeFt)]);

    const toPath = (pts) =>
        pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');

    // Shaded Thermal Zone polygon during daytime convective hours where parcel stays warmer than ambient air
    const blhAslFt = vpHour.boundaryLayerHeightFt != null ? (launchElevFt || 0) + vpHour.boundaryLayerHeightFt : null;
    const warmIndices = [];
    if (!isNight && triggerBoost > 0) {
        validLevels.forEach((l, i) => {
            const withinBlh = blhAslFt == null || l.altitudeFt <= blhAslFt + 800;
            if (withinBlh && parcelTemps[i] >= l.tempF - 0.3) {
                warmIndices.push(i);
            }
        });
    }
    const thermalPolyPoints = warmIndices.length >= 2
        ? [
            ...warmIndices.map((i) => parcelPts[i]),
            ...[...warmIndices].reverse().map((i) => tempPts[i]),
        ]
            .map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`)
            .join(' ')
        : '';

    // Altitude grid lines (every 2,000 ft)
    const altTicks = [];
    const firstTick = Math.ceil((minLevelAlt + 500) / 2000) * 2000;
    for (let ft = firstTick; ft <= maxLevelAlt; ft += 2000) altTicks.push(ft);

    // Temp grid lines (3-4 clean ticks)
    const tStep = tempSpan > 60 ? 20 : 15;
    const tTicks = [];
    for (let t = Math.ceil(minT / tStep) * tStep; t <= maxT; t += tStep) tTicks.push(t);

    const lclAsl = vpHour.lclAslFt ?? (vpHour.lclAglFt != null ? (launchElevFt || 0) + vpHour.lclAglFt : null);
    const showLcl = lclAsl != null && lclAsl >= minLevelAlt && lclAsl <= maxLevelAlt;

    // Pick evenly spaced levels for right-hand wind vector column
    const windDisplayLevels = validLevels.length <= 5
        ? validLevels
        : validLevels.filter((_, idx) => idx === 0 || idx === validLevels.length - 1 || idx % 2 === 0);

    return (
        <svg
            viewBox={`0 0 ${W} ${H}`}
            className="w-full h-auto block select-none"
            role="img"
            aria-label="Atmospheric Emagram Sounding"
        >
            {/* Altitude horizontal grid */}
            {altTicks.map((ft) => {
                const y = yAlt(ft);
                return (
                    <g key={ft}>
                        <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="var(--border-hairline)" />
                        <text
                            x={padL - 6}
                            y={y + 4}
                            textAnchor="end"
                            fill="var(--text-muted)"
                            fontSize="11"
                            className="font-mono-tab"
                        >
                            {Math.round(ft / 1000)}k
                        </text>
                    </g>
                );
            })}

            {/* Temperature vertical grid */}
            {tTicks.map((t) => {
                const x = xTemp(t);
                return (
                    <g key={t}>
                        <line
                            x1={x}
                            y1={padT}
                            x2={x}
                            y2={H - padB}
                            stroke="var(--border-hairline)"
                            strokeDasharray="2 3"
                        />
                        <text
                            x={x}
                            y={H - 8}
                            textAnchor="middle"
                            fill="var(--text-muted)"
                            fontSize="11"
                            className="font-mono-tab"
                        >
                            {t}°F
                        </text>
                    </g>
                );
            })}

            {/* Shaded Thermal Zone */}
            {thermalPolyPoints && (
                <polygon points={thermalPolyPoints} fill="var(--marg)" opacity="0.22" />
            )}

            {/* Takeoff Elevation Line */}
            {launchElevFt > 0 && launchElevFt >= minLevelAlt && launchElevFt <= maxLevelAlt && (() => {
                const plotBottom = H - padB;
                const yTo = yAlt(launchElevFt);
                const labelY = Math.min(yTo - 6, plotBottom - 10);
                return (
                    <g>
                        <line
                            x1={padL}
                            y1={yTo}
                            x2={W - padR}
                            y2={yTo}
                            stroke="var(--go)"
                            strokeWidth="1.2"
                            opacity="0.7"
                        />
                        <text
                            x={padL + 4}
                            y={labelY}
                            fill="var(--go)"
                            fontSize="10.5"
                            className="font-mono-tab"
                        >
                            ▸ TO {Math.round(launchElevFt).toLocaleString()} ft
                        </text>
                    </g>
                );
            })()}

            {/* LCL Cloud Base Line */}
            {showLcl && (
                <g>
                    <line
                        x1={padL}
                        y1={yAlt(lclAsl)}
                        x2={W - padR}
                        y2={yAlt(lclAsl)}
                        stroke="var(--accent)"
                        strokeWidth="1.5"
                        strokeDasharray="4 3"
                    />
                    <text
                        x={padL + 4}
                        y={Math.max(padT + 10, yAlt(lclAsl) - 5)}
                        fill="var(--accent)"
                        fontSize="11"
                        className="font-mono-tab"
                    >
                        LCL {Math.round(lclAsl).toLocaleString()} ft
                    </text>
                </g>
            )}

            {/* Dewpoint Curve */}
            {dewPts.length >= 2 && (
                <path
                    d={toPath(dewPts)}
                    fill="none"
                    stroke="#3b82f6"
                    strokeWidth="2"
                    strokeLinecap="round"
                    className="emagram-path"
                />
            )}

            {/* Rising Parcel (Dry Adiabat) */}
            <path
                d={toPath(parcelPts)}
                fill="none"
                stroke="#a855f7"
                strokeWidth="2"
                strokeDasharray="5 3"
                strokeLinecap="round"
                className="emagram-path"
            />

            {/* Ambient Temperature Curve */}
            <path
                d={toPath(tempPts)}
                fill="none"
                stroke="var(--text-primary)"
                strokeWidth="2.5"
                strokeLinecap="round"
                className="emagram-path"
            />

            {/* Right-Hand Wind Vector Column (mph) */}
            <text x={W - 34} y="12" textAnchor="middle" fill="var(--text-muted)" fontSize="11" fontWeight="600">
                mph
            </text>
            {windDisplayLevels.map((lvl) => {
                const y = yAlt(lvl.altitudeFt);
                const spd = lvl.windSpeedMph != null ? Math.round(lvl.windSpeedMph) : '—';
                const dir = Number(lvl.windDirDeg ?? 0);
                return (
                    <g key={lvl.pressureHpa}>
                        <g transform={`translate(${W - 50}, ${y}) rotate(${dir})`}>
                            <path
                                d="M0 -5 L0 5 M-3 2 L0 5 L3 2"
                                stroke="var(--text-secondary)"
                                strokeWidth="1.6"
                                strokeLinecap="round"
                                fill="none"
                            />
                        </g>
                        <text
                            x={W - 14}
                            y={y + 4}
                            textAnchor="end"
                            fill="var(--text-primary)"
                            fontSize="11.5"
                            fontWeight="600"
                            className="font-mono-tab"
                        >
                            {spd}
                        </text>
                    </g>
                );
            })}
        </svg>
    );
});

/**
 * Vertical Profile Cockpit Section:
 * 1) Left: Interactive 9-Level (or 4-Level ECMWF) Windgram with `layoutId` Thermals | Wind toggle
 * 2) Right: Live Emagram Sounding SVG synced to `selectedHourIndex`
 * 3) Below: Multi-Model Consensus Comparison Table + Site Dossier & Hazards (`SiteGuideCard`)
 */
function VerticalProfile({
    verticalProfile = null,
    hourly = [],
    site = null,
    siteGuide = null,
    consensus = null,
    selectedHourIndex = 0,
    onSelectHour,
    activeModelId = 'auto',
    onSelectModel,
}) {
    const [wgMode, setWgMode] = useState('thermals');

    const vpHours = verticalProfile?.hours || [];
    const selectedHour = hourly[selectedHourIndex] || hourly[0] || null;
    const launchElevFt = Number(site?.altitude || 0);

    // Map ISO time -> hourly index so clicking any Windgram column syncs SpotPage's selectedHourIndex
    const timeToHourlyIdx = useMemo(() => {
        const map = new Map();
        hourly.forEach((h, idx) => {
            if (h.time) map.set(h.time, idx);
        });
        return map;
    }, [hourly]);

    // Find matching verticalProfile hour index for the current selectedHour
    const matchedVpIdx = useMemo(() => {
        if (vpHours.length === 0) return -1;
        if (!selectedHour?.time) return 0;
        const exact = vpHours.findIndex((vh) => vh.time === selectedHour.time);
        if (exact !== -1) return exact;
        // Fallback: closest timestamp
        const targetMs = new Date(selectedHour.time).getTime();
        let bestIdx = 0;
        let bestDiff = Infinity;
        vpHours.forEach((vh, idx) => {
            const diff = Math.abs(new Date(vh.time).getTime() - targetMs);
            if (diff < bestDiff) {
                bestDiff = diff;
                bestIdx = idx;
            }
        });
        return bestIdx;
    }, [vpHours, selectedHour?.time]);

    // Sliding 12-hour window around matchedVpIdx
    const wgSlice = useMemo(() => {
        if (vpHours.length === 0) return [];
        const half = Math.floor(WG_COLUMN_COUNT / 2);
        let start = Math.max(0, matchedVpIdx - half);
        if (start + WG_COLUMN_COUNT > vpHours.length) {
            start = Math.max(0, vpHours.length - WG_COLUMN_COUNT);
        }
        return vpHours.slice(start, start + WG_COLUMN_COUNT).map((vh, offset) => ({
            vh,
            vpIdx: start + offset,
            hourlyIdx: timeToHourlyIdx.get(vh.time),
        }));
    }, [vpHours, matchedVpIdx, timeToHourlyIdx]);

    // Determine altitude rows sorted highest ASL -> lowest ASL (memoized on vpHours + launchElevFt only, not hour scrub!)
    const altitudeRows = useMemo(() => {
        const refHour = vpHours[0];
        if (!refHour?.levels?.length) return [];
        const sorted = [...refHour.levels].sort((a, b) => a.pressureHpa - b.pressureHpa); // 700 hPa (top) -> 1000 hPa (bottom)

        // Identify the pressure level closest to launch elevation for the emerald Takeoff reference line
        let takeoffPressure = null;
        if (launchElevFt > 0) {
            let bestDiff = Infinity;
            sorted.forEach((l) => {
                if (l.altitudeFt == null) return;
                const diff = Math.abs(l.altitudeFt - launchElevFt);
                if (diff < bestDiff) {
                    bestDiff = diff;
                    takeoffPressure = l.pressureHpa;
                }
            });
        } else if (sorted.length > 0) {
            takeoffPressure = sorted[sorted.length - 1].pressureHpa;
        }

        return sorted.map((l) => ({
            pressureHpa: l.pressureHpa,
            altitudeFt: l.altitudeFt,
            isTakeoff: l.pressureHpa === takeoffPressure,
        }));
    }, [vpHours, launchElevFt]);

    const activeVpHour = matchedVpIdx >= 0 ? vpHours[matchedVpIdx] : null;
    const activeIsNight = isNightIso(activeVpHour?.time || selectedHour?.time);
    const activeBlhAslFt = activeVpHour?.boundaryLayerHeightFt != null
        ? launchElevFt + activeVpHour.boundaryLayerHeightFt
        : null;
    const convectiveLevels = (activeVpHour?.levels || []).filter(
        (l) => activeBlhAslFt == null || l.altitudeFt == null || l.altitudeFt <= activeBlhAslFt + 500
    );
    const maxTp = convectiveLevels.length > 0
        ? Math.max(0, ...convectiveLevels.map((l) => Number(l.thermalPotential ?? 0)))
        : 0;
    const hourThermalLevel = selectedHour?.thermalLevel || null;

    const emaThermalBadge = activeIsNight
        ? {
            cls: 'sp-card',
            text: 'Stable · Nighttime',
        }
        : (maxTp >= 65 || hourThermalLevel === 'STRONG' || hourThermalLevel === 'MODERATE')
            ? {
                cls: 'badge-go',
                text: `Active Thermals${activeVpHour?.lclAslFt ? ` · LCL ${activeVpHour.lclAslFt.toLocaleString()} ft` : ''}`,
            }
            : (maxTp >= 45 || (activeVpHour?.boundaryLayerHeightFt ?? 0) >= 2500)
                ? {
                    cls: 'badge-marg',
                    text: `Mild Lift${activeVpHour?.boundaryLayerHeightFt ? ` · BLH ${activeVpHour.boundaryLayerHeightFt.toLocaleString()} ft` : ''}`,
                }
                : {
                    cls: 'sp-card',
                    text: activeVpHour?.lclAslFt
                        ? `Stable · LCL ${activeVpHour.lclAslFt.toLocaleString()} ft`
                        : 'Stable · Low Thermal Activity',
                };

    const handleStepHour = (delta) => {
        if (!hourly.length) return;
        const next = Math.max(0, Math.min(hourly.length - 1, selectedHourIndex + delta));
        onSelectHour?.(next);
    };

    const windDirectionsKnown = site?.windDirectionsKnown !== false &&
        Object.values(site?.windDirections || {}).some((v) => Number(v) >= 1);

    return (
        <div className="space-y-4">
            {/* Vertical Profile: Windgram + Emagram */}
            <section className="sp-card rounded-2xl p-4 sm:p-5 space-y-4 stagger-3" aria-label="Vertical Profile Windgram and Emagram">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <h2 className="text-base font-semibold font-display m-0" style={{ color: 'var(--text-primary)' }}>
                            Vertical Profile — Windgram &amp; Emagram
                        </h2>
                        <p className="text-xs mt-0.5 m-0" style={{ color: 'var(--text-secondary)' }}>
                            {verticalProfile?.available
                                ? `Open-Meteo ${verticalProfile.levelCount} pressure levels (${Math.max(...(verticalProfile.pressureLevels || [1000]))}–${Math.min(...(verticalProfile.pressureLevels || [700]))} hPa) · Tap any column to sync altitude wind shear & sounding.`
                                : 'Pressure-level vertical profile unavailable for this selection.'}
                        </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                        {/* Framer Motion layoutId Thermals | Wind Toggle */}
                        <div
                            className="relative inline-flex items-center p-[3px] rounded-xl"
                            style={{
                                background: 'var(--bg-subtle)',
                                border: '1px solid var(--border-hairline)',
                            }}
                        >
                            {[
                                { id: 'thermals', label: 'Thermals' },
                                { id: 'wind', label: 'Wind' },
                            ].map((tab) => {
                                const active = wgMode === tab.id;
                                return (
                                    <button
                                        key={tab.id}
                                        type="button"
                                        onClick={() => setWgMode(tab.id)}
                                        className="press relative z-10 px-3 py-1.5 text-xs rounded-[9px] whitespace-nowrap"
                                        style={{
                                            color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                                            fontWeight: active ? 600 : 500,
                                        }}
                                    >
                                        {active && (
                                            <motion.span
                                                layoutId="windgram-mode-pill"
                                                transition={{ type: 'spring', stiffness: 420, damping: 32, mass: 0.8 }}
                                                className="absolute inset-0 rounded-[9px] -z-10"
                                                style={{
                                                    background: 'var(--bg-surface)',
                                                    border: '1px solid var(--border-hairline)',
                                                    boxShadow: '0 2px 6px rgba(0, 0, 0, 0.14)',
                                                }}
                                            />
                                        )}
                                        {tab.label}
                                    </button>
                                );
                            })}
                        </div>

                        {/* Prev / Next Hour Stepper */}
                        <div className="flex items-center gap-1 sp-elevated rounded-xl px-1.5 py-1 text-xs font-mono-tab">
                            <button
                                type="button"
                                onClick={() => handleStepHour(-1)}
                                disabled={selectedHourIndex <= 0}
                                aria-label="Previous hour"
                                className="press w-6 h-6 rounded-lg flex items-center justify-center disabled:opacity-40"
                                style={{ color: 'var(--text-primary)' }}
                            >
                                <ChevronLeft size={14} />
                            </button>
                            <span className="px-2 font-semibold whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>
                                {selectedHour?.time ? formatShortHourLabel(selectedHour.time) : '—'}
                            </span>
                            <button
                                type="button"
                                onClick={() => handleStepHour(1)}
                                disabled={selectedHourIndex >= hourly.length - 1}
                                aria-label="Next hour"
                                className="press w-6 h-6 rounded-lg flex items-center justify-center disabled:opacity-40"
                                style={{ color: 'var(--text-primary)' }}
                            >
                                <ChevronRight size={14} />
                            </button>
                        </div>
                    </div>
                </div>

                {/* Legend Bar */}
                <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold uppercase tracking-wider text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {wgMode === 'thermals' ? 'Thermal Potential:' : 'Wind Speed (mph):'}
                    </span>
                    {wgMode === 'thermals' ? (
                        <>
                            <span className="px-2 py-0.5 rounded-md" style={{ background: 'var(--th-stable)' }}>Stable</span>
                            <span className="px-2 py-0.5 rounded-md" style={{ background: 'var(--th-neutral)' }}>Neutral</span>
                            <span className="px-2 py-0.5 rounded-md" style={{ background: 'var(--th-weak)' }}>Weak</span>
                            <span className="px-2 py-0.5 rounded-md" style={{ background: 'var(--th-mod)' }}>Moderate</span>
                            <span className="px-2 py-0.5 rounded-md" style={{ background: 'var(--th-strong)' }}>Strong</span>
                        </>
                    ) : (
                        <>
                            <span className="px-2 py-0.5 rounded-md font-mono-tab" style={{ background: 'var(--th-neutral)' }}>&lt;10</span>
                            <span className="px-2 py-0.5 rounded-md font-mono-tab" style={{ background: 'var(--go-soft)' }}>10–15</span>
                            <span className="px-2 py-0.5 rounded-md font-mono-tab" style={{ background: 'var(--th-weak)' }}>16–23</span>
                            <span className="px-2 py-0.5 rounded-md font-mono-tab" style={{ background: 'var(--th-mod)' }}>24–31</span>
                            <span className="px-2 py-0.5 rounded-md font-mono-tab" style={{ background: 'var(--th-strong)' }}>32+</span>
                        </>
                    )}
                    {verticalProfile?.supportsBoundaryLayerHeight !== false && (
                        <span className="ml-1 inline-flex items-center gap-1.5" style={{ color: 'var(--marg)' }}>
                            <span className="w-4 border-t-2 border-dashed inline-block" style={{ borderColor: 'var(--marg)' }} />
                            Mixing Top (BLH)
                        </span>
                    )}
                    <span className="inline-flex items-center gap-1.5" style={{ color: 'var(--go)' }}>
                        <span className="w-4 border-t-2 inline-block" style={{ borderColor: 'var(--go)' }} />
                        Takeoff Alt
                    </span>
                </div>

                {/* 2-Column Vertical Profile: Left Windgram (7 cols) + Right Emagram Sounding (5 cols) */}
                {!verticalProfile?.available || altitudeRows.length === 0 ? (
                    <div
                        className="sp-elevated rounded-xl p-6 text-center text-xs"
                        style={{ color: 'var(--text-secondary)' }}
                    >
                        Vertical pressure-level sounding data is not currently available for this model. Try switching to{' '}
                        <button
                            type="button"
                            onClick={() => onSelectModel?.('auto')}
                            className="underline font-semibold"
                            style={{ color: 'var(--accent)' }}
                        >
                            Auto
                        </button>{' '}
                        or{' '}
                        <button
                            type="button"
                            onClick={() => onSelectModel?.('gfs')}
                            className="underline font-semibold"
                            style={{ color: 'var(--accent)' }}
                        >
                            GFS
                        </button>
                        .
                    </div>
                ) : (
                    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
                        {/* Left: Interactive Windgram Grid */}
                        <div className="xl:col-span-7 overflow-x-auto">
                            <div className="min-w-[580px]">
                                <table className="w-full border-collapse font-mono-tab text-xs select-none">
                                    <thead>
                                        <tr>
                                            <th
                                                className="py-1.5 pr-2 text-right font-medium"
                                                style={{ color: 'var(--text-muted)', width: 78 }}
                                            >
                                                Alt (ft)
                                            </th>
                                            {wgSlice.map(({ vh, vpIdx, hourlyIdx }) => {
                                                const isSel = vpIdx === matchedVpIdx;
                                                const hrText = vh.time ? vh.time.slice(11, 13) : '';
                                                return (
                                                    <th
                                                        key={vh.time || vpIdx}
                                                        onClick={() => {
                                                            if (hourlyIdx != null) onSelectHour?.(hourlyIdx);
                                                        }}
                                                        className="py-1.5 text-center cursor-pointer rounded-t-lg transition-colors"
                                                        style={
                                                            isSel
                                                                ? { background: 'var(--accent-solid)', color: '#ffffff' }
                                                                : { color: 'var(--text-secondary)' }
                                                        }
                                                    >
                                                        {hrText}
                                                    </th>
                                                );
                                            })}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {altitudeRows.map((row, rIdx) => {
                                            const nextRow = altitudeRows[rIdx + 1];
                                            return (
                                                <tr
                                                    key={row.pressureHpa}
                                                    style={row.isTakeoff ? { borderTop: '2px solid var(--go)' } : undefined}
                                                >
                                                    <td
                                                        className="py-1.5 pr-2 text-right whitespace-nowrap font-medium"
                                                        style={{ color: row.isTakeoff ? 'var(--go)' : 'var(--text-muted)' }}
                                                        title={`${row.pressureHpa} hPa`}
                                                    >
                                                        {row.isTakeoff ? '▸ ' : ''}
                                                        {row.altitudeFt != null ? row.altitudeFt.toLocaleString() : `${row.pressureHpa}`}
                                                    </td>
                                                    {wgSlice.map(({ vh, vpIdx, hourlyIdx }) => {
                                                        const lvl = vh.levels?.find((l) => l.pressureHpa === row.pressureHpa);
                                                        const isSel = vpIdx === matchedVpIdx;
                                                        const blhAsl = vh.boundaryLayerHeightFt != null
                                                            ? launchElevFt + vh.boundaryLayerHeightFt
                                                            : null;
                                                        const bg = getWindgramCellBg(wgMode, lvl, blhAsl, isNightIso(vh.time));
                                                        const spd = lvl?.windSpeedMph != null ? Math.round(lvl.windSpeedMph) : '—';
                                                        const dir = Number(lvl?.windDirDeg ?? 0);

                                                        const crossesBlh =
                                                            blhAsl != null &&
                                                            row.altitudeFt != null &&
                                                            nextRow?.altitudeFt != null &&
                                                            blhAsl <= row.altitudeFt &&
                                                            blhAsl > nextRow.altitudeFt;

                                                        return (
                                                            <td
                                                                key={`${row.pressureHpa}-${vh.time || vpIdx}`}
                                                                onClick={() => {
                                                                    if (hourlyIdx != null) onSelectHour?.(hourlyIdx);
                                                                }}
                                                                className="wg-cell py-1.5 text-center cursor-pointer"
                                                                style={{
                                                                    background: bg,
                                                                    border: '1px solid var(--bg-surface)',
                                                                    borderBottom: crossesBlh ? '2px dashed var(--marg)' : '1px solid var(--bg-surface)',
                                                                    boxShadow: isSel
                                                                        ? 'inset 2px 0 0 var(--accent), inset -2px 0 0 var(--accent)'
                                                                        : undefined,
                                                                }}
                                                                title={`${row.altitudeFt?.toLocaleString() ?? row.pressureHpa} ft (${row.pressureHpa} hPa): ${spd} mph ${lvl?.windDirCardinal || ''}`}
                                                            >
                                                                <div className="flex items-center justify-center gap-0.5">
                                                                    {lvl?.windDirDeg != null && (
                                                                        <span
                                                                            className="inline-block text-[11px]"
                                                                            style={{
                                                                                transform: `rotate(${dir}deg)`,
                                                                                color: 'var(--text-primary)',
                                                                            }}
                                                                        >
                                                                            ↓
                                                                        </span>
                                                                    )}
                                                                    <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                                                                        {spd}
                                                                    </span>
                                                                </div>
                                                            </td>
                                                        );
                                                    })}
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        {/* Right: Live Emagram Sounding */}
                        <div className="xl:col-span-5 sp-elevated rounded-2xl p-4 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="text-sm font-semibold font-display" style={{ color: 'var(--text-primary)' }}>
                                    Emagram
                                    <span className="font-mono-tab font-normal text-xs ml-1.5" style={{ color: 'var(--text-secondary)' }}>
                                        {activeVpHour?.time ? formatShortHourLabel(activeVpHour.time) : ''}
                                    </span>
                                </div>
                                <span className={`${emaThermalBadge.cls} text-xs font-semibold px-2.5 py-0.5 rounded-full`}>
                                    {emaThermalBadge.text}
                                </span>
                            </div>

                            <EmagramSvg vpHour={activeVpHour} launchElevFt={launchElevFt} isNight={activeIsNight} />

                            <div
                                className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs pt-2 border-t"
                                style={{ borderColor: 'var(--border-hairline)', color: 'var(--text-secondary)' }}
                            >
                                <span className="inline-flex items-center gap-1.5">
                                    <span className="w-3.5 h-0.5 inline-block" style={{ background: 'var(--text-primary)' }} />
                                    Temp
                                </span>
                                <span className="inline-flex items-center gap-1.5">
                                    <span className="w-3.5 h-0.5 inline-block" style={{ background: '#3b82f6' }} />
                                    Dewpoint
                                </span>
                                <span className="inline-flex items-center gap-1.5">
                                    <span className="w-3.5 border-t-2 border-dashed inline-block" style={{ borderColor: '#a855f7' }} />
                                    Parcel
                                </span>
                                <span className="inline-flex items-center gap-1.5">
                                    <span className="w-3 h-2.5 rounded-sm inline-block" style={{ background: 'var(--marg-soft)', border: '1px solid var(--marg-border)' }} />
                                    Thermal Zone
                                </span>
                                <span className="inline-flex items-center gap-1.5">
                                    <span className="w-3.5 border-t-2 border-dashed inline-block" style={{ borderColor: 'var(--accent)' }} />
                                    LCL Cloud Base
                                </span>
                            </div>
                        </div>
                    </div>
                )}
            </section>

            {/* Bottom Row: Multi-Model Consensus Table + Site Dossier & Hazards */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 stagger-4">
                {/* Multi-Model Comparison Table */}
                <section className="lg:col-span-6 sp-card rounded-2xl p-4 sm:p-5 space-y-3 min-w-0 overflow-hidden" aria-label="Multi-Model Comparison">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                            <Layers size={15} style={{ color: 'var(--accent)' }} />
                            <h3 className="text-sm font-semibold font-display m-0" style={{ color: 'var(--text-primary)' }}>
                                Multi-Model Consensus
                            </h3>
                        </div>
                        {consensus?.available && (
                            <span
                                className={`${consensus.warning ? 'badge-marg' : 'badge-go'} text-[11px] font-semibold px-2.5 py-0.5 rounded-full font-mono-tab`}
                            >
                                {consensus.agreementLabel}
                            </span>
                        )}
                    </div>

                    {consensus?.available && Array.isArray(consensus.models) && consensus.models.length > 0 ? (
                        <>
                            <p className="text-xs m-0 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                                {consensus.summary}
                                {consensus.summary ? ' · ' : ''}
                                <span style={{ color: 'var(--text-muted)' }}>
                                    Tap any model row to switch the cockpit charts.
                                </span>
                            </p>
                            <div className="overflow-x-auto -mx-1 px-1">
                                <table className="w-full text-left border-collapse text-[11px] sm:text-xs">
                                    <thead>
                                        <tr
                                            className="border-b text-[10.5px] sm:text-[11px]"
                                            style={{ borderColor: 'var(--border-hairline)', color: 'var(--text-muted)' }}
                                        >
                                            <th className="py-2 pr-1.5 sm:pr-2 font-semibold">Model</th>
                                            <th className="py-2 px-1.5 sm:px-2 font-semibold">Wind</th>
                                            <th className="py-2 px-1.5 sm:px-2 font-semibold">Dir</th>
                                            <th className="py-2 px-1.5 sm:px-2 font-semibold">Sky</th>
                                            <th className="py-2 pl-1.5 sm:pl-2 text-right font-semibold">Status</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y" style={{ borderColor: 'var(--border-hairline)' }}>
                                        {consensus.models.map((m) => {
                                            const isCurrent = activeModelId === m.id;
                                            return (
                                                <tr
                                                    key={m.id}
                                                    onClick={() => m.available && onSelectModel?.(m.id)}
                                                    className={m.available ? 'cursor-pointer transition-colors hover:bg-[var(--bg-elevated)]' : 'opacity-50'}
                                                    style={isCurrent ? { background: 'var(--accent-soft)' } : undefined}
                                                >
                                                    <td className="py-2 sm:py-2.5 pr-1.5 sm:pr-2 whitespace-nowrap">
                                                        <div className="font-semibold" style={{ color: isCurrent ? 'var(--accent)' : 'var(--text-primary)' }}>
                                                            {m.label}
                                                        </div>
                                                        <div className="text-[10px] sm:text-[10.5px] font-mono-tab" style={{ color: 'var(--text-muted)' }}>
                                                            {m.resolution}
                                                        </div>
                                                    </td>
                                                    <td className="py-2 sm:py-2.5 px-1.5 sm:px-2 font-mono-tab whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>
                                                        {m.available && m.windSpeedMph != null
                                                            ? `${Math.round(m.windSpeedMph)}${m.windGustMph != null ? ` G ${Math.round(m.windGustMph)}` : ''} mph`
                                                            : 'N/A'}
                                                    </td>
                                                    <td className="py-2 sm:py-2.5 px-1.5 sm:px-2 font-mono-tab whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>
                                                        {m.available && m.windDirCardinal
                                                            ? `${m.windDirCardinal} ${m.windDirDeg != null ? `${Math.round(m.windDirDeg)}°` : ''}`
                                                            : '—'}
                                                    </td>
                                                    <td className="py-2 sm:py-2.5 px-1.5 sm:px-2 font-mono-tab whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>
                                                        {m.available && m.cloudCover != null ? `${Math.round(m.cloudCover)}%` : '—'}
                                                    </td>
                                                    <td className="py-2 sm:py-2.5 pl-1.5 sm:pl-2 text-right whitespace-nowrap">
                                                        {m.available && m.rating ? (
                                                            <span className="inline-flex items-center justify-end gap-1">
                                                                <span className={`${ratingBadgeClass(m.rating)} text-[10px] sm:text-[10.5px] font-semibold px-1.5 sm:px-2 py-0.5 rounded-full`}>
                                                                    {m.rating === 'NO_GO' ? 'NO-GO' : m.rating === 'MARGINAL' ? 'MARG' : m.rating}
                                                                </span>
                                                                {m.agrees ? (
                                                                    <CheckCircle2 size={12} style={{ color: 'var(--go)' }} className="shrink-0" />
                                                                ) : (
                                                                    <AlertTriangle size={12} style={{ color: 'var(--marg)' }} className="shrink-0" />
                                                                )}
                                                            </span>
                                                        ) : (
                                                            <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>N/A</span>
                                                        )}
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        </>
                    ) : (
                        <div className="py-6 text-xs" style={{ color: 'var(--text-muted)' }}>
                            Multi-model consensus summary is loading or unavailable for this location.
                        </div>
                    )}
                </section>

                {/* Launch Dossier & SiteGuideCard */}
                <section className="lg:col-span-6 space-y-3" aria-label="Site Guide and Hazards">
                    <div className="sp-card rounded-2xl p-4 sm:p-5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold uppercase tracking-wider inline-flex items-center gap-1.5" style={{ color: 'var(--accent)' }}>
                                <Compass size={12} />
                                Launch Specifications
                            </span>
                            {site?.lat != null && site?.lng != null && (
                                <span className="text-[11px] font-mono-tab" style={{ color: 'var(--text-muted)' }}>
                                    {Number(site.lat).toFixed(4)}, {Number(site.lng).toFixed(4)}
                                </span>
                            )}
                        </div>
                        <h3 className="text-base font-semibold font-display m-0" style={{ color: 'var(--text-primary)' }}>
                            {site?.name}
                            {site?.region ? ` · ${site.region}` : ''}
                        </h3>
                        <div className="flex flex-wrap gap-2 text-xs font-mono-tab" style={{ color: 'var(--text-secondary)' }}>
                            {site?.altitude > 0 && (
                                <span className="px-2 py-0.5 rounded-md sp-elevated">
                                    Launch {site.altitude.toLocaleString()} ft ASL
                                </span>
                            )}
                            {site?.verticalDropFt > 0 && (
                                <span className="px-2 py-0.5 rounded-md sp-elevated">
                                    Drop Δ {site.verticalDropFt.toLocaleString()} ft
                                </span>
                            )}
                            <span className="px-2 py-0.5 rounded-md sp-elevated">
                                {windDirectionsKnown
                                    ? `Faces ${formatSupportedWindDirections(site?.windDirections)}`
                                    : 'Launch aspect unverified'}
                            </span>
                        </div>
                        {site?.description && (
                            <p className="text-[13px] leading-relaxed m-0 pt-1" style={{ color: 'var(--text-secondary)' }}>
                                {site.description}
                            </p>
                        )}
                    </div>

                    <SiteGuideCard site={site} siteGuide={siteGuide} />
                </section>
            </div>
        </div>
    );
}

export default memo(VerticalProfile);
