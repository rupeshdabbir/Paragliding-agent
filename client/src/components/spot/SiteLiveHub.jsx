import { memo, useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
    Video,
    Radio,
    MessageSquare,
    ExternalLink,
    RefreshCw,
    X,
    AlertTriangle,
    Wind,
} from 'lucide-react';

function extractSensorReading(sensor) {
    if (!sensor || typeof sensor !== 'object') return null;
    const src = sensor.live && typeof sensor.live === 'object' ? sensor.live : sensor;
    const spd = src.windSpeedMph ?? src.speedMph ?? null;
    const gust = src.windGustMph ?? src.gustMph ?? null;
    if (spd == null && gust == null) return null;
    return {
        spd: spd != null ? Math.round(Number(spd)) : null,
        gust: gust != null ? Math.round(Number(gust)) : null,
        dirCardinal: src.windDirCardinal ?? src.dirCardinal ?? null,
        dirDeg: src.windDirDeg ?? src.dirDeg ?? null,
        ageMinutes: src.ageMinutes ?? null,
        waveHeightFt: src.waveHeightFt ?? null,
    };
}

function formatSpacedWind(reading) {
    if (!reading) return null;
    if (reading.spd != null && reading.gust != null && reading.gust > reading.spd) {
        return `${reading.spd} G ${reading.gust} mph`;
    }
    if (reading.spd != null) return `${reading.spd} mph`;
    if (reading.gust != null) return `G ${reading.gust} mph`;
    return null;
}

function shortSensorLabel(name = '') {
    if (/sharp park/i.test(name)) return 'Sharp Park';
    if (/farallones|46026/i.test(name)) return 'Buoy 46026';
    return name.split(/[·(]/)[0].trim();
}

function appendCacheBuster(url, ts) {
    if (!url) return '';
    return `${url}${url.includes('?') ? '&' : '?'}t=${ts}`;
}

/**
 * Calm, Apple-Grade "Live at Launch" Hub (`SiteLiveHub.jsx`)
 * - Renders nothing (`return null`) when a site has no custom live feed (`!feed?.available`).
 * - Default collapsed state: single slim bar (~60px) with live sensor glance pills + 3 lens toggles.
 * - Expanding opens ONE focused lens at a time (Live Cams / Bluff Sensors / Pilot Feed) with
 *   lazy YouTube iframe mounting (0 background bandwidth when collapsed).
 */
function SiteLiveHub({ feed }) {
    const [activeLens, setActiveLens] = useState(null); // null | 'cams' | 'sensors' | 'pilot'
    const [selectedCamId, setSelectedCamId] = useState(null);
    const [frameRefreshTs, setFrameRefreshTs] = useState(() => Date.now());
    const [imgErrorCamId, setImgErrorCamId] = useState(null);

    const cams = useMemo(() => (Array.isArray(feed?.cams) ? feed.cams : []), [feed?.cams]);
    const sensors = useMemo(() => (Array.isArray(feed?.sensors) ? feed.sensors : []), [feed?.sensors]);
    const pilotFeed = feed?.pilotFeed || null;

    // Reset open lens / selected cam when switching sites
    useEffect(() => {
        setActiveLens(null);
        setSelectedCamId(cams[0]?.id || null);
        setImgErrorCamId(null);
        setFrameRefreshTs(Date.now());
    }, [feed?.id]); // eslint-disable-line react-hooks/exhaustive-deps

    // Compute up to 2 compact live sensor glance pills for the collapsed bar
    const liveGlancePills = useMemo(() => {
        const pills = [];
        for (const sensor of sensors) {
            const reading = extractSensorReading(sensor);
            const windText = formatSpacedWind(reading);
            if (!windText) continue;
            pills.push({
                id: sensor.id || sensor.name,
                label: shortSensorLabel(sensor.name),
                windText,
                dir: reading.dirCardinal || null,
            });
            if (pills.length >= 2) break;
        }
        return pills;
    }, [sensors]);

    if (!feed?.available) return null;

    const activeCam = cams.find((c) => c.id === selectedCamId) || cams[0] || null;

    const toggleLens = (lens) => {
        setActiveLens((prev) => {
            const next = prev === lens ? null : lens;
            if (next === 'cams') {
                setFrameRefreshTs(Date.now());
                setImgErrorCamId(null);
            }
            return next;
        });
    };

    const handleSelectCam = (camId) => {
        setSelectedCamId(camId);
        setImgErrorCamId(null);
        setFrameRefreshTs(Date.now());
    };

    return (
        <section
            className="sp-card rounded-2xl overflow-hidden min-w-0 max-w-full stagger-2"
            aria-label="Live at Launch Hub"
        >
            {/* Slim Default Bar (~60px) */}
            <div className="px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5 min-w-0 max-w-full">
                {/* Left: Live Dot + Micro-Label + Live Glance Pills + Credit */}
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2.5 min-w-0 max-w-full">
                    <span className="inline-flex items-center gap-1.5 shrink-0">
                        <span
                            className="w-2 h-2 rounded-full live-dot shrink-0"
                            style={{ background: 'var(--go)' }}
                            aria-hidden="true"
                        />
                        <span
                            className="text-[10.5px] font-bold uppercase tracking-[0.09em]"
                            style={{ color: 'var(--text-primary)' }}
                        >
                            Live at Launch
                        </span>
                    </span>

                    {liveGlancePills.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
                            {liveGlancePills.map((pill) => (
                                <button
                                    key={pill.id}
                                    type="button"
                                    onClick={() => toggleLens('sensors')}
                                    className="press px-2 py-0.5 rounded-full text-[11px] font-mono-tab inline-flex items-center gap-1 sp-elevated hover:border-[var(--border-strong)] max-w-full truncate"
                                    style={{ color: 'var(--text-primary)' }}
                                    title="Inspect local bluff sensors"
                                >
                                    <span className="font-sans font-medium truncate" style={{ color: 'var(--text-secondary)' }}>
                                        {pill.label}
                                    </span>
                                    <span className="font-semibold shrink-0">{pill.windText}</span>
                                    {pill.dir && (
                                        <span className="shrink-0" style={{ color: 'var(--accent)' }}>{pill.dir}</span>
                                    )}
                                </button>
                            ))}
                        </div>
                    ) : (
                        <span className="text-xs font-medium truncate max-w-full" style={{ color: 'var(--text-secondary)' }}>
                            {feed.hubName || 'Local Cams & Bluff Sensors'}
                        </span>
                    )}

                    {feed.hubUrl && (
                        <a
                            href={feed.hubUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="hidden md:inline-flex items-center gap-1 text-[11px] font-medium transition-colors hover:text-[var(--accent)]"
                            style={{ color: 'var(--text-muted)', textDecoration: 'none' }}
                        >
                            <span>{feed.hubCredit || 'Live Hub'}</span>
                            <ExternalLink size={10} />
                        </a>
                    )}
                </div>

                {/* Right: 3 Tactile Lens Toggles */}
                <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
                    {cams.length > 0 && (
                        <button
                            type="button"
                            onClick={() => toggleLens('cams')}
                            aria-expanded={activeLens === 'cams'}
                            className="press px-2 sm:px-2.5 py-1.5 rounded-xl text-[11.5px] sm:text-xs font-semibold inline-flex items-center gap-1.5"
                            style={{
                                background: activeLens === 'cams' ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                                border: `1px solid ${activeLens === 'cams' ? 'var(--accent-border)' : 'var(--border-hairline)'}`,
                                color: activeLens === 'cams' ? 'var(--accent)' : 'var(--text-primary)',
                            }}
                        >
                            <Video size={13} />
                            <span>Live Cams</span>
                            <span
                                className="font-mono-tab text-[10.5px] px-1.5 py-0.2 rounded-full"
                                style={{
                                    background: 'var(--bg-surface)',
                                    color: activeLens === 'cams' ? 'var(--accent)' : 'var(--text-muted)',
                                }}
                            >
                                {cams.length}
                            </span>
                        </button>
                    )}

                    {sensors.length > 0 && (
                        <button
                            type="button"
                            onClick={() => toggleLens('sensors')}
                            aria-expanded={activeLens === 'sensors'}
                            className="press px-2 sm:px-2.5 py-1.5 rounded-xl text-[11.5px] sm:text-xs font-semibold inline-flex items-center gap-1.5"
                            style={{
                                background: activeLens === 'sensors' ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                                border: `1px solid ${activeLens === 'sensors' ? 'var(--accent-border)' : 'var(--border-hairline)'}`,
                                color: activeLens === 'sensors' ? 'var(--accent)' : 'var(--text-primary)',
                            }}
                        >
                            <Radio size={13} />
                            <span>Bluff Sensors</span>
                            <span
                                className="font-mono-tab text-[10.5px] px-1.5 py-0.2 rounded-full"
                                style={{
                                    background: 'var(--bg-surface)',
                                    color: activeLens === 'sensors' ? 'var(--accent)' : 'var(--text-muted)',
                                }}
                            >
                                {sensors.length}
                            </span>
                        </button>
                    )}

                    {pilotFeed && (
                        <button
                            type="button"
                            onClick={() => toggleLens('pilot')}
                            aria-expanded={activeLens === 'pilot'}
                            className="press px-2 sm:px-2.5 py-1.5 rounded-xl text-[11.5px] sm:text-xs font-semibold inline-flex items-center gap-1.5"
                            style={{
                                background: activeLens === 'pilot' ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                                border: `1px solid ${activeLens === 'pilot' ? 'var(--accent-border)' : 'var(--border-hairline)'}`,
                                color: activeLens === 'pilot' ? 'var(--accent)' : 'var(--text-primary)',
                            }}
                        >
                            <MessageSquare size={13} />
                            <span>Pilot Feed</span>
                            {pilotFeed.status === 'coming_soon' && (
                                <span
                                    className="text-[10px] font-semibold px-1.5 py-0.2 rounded-full"
                                    style={{
                                        background: 'var(--bg-surface)',
                                        color: 'var(--text-muted)',
                                    }}
                                >
                                    Soon
                                </span>
                            )}
                        </button>
                    )}
                </div>
            </div>

            {/* Smoothly Expanding Focused Stage (ONLY 1 Lens Open at a Time) */}
            <AnimatePresence initial={false}>
                {activeLens && (
                    <motion.div
                        key={activeLens}
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                        className="overflow-hidden border-t"
                        style={{ borderColor: 'var(--border-hairline)' }}
                    >
                        <div className="p-3.5 sm:p-4 space-y-3">
                            {/* LENS 1: LIVE CAMS */}
                            {activeLens === 'cams' && activeCam && (
                                <>
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                            {cams.map((cam) => {
                                                const isSel = cam.id === activeCam.id;
                                                return (
                                                    <button
                                                        key={cam.id}
                                                        type="button"
                                                        onClick={() => handleSelectCam(cam.id)}
                                                        className="press px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap"
                                                        style={{
                                                            background: isSel ? 'var(--bg-surface)' : 'var(--bg-subtle)',
                                                            border: `1px solid ${isSel ? 'var(--accent-border)' : 'var(--border-hairline)'}`,
                                                            color: isSel ? 'var(--text-primary)' : 'var(--text-secondary)',
                                                            fontWeight: isSel ? 600 : 500,
                                                        }}
                                                    >
                                                        {cam.label}
                                                    </button>
                                                );
                                            })}
                                        </div>

                                        <button
                                            type="button"
                                            onClick={() => setActiveLens(null)}
                                            aria-label="Collapse Live Cams"
                                            className="press p-1.5 rounded-lg"
                                            style={{ color: 'var(--text-muted)' }}
                                        >
                                            <X size={15} />
                                        </button>
                                    </div>

                                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                                        {/* 16:9 Theater Frame */}
                                        <div
                                            className="lg:col-span-8 aspect-video rounded-xl overflow-hidden relative flex items-center justify-center"
                                            style={{
                                                background: 'var(--bg-canvas)',
                                                border: '1px solid var(--border-hairline)',
                                            }}
                                        >
                                            {activeCam.type === 'youtube' ? (
                                                <iframe
                                                    key={activeCam.id}
                                                    src={activeCam.embedUrl}
                                                    title={activeCam.label}
                                                    className="w-full h-full border-0 block"
                                                    allow="autoplay; encrypted-media; picture-in-picture"
                                                    allowFullScreen
                                                    loading="lazy"
                                                />
                                            ) : imgErrorCamId === activeCam.id ? (
                                                <div className="p-6 text-center space-y-2.5">
                                                    <AlertTriangle size={20} style={{ color: 'var(--marg)' }} className="mx-auto" />
                                                    <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                                                        Live still frame temporarily unavailable
                                                    </div>
                                                    <div className="flex items-center justify-center gap-2">
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                setImgErrorCamId(null);
                                                                setFrameRefreshTs(Date.now());
                                                            }}
                                                            className="press px-3 py-1.5 rounded-lg text-xs font-semibold sp-elevated inline-flex items-center gap-1"
                                                            style={{ color: 'var(--text-primary)' }}
                                                        >
                                                            <RefreshCw size={11} /> Retry Frame
                                                        </button>
                                                        {activeCam.watchUrl && (
                                                            <a
                                                                href={activeCam.watchUrl}
                                                                target="_blank"
                                                                rel="noopener noreferrer"
                                                                className="press px-3 py-1.5 rounded-lg text-xs font-semibold badge-accent inline-flex items-center gap-1"
                                                                style={{ textDecoration: 'none' }}
                                                            >
                                                                Open Source <ExternalLink size={11} />
                                                            </a>
                                                        )}
                                                    </div>
                                                </div>
                                            ) : (
                                                <img
                                                    key={`${activeCam.id}-${frameRefreshTs}`}
                                                    src={appendCacheBuster(activeCam.imageUrl, frameRefreshTs)}
                                                    alt={activeCam.label}
                                                    onError={() => setImgErrorCamId(activeCam.id)}
                                                    className="w-full h-full object-contain block"
                                                />
                                            )}
                                        </div>

                                        {/* Camera Details & Actions */}
                                        <div className="lg:col-span-4 sp-elevated rounded-xl p-4 space-y-3">
                                            <div className="space-y-1">
                                                <div className="text-[10.5px] font-bold uppercase tracking-wider" style={{ color: 'var(--accent)' }}>
                                                    {activeCam.type === 'youtube' ? 'Live Stream' : 'Live Still Camera'}
                                                </div>
                                                <div className="text-sm font-semibold font-display" style={{ color: 'var(--text-primary)' }}>
                                                    {activeCam.label}
                                                </div>
                                                {activeCam.sublabel && (
                                                    <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                                                        {activeCam.sublabel}
                                                    </div>
                                                )}
                                            </div>

                                            <div className="flex flex-wrap gap-2 pt-1">
                                                {activeCam.type === 'image' && (
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setImgErrorCamId(null);
                                                            setFrameRefreshTs(Date.now());
                                                        }}
                                                        className="press px-3 py-1.5 rounded-xl text-xs font-semibold sp-card hover:border-[var(--border-strong)] inline-flex items-center gap-1.5"
                                                        style={{ color: 'var(--text-primary)' }}
                                                    >
                                                        <RefreshCw size={12} />
                                                        <span>Refresh Frame</span>
                                                    </button>
                                                )}
                                                {activeCam.watchUrl && (
                                                    <a
                                                        href={activeCam.watchUrl}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        className="press px-3 py-1.5 rounded-xl text-xs font-semibold badge-accent inline-flex items-center gap-1.5"
                                                        style={{ textDecoration: 'none' }}
                                                    >
                                                        <span>Open Source</span>
                                                        <ExternalLink size={12} />
                                                    </a>
                                                )}
                                            </div>

                                            {feed.hubUrl && (
                                                <div
                                                    className="pt-2.5 border-t text-[11.5px] flex items-center justify-between"
                                                    style={{ borderColor: 'var(--border-hairline)', color: 'var(--text-muted)' }}
                                                >
                                                    <span>Curated via {feed.hubCredit || feed.hubName}</span>
                                                    <a
                                                        href={feed.hubUrl}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        className="inline-flex items-center gap-1 font-medium"
                                                        style={{ color: 'var(--accent)', textDecoration: 'none' }}
                                                    >
                                                        <span>Hub</span>
                                                        <ExternalLink size={10} />
                                                    </a>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </>
                            )}

                            {/* LENS 2: BLUFF SENSORS */}
                            {activeLens === 'sensors' && (
                                <>
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-2 text-xs">
                                            <Wind size={14} style={{ color: 'var(--accent)' }} />
                                            <span className="font-semibold font-display" style={{ color: 'var(--text-primary)' }}>
                                                Local Bluff &amp; Offshore Wind Sensors
                                            </span>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => setActiveLens(null)}
                                            aria-label="Collapse Bluff Sensors"
                                            className="press p-1.5 rounded-lg"
                                            style={{ color: 'var(--text-muted)' }}
                                        >
                                            <X size={15} />
                                        </button>
                                    </div>

                                    <div
                                        className="grid grid-cols-1 md:grid-cols-2 rounded-xl overflow-hidden border"
                                        style={{ borderColor: 'var(--border-hairline)' }}
                                    >
                                        {sensors.map((sensor, idx) => {
                                            const reading = extractSensorReading(sensor);
                                            const windText = formatSpacedWind(reading);
                                            const isCaution = /caution|rotor/i.test(sensor.note || '');
                                            return (
                                                <div
                                                    key={sensor.id || sensor.name || idx}
                                                    className="p-3.5 space-y-1.5"
                                                    style={{
                                                        background: 'var(--bg-surface)',
                                                        borderBottom: '1px solid var(--border-hairline)',
                                                        borderRight: idx % 2 === 0 ? '1px solid var(--border-hairline)' : undefined,
                                                    }}
                                                >
                                                    <div className="flex items-start justify-between gap-2">
                                                        <div className="min-w-0">
                                                            <div className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                                                                {sensor.name}
                                                            </div>
                                                            {sensor.role && (
                                                                <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                                                    {sensor.role}
                                                                </div>
                                                            )}
                                                        </div>

                                                        <div className="text-right shrink-0">
                                                            {windText ? (
                                                                <>
                                                                    <div className="text-xs font-semibold font-mono-tab" style={{ color: 'var(--text-primary)' }}>
                                                                        {windText}
                                                                    </div>
                                                                    <div className="text-[10.5px] font-mono-tab" style={{ color: 'var(--accent)' }}>
                                                                        {reading.dirCardinal || ''}
                                                                        {reading.ageMinutes != null ? ` · ${reading.ageMinutes}m ago` : ''}
                                                                    </div>
                                                                </>
                                                            ) : (
                                                                <span
                                                                    className="text-[10.5px] px-2 py-0.5 rounded-full font-medium"
                                                                    style={{
                                                                        background: 'var(--bg-subtle)',
                                                                        color: 'var(--text-muted)',
                                                                    }}
                                                                >
                                                                    Live Graph
                                                                </span>
                                                            )}
                                                        </div>
                                                    </div>

                                                    {sensor.note && (
                                                        <div
                                                            className="text-[11.5px] leading-snug flex items-start gap-1.5"
                                                            style={{ color: isCaution ? 'var(--marg)' : 'var(--text-secondary)' }}
                                                        >
                                                            {isCaution && <AlertTriangle size={12} className="shrink-0 mt-0.5" />}
                                                            <span>{sensor.note}</span>
                                                        </div>
                                                    )}

                                                    {sensor.url && (
                                                        <div className="pt-0.5">
                                                            <a
                                                                href={sensor.url}
                                                                target="_blank"
                                                                rel="noopener noreferrer"
                                                                className="inline-flex items-center gap-1 text-[11px] font-semibold"
                                                                style={{ color: 'var(--accent)', textDecoration: 'none' }}
                                                            >
                                                                <span>Open Live Graph</span>
                                                                <ExternalLink size={10} />
                                                            </a>
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                </>
                            )}

                            {/* LENS 3: PILOT FEED (TELEGRAM NEXT-UPDATE SLOT) */}
                            {activeLens === 'pilot' && pilotFeed && (
                                <div className="space-y-2.5">
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-2 text-xs">
                                            <MessageSquare size={14} style={{ color: 'var(--accent)' }} />
                                            <span className="font-semibold font-display" style={{ color: 'var(--text-primary)' }}>
                                                {pilotFeed.channelName || 'Local Pilot Feed'}
                                            </span>
                                            <span className="badge-accent px-2 py-0.5 rounded-full text-[10.5px] font-semibold">
                                                Coming Next Update
                                            </span>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => setActiveLens(null)}
                                            aria-label="Collapse Pilot Feed"
                                            className="press p-1.5 rounded-lg"
                                            style={{ color: 'var(--text-muted)' }}
                                        >
                                            <X size={15} />
                                        </button>
                                    </div>

                                    <div className="sp-elevated rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
                                        <div className="space-y-1 max-w-xl">
                                            <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                                                Telegram Live Pilot Reports ({pilotFeed.channelName || 'Launch Channel'})
                                            </div>
                                            <p className="text-xs leading-relaxed m-0" style={{ color: 'var(--text-secondary)' }}>
                                                {pilotFeed.description || 'Live Telegram pilot reports & flyability check-ins will stream here automatically in the next update.'}
                                            </p>
                                        </div>
                                        <div className="flex flex-wrap gap-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                            <span className="px-2.5 py-1 rounded-full sp-card">Launch check-ins</span>
                                            <span className="px-2.5 py-1 rounded-full sp-card">Windsock photos</span>
                                            <span className="px-2.5 py-1 rounded-full sp-card">Rotor alerts</span>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </section>
    );
}

export default memo(SiteLiveHub);
