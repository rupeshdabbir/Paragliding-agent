import { memo, useEffect, useMemo, useRef } from 'react';
import { Play, Pause } from 'lucide-react';
import TacticalCompass from './TacticalCompass.jsx';

const COL_W = 44;
const LEFT_PAD = 56;
const SVG_HEIGHT = 256;
const WIND_TOP = 34;
const WIND_BOTTOM = 132;

function isNightHour(hourNum) {
    return hourNum < 6 || hourNum >= 20;
}

function ratingSolidColor(rating, isNight) {
    if (isNight) return 'var(--night-bar)';
    if (rating === 'GO') return 'var(--go-solid)';
    if (rating === 'MARGINAL') return 'var(--marg-solid)';
    return 'var(--nogo-solid)';
}

function ratingTextColor(rating, isNight) {
    if (isNight) return 'var(--text-muted)';
    if (rating === 'GO') return 'var(--go)';
    if (rating === 'MARGINAL') return 'var(--marg)';
    return 'var(--nogo)';
}

function ratingBadgeClass(rating, isNight) {
    if (isNight) return 'sp-card';
    if (rating === 'GO') return 'badge-go';
    if (rating === 'MARGINAL') return 'badge-marg';
    return 'badge-nogo';
}

function aspectArrowColor(windScore, isNight) {
    if (isNight) return 'var(--text-muted)';
    if (windScore >= 2) return 'var(--go)';
    if (windScore === 1) return 'var(--marg)';
    return 'var(--nogo)';
}

function formatDayHeader(dateStr) {
    if (!dateStr) return '';
    try {
        const d = new Date(`${dateStr}T12:00:00`);
        return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    } catch {
        return dateStr;
    }
}

function formatDayChip(dateStr, todayStr) {
    if (!dateStr) return '';
    if (dateStr === todayStr) return 'Today';
    try {
        const d = new Date(`${dateStr}T12:00:00`);
        const weekday = d.toLocaleDateString('en-US', { weekday: 'short' });
        return `${weekday} ${d.getDate()}`;
    } catch {
        return dateStr.slice(5);
    }
}

function formatHour12(hourNum) {
    if (!Number.isFinite(hourNum)) return '';
    if (hourNum === 0) return '12:00 AM';
    if (hourNum === 12) return '12:00 PM';
    return hourNum > 12 ? `${hourNum - 12}:00 PM` : `${hourNum}:00 AM`;
}

function alignmentLabel(hour, windDirectionsKnown) {
    if (!hour) return '';
    if (isNightHour(hour.hour)) return 'Nighttime';
    if (windDirectionsKnown === false) return 'Launch aspect unverified';
    if (hour.windScore >= 2) return 'In ideal takeoff sector';
    if (hour.windScore === 1) return 'Marginal crosswind sector';
    return 'Off-direction (Lee / Rotor)';
}

/**
 * Windy-Style Horizontally Scrollable Multi-Day Forecast Meteogram
 * - Day dividers + subtle night shading
 * - Color-coded wind speed bars (mph) + dashed gust envelope polyline
 * - Directional arrows colored by launch-aspect alignment
 * - Cloud cover strip + precipitation bars
 * - Temperature curve (°F) + time ticks
 * - Smooth spring-gliding vertical selection reticle synced to `selectedHourIndex`
 * - Synchronized selected-hour telemetry strip + 360° TacticalCompass directly beneath
 */
function WindyMeteogram({
    hourly = [],
    days = [],
    today = null,
    site = null,
    modelMeta = null,
    selectedHourIndex = 0,
    currentHourIndex = 0,
    onSelectHour,
    onSelectDay,
    isPlaying = false,
    onTogglePlay,
    onJumpToNow,
}) {
    const scrollWrapRef = useRef(null);
    const isPlayingRef = useRef(isPlaying);
    const onSelectHourRef = useRef(onSelectHour);
    isPlayingRef.current = isPlaying;
    onSelectHourRef.current = onSelectHour;

    // Cap visible continuous strip at 120 hours (5 full days) for snappy SVG layout
    const visibleHours = useMemo(() => hourly.slice(0, 120), [hourly]);
    const clampedIdx = Math.max(0, Math.min(visibleHours.length - 1, selectedHourIndex));
    const selectedHour = visibleHours[clampedIdx] || null;
    const selectedDate = selectedHour?.time?.slice(0, 10) || null;

    // Auto-scroll gently into view during playback or day jumps
    useEffect(() => {
        const el = scrollWrapRef.current;
        if (!el || visibleHours.length === 0) return;
        const targetX = LEFT_PAD + clampedIdx * COL_W;
        const viewLeft = el.scrollLeft;
        const viewRight = viewLeft + el.clientWidth;
        if (targetX < viewLeft + 70 || targetX + COL_W > viewRight - 40) {
            el.scrollTo({
                left: Math.max(0, targetX - Math.round(el.clientWidth * 0.35)),
                behavior: 'smooth',
            });
        }
    }, [clampedIdx, visibleHours.length]);

    // Compute dynamic Y-scales for wind (mph) & temperature (°F)
    const { maxSpd, windTicks, minTemp, maxTemp } = useMemo(() => {
        let peak = 30;
        let tMin = Infinity;
        let tMax = -Infinity;
        for (const h of visibleHours) {
            const g = Number(h.gust ?? h.windGusts ?? h.wind ?? 0);
            if (g > peak) peak = g;
            const tf = h.tempF != null ? Number(h.tempF) : (h.temperature != null ? Number(h.temperature) * 9 / 5 + 32 : null);
            if (tf != null && Number.isFinite(tf)) {
                if (tf < tMin) tMin = tf;
                if (tf > tMax) tMax = tf;
            }
        }
        const scaledMax = Math.max(35, Math.ceil((peak + 4) / 5) * 5);
        const step = scaledMax > 45 ? 15 : 10;
        const ticks = [];
        for (let v = step; v < scaledMax; v += step) ticks.push(v);
        if (!Number.isFinite(tMin) || !Number.isFinite(tMax)) {
            tMin = 45;
            tMax = 75;
        }
        if (tMax - tMin < 8) {
            tMin -= 4;
            tMax += 4;
        }
        return { maxSpd: scaledMax, windTicks: ticks, minTemp: tMin, maxTemp: tMax };
    }, [visibleHours]);

    const yWind = (v) => {
        const clamped = Math.max(0, Math.min(Number(v || 0), maxSpd));
        return WIND_BOTTOM - (clamped / maxSpd) * (WIND_BOTTOM - WIND_TOP);
    };

    const yTemp = (f) => {
        const ratio = (Number(f) - minTemp) / Math.max(1, maxTemp - minTemp);
        return 230 - ratio * 26;
    };

    const totalWidth = Math.max(680, LEFT_PAD + visibleHours.length * COL_W + 16);

    const { gustPolyline, tempPolyline, dayMarkers } = useMemo(() => {
        const gPts = [];
        const tPts = [];
        const markers = [];
        let lastDate = '';

        visibleHours.forEach((h, i) => {
            const x = LEFT_PAD + i * COL_W;
            const cx = x + COL_W / 2;
            const date = h.time?.slice(0, 10) || '';
            if (date && date !== lastDate) {
                markers.push({ idx: i, x, date, label: formatDayHeader(date) });
                lastDate = date;
            }
            const g = Number(h.gust ?? h.windGusts ?? h.wind ?? 0);
            gPts.push(`${cx.toFixed(1)},${yWind(g).toFixed(1)}`);

            const tf = h.tempF != null ? Number(h.tempF) : (h.temperature != null ? Number(h.temperature) * 9 / 5 + 32 : null);
            if (tf != null && Number.isFinite(tf)) {
                tPts.push(`${cx.toFixed(1)},${yTemp(tf).toFixed(1)}`);
            }
        });

        return {
            gustPolyline: gPts.join(' '),
            tempPolyline: tPts.join(' '),
            dayMarkers: markers,
        };
    }, [visibleHours, maxSpd, minTemp, maxTemp]); // eslint-disable-line react-hooks/exhaustive-deps

    // Decoupled static multi-day SVG: NEVER re-renders on `selectedHourIndex` / `isPlaying` scrubbing (60 FPS!)
    const staticMeteogramSvg = useMemo(() => {
        if (visibleHours.length === 0) return null;
        return (
            <svg
                width={totalWidth}
                height={SVG_HEIGHT}
                viewBox={`0 0 ${totalWidth} ${SVG_HEIGHT}`}
                className="block select-none"
                role="img"
                aria-label="Multi-day hourly wind, gust, direction, cloud, and temperature meteogram"
            >
                {/* Day Dividers & Headers */}
                {dayMarkers.map((dm) => (
                    <g key={dm.date}>
                        <line
                            x1={dm.x}
                            y1={6}
                            x2={dm.x}
                            y2={248}
                            stroke="var(--border-strong)"
                            strokeWidth="1"
                        />
                        <text
                            x={dm.x + 8}
                            y={19}
                            fill="var(--text-primary)"
                            fontSize="12"
                            fontWeight="600"
                        >
                            {dm.label}
                        </text>
                    </g>
                ))}

                {/* Left Axis Row Labels */}
                <text x="6" y="40" fill="var(--text-muted)" fontSize="11.5" fontWeight="600">mph</text>
                <text x="6" y="64" fill="var(--text-muted)" fontSize="11.5">Wind</text>
                <text x="6" y="156" fill="var(--text-muted)" fontSize="11.5">From</text>
                <text x="6" y="185" fill="var(--text-muted)" fontSize="11.5">Sky</text>
                <text x="6" y="220" fill="var(--text-muted)" fontSize="11.5">Air °F</text>

                {/* Horizontal Wind Speed Reference Lines */}
                {windTicks.map((tick) => {
                    const y = yWind(tick);
                    return (
                        <g key={tick}>
                            <line
                                x1={LEFT_PAD}
                                y1={y}
                                x2={totalWidth - 8}
                                y2={y}
                                stroke="var(--border-hairline)"
                                strokeDasharray="3 3"
                            />
                            <text
                                x="34"
                                y={y + 4}
                                fill="var(--text-muted)"
                                fontSize="11"
                                className="font-mono-tab"
                            >
                                {tick}
                            </text>
                        </g>
                    );
                })}

                {/* Hourly Columns */}
                {visibleHours.map((h, i) => {
                    const x = LEFT_PAD + i * COL_W;
                    const cx = x + COL_W / 2;
                    const night = isNightHour(h.hour);
                    const rating = h.flyability || h.rating || 'NO_GO';
                    const w = Math.round(h.wind ?? h.windSpeed10m ?? 0);
                    const g = Math.round(h.gust ?? h.windGusts ?? w);
                    const dir = Number(h.dir ?? h.windDirection ?? 0);
                    const cloud = Number(h.cloudCover ?? 0);
                    const rain = Number(h.precipMm ?? h.precipitation ?? 0);
                    const tf = h.tempF != null
                        ? Math.round(h.tempF)
                        : (h.temperature != null ? Math.round(h.temperature * 9 / 5 + 32) : null);

                    const barTop = yWind(w);
                    const barH = Math.max(14, WIND_BOTTOM - barTop);
                    const barFill = ratingSolidColor(rating, night);
                    const txtFill = night ? 'var(--text-secondary)' : '#ffffff';
                    const showGustLabel = (i % 3 === 1 || g >= 20) && g > w;
                    const cloudOpacity = Math.min(0.6, (cloud / 100) * 0.55);
                    const rainH = rain > 0 ? Math.max(3, Math.min(22, rain * 14)) : 0;

                    return (
                        <g key={h.time || i}>
                            {night && (
                                <rect
                                    x={x}
                                    y={26}
                                    width={COL_W}
                                    height={222}
                                    fill="var(--night-band)"
                                />
                            )}

                            {/* Wind Speed Bar */}
                            <rect
                                x={x + 7}
                                y={barTop}
                                width={COL_W - 14}
                                height={barH}
                                rx={4}
                                fill={barFill}
                                opacity={night ? 0.72 : 0.92}
                            />
                            <text
                                x={cx}
                                y={barTop + 13}
                                textAnchor="middle"
                                fill={txtFill}
                                fontSize="11.5"
                                fontWeight="600"
                                className="font-mono-tab"
                            >
                                {w}
                            </text>

                            {/* Gust Peak Label */}
                            {showGustLabel && (
                                <text
                                    x={cx}
                                    y={Math.max(36, yWind(g) - 5)}
                                    textAnchor="middle"
                                    fill="var(--text-secondary)"
                                    fontSize="11"
                                    className="font-mono-tab"
                                >
                                    {g}
                                </text>
                            )}

                            {/* Directional Wind Arrow ("From" row, colored by launch aspect) */}
                            <g transform={`translate(${cx}, 152) rotate(${dir})`}>
                                <path
                                    d="M0 -6 L0 6 M-3.5 2.5 L0 6 L3.5 2.5"
                                    stroke={aspectArrowColor(h.windScore, night)}
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    fill="none"
                                />
                            </g>

                            {/* Sky Cloud Strip & Precipitation Bar */}
                            <rect
                                x={x + 1}
                                y={168}
                                width={COL_W - 2}
                                height={24}
                                fill="var(--text-muted)"
                                opacity={cloudOpacity}
                            />
                            {rainH > 0 && (
                                <rect
                                    x={x + 12}
                                    y={192 - rainH}
                                    width={20}
                                    height={rainH}
                                    rx={2}
                                    fill="#3b82f6"
                                    opacity="0.88"
                                />
                            )}

                            {/* Temperature Label every 2nd hour */}
                            {tf != null && i % 2 === 0 && (
                                <text
                                    x={cx}
                                    y={yTemp(tf) - 6}
                                    textAnchor="middle"
                                    fill="var(--text-secondary)"
                                    fontSize="11"
                                    className="font-mono-tab"
                                >
                                    {tf}°
                                </text>
                            )}

                            {/* Hour Tick */}
                            <text
                                x={cx}
                                y={246}
                                textAnchor="middle"
                                fill="var(--text-muted)"
                                fontSize="11.5"
                                className="font-mono-tab"
                            >
                                {String(h.hour).padStart(2, '0')}
                            </text>

                            {/* Click / Hover Hit Target */}
                            <rect
                                x={x}
                                y={26}
                                width={COL_W}
                                height={226}
                                fill="transparent"
                                className="cursor-pointer"
                                onClick={() => onSelectHourRef.current?.(i)}
                                onMouseEnter={() => {
                                    if (!isPlayingRef.current) onSelectHourRef.current?.(i);
                                }}
                            />
                        </g>
                    );
                })}

                {/* Dashed Gust Envelope Polyline */}
                {gustPolyline && (
                    <polyline
                        points={gustPolyline}
                        fill="none"
                        stroke="var(--text-secondary)"
                        strokeWidth="1.6"
                        strokeDasharray="3.5 3"
                        pointerEvents="none"
                    />
                )}

                {/* Smooth Air Temperature Polyline */}
                {tempPolyline && (
                    <polyline
                        points={tempPolyline}
                        fill="none"
                        stroke="#f97316"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        pointerEvents="none"
                    />
                )}

                {/* "Now" Vertical Accent Reference Line */}
                {currentHourIndex >= 0 && currentHourIndex < visibleHours.length && (
                    <line
                        x1={LEFT_PAD + currentHourIndex * COL_W}
                        y1={26}
                        x2={LEFT_PAD + currentHourIndex * COL_W}
                        y2={248}
                        stroke="var(--accent)"
                        strokeWidth="1.5"
                        opacity="0.6"
                        pointerEvents="none"
                    />
                )}
            </svg>
        );
    }, [visibleHours, totalWidth, dayMarkers, windTicks, maxSpd, minTemp, maxTemp, gustPolyline, tempPolyline, currentHourIndex]); // eslint-disable-line react-hooks/exhaustive-deps

    const handleDayJump = (dateStr) => {
        // Jump to noon (12:00) of that day, or first available hour of that day
        let targetIdx = visibleHours.findIndex((h) => h.time?.startsWith(dateStr) && h.hour === 12);
        if (targetIdx === -1) {
            targetIdx = visibleHours.findIndex((h) => h.time?.startsWith(dateStr));
        }
        if (targetIdx !== -1) {
            onSelectHour?.(targetIdx);
        }
        onSelectDay?.(dateStr);
    };

    const windDirectionsKnown = site?.windDirectionsKnown !== false &&
        Object.values(site?.windDirections || {}).some((v) => Number(v) >= 1);

    const selIsNight = selectedHour ? isNightHour(selectedHour.hour) : false;
    const selRating = selectedHour?.flyability || selectedHour?.rating || 'NO_GO';
    const selWind = Math.round(selectedHour?.wind ?? selectedHour?.windSpeed10m ?? 0);
    const selGust = Math.round(selectedHour?.gust ?? selectedHour?.windGusts ?? selWind);
    const selSpread = Math.max(0, selGust - selWind);
    const selTempF = selectedHour?.tempF != null
        ? Math.round(selectedHour.tempF)
        : (selectedHour?.temperature != null ? Math.round(selectedHour.temperature * 9 / 5 + 32) : null);

    return (
        <section className="sp-card rounded-2xl p-4 sm:p-5 space-y-3 stagger-2 min-w-0 overflow-hidden" aria-label="Forecast Meteogram">
            {/* Header + Day Quick-Jump Pills + Controls */}
            <div className="flex flex-wrap items-center justify-between gap-3 min-w-0">
                <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-semibold font-display m-0" style={{ color: 'var(--text-primary)' }}>
                            Forecast Meteogram
                        </h2>
                        <span
                            className="text-xs font-mono-tab px-2 py-0.5 rounded-md sp-elevated"
                            style={{ color: 'var(--text-secondary)' }}
                        >
                            {modelMeta?.shortLabel || 'Auto'} · mph
                        </span>
                    </div>
                    <p className="text-xs m-0" style={{ color: 'var(--text-secondary)' }}>
                        Tap any hour to glide the reticle &amp; sync the Windgram, Emagram, and 360° Compass.
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
                    {/* Quick Day Jump Pills */}
                    {days.length > 1 && (
                        <div
                            className="flex items-center gap-1 p-1 pr-2 rounded-xl overflow-x-auto max-w-full min-w-0"
                            style={{
                                background: 'var(--bg-subtle)',
                                border: '1px solid var(--border-hairline)',
                            }}
                        >
                            {days.slice(0, 5).map((d) => {
                                const isActiveDay = selectedDate === d.date;
                                const dotCol = d.dayRating === 'GO' ? 'var(--go)' : d.dayRating === 'MARGINAL' ? 'var(--marg)' : 'var(--nogo)';
                                return (
                                    <button
                                        key={d.date}
                                        type="button"
                                        onClick={() => handleDayJump(d.date)}
                                        className="press px-2 py-1 rounded-lg text-[11px] sm:text-[11.5px] font-medium whitespace-nowrap inline-flex items-center gap-1 shrink-0"
                                        style={{
                                            background: isActiveDay ? 'var(--bg-surface)' : 'transparent',
                                            color: isActiveDay ? 'var(--text-primary)' : 'var(--text-secondary)',
                                            border: isActiveDay ? '1px solid var(--border-hairline)' : '1px solid transparent',
                                            fontWeight: isActiveDay ? 600 : 500,
                                        }}
                                    >
                                        <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: dotCol }} />
                                        <span>{formatDayChip(d.date, today)}</span>
                                    </button>
                                );
                            })}
                        </div>
                    )}

                    <button
                        type="button"
                        onClick={onJumpToNow}
                        className="press px-3 py-1.5 rounded-full text-xs font-semibold sp-elevated hover:border-[var(--border-strong)] inline-flex items-center gap-1.5"
                        style={{ color: 'var(--text-primary)' }}
                    >
                        <span className="w-2 h-2 rounded-full" style={{ background: 'var(--accent)' }} />
                        <span>Now</span>
                    </button>

                    <button
                        type="button"
                        onClick={onTogglePlay}
                        className="press px-3 py-1.5 rounded-full text-xs font-semibold sp-elevated hover:border-[var(--border-strong)] inline-flex items-center gap-1.5"
                        style={{
                            color: isPlaying ? 'var(--accent)' : 'var(--text-primary)',
                            borderColor: isPlaying ? 'var(--accent-border)' : 'var(--border-hairline)',
                        }}
                    >
                        {isPlaying ? <Pause size={12} /> : <Play size={12} />}
                        <span>{isPlaying ? 'Pause' : 'Play Timeline'}</span>
                    </button>
                </div>
            </div>

            {/* Horizontally Scrollable Multi-Day Windy Strip */}
            {visibleHours.length === 0 ? (
                <div className="py-10 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                    Hourly meteogram data unavailable for this model.
                </div>
            ) : (
                <div ref={scrollWrapRef} className="overflow-x-auto pb-1.5">
                    <div className="relative" style={{ width: `${totalWidth}px` }}>
                        {/* GPU-Accelerated Gliding Vertical Selection Reticle (zero SVG re-render!) */}
                        <div
                            aria-hidden="true"
                            className="reticle-glide pointer-events-none absolute z-20 rounded-xl"
                            style={{
                                top: 26,
                                bottom: 4,
                                left: 0,
                                width: COL_W,
                                transform: `translate3d(${LEFT_PAD + clampedIdx * COL_W}px, 0, 0)`,
                                willChange: 'transform',
                                border: '2px solid var(--text-primary)',
                                background: 'var(--accent-soft)',
                                boxShadow: '0 0 0 1px rgba(0, 0, 0, 0.12)',
                            }}
                        />

                        {staticMeteogramSvg}
                    </div>
                </div>
            )}

            {/* Synchronized Selected-Hour Summary Strip + 360° Tactical Compass */}
            {selectedHour && (
                <div
                    className="pt-3 border-t grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-stretch"
                    style={{ borderColor: 'var(--border-hairline)' }}
                >
                    <div className="lg:col-span-8 flex flex-wrap items-center justify-between gap-4 sp-elevated rounded-xl px-4 py-3">
                        <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-semibold font-display" style={{ color: 'var(--text-primary)' }}>
                                    {formatDayHeader(selectedDate)} · {formatHour12(selectedHour.hour)}
                                </span>
                                <span className={`${ratingBadgeClass(selRating, selIsNight)} text-xs font-semibold px-2.5 py-0.5 rounded-full`}>
                                    ● {selIsNight ? 'NIGHT' : selRating === 'NO_GO' ? 'NO-GO' : selRating}
                                </span>
                                <span
                                    className="text-xs font-medium"
                                    style={{ color: ratingTextColor(selRating, selIsNight) }}
                                >
                                    {alignmentLabel(selectedHour, windDirectionsKnown)}
                                </span>
                            </div>

                            <div className="text-xs font-mono-tab" style={{ color: 'var(--text-secondary)' }}>
                                {selWind} mph steady · gusts {selGust} mph (+{selSpread} spread) · from{' '}
                                {Math.round(selectedHour.dir ?? selectedHour.windDirection ?? 0)}° (
                                {selectedHour.dirCardinal || selectedHour.windDirectionCardinal || '—'})
                                {selTempF != null ? ` · ${selTempF}°F` : ''}
                                {selectedHour.cloudCover != null ? ` · Clouds ${Math.round(selectedHour.cloudCover)}%` : ''}
                                {(selectedHour.precipMm ?? 0) > 0 ? ` · Rain ${selectedHour.precipMm} mm` : ''}
                            </div>
                        </div>

                        <div className="flex items-center gap-4 font-mono-tab text-right shrink-0">
                            <div>
                                <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Cloudbase</div>
                                <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                                    {selectedHour.lclAslFt != null
                                        ? `${selectedHour.lclAslFt.toLocaleString()} ft`
                                        : selectedHour.lclFt != null
                                            ? `${selectedHour.lclFt.toLocaleString()} ft`
                                            : '—'}
                                </div>
                            </div>
                            <div>
                                <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Mixing Top</div>
                                <div className="text-sm font-semibold" style={{ color: 'var(--marg)' }}>
                                    {selectedHour.blhFt != null
                                        ? `${selectedHour.blhFt.toLocaleString()} ft`
                                        : '—'}
                                </div>
                            </div>
                        </div>
                    </div>

                    <div className="lg:col-span-4">
                        <TacticalCompass
                            windDirections={site?.windDirections}
                            windDirectionsKnown={windDirectionsKnown}
                            windDirDeg={selectedHour.dir ?? selectedHour.windDirection}
                            windDirCardinal={selectedHour.dirCardinal || selectedHour.windDirectionCardinal}
                            windSpeedMph={selWind}
                            windGustMph={selGust}
                            windShear={selectedHour.windShear}
                            className="h-full"
                        />
                    </div>
                </div>
            )}
        </section>
    );
}

export default memo(WindyMeteogram);
