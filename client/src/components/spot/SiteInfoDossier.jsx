import { memo, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    Compass,
    MapPin,
    Navigation,
    Check,
    Copy,
    Radio,
    Award,
    Car,
    Footprints,
    Mountain,
    ShieldAlert,
    Plane,
    ExternalLink,
    Sparkles,
    ChevronDown,
    ChevronUp,
    Video,
    ArrowUpRight,
    Wind,
    Layers,
} from 'lucide-react';
import { toast } from '../UpdateToast.jsx';
import { formatSupportedWindDirections } from '../../../../shared/pilotProfile.js';

const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const MONTHS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
const CERT_RANK = { p1: 1, p2: 2, p3: 3, p4: 4, p5: 5 };
const GUIDE_PREVIEW_LIMIT = 500;

const ACCESS_META = {
    road: { label: 'Road Access', shortLabel: 'Road', Icon: Car },
    '4wd': { label: '4WD Access', shortLabel: '4WD', Icon: Car },
    hike: { label: 'Hike-Up', shortLabel: 'Hike-up', Icon: Footprints },
    lift: { label: 'Lift / Gondola', shortLabel: 'Lift', Icon: Mountain },
};

const USAGE_LABELS = {
    frequent: 'Frequent',
    regular: 'Regular',
    daily: 'Daily',
    occasional: 'Occasional',
    rare: 'Rare',
};

function parsePilotCertRank() {
    try {
        const raw = localStorage.getItem('skypilot_pilot_profile');
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        const key = String(parsed?.certLevel || parsed?.rating || '').toLowerCase().trim();
        return CERT_RANK[key] || null;
    } catch {
        return null;
    }
}

async function copyText(text) {
    if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return;
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
}

/**
 * Web Mercator floating tile coordinate for (lat, lng) at integer zoom.
 * Used to position a lightweight 3x2 Esri World Topo / World Imagery mosaic
 * so the launch coordinates sit at the exact center under the 360° wind cone.
 */
function computeEsriTileMosaic(lat, lng, zoom = 14) {
    const clampedLat = Math.max(-85, Math.min(85, Number(lat)));
    const clampedLng = Math.max(-180, Math.min(180, Number(lng)));
    const n = 2 ** zoom;
    const xFloat = ((clampedLng + 180) / 360) * n;
    const latRad = (clampedLat * Math.PI) / 180;
    const yFloat = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;

    const cx = Math.floor(xFloat);
    const cy = Math.floor(yFloat);
    const fracX = xFloat - cx;
    const fracY = yFloat - cy;

    // 5 columns x 2 rows = 1280x512 px mosaic; guarantees >=512px left/right and >=128px top/bottom margin
    const rowStart = fracY < 0.5 ? cy - 1 : cy;
    const cols = [cx - 2, cx - 1, cx, cx + 1, cx + 2].map((c) => ((c % n) + n) % n);
    const rows = [rowStart, rowStart + 1].map((r) => Math.max(0, Math.min(n - 1, r)));

    const pinPxX = (2 + fracX) * 256;
    const pinPxY = (cy - rowStart + fracY) * 256;

    const tiles = [];
    rows.forEach((ty, rIdx) => {
        cols.forEach((tx, cIdx) => {
            tiles.push({ key: `${zoom}-${ty}-${tx}-${rIdx}-${cIdx}`, tx, ty, rIdx, cIdx });
        });
    });

    return { zoom, tiles, pinPxX, pinPxY };
}

function extractYouTubeId(url) {
    if (!url || typeof url !== 'string') return null;
    const m = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
    return m ? m[1] : null;
}

function computeSeasonMonths(bestSeasons = []) {
    const scores = new Array(12).fill(0);
    const normalized = bestSeasons.map((s) => String(s || '').toLowerCase().trim());

    normalized.forEach((season) => {
        if (season.includes('year') || season === 'all') {
            for (let i = 0; i < 12; i += 1) scores[i] = Math.max(scores[i], 2);
        }
        if (season.includes('spring')) {
            [2, 3, 4].forEach((m) => { scores[m] = 3; });
        }
        if (season.includes('summer')) {
            [5, 6, 7].forEach((m) => { scores[m] = 3; });
        }
        if (season.includes('fall') || season.includes('autumn')) {
            [8, 9, 10].forEach((m) => { scores[m] = 3; });
        }
        if (season.includes('winter')) {
            [11, 0, 1].forEach((m) => { scores[m] = 3; });
        }
    });

    // Give shoulder months a subtle transition score (1) next to peak seasons
    for (let i = 0; i < 12; i += 1) {
        if (scores[i] === 0) {
            const prev = scores[(i + 11) % 12];
            const next = scores[(i + 1) % 12];
            if (prev === 3 || next === 3) scores[i] = 1;
        }
    }
    return scores;
}

function formatSeasonsLabel(bestSeasons = []) {
    if (!bestSeasons.length) return '';
    return bestSeasons
        .map((s) => {
            const t = String(s || '').trim();
            return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
        })
        .filter(Boolean)
        .join(' · ');
}

function splitParagraphs(text) {
    if (!text || typeof text !== 'string') return [];
    const cleaned = text.replace(/\r\n/g, '\n').trim();
    if (!cleaned) return [];
    const doubleBreak = cleaned.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
    if (doubleBreak.length > 1) return doubleBreak;
    return cleaned.split('\n').map((p) => p.trim()).filter(Boolean);
}

/**
 * Lightweight 360° Flyable Wind Cone SVG overlaid directly on the Esri Topo/Satellite stage.
 * Highlights ideal sectors (`2` -> emerald), marginal crosswind (`1` -> amber), and optional live wind vector.
 */
const WindConeOverlaySvg = memo(function WindConeOverlaySvg({ windDirections, windDirectionsKnown, liveWindDeg }) {
    const cx = 90;
    const cy = 90;
    const rOuter = 72;
    const rInner = 19;

    const wedges = useMemo(() => (
        DIRS.map((dir, i) => {
            const score = windDirectionsKnown ? Number(windDirections?.[dir] ?? 0) : 0;
            const startDeg = i * 45 - 22.5 - 90;
            const endDeg = startDeg + 45;
            const rad = (d) => (d * Math.PI) / 180;
            const x1 = cx + rOuter * Math.cos(rad(startDeg));
            const y1 = cy + rOuter * Math.sin(rad(startDeg));
            const x2 = cx + rOuter * Math.cos(rad(endDeg));
            const y2 = cy + rOuter * Math.sin(rad(endDeg));

            const fill = score >= 2 ? 'var(--go)' : score === 1 ? 'var(--marg)' : 'var(--text-muted)';
            const fillOpacity = score >= 2 ? 0.42 : score === 1 ? 0.28 : 0.08;
            const stroke = score >= 2 ? 'var(--go)' : score === 1 ? 'var(--marg)' : 'var(--border-hairline)';
            const strokeOpacity = score > 0 ? 0.78 : 0.4;

            return {
                dir,
                d: `M ${cx} ${cy} L ${x1.toFixed(1)} ${y1.toFixed(1)} A ${rOuter} ${rOuter} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)} Z`,
                fill,
                fillOpacity,
                stroke,
                strokeOpacity,
            };
        })
    ), [windDirections, windDirectionsKnown]);

    const hasLiveWind = liveWindDeg != null && Number.isFinite(Number(liveWindDeg));
    const liveAngle = hasLiveWind ? Number(liveWindDeg) : 0;

    return (
        <svg
            width="176"
            height="176"
            viewBox="0 0 180 180"
            className="drop-shadow-lg select-none"
            role="img"
            aria-label="360-degree flyable launch wind cone"
        >
            <circle
                cx={cx}
                cy={cy}
                r={rOuter}
                fill="var(--bg-glass)"
                stroke="var(--border-strong)"
                strokeWidth="1.25"
            />
            {wedges.map((w) => (
                <path
                    key={w.dir}
                    d={w.d}
                    fill={w.fill}
                    fillOpacity={w.fillOpacity}
                    stroke={w.stroke}
                    strokeOpacity={w.strokeOpacity}
                    strokeWidth="1"
                />
            ))}

            {/* Subtle Sky-Blue Live Wind Vector Arrow (points FROM wind direction into launch center) */}
            {hasLiveWind && (
                <g transform={`rotate(${liveAngle} ${cx} ${cy})`} aria-hidden="true">
                    <line
                        x1={cx}
                        y1={cy - rOuter + 4}
                        x2={cx}
                        y2={cy - rInner - 5}
                        stroke="var(--accent)"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                    />
                    <polygon
                        points={`${cx},${cy - rInner - 2} ${cx - 5},${cy - rInner - 11} ${cx + 5},${cy - rInner - 11}`}
                        fill="var(--accent)"
                    />
                    <circle cx={cx} cy={cy - rOuter + 4} r="3.2" fill="var(--accent)" stroke="var(--bg-surface)" strokeWidth="1.2" />
                </g>
            )}

            {/* Center Launch Pin */}
            <circle
                cx={cx}
                cy={cy}
                r={rInner}
                fill="var(--bg-surface)"
                fillOpacity="0.94"
                stroke="var(--accent)"
                strokeWidth="1.8"
            />
            <circle cx={cx} cy={cy} r="4.5" fill="var(--accent)" />

            {/* Cardinal Letters */}
            <text x="90" y="13" textAnchor="middle" fill="var(--text-primary)" fontSize="11" fontWeight="700" fontFamily="var(--font-mono)">N</text>
            <text x="170" y="94" textAnchor="middle" fill="var(--text-primary)" fontSize="11" fontWeight="700" fontFamily="var(--font-mono)">E</text>
            <text x="90" y="175" textAnchor="middle" fill="var(--text-primary)" fontSize="11" fontWeight="700" fontFamily="var(--font-mono)">S</text>
            <text x="10" y="94" textAnchor="middle" fill="var(--text-primary)" fontSize="11" fontWeight="700" fontFamily="var(--font-mono)">W</text>
        </svg>
    );
});

/**
 * Live Visual Cam / Satellite / METAR Preview Card with graceful image error fallback.
 */
const VisualFeedCard = memo(function VisualFeedCard({ item }) {
    const [imgFailed, setImgFailed] = useState(false);

    const tagStyle = item.accent === 'nogo'
        ? { background: 'var(--nogo-solid)', color: '#ffffff' }
        : item.accent === 'go'
            ? { background: 'var(--go-solid)', color: '#ffffff' }
            : { background: 'var(--accent-solid)', color: '#ffffff' };

    return (
        <a
            href={item.href}
            target="_blank"
            rel="noopener noreferrer"
            className="group rounded-xl overflow-hidden sp-elevated hover:border-[var(--accent-border)] transition-colors flex flex-col min-w-0"
            style={{ textDecoration: 'none' }}
        >
            <div
                className="relative h-20 w-full flex items-center justify-center overflow-hidden"
                style={{
                    background: 'linear-gradient(135deg, var(--bg-surface) 0%, var(--bg-canvas) 100%)',
                }}
            >
                {item.thumbUrl && !imgFailed ? (
                    <img
                        src={item.thumbUrl}
                        alt={item.title}
                        loading="lazy"
                        decoding="async"
                        onError={() => setImgFailed(true)}
                        className="w-full h-full object-cover opacity-85 group-hover:opacity-100 group-hover:scale-[1.03] transition-all duration-300"
                    />
                ) : (
                    <div className="flex flex-col items-center justify-center gap-1 px-2 text-center">
                        {item.kind === 'metar' ? (
                            <Wind size={15} style={{ color: 'var(--accent)' }} />
                        ) : (
                            <Video size={15} style={{ color: 'var(--accent)' }} />
                        )}
                        <span className="text-[10.5px] font-mono-tab" style={{ color: 'var(--text-secondary)' }}>
                            {item.fallbackText || 'Open Live Feed ↗'}
                        </span>
                    </div>
                )}

                <span
                    className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded text-[10px] font-mono-tab font-bold tracking-wide inline-flex items-center gap-1"
                    style={tagStyle}
                >
                    <span>●</span>
                    <span>{item.tag}</span>
                </span>

                <span
                    className="absolute bottom-1.5 right-1.5 w-5 h-5 rounded-md flex items-center justify-center opacity-85 group-hover:opacity-100 transition-opacity"
                    style={{ background: 'var(--bg-glass)', color: 'var(--text-primary)' }}
                    aria-hidden="true"
                >
                    <ArrowUpRight size={11} />
                </span>
            </div>

            <div
                className="p-2.5 border-t min-w-0"
                style={{ borderColor: 'var(--border-hairline)' }}
            >
                <div className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                    {item.title}
                </div>
                <div className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                    {item.subtitle}
                </div>
            </div>
        </a>
    );
});

/**
 * SiteInfoDossier (#site)
 * Flagship Site Intelligence & Launch Dossier section for SkyPilot Spot Cockpit.
 */
function SiteInfoDossier({
    site = null,
    siteGuide = null,
    siteFeed = null,
    observation = null,
    selectedHour = null,
    siblingSites = [],
}) {
    const navigate = useNavigate();
    const [mapMode, setMapMode] = useState('topo');
    const [copiedGps, setCopiedGps] = useState(false);
    const [guideExpanded, setGuideExpanded] = useState(false);

    const hasCoords = site?.lat != null && site?.lng != null && Number.isFinite(Number(site.lat)) && Number.isFinite(Number(site.lng));
    const latNum = hasCoords ? Number(site.lat) : null;
    const lngNum = hasCoords ? Number(site.lng) : null;
    const coordsText = hasCoords ? `${latNum.toFixed(4)}, ${lngNum.toFixed(4)}` : null;

    const tileMosaic = useMemo(() => (
        hasCoords ? computeEsriTileMosaic(latNum, lngNum, 14) : null
    ), [hasCoords, latNum, lngNum]);

    const windDirections = site?.windDirections || {};
    const windDirectionsKnown = site?.windDirectionsKnown !== false && DIRS.some((d) => Number(windDirections[d] ?? 0) >= 1);

    const idealDirs = useMemo(() => (
        windDirectionsKnown ? DIRS.filter((d) => Number(windDirections[d] ?? 0) >= 2) : []
    ), [windDirections, windDirectionsKnown]);

    const marginalDirs = useMemo(() => (
        windDirectionsKnown ? DIRS.filter((d) => Number(windDirections[d] ?? 0) === 1) : []
    ), [windDirections, windDirectionsKnown]);

    const formattedWindArc = useMemo(() => (
        windDirectionsKnown ? formatSupportedWindDirections(windDirections) : ''
    ), [windDirections, windDirectionsKnown]);

    const visualCards = useMemo(() => {
        const cards = [];
        const cams = Array.isArray(siteFeed?.cams) ? siteFeed.cams : [];

        for (const cam of cams.slice(0, 3)) {
            const href = cam.watchUrl || cam.url || cam.imageUrl;
            if (!href) continue;

            const ytId = extractYouTubeId(cam.watchUrl || cam.embedUrl || cam.url);
            const isFogOrSat = /fog|sat/i.test(`${cam.id || ''} ${cam.label || ''} ${cam.sublabel || ''}`);
            let thumbUrl = null;
            if (ytId) {
                thumbUrl = `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;
            } else if (cam.imageUrl) {
                thumbUrl = cam.imageUrl;
            }

            cards.push({
                id: cam.id || href,
                title: cam.label || cam.name || 'Live Launch Cam',
                subtitle: cam.sublabel || cam.provider || 'Live visual feed',
                href,
                thumbUrl,
                tag: isFogOrSat ? 'SAT' : 'LIVE',
                accent: isFogOrSat ? 'accent' : 'nogo',
                kind: 'cam',
                fallbackText: 'Open Live Cam ↗',
            });
        }

        if (cards.length < 3 && observation?.available && observation.stationId) {
            const speedSummary = observation.summary || (
                observation.windSpeedMph != null
                    ? `${Math.round(observation.windSpeedMph)}${observation.windGustMph ? ` G ${Math.round(observation.windGustMph)}` : ''} mph ${observation.windDirCardinal || ''}`.trim()
                    : 'Live Airport Station'
            );
            const ageText = observation.ageMinutes != null ? `${observation.ageMinutes}m ago` : 'Live';
            cards.push({
                id: `metar-${observation.stationId}`,
                title: `${observation.stationId} NOAA METAR`,
                subtitle: `${speedSummary} · ${ageText}`,
                href: `https://aviationweather.gov/data/metar/?ids=${encodeURIComponent(observation.stationId)}`,
                thumbUrl: null,
                tag: 'METAR',
                accent: 'go',
                kind: 'metar',
                fallbackText: speedSummary,
            });
        }

        return cards.slice(0, 3);
    }, [siteFeed?.cams, observation]);

    if (!site) return null;

    // Identity & safety metadata
    const minRating = siteGuide?.minRating || null;
    const pilotRank = parsePilotCertRank();
    const minRank = minRating ? CERT_RANK[String(minRating).toLowerCase().trim()] || null : null;
    const ratingMismatch = Boolean(pilotRank && minRank && pilotRank < minRank);

    const radioFreqs = Array.isArray(site.radioFreqs) ? site.radioFreqs.filter(Boolean) : [];
    const accessInfo = site.accessType ? ACCESS_META[site.accessType] : null;
    const hasTopLanding = site.topLanding === true;
    const noTopLanding = site.topLanding === false;
    const siteRecordKm = site.siteRecordKm != null && Number(site.siteRecordKm) > 0 ? Number(site.siteRecordKm) : null;
    const flightCount = site.flightCount != null && Number(site.flightCount) > 0 ? Number(site.flightCount) : null;
    const usageLabel = site.usage ? (USAGE_LABELS[String(site.usage).toLowerCase()] || site.usage) : null;
    const usageFlightsPill = [usageLabel, flightCount ? `${flightCount.toLocaleString()} flights` : null]
        .filter(Boolean)
        .join(' · ');

    // Disciplines & launch style pills
    const disciplinePills = [];
    const st = site.siteTypes || {};
    if (st.paragliding) disciplinePills.push('Paragliding');
    if (st.hanggliding) disciplinePills.push('Hang Gliding');
    if (st.ridgeSoaring) disciplinePills.push('Ridge Soaring');
    if (st.thermaling) disciplinePills.push('Thermal & XC');
    if (st.winch) disciplinePills.push('Winch');
    if (accessInfo) disciplinePills.push(accessInfo.label);

    const hazards = Array.isArray(siteGuide?.hazards) ? siteGuide.hazards.filter(Boolean) : [];
    const airspace = Array.isArray(siteGuide?.airspace) ? siteGuide.airspace.filter(Boolean) : [];
    const windNuances = siteGuide?.windNuances || null;
    const bestSeasons = Array.isArray(siteGuide?.bestSeasons) ? siteGuide.bestSeasons.filter(Boolean) : [];
    const seasonScores = bestSeasons.length > 0 ? computeSeasonMonths(bestSeasons) : null;

    const fullGuideText = (siteGuide?.rawNotes || site.description || '').trim();
    const isLongGuide = fullGuideText.length > GUIDE_PREVIEW_LIMIT;
    const visibleGuideText = !guideExpanded && isLongGuide
        ? `${fullGuideText.slice(0, GUIDE_PREVIEW_LIMIT).replace(/\s+\S*$/, '')}…`
        : fullGuideText;
    const guideParagraphs = splitParagraphs(visibleGuideText);

    const hasLeftSafetyColumn = hazards.length > 0 || airspace.length > 0 || Boolean(site.clubUrl);
    const liveWindDeg = selectedHour?.dir ?? selectedHour?.windDirDeg ?? null;

    const handleCopyGps = async () => {
        if (!coordsText) return;
        try {
            await copyText(coordsText);
            setCopiedGps(true);
            toast.success('GPS coordinates copied', { description: `${site.name} · ${coordsText}` });
            setTimeout(() => setCopiedGps(false), 1600);
        } catch {
            toast.error('Could not copy GPS coordinates');
        }
    };

    const handleAskAboutLaunch = () => {
        navigate(`/chat?site=${encodeURIComponent(site.id)}`, {
            state: {
                site,
                returnTo: `/spot/${encodeURIComponent(site.id)}`,
                returnLabel: `Back to ${site.name}`,
            },
        });
    };

    return (
        <section
            id="site"
            aria-label="Site Intelligence and Launch Dossier"
            className="sp-card rounded-2xl overflow-hidden scroll-mt-24 min-w-0 max-w-full"
        >
            {/* Aurora 2.5px Top Hairline */}
            <div
                className="h-[2.5px] w-full"
                style={{ background: 'linear-gradient(90deg, var(--accent) 0%, #6366f1 52%, var(--go) 100%)' }}
                aria-hidden="true"
            />

            {/* 1. HERO IDENTITY HEADER */}
            <div
                className="p-4 sm:p-6 border-b space-y-3"
                style={{ borderColor: 'var(--border-hairline)' }}
            >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="space-y-2 min-w-0">
                        {/* Identity Metadata Pills */}
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <span className="badge-accent px-2.5 py-0.5 rounded-full font-semibold inline-flex items-center gap-1">
                                <Compass size={11} />
                                <span>Site Dossier</span>
                            </span>

                            {site.siteRating && (
                                <span
                                    className="px-2.5 py-0.5 rounded-full font-mono-tab font-semibold sp-elevated"
                                    style={{ color: 'var(--marg)' }}
                                >
                                    ★ {site.siteRating}
                                </span>
                            )}

                            {usageFlightsPill && (
                                <span
                                    className="px-2.5 py-0.5 rounded-full font-medium sp-elevated"
                                    style={{ color: 'var(--text-secondary)' }}
                                >
                                    {usageFlightsPill}
                                </span>
                            )}

                            {minRating && (
                                <span
                                    className={`${ratingMismatch ? 'badge-nogo' : 'badge-marg'} px-2.5 py-0.5 rounded-full font-mono-tab font-semibold`}
                                >
                                    Min {minRating}
                                </span>
                            )}
                        </div>

                        {/* Launch Name & Region */}
                        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 min-w-0">
                            <h2
                                className="text-lg sm:text-2xl font-bold font-display tracking-tight m-0 break-words"
                                style={{ color: 'var(--text-primary)' }}
                            >
                                {site.name}
                            </h2>
                            {site.region && (
                                <span className="text-xs sm:text-sm" style={{ color: 'var(--text-secondary)' }}>
                                    {site.region}
                                </span>
                            )}
                        </div>

                        {/* Discipline / Launch Style Pills */}
                        {disciplinePills.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                {disciplinePills.map((pill) => (
                                    <span
                                        key={pill}
                                        className="px-2.5 py-0.5 rounded-lg text-[11.5px] font-medium sp-elevated"
                                        style={{ color: 'var(--text-secondary)' }}
                                    >
                                        {pill}
                                    </span>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* One-Tap GPS Copy & Navigate Actions */}
                    {hasCoords && (
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                                type="button"
                                onClick={handleCopyGps}
                                className="press px-3 py-2 rounded-xl text-xs font-mono-tab font-semibold sp-elevated hover:border-[var(--accent-border)] inline-flex items-center gap-1.5"
                                style={{ color: 'var(--text-primary)' }}
                                title="Copy launch GPS coordinates"
                            >
                                {copiedGps ? (
                                    <Check size={13} style={{ color: 'var(--go)' }} />
                                ) : (
                                    <MapPin size={13} style={{ color: 'var(--accent)' }} />
                                )}
                                <span>{copiedGps ? 'Copied GPS' : coordsText}</span>
                                {!copiedGps && <Copy size={11} style={{ color: 'var(--text-muted)' }} />}
                            </button>

                            <a
                                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${latNum},${lngNum}`)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="press px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
                                style={{
                                    background: 'var(--accent-solid)',
                                    color: '#ffffff',
                                    textDecoration: 'none',
                                }}
                            >
                                <Navigation size={12} />
                                <span>Navigate to Launch ↗</span>
                            </a>
                        </div>
                    )}
                </div>

                {/* Automatic Skill Rating Mismatch Alert */}
                {ratingMismatch && (
                    <div
                        className="rounded-xl px-3.5 py-2.5 flex items-start sm:items-center gap-2.5 text-xs font-semibold"
                        style={{
                            background: 'var(--nogo-soft)',
                            border: '1px solid var(--nogo-border)',
                            color: 'var(--nogo)',
                        }}
                        role="alert"
                    >
                        <ShieldAlert size={15} className="shrink-0 mt-0.5 sm:mt-0" />
                        <span>
                            Site notes recommend minimum <strong>{minRating}</strong> skill rating — review local rules and conditions with a club mentor before launching.
                        </span>
                    </div>
                )}
            </div>

            {/* 2. VISUAL TOP BENTO: Terrain + 360° Wind Cone (Left 7) | Aviation Specs + Wind Matrix + Seasons + Siblings (Right 5) */}
            <div
                className="p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-5 border-b"
                style={{ borderColor: 'var(--border-hairline)' }}
            >
                {/* LEFT (7 cols): Interactive Terrain Preview + Live Webcams Strip */}
                <div className="lg:col-span-7 flex flex-col gap-3.5 min-w-0">
                    {/* Interactive Esri Topo/Satellite Stage + 360° Wind Cone */}
                    <div
                        className="relative rounded-2xl overflow-hidden min-h-[260px] sm:min-h-[290px] flex flex-col justify-between p-3.5 sm:p-4"
                        style={{
                            background: 'var(--map-land)',
                            border: '1px solid var(--border-hairline)',
                        }}
                    >
                        {/* Clean SVG Contour Fallback Backdrop (always visible underneath; ensures crisp visuals offline/in E2E) */}
                        <svg
                            className="absolute inset-0 w-full h-full pointer-events-none"
                            viewBox="0 0 640 320"
                            preserveAspectRatio="xMidYMid slice"
                            aria-hidden="true"
                        >
                            <defs>
                                <radialGradient id="dossierTopoGlow" cx="50%" cy="50%" r="60%">
                                    <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.16" />
                                    <stop offset="100%" stopColor="var(--map-water)" stopOpacity="0.35" />
                                </radialGradient>
                            </defs>
                            <rect width="640" height="320" fill="url(#dossierTopoGlow)" />
                            <g fill="none" stroke="var(--map-contour)" strokeWidth="1.2">
                                <path d="M -20 265 Q 160 215 340 245 T 660 205" />
                                <path d="M -20 225 Q 180 170 360 200 T 660 160" />
                                <path d="M -20 185 Q 200 125 380 155 T 660 115" />
                                <path d="M -20 140 Q 220 80 400 110 T 660 70" />
                                <path d="M -20 95 Q 240 40 420 70 T 660 35" />
                                <ellipse cx="430" cy="165" rx="145" ry="72" strokeDasharray="3 4" />
                                <ellipse cx="440" cy="165" rx="92" ry="44" />
                            </g>
                        </svg>

                        {/* Lightweight 5x2 Esri World Topo / World Imagery Tile Mosaic centered on (lat, lng) */}
                        {tileMosaic && (
                            <div
                                className="absolute pointer-events-none overflow-hidden"
                                style={{
                                    left: '50%',
                                    top: '50%',
                                    width: 1280,
                                    height: 512,
                                    transform: `translate(${-tileMosaic.pinPxX}px, ${-tileMosaic.pinPxY}px)`,
                                    filter: mapMode === 'topo' ? 'var(--leaflet-tile-filter)' : 'brightness(0.86) contrast(1.06)',
                                }}
                                aria-hidden="true"
                            >
                                {tileMosaic.tiles.map((t) => {
                                    const tileBase = mapMode === 'sat'
                                        ? 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile'
                                        : 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile';
                                    return (
                                        <img
                                            key={`${mapMode}-${t.key}`}
                                            src={`${tileBase}/${tileMosaic.zoom}/${t.ty}/${t.tx}`}
                                            alt=""
                                            width={256}
                                            height={256}
                                            loading="lazy"
                                            decoding="async"
                                            draggable={false}
                                            onError={(e) => { e.currentTarget.style.opacity = '0'; }}
                                            style={{
                                                position: 'absolute',
                                                left: t.cIdx * 256,
                                                top: t.rIdx * 256,
                                                width: 256,
                                                height: 256,
                                                display: 'block',
                                            }}
                                        />
                                    );
                                })}
                            </div>
                        )}

                        {/* Subtle Contrast Scrim so Wind Cone & Overlays Stay Crisp in Both Themes */}
                        <div
                            className="absolute inset-0 pointer-events-none"
                            style={{
                                background: mapMode === 'sat'
                                    ? 'linear-gradient(180deg, rgba(7,11,22,0.42) 0%, rgba(7,11,22,0.18) 50%, rgba(7,11,22,0.52) 100%)'
                                    : 'linear-gradient(180deg, rgba(7,11,22,0.28) 0%, rgba(7,11,22,0.12) 50%, rgba(7,11,22,0.34) 100%)',
                            }}
                            aria-hidden="true"
                        />

                        {/* Top Overlay Controls */}
                        <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
                            <div
                                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl backdrop-blur-md text-xs font-semibold"
                                style={{
                                    background: 'var(--bg-glass)',
                                    border: '1px solid var(--border-hairline)',
                                    color: 'var(--text-primary)',
                                }}
                            >
                                <span className="w-2 h-2 rounded-full" style={{ background: 'var(--go)' }} />
                                <span>Launch Orientation &amp; Terrain</span>
                            </div>

                            <div
                                className="inline-flex items-center p-0.5 rounded-xl backdrop-blur-md text-xs"
                                style={{
                                    background: 'var(--bg-glass)',
                                    border: '1px solid var(--border-hairline)',
                                }}
                                role="tablist"
                                aria-label="Terrain backdrop layer"
                            >
                                {[
                                    { id: 'topo', label: 'Topo' },
                                    { id: 'sat', label: 'Satellite' },
                                ].map((mode) => {
                                    const active = mapMode === mode.id;
                                    return (
                                        <button
                                            key={mode.id}
                                            type="button"
                                            role="tab"
                                            aria-selected={active}
                                            onClick={() => setMapMode(mode.id)}
                                            className="press px-2.5 py-1 rounded-lg font-semibold transition-colors"
                                            style={
                                                active
                                                    ? { background: 'var(--accent-solid)', color: '#ffffff' }
                                                    : { color: 'var(--text-secondary)' }
                                            }
                                        >
                                            {mode.label}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        {/* Center 360° Flyable Wind Cone SVG */}
                        <div className="relative z-10 my-auto flex items-center justify-center py-2.5">
                            <WindConeOverlaySvg
                                windDirections={windDirections}
                                windDirectionsKnown={windDirectionsKnown}
                                liveWindDeg={liveWindDeg}
                            />
                        </div>

                        {/* Bottom Telemetry Overlay Strip */}
                        <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 pt-1">
                            <div
                                className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-1.5 rounded-xl backdrop-blur-md text-[11.5px] font-mono-tab"
                                style={{
                                    background: 'var(--bg-glass)',
                                    border: '1px solid var(--border-hairline)',
                                    color: 'var(--text-secondary)',
                                }}
                            >
                                {windDirectionsKnown ? (
                                    <>
                                        {idealDirs.length > 0 && (
                                            <span style={{ color: 'var(--go)' }} className="font-semibold">
                                                Ideal: {idealDirs.join(' · ')}
                                            </span>
                                        )}
                                        {idealDirs.length > 0 && marginalDirs.length > 0 && (
                                            <span style={{ color: 'var(--text-muted)' }}>|</span>
                                        )}
                                        {marginalDirs.length > 0 && (
                                            <span style={{ color: 'var(--marg)' }} className="font-semibold">
                                                Cross: {marginalDirs.join(' · ')}
                                            </span>
                                        )}
                                        {idealDirs.length === 0 && marginalDirs.length === 0 && formattedWindArc && (
                                            <span style={{ color: 'var(--go)' }} className="font-semibold">
                                                Faces: {formattedWindArc}
                                            </span>
                                        )}
                                    </>
                                ) : (
                                    <span style={{ color: 'var(--text-muted)' }}>Launch aspect unverified</span>
                                )}
                            </div>

                            {site.altitude > 0 && (
                                <span
                                    className="px-2.5 py-1.5 rounded-xl backdrop-blur-md text-[11.5px] font-mono-tab"
                                    style={{
                                        background: 'var(--bg-glass)',
                                        border: '1px solid var(--border-hairline)',
                                        color: 'var(--text-secondary)',
                                    }}
                                >
                                    Elev <strong style={{ color: 'var(--text-primary)' }}>{site.altitude.toLocaleString()} ft</strong>
                                </span>
                            )}
                        </div>
                    </div>

                    {/* Live Visuals & Webcams Strip */}
                    {visualCards.length > 0 && (
                        <div className="space-y-2">
                            <div className="flex items-center justify-between gap-2 text-xs px-0.5">
                                <span
                                    className="text-[11px] font-semibold uppercase tracking-wider inline-flex items-center gap-1.5"
                                    style={{ color: 'var(--text-muted)' }}
                                >
                                    <Video size={12} style={{ color: 'var(--accent)' }} />
                                    <span>Live Launch Visuals &amp; Webcams</span>
                                </span>
                                <span className="text-[11px] font-mono-tab" style={{ color: 'var(--accent)' }}>
                                    {visualCards.length} {visualCards.length === 1 ? 'feed' : 'feeds'}
                                </span>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                                {visualCards.map((item) => (
                                    <VisualFeedCard key={item.id} item={item} />
                                ))}
                            </div>
                        </div>
                    )}
                </div>

                {/* RIGHT (5 cols): 4-Card Aviation Spec Bento + 8-Sector Wind Matrix + Seasons + Sibling Launches */}
                <div className="lg:col-span-5 flex flex-col gap-3 min-w-0">
                    {/* 4-Card Aviation Spec Bento */}
                    <div className="grid grid-cols-2 gap-2.5">
                        {/* Launch Elev */}
                        <div className="sp-elevated rounded-xl p-3 min-w-0">
                            <div className="text-[10.5px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                                Launch Elev
                            </div>
                            <div className="text-sm sm:text-base font-bold font-mono-tab mt-0.5 truncate" style={{ color: 'var(--text-primary)' }}>
                                {site.altitude > 0 ? `${site.altitude.toLocaleString()} ft ASL` : 'Unverified'}
                            </div>
                            <div className="text-[11px] mt-0.5 truncate" style={{ color: 'var(--text-secondary)' }}>
                                {site.verticalDropFt > 0
                                    ? `Drop Δ ${site.verticalDropFt.toLocaleString()} ft`
                                    : hasTopLanding
                                        ? 'Top-landable bench'
                                        : 'Verify LZ & glide'}
                            </div>
                        </div>

                        {/* Radio Freq */}
                        <div className="sp-elevated rounded-xl p-3 min-w-0">
                            <div className="text-[10.5px] font-semibold uppercase tracking-wider inline-flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
                                <Radio size={10} style={{ color: 'var(--accent)' }} />
                                <span>Radio Freq</span>
                            </div>
                            <div
                                className="text-sm sm:text-base font-bold font-mono-tab mt-0.5 truncate"
                                style={{ color: radioFreqs.length > 0 ? 'var(--accent)' : 'var(--text-primary)' }}
                            >
                                {radioFreqs[0] || 'Verify locally'}
                            </div>
                            <div className="text-[11px] mt-0.5 truncate" style={{ color: 'var(--text-secondary)' }}>
                                {radioFreqs.length > 1
                                    ? `+${radioFreqs.length - 1} more · ${radioFreqs[1]}`
                                    : radioFreqs.length === 1
                                        ? 'Local pilot / safety'
                                        : 'Check club channel'}
                            </div>
                        </div>

                        {/* Site Record / Activity */}
                        <div className="sp-elevated rounded-xl p-3 min-w-0">
                            <div className="text-[10.5px] font-semibold uppercase tracking-wider inline-flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
                                <Award size={10} style={{ color: 'var(--marg)' }} />
                                <span>{siteRecordKm ? 'Site XC Record' : 'Site Activity'}</span>
                            </div>
                            <div className="text-sm sm:text-base font-bold font-mono-tab mt-0.5 truncate" style={{ color: 'var(--text-primary)' }}>
                                {siteRecordKm
                                    ? `${siteRecordKm} km`
                                    : flightCount
                                        ? `${flightCount.toLocaleString()} flights`
                                        : usageLabel || 'Local Site'}
                            </div>
                            <div className="text-[11px] mt-0.5 truncate" style={{ color: 'var(--text-secondary)' }}>
                                {siteRecordKm && flightCount
                                    ? `${flightCount.toLocaleString()} flights logged`
                                    : usageLabel
                                        ? `${usageLabel} usage`
                                        : 'Catalog launch'}
                            </div>
                        </div>

                        {/* Access & Top-Landing */}
                        <div className="sp-elevated rounded-xl p-3 min-w-0">
                            <div className="text-[10.5px] font-semibold uppercase tracking-wider inline-flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
                                {accessInfo ? <accessInfo.Icon size={10} style={{ color: 'var(--accent)' }} /> : <Mountain size={10} />}
                                <span>Access &amp; LZ</span>
                            </div>
                            <div className="text-sm sm:text-base font-bold mt-0.5 truncate" style={{ color: 'var(--text-primary)' }}>
                                {accessInfo ? accessInfo.shortLabel : 'Local Access'}
                            </div>
                            <div
                                className="text-[11px] font-medium mt-0.5 truncate"
                                style={{
                                    color: hasTopLanding
                                        ? 'var(--go)'
                                        : noTopLanding
                                            ? 'var(--marg)'
                                            : 'var(--text-secondary)',
                                }}
                            >
                                {hasTopLanding
                                    ? '✓ Top-landable'
                                    : noTopLanding
                                        ? 'No top-landing'
                                        : 'Check LZ locally'}
                            </div>
                        </div>
                    </div>

                    {/* 8-Sector Wind Matrix */}
                    <div className="sp-elevated rounded-xl p-3.5 space-y-2.5 min-w-0">
                        <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                                8-Sector Wind Matrix
                            </span>
                            <span
                                className="font-mono-tab font-semibold text-[11.5px] truncate"
                                style={{ color: windDirectionsKnown ? 'var(--go)' : 'var(--text-muted)' }}
                            >
                                {windDirectionsKnown ? `Faces ${formattedWindArc}` : 'Aspect unverified'}
                            </span>
                        </div>

                        <div className="grid grid-cols-8 gap-1 text-center font-mono-tab text-[11px]">
                            {DIRS.map((dir) => {
                                const sc = windDirectionsKnown ? Number(windDirections[dir] ?? 0) : 0;
                                const style = sc >= 2
                                    ? {
                                        background: 'var(--go-soft)',
                                        border: '1px solid var(--go-border)',
                                        color: 'var(--go)',
                                    }
                                    : sc === 1
                                        ? {
                                            background: 'var(--marg-soft)',
                                            border: '1px solid var(--marg-border)',
                                            color: 'var(--marg)',
                                        }
                                        : {
                                            background: 'var(--bg-surface)',
                                            border: '1px solid var(--border-hairline)',
                                            color: 'var(--text-muted)',
                                            opacity: 0.65,
                                        };
                                return (
                                    <div
                                        key={dir}
                                        className="py-1.5 rounded-lg font-bold"
                                        style={style}
                                        title={sc >= 2 ? `${dir}: Ideal launch direction` : sc === 1 ? `${dir}: Marginal crosswind` : `${dir}: Unworkable / lee-side`}
                                    >
                                        {dir}
                                    </div>
                                );
                            })}
                        </div>

                        {windNuances && (
                            <p className="text-xs leading-relaxed m-0" style={{ color: 'var(--text-secondary)' }}>
                                {windNuances}
                            </p>
                        )}
                    </div>

                    {/* Prime Flying Seasons (12-Month Bar when siteGuide.bestSeasons exists) */}
                    {seasonScores && (
                        <div className="sp-elevated rounded-xl p-3.5 space-y-2 min-w-0">
                            <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                                    Prime Flying Seasons
                                </span>
                                <span className="font-mono-tab text-[11.5px] font-semibold" style={{ color: 'var(--accent)' }}>
                                    {formatSeasonsLabel(bestSeasons)}
                                </span>
                            </div>
                            <div className="grid grid-cols-12 gap-1 text-center font-mono-tab text-[10.5px]">
                                {MONTHS.map((m, idx) => {
                                    const sc = seasonScores[idx];
                                    const barBg = sc >= 3
                                        ? 'var(--go)'
                                        : sc === 2
                                            ? 'var(--accent)'
                                            : sc === 1
                                                ? 'var(--accent-soft)'
                                                : 'var(--bg-surface)';
                                    return (
                                        <div key={`${m}-${idx}`} className="space-y-1">
                                            <div
                                                className="h-2 rounded-sm"
                                                style={{
                                                    background: barBg,
                                                    border: sc === 0 ? '1px solid var(--border-hairline)' : undefined,
                                                }}
                                            />
                                            <div style={{ color: sc >= 2 ? 'var(--text-primary)' : 'var(--text-muted)' }}>
                                                {m}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    {/* Clickable Sibling Launches */}
                    {Array.isArray(siblingSites) && siblingSites.length > 0 && (
                        <div className="sp-elevated rounded-xl p-3.5 space-y-2 min-w-0">
                            <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="text-[11px] font-semibold uppercase tracking-wider inline-flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                                    <Layers size={11} style={{ color: 'var(--accent)' }} />
                                    <span>Sibling Launches Nearby</span>
                                </span>
                                <span className="font-mono-tab text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                    {siblingSites.length} {siblingSites.length === 1 ? 'launch' : 'launches'}
                                </span>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                                {siblingSites.map((sib) => (
                                    <button
                                        key={sib.id}
                                        type="button"
                                        onClick={() => navigate(`/spot/${encodeURIComponent(sib.id)}`)}
                                        className="press px-2.5 py-1 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors hover:border-[var(--accent-border)]"
                                        style={{
                                            background: 'var(--bg-surface)',
                                            border: '1px solid var(--border-hairline)',
                                            color: 'var(--text-primary)',
                                        }}
                                    >
                                        <span className="truncate max-w-[160px]">{sib.launchName || sib.name}</span>
                                        {sib.altitude > 0 && (
                                            <span className="font-mono-tab text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                                {sib.altitude.toLocaleString()} ft
                                            </span>
                                        )}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {/* 3. BOTTOM ROW: Hazards & Airspace (Left 5) + Editorial Local Pilot Guide (Right 7) */}
            <div className="p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-5">
                {hasLeftSafetyColumn && (
                    <div className="lg:col-span-5 space-y-3 min-w-0">
                        {hazards.length > 0 && (
                            <div
                                className="rounded-xl p-4 space-y-2"
                                style={{
                                    background: 'var(--marg-soft)',
                                    border: '1px solid var(--marg-border)',
                                }}
                            >
                                <div className="flex items-center justify-between gap-2">
                                    <span
                                        className="text-xs font-bold uppercase tracking-wider inline-flex items-center gap-1.5"
                                        style={{ color: 'var(--marg)' }}
                                    >
                                        <ShieldAlert size={13} />
                                        <span>Site Hazards &amp; Watchouts</span>
                                    </span>
                                    <span className="text-[11px] font-mono-tab" style={{ color: 'var(--text-muted)' }}>
                                        Read before launch
                                    </span>
                                </div>
                                <ul
                                    className="space-y-1.5 text-xs list-disc pl-4 m-0 leading-relaxed"
                                    style={{ color: 'var(--text-primary)' }}
                                >
                                    {hazards.map((h, i) => (
                                        <li key={i}>{h}</li>
                                    ))}
                                </ul>
                            </div>
                        )}

                        {(airspace.length > 0 || site.clubUrl) && (
                            <div className="sp-elevated rounded-xl p-4 space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                    <span
                                        className="text-xs font-bold uppercase tracking-wider inline-flex items-center gap-1.5"
                                        style={{ color: 'var(--accent)' }}
                                    >
                                        <Plane size={13} />
                                        <span>Airspace &amp; Local Rules</span>
                                    </span>
                                    {site.clubUrl && (
                                        <a
                                            href={site.clubUrl}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="text-xs font-semibold inline-flex items-center gap-1 hover:underline"
                                            style={{ color: 'var(--accent)', textDecoration: 'none' }}
                                        >
                                            <span>Club Guide</span>
                                            <ExternalLink size={11} />
                                        </a>
                                    )}
                                </div>
                                {airspace.length > 0 ? (
                                    <ul
                                        className="space-y-1.5 text-xs list-disc pl-4 m-0 leading-relaxed"
                                        style={{ color: 'var(--text-secondary)' }}
                                    >
                                        {airspace.map((a, i) => (
                                            <li key={i}>{a}</li>
                                        ))}
                                    </ul>
                                ) : (
                                    <p className="text-xs leading-relaxed m-0" style={{ color: 'var(--text-secondary)' }}>
                                        Review local club site protocol, LZ boundaries, and current airspace NOTAMs before launching.
                                    </p>
                                )}
                            </div>
                        )}
                    </div>
                )}

                {/* Editorial Local Pilot Guide & Site Beta */}
                <div
                    className={`${hasLeftSafetyColumn ? 'lg:col-span-7' : 'lg:col-span-12'} sp-elevated rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-4 min-w-0`}
                >
                    <div className="space-y-3">
                        <div
                            className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b"
                            style={{ borderColor: 'var(--border-hairline)' }}
                        >
                            <div className="space-y-0.5">
                                <h3
                                    className="text-xs font-bold uppercase tracking-wider m-0"
                                    style={{ color: 'var(--text-primary)' }}
                                >
                                    Local Pilot Guide &amp; Site Beta
                                </h3>
                                <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                                    Launch notes, access tips, LZ etiquette &amp; local micro-weather
                                </div>
                            </div>

                            {site.lastUpdated && (
                                <span
                                    className="text-[11px] font-mono-tab px-2 py-0.5 rounded-md"
                                    style={{
                                        background: 'var(--bg-surface)',
                                        border: '1px solid var(--border-hairline)',
                                        color: 'var(--text-secondary)',
                                    }}
                                >
                                    Verified · {site.lastUpdated}
                                </span>
                            )}
                        </div>

                        {guideParagraphs.length > 0 ? (
                            <div className="space-y-2.5 text-xs sm:text-[13.5px] leading-relaxed break-words" style={{ color: 'var(--text-secondary)' }}>
                                {guideParagraphs.map((para, idx) => (
                                    <p key={idx} className="m-0">
                                        {para}
                                    </p>
                                ))}
                            </div>
                        ) : (
                            <p className="text-xs sm:text-[13px] leading-relaxed m-0" style={{ color: 'var(--text-muted)' }}>
                                No detailed local pilot guide recorded yet for this launch. Ask SkyPilot or check in with pilots on launch for current LZ etiquette and micro-weather tips.
                            </p>
                        )}

                        {isLongGuide && (
                            <button
                                type="button"
                                onClick={() => setGuideExpanded((v) => !v)}
                                className="inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer"
                                style={{ color: 'var(--accent)', background: 'transparent', border: 'none', padding: 0 }}
                            >
                                {guideExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                                <span>{guideExpanded ? 'Show less' : 'Read full local pilot guide'}</span>
                            </button>
                        )}
                    </div>

                    {/* Footer Attribution & Ask SkyPilot CTA */}
                    <div
                        className="pt-3 border-t flex flex-wrap items-center justify-between gap-2.5 text-xs"
                        style={{ borderColor: 'var(--border-hairline)' }}
                    >
                        <span className="text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                            Sources: SkyPilot Catalog · ParaglidingSpots · Local Club Beta
                        </span>

                        <button
                            type="button"
                            onClick={handleAskAboutLaunch}
                            className="press px-3 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors hover:border-[var(--accent-border)]"
                            style={{
                                background: 'var(--bg-surface)',
                                border: '1px solid var(--border-hairline)',
                                color: 'var(--accent)',
                            }}
                        >
                            <Sparkles size={12} />
                            <span>Ask SkyPilot about this launch →</span>
                        </button>
                    </div>
                </div>
            </div>
        </section>
    );
}

export default memo(SiteInfoDossier);
