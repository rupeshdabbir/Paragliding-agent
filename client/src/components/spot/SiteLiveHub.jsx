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
    Plus,
    Send,
    Users,
    CheckCircle2,
    Clock,
} from 'lucide-react';
import WindGustReadout from '../WindGustReadout.jsx';
import { toast } from '../UpdateToast.jsx';

const CALLSIGN_STORAGE_KEY = 'skypilot_pilot_callsign';
const CARDINAL_DIRS = ['', 'N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

const STATUS_OPTIONS = [
    { value: 'FLYABLE', label: '✓ Flyable', short: 'Flyable', badgeCls: 'badge-go' },
    { value: 'PARAWAITING', label: '⏳ Parawaiting', short: 'Parawaiting', badgeCls: 'badge-marg' },
    { value: 'BLOWN_OUT', label: '✕ Blown Out', short: 'Blown Out', badgeCls: 'badge-nogo' },
    { value: 'INFO', label: 'ℹ Update', short: 'Update', badgeCls: 'badge-accent' },
];

function getStatusMeta(status) {
    return STATUS_OPTIONS.find((s) => s.value === status) || {
        value: 'INFO',
        label: 'Quiet',
        short: 'Quiet',
        badgeCls: 'sp-elevated',
    };
}

function getForecastRatingBadge(rating) {
    if (rating === 'GO') return { text: 'GO', cls: 'badge-go' };
    if (rating === 'MARGINAL') return { text: 'MARG', cls: 'badge-marg' };
    if (rating === 'NO_GO') return { text: 'NO-GO', cls: 'badge-nogo' };
    return { text: '—', cls: 'sp-elevated' };
}

function readStoredCallsign() {
    try {
        return localStorage.getItem(CALLSIGN_STORAGE_KEY) || '';
    } catch {
        return '';
    }
}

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
    if (/scripps|46254/i.test(name)) return 'Scripps Buoy';
    return name.split(/[·(]/)[0].trim();
}

function appendCacheBuster(url, ts) {
    if (!url) return '';
    return `${url}${url.includes('?') ? '&' : '?'}t=${ts}`;
}

function formatRelativeAge(report) {
    const mins = report?.ageMinutes;
    if (typeof mins === 'number' && Number.isFinite(mins)) {
        if (mins < 1) return 'just now';
        if (mins < 60) return `${Math.round(mins)}m ago`;
        const hrs = Math.round(mins / 60);
        return `${hrs}h ago`;
    }
    if (report?.createdAt) {
        const diffMin = Math.max(0, Math.round((Date.now() - Date.parse(report.createdAt)) / 60_000));
        if (diffMin < 1) return 'just now';
        if (diffMin < 60) return `${diffMin}m ago`;
        return `${Math.round(diffMin / 60)}h ago`;
    }
    return 'recent';
}

/**
 * Calm, Apple-Grade "Live at Launch" 3-Pillar Ground-Truth Hub (`SiteLiveHub.jsx`)
 * - Works across ALL 2,366+ launches: 8 US hubs include Cams/Sensors + Pilot Feed; every launch has live Community Pilot Feed.
 * - Default collapsed state: slim single bar (`min-h-[52px]`, 0px horizontal overflow at 390px) with live sensor pills,
 *   live pilot ground pulse, and tactile lens toggles (`Live Cams`, `Sensors`, `Pilot Feed`).
 * - Expanding `Pilot Feed` reveals the 3-Pillar Ground-Truth Comparison Strip (Forecast vs Live Cam/Sensor vs Pilots on Launch),
 *   1-Tap Launch Check-In Composer (`POST /api/pilot-feed/:siteId`), and newest-first Live Reports Feed.
 */
function SiteLiveHub({
    feed,
    site = null,
    selectedHour = null,
    dayRating = null,
    observation = null,
    onPilotFeedUpdated,
}) {
    const [activeLens, setActiveLens] = useState(null); // null | 'cams' | 'sensors' | 'pilotFeed'
    const [selectedCamId, setSelectedCamId] = useState(null);
    const [frameRefreshTs, setFrameRefreshTs] = useState(() => Date.now());
    const [imgErrorCamId, setImgErrorCamId] = useState(null);

    // 1-Tap Launch Check-In Composer state
    const [composerOpen, setComposerOpen] = useState(false);
    const [reportStatus, setReportStatus] = useState('FLYABLE');
    const [pilotName, setPilotName] = useState(readStoredCallsign);
    const [windMph, setWindMph] = useState('');
    const [windDir, setWindDir] = useState('');
    const [wingsInAir, setWingsInAir] = useState('');
    const [note, setNote] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [submitError, setSubmitError] = useState(null);

    const cams = useMemo(() => (Array.isArray(feed?.cams) ? feed.cams : []), [feed?.cams]);
    const sensors = useMemo(() => (Array.isArray(feed?.sensors) ? feed.sensors : []), [feed?.sensors]);
    const pilotFeed = feed?.pilotFeed || null;
    const reports = useMemo(
        () => (Array.isArray(pilotFeed?.reports) ? pilotFeed.reports : []),
        [pilotFeed?.reports]
    );
    const totalReports24h = Number(pilotFeed?.totalReports24h ?? reports.length ?? 0);
    const canonicalSiteId = site?.id || pilotFeed?.siteId || feed?.id || '';

    // Reset open lens / composer when switching sites
    useEffect(() => {
        setActiveLens(null);
        setComposerOpen(false);
        setSubmitError(null);
        setSelectedCamId(cams[0]?.id || null);
        setImgErrorCamId(null);
        setFrameRefreshTs(Date.now());
    }, [canonicalSiteId]); // eslint-disable-line react-hooks/exhaustive-deps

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
    const primarySensorPill = liveGlancePills[0] || null;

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

    const handlePostCheckIn = async (e) => {
        e.preventDefault();
        if (!canonicalSiteId || submitting) return;

        const cleanNote = note.trim();
        if (cleanNote.length < 2) {
            setSubmitError('Add a quick note from launch (at least 2 characters).');
            return;
        }

        setSubmitting(true);
        setSubmitError(null);

        const cleanCallsign = pilotName.trim();
        if (cleanCallsign) {
            try {
                localStorage.setItem(CALLSIGN_STORAGE_KEY, cleanCallsign);
            } catch {
                // Ignore storage quota errors
            }
        }

        const payload = {
            siteName: site?.name || undefined,
            status: reportStatus,
            note: cleanNote,
        };
        if (cleanCallsign) payload.pilotName = cleanCallsign;
        if (windMph !== '' && Number.isFinite(Number(windMph))) payload.windMph = Number(windMph);
        if (windDir) payload.windDir = windDir;
        if (wingsInAir !== '' && Number.isFinite(Number(wingsInAir))) payload.wingsInAir = Math.round(Number(wingsInAir));

        try {
            const res = await fetch(`/api/pilot-feed/${encodeURIComponent(canonicalSiteId)}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                throw new Error(data?.error || `Could not post launch report (${res.status})`);
            }

            if (data?.pilotFeed) {
                onPilotFeedUpdated?.(data.pilotFeed);
            }
            setNote('');
            setWindMph('');
            setWindDir('');
            setWingsInAir('');
            setComposerOpen(false);
            toast.success('Live launch report posted!');
        } catch (err) {
            setSubmitError(err.message || 'Unable to post launch report.');
        } finally {
            setSubmitting(false);
        }
    };

    const forecastBadge = getForecastRatingBadge(selectedHour?.flyability || selectedHour?.rating || dayRating);
    const consensusMeta = pilotFeed?.consensusStatus ? getStatusMeta(pilotFeed.consensusStatus) : null;
    const forecastWindMph = selectedHour?.wind ?? selectedHour?.windSpeed10m ?? null;
    const forecastGustMph = selectedHour?.gust ?? selectedHour?.windGusts ?? forecastWindMph;
    const forecastDir = selectedHour?.dirCardinal || selectedHour?.windDirectionCardinal || '';
    const forecastDeg = selectedHour?.dir ?? selectedHour?.windDirection ?? null;

    return (
        <section
            id="live-hub"
            className="sp-card rounded-2xl overflow-hidden min-w-0 max-w-full stagger-2"
            aria-label="Live at Launch Hub"
        >
            {/* Slim Default Bar (~52px, zero horizontal overflow at 390px) */}
            <div className="px-3 sm:px-4 py-2.5 min-h-[52px] flex flex-wrap items-center justify-between gap-2 min-w-0 max-w-full">
                {/* Left: Live Dot + Micro-Label + Sensor Glance Pills + Pilot Ground Pulse */}
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0 max-w-full">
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

                    {liveGlancePills.length > 0 && (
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
                    )}

                    {pilotFeed?.groundPulse ? (
                        <button
                            type="button"
                            onClick={() => toggleLens('pilotFeed')}
                            className="press px-2.5 py-0.5 rounded-full text-[11px] inline-flex items-center gap-1.5 max-w-[260px] sm:max-w-[360px] min-w-0"
                            style={{
                                background: 'var(--go-soft)',
                                border: '1px solid var(--go-border)',
                                color: 'var(--text-primary)',
                            }}
                            title={pilotFeed.groundPulse}
                        >
                            <Users size={11} style={{ color: 'var(--go)' }} className="shrink-0" />
                            <span className="truncate">
                                <strong style={{ color: 'var(--go)' }}>Pilots:</strong> {pilotFeed.groundPulse}
                            </span>
                        </button>
                    ) : liveGlancePills.length === 0 ? (
                        <span className="text-xs font-medium truncate max-w-full" style={{ color: 'var(--text-secondary)' }}>
                            {feed.hubName || 'Ground-Truth Check-Ins & Launch Pulse'}
                        </span>
                    ) : null}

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

                {/* Right: Tactile Lens Toggles */}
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
                            <span>Sensors</span>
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

                    <button
                        type="button"
                        onClick={() => toggleLens('pilotFeed')}
                        aria-expanded={activeLens === 'pilotFeed'}
                        className="press px-2 sm:px-2.5 py-1.5 rounded-xl text-[11.5px] sm:text-xs font-semibold inline-flex items-center gap-1.5"
                        style={{
                            background: activeLens === 'pilotFeed' ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                            border: `1px solid ${activeLens === 'pilotFeed' ? 'var(--accent-border)' : 'var(--border-hairline)'}`,
                            color: activeLens === 'pilotFeed' ? 'var(--accent)' : 'var(--text-primary)',
                        }}
                    >
                        <MessageSquare size={13} />
                        <span>Pilot Feed</span>
                        <span
                            className="font-mono-tab text-[10.5px] px-1.5 py-0.2 rounded-full font-semibold"
                            style={
                                totalReports24h > 0
                                    ? {
                                        background: 'var(--go-soft)',
                                        color: 'var(--go)',
                                        border: '1px solid var(--go-border)',
                                    }
                                    : {
                                        background: 'var(--accent-soft)',
                                        color: 'var(--accent)',
                                        border: '1px solid var(--accent-border)',
                                    }
                            }
                        >
                            {totalReports24h > 0 ? totalReports24h : 'Check In'}
                        </span>
                    </button>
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
                        <div className="p-3.5 sm:p-4 space-y-3.5">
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

                            {/* LENS 2: SENSORS */}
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
                                            aria-label="Collapse Sensors"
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

                            {/* LENS 3: LIVE 3-PILLAR GROUND-TRUTH PILOT FEED */}
                            {activeLens === 'pilotFeed' && (
                                <div className="space-y-3.5">
                                    {/* Header + "+ Report from Launch" Toggle */}
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex flex-wrap items-center gap-2 text-xs">
                                            <Users size={14} style={{ color: 'var(--go)' }} />
                                            <span className="font-semibold font-display" style={{ color: 'var(--text-primary)' }}>
                                                Ground-Truth Pilot Feed
                                            </span>
                                            <span className="font-mono-tab text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                                {totalReports24h} report{totalReports24h === 1 ? '' : 's'} in 24h
                                            </span>
                                        </div>

                                        <div className="flex items-center gap-1.5">
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setSubmitError(null);
                                                    setComposerOpen((v) => !v);
                                                }}
                                                className="press px-3 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
                                                style={{
                                                    background: composerOpen ? 'var(--bg-subtle)' : 'var(--accent-solid)',
                                                    color: composerOpen ? 'var(--text-primary)' : '#ffffff',
                                                    border: composerOpen ? '1px solid var(--border-strong)' : '1px solid transparent',
                                                }}
                                            >
                                                <Plus size={13} />
                                                <span>{composerOpen ? 'Cancel Report' : 'Report from Launch'}</span>
                                            </button>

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
                                    </div>

                                    {/* 1. 3-Pillar Ground-Truth Comparison Strip */}
                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                        {/* Pillar 1: Forecast */}
                                        <div className="sp-elevated rounded-xl px-3.5 py-2.5 space-y-1.5 min-w-0">
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="text-[10px] font-bold uppercase tracking-[0.08em]" style={{ color: 'var(--text-muted)' }}>
                                                    1 · Forecast
                                                </span>
                                                <span className={`${forecastBadge.cls} px-2 py-0.5 rounded-full text-[10px] font-bold font-mono-tab`}>
                                                    {forecastBadge.text}
                                                </span>
                                            </div>
                                            {forecastWindMph != null ? (
                                                <WindGustReadout
                                                    variant="inline"
                                                    windMph={forecastWindMph}
                                                    gustMph={forecastGustMph}
                                                    windDir={forecastDir}
                                                    windDeg={forecastDeg}
                                                />
                                            ) : (
                                                <div className="text-xs font-mono-tab" style={{ color: 'var(--text-secondary)' }}>
                                                    Forecast synced
                                                </div>
                                            )}
                                        </div>

                                        {/* Pillar 2: Live Cam / Sensor / METAR */}
                                        <div className="sp-elevated rounded-xl px-3.5 py-2.5 space-y-1.5 min-w-0">
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="text-[10px] font-bold uppercase tracking-[0.08em]" style={{ color: 'var(--text-muted)' }}>
                                                    2 · Live Cam / Sensor
                                                </span>
                                                {cams.length > 0 && (
                                                    <button
                                                        type="button"
                                                        onClick={() => toggleLens('cams')}
                                                        className="press text-[10.5px] font-semibold inline-flex items-center gap-1"
                                                        style={{ color: 'var(--accent)' }}
                                                    >
                                                        <Video size={10} />
                                                        <span>{cams.length} Cam{cams.length === 1 ? '' : 's'}</span>
                                                    </button>
                                                )}
                                            </div>
                                            <div className="text-xs font-mono-tab font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                                                {primarySensorPill ? (
                                                    <>
                                                        {primarySensorPill.label} · {primarySensorPill.windText}
                                                        {primarySensorPill.dir ? ` ${primarySensorPill.dir}` : ''}
                                                    </>
                                                ) : observation?.available ? (
                                                    <>
                                                        {observation.stationId}{' '}
                                                        {observation.windSpeedMph != null
                                                            ? `${Math.round(observation.windSpeedMph)}${observation.windGustMph ? ` G ${Math.round(observation.windGustMph)}` : ''} mph`
                                                            : 'Calm'}
                                                        {observation.windDirCardinal ? ` ${observation.windDirCardinal}` : ''}
                                                    </>
                                                ) : cams.length > 0 ? (
                                                    <button
                                                        type="button"
                                                        onClick={() => toggleLens('cams')}
                                                        className="press underline font-sans font-semibold"
                                                        style={{ color: 'var(--accent)' }}
                                                    >
                                                        View {cams.length} Live Launch Cams →
                                                    </button>
                                                ) : (
                                                    <span className="font-sans font-normal" style={{ color: 'var(--text-muted)' }}>
                                                        No dedicated sensor on launch
                                                    </span>
                                                )}
                                            </div>
                                        </div>

                                        {/* Pillar 3: Pilots on Launch */}
                                        <div className="sp-elevated rounded-xl px-3.5 py-2.5 space-y-1.5 min-w-0">
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="text-[10px] font-bold uppercase tracking-[0.08em]" style={{ color: 'var(--text-muted)' }}>
                                                    3 · Pilots on Launch
                                                </span>
                                                <span className={`${consensusMeta ? consensusMeta.badgeCls : 'sp-card'} px-2 py-0.5 rounded-full text-[10px] font-bold`}>
                                                    {consensusMeta ? consensusMeta.short : 'Quiet'}
                                                </span>
                                            </div>
                                            <div className="text-xs truncate" style={{ color: pilotFeed?.groundPulse ? 'var(--text-primary)' : 'var(--text-muted)' }} title={pilotFeed?.groundPulse || ''}>
                                                {pilotFeed?.groundPulse || 'No launch reports in 24h'}
                                            </div>
                                        </div>
                                    </div>

                                    {/* 2. 1-Tap Inline Launch Check-In Composer */}
                                    <AnimatePresence initial={false}>
                                        {composerOpen && (
                                            <motion.form
                                                key="checkin-composer"
                                                initial={{ opacity: 0, y: -6 }}
                                                animate={{ opacity: 1, y: 0 }}
                                                exit={{ opacity: 0, y: -6 }}
                                                transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                                                onSubmit={handlePostCheckIn}
                                                className="sp-elevated rounded-xl p-3.5 space-y-3"
                                                style={{ borderColor: 'var(--accent-border)' }}
                                            >
                                                {/* Status Radio Pills */}
                                                <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Launch condition status">
                                                    {STATUS_OPTIONS.map((opt) => {
                                                        const active = reportStatus === opt.value;
                                                        return (
                                                            <button
                                                                key={opt.value}
                                                                type="button"
                                                                role="radio"
                                                                aria-checked={active}
                                                                onClick={() => setReportStatus(opt.value)}
                                                                className={`press px-2.5 py-1 rounded-full text-xs font-semibold ${active ? opt.badgeCls : ''}`}
                                                                style={!active ? {
                                                                    background: 'var(--bg-surface)',
                                                                    border: '1px solid var(--border-hairline)',
                                                                    color: 'var(--text-secondary)',
                                                                } : undefined}
                                                            >
                                                                {opt.label}
                                                            </button>
                                                        );
                                                    })}
                                                </div>

                                                {/* Compact Optional Telemetry Row */}
                                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                                    <input
                                                        type="text"
                                                        maxLength={40}
                                                        value={pilotName}
                                                        onChange={(e) => setPilotName(e.target.value)}
                                                        placeholder="Callsign (optional, e.g. Alex · P3)"
                                                        aria-label="Pilot callsign"
                                                        className="px-3 py-2 rounded-xl text-[16px] sm:text-xs outline-none"
                                                        style={{
                                                            background: 'var(--bg-surface)',
                                                            border: '1px solid var(--border-hairline)',
                                                            color: 'var(--text-primary)',
                                                        }}
                                                    />

                                                    <div className="flex items-center gap-1.5">
                                                        <input
                                                            type="number"
                                                            min={0}
                                                            max={100}
                                                            inputMode="numeric"
                                                            value={windMph}
                                                            onChange={(e) => setWindMph(e.target.value)}
                                                            placeholder="Wind mph"
                                                            aria-label="Observed wind speed in mph"
                                                            className="w-full px-3 py-2 rounded-xl text-[16px] sm:text-xs font-mono-tab outline-none min-w-0"
                                                            style={{
                                                                background: 'var(--bg-surface)',
                                                                border: '1px solid var(--border-hairline)',
                                                                color: 'var(--text-primary)',
                                                            }}
                                                        />
                                                        <select
                                                            aria-label="Observed wind direction"
                                                            value={windDir}
                                                            onChange={(e) => setWindDir(e.target.value)}
                                                            className="px-2 py-2 rounded-xl text-[16px] sm:text-xs font-mono-tab outline-none shrink-0"
                                                            style={{
                                                                background: 'var(--bg-surface)',
                                                                border: '1px solid var(--border-hairline)',
                                                                color: 'var(--text-primary)',
                                                            }}
                                                        >
                                                            <option value="">Dir</option>
                                                            {CARDINAL_DIRS.filter(Boolean).map((dir) => (
                                                                <option key={dir} value={dir}>{dir}</option>
                                                            ))}
                                                        </select>
                                                    </div>

                                                    <input
                                                        type="number"
                                                        min={0}
                                                        max={100}
                                                        inputMode="numeric"
                                                        value={wingsInAir}
                                                        onChange={(e) => setWingsInAir(e.target.value)}
                                                        placeholder="Wings in air (optional)"
                                                        aria-label="Number of wings in the air"
                                                        className="px-3 py-2 rounded-xl text-[16px] sm:text-xs font-mono-tab outline-none"
                                                        style={{
                                                            background: 'var(--bg-surface)',
                                                            border: '1px solid var(--border-hairline)',
                                                            color: 'var(--text-primary)',
                                                        }}
                                                    />
                                                </div>

                                                {/* Note Input + Submit */}
                                                <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                                                    <input
                                                        type="text"
                                                        maxLength={280}
                                                        value={note}
                                                        onChange={(e) => {
                                                            setNote(e.target.value);
                                                            if (submitError) setSubmitError(null);
                                                        }}
                                                        placeholder="Cycles coming through, fog lifting, 4 wings up…"
                                                        aria-label="Launch report note"
                                                        className="flex-1 min-w-[200px] px-3 py-2 rounded-xl text-[16px] sm:text-xs outline-none"
                                                        style={{
                                                            background: 'var(--bg-surface)',
                                                            border: '1px solid var(--border-hairline)',
                                                            color: 'var(--text-primary)',
                                                        }}
                                                    />
                                                    <button
                                                        type="submit"
                                                        disabled={submitting || note.trim().length < 2}
                                                        className="press px-4 py-2 rounded-xl text-xs font-semibold shrink-0 inline-flex items-center gap-1.5 disabled:opacity-50"
                                                        style={{ background: 'var(--accent-solid)', color: '#ffffff' }}
                                                    >
                                                        {submitting ? <RefreshCw size={12} className="animate-spin" /> : <Send size={12} />}
                                                        <span>Post Live Report</span>
                                                    </button>
                                                </div>

                                                {submitError && (
                                                    <div className="text-xs flex items-center gap-1.5" style={{ color: 'var(--nogo)' }}>
                                                        <AlertTriangle size={12} className="shrink-0" />
                                                        <span>{submitError}</span>
                                                    </div>
                                                )}
                                            </motion.form>
                                        )}
                                    </AnimatePresence>

                                    {/* 3. Live Reports Feed */}
                                    {reports.length > 0 ? (
                                        <div
                                            className="rounded-xl overflow-hidden border divide-y"
                                            style={{
                                                borderColor: 'var(--border-hairline)',
                                                background: 'var(--bg-surface)',
                                            }}
                                        >
                                            {reports.map((report) => {
                                                const stMeta = getStatusMeta(report.status);
                                                const isTelegram = report.source === 'telegram';
                                                const telegramHref = report.url || (pilotFeed?.telegramChannel ? `https://t.me/s/${pilotFeed.telegramChannel}` : null);
                                                return (
                                                    <div
                                                        key={report.id}
                                                        className="px-3.5 py-2.5 space-y-1.5"
                                                        style={{ borderColor: 'var(--border-hairline)' }}
                                                    >
                                                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                                            <div className="flex flex-wrap items-center gap-1.5">
                                                                <span className={`${stMeta.badgeCls} px-2 py-0.5 rounded-full font-bold text-[10px]`}>
                                                                    {stMeta.short}
                                                                </span>
                                                                <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                                                                    {report.pilotName || 'Pilot on launch'}
                                                                </span>
                                                                {isTelegram && telegramHref ? (
                                                                    <a
                                                                        href={telegramHref}
                                                                        target="_blank"
                                                                        rel="noopener noreferrer"
                                                                        className="px-1.5 py-0.5 rounded-md font-mono-tab text-[10px] inline-flex items-center gap-1"
                                                                        style={{
                                                                            background: 'var(--accent-soft)',
                                                                            color: 'var(--accent)',
                                                                            textDecoration: 'none',
                                                                        }}
                                                                    >
                                                                        <span>Telegram{pilotFeed?.telegramChannel ? ` @${pilotFeed.telegramChannel}` : ''}</span>
                                                                        <ExternalLink size={9} />
                                                                    </a>
                                                                ) : (
                                                                    <span
                                                                        className="px-1.5 py-0.5 rounded-md text-[10px] font-medium inline-flex items-center gap-1"
                                                                        style={{
                                                                            background: 'var(--bg-elevated)',
                                                                            color: 'var(--text-muted)',
                                                                        }}
                                                                    >
                                                                        <CheckCircle2 size={9} style={{ color: 'var(--go)' }} />
                                                                        <span>Launch Check-In</span>
                                                                    </span>
                                                                )}
                                                            </div>

                                                            <div className="flex items-center gap-2 font-mono-tab text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                                                {report.windMph != null && (
                                                                    <span style={{ color: 'var(--text-secondary)' }}>
                                                                        {Math.round(report.windMph)} mph{report.windDir ? ` ${report.windDir}` : ''}
                                                                    </span>
                                                                )}
                                                                {report.wingsInAir != null && (
                                                                    <span style={{ color: 'var(--go)' }}>
                                                                        {report.wingsInAir} wing{report.wingsInAir === 1 ? '' : 's'}
                                                                    </span>
                                                                )}
                                                                <span className="inline-flex items-center gap-1">
                                                                    <Clock size={10} />
                                                                    {formatRelativeAge(report)}
                                                                </span>
                                                            </div>
                                                        </div>

                                                        <p className="text-xs leading-relaxed m-0" style={{ color: 'var(--text-secondary)' }}>
                                                            {report.note}
                                                        </p>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    ) : (
                                        <div className="sp-elevated rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                                            <span style={{ color: 'var(--text-secondary)' }}>
                                                No pilot reports from launch today yet — tap <strong>&lsquo;Report from Launch&rsquo;</strong> if you&rsquo;re on site!
                                            </span>
                                            {pilotFeed?.telegramChannel && (
                                                <a
                                                    href={`https://t.me/s/${pilotFeed.telegramChannel}`}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    className="inline-flex items-center gap-1 font-semibold"
                                                    style={{ color: 'var(--accent)', textDecoration: 'none' }}
                                                >
                                                    <span>@{pilotFeed.telegramChannel} on Telegram</span>
                                                    <ExternalLink size={11} />
                                                </a>
                                            )}
                                        </div>
                                    )}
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
