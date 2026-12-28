import { useState, useEffect, useRef, useCallback } from 'react';
import { AlertTriangle, CheckCircle, XCircle, MinusCircle, RefreshCw, Sparkles, Key, Star } from 'lucide-react';
import WindChart from './WindChart.jsx';
import WindRose from './WindRose.jsx';
import HourlyTimeline from './HourlyTimeline.jsx';
import { FlyabilityBadge } from './FlyabilityBadge.jsx';
import AiVerdictCard from './forecast/AiVerdictCard.jsx';
import WeekHeatmap from './forecast/WeekHeatmap.jsx';
import DaySummaryCard from './forecast/DaySummaryCard.jsx';
import SoaringMetricsCard from './forecast/SoaringMetricsCard.jsx';
import SiteGuideCard from './forecast/SiteGuideCard.jsx';
import WindAltBar, { AslTooltip, ExpandableDescription } from './forecast/WindAltBar.jsx';
import { RATING_COLOR, RATING_BG, RATING_BORDER, formatDayLabel, formatTime } from './forecast/forecastConstants.jsx';
import { getAIHeaders } from '../utils/aiHeaders.jsx';
import { useAppConfig } from '../context/AppConfigContext.jsx';
import { generateLocalWeeklyVerdicts } from '../services/aiOrchestrator.js';
import { subscribeWebAiState } from '../services/webAiEngine.js';
import { trackEvent } from '../utils/analytics.js';
import { formatSupportedWindDirections, profileCacheKey } from '../../../shared/pilotProfile.js';
import { buildDeterministicDayBrief } from '../../../shared/deterministicBrief.js';

const CLOUD_VERDICT_CACHE_PREFIX = 'skypilot_cloud_verdict_v1:';
const CLOUD_VERDICT_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

function readCloudVerdictCache(cacheKey) {
    try {
        const raw = localStorage.getItem(CLOUD_VERDICT_CACHE_PREFIX + cacheKey);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (Date.now() - (parsed.ts || 0) > CLOUD_VERDICT_TTL_MS) {
            localStorage.removeItem(CLOUD_VERDICT_CACHE_PREFIX + cacheKey);
            return null;
        }
        return parsed;
    } catch {
        return null;
    }
}

function writeCloudVerdictCache(cacheKey, payload) {
    try {
        localStorage.setItem(
            CLOUD_VERDICT_CACHE_PREFIX + cacheKey,
            JSON.stringify({ ts: Date.now(), ...payload })
        );
    } catch {
        // Ignore storage quota errors
    }
}

export default function SiteForecast({ site, onVerdictReady, onForecastReady, isFavorite = false, onToggleFavorite }) {
    const { hasKey, hasServerOrUserAi, serverFreeTier, isWebAI, provider: activeProvider, model: activeModel, configVersion, openSettings } = useAppConfig();
    const [forecast, setForecast] = useState(null);
    const [loading, setLoading] = useState(true);
    const [verdictLoading, setVerdictLoading] = useState(false);
    const [verdictError, setVerdictError] = useState(null);
    const [error, setError] = useState(null);
    const [activeTab, setActiveTab] = useState('today');
    const [activeDayIndex, setActiveDayIndex] = useState(0);
    const [weatherModel, setWeatherModel] = useState('best_match');
    const [profileRefreshing, setProfileRefreshing] = useState(false);
    const [webAiRunning, setWebAiRunning] = useState(false);
    const [webAiError, setWebAiError] = useState(null);
    const [webAiState, setWebAiState] = useState({ status: 'idle', progress: 0, progressText: '' });

    useEffect(() => subscribeWebAiState(setWebAiState), []);

    const onVerdictReadyRef = useRef(onVerdictReady);
    const onForecastReadyRef = useRef(onForecastReady);
    useEffect(() => {
        onVerdictReadyRef.current = onVerdictReady;
        onForecastReadyRef.current = onForecastReady;
    });

    const fetchForecastRef = useRef(null);
    const abortControllerRef = useRef(null);

    useEffect(() => {
        const handleProfileSaved = (e) => {
            if (e.detail?.changed) {
                setProfileRefreshing(true);
                setTimeout(() => fetchForecastRef.current?.(), 300);
            }
        };
        window.addEventListener('pilot-profile-saved', handleProfileSaved);
        return () => window.removeEventListener('pilot-profile-saved', handleProfileSaved);
    }, []);

    const fetchForecast = useCallback(async () => {
        if (!site?.lat || !site?.lng) return;

        if (abortControllerRef.current) abortControllerRef.current.abort();
        const controller = new AbortController();
        abortControllerRef.current = controller;

        setLoading(true);
        setVerdictLoading(false);
        setVerdictError(null);
        setWebAiError(null);
        setError(null);
        try {
            trackEvent('forecast_requested', { model: weatherModel });
            const aiHeaders = getAIHeaders();
            const pilotProfile = localStorage.getItem('skypilot_pilot_profile') || '';
            const params = new URLSearchParams({
                lat: String(site.lat),
                lng: String(site.lng),
                models: weatherModel,
                skipAi: '1', // Instant weather + soaring metrics (~250ms); AI verdict loads async below
            });
            if (site.id) params.set('siteId', site.id);
            if (site.name) params.set('siteName', site.name);
            if (site.altitude) params.set('siteAlt', String(site.altitude));
            if (site.description) params.set('siteDesc', site.description.slice(0, 600));
            if (site.windDirections) params.set('windDirs', JSON.stringify(site.windDirections));
            if (site.siteTypes) params.set('siteTypes', JSON.stringify(site.siteTypes));

            const res = await fetch(`/api/forecast?${params.toString()}`, {
                signal: controller.signal,
                headers: {
                    ...aiHeaders,
                    ...(pilotProfile ? { 'x-pilot-profile': pilotProfile } : {}),
                },
            });
            if (!res.ok) throw new Error('Failed to load forecast');
            const data = await res.json();
            if (controller.signal.aborted) return;

            setForecast(data);
            setLoading(false);

            // Share compact live site telemetry + deterministic today rating with MapView -> ChatDrawer
            onForecastReadyRef.current?.({
                site: data.site || site,
                todayRating: data.days?.[0]?.dayRating || null,
                current: data.current || null,
                soaring: data.days?.[0]?.soaring || null,
                hourly: (data.days?.[0]?.hours || []).filter((h) => h.hour >= 6 && h.hour <= 20),
            });

            if (data.aiVerdicts || data.aiVerdict) {
                onVerdictReadyRef.current?.(data.aiVerdict, data.aiVerdicts);
                return;
            }

            // Phase 2 (non-blocking): Hydrate AI verdict asynchronously while user reads charts
            if (isWebAI && data.days?.length > 0) {
                setWebAiRunning(true);
                setWebAiError(null);
                let parsedProfile = null;
                try { parsedProfile = pilotProfile ? JSON.parse(pilotProfile) : null; } catch { /* ignore */ }
                generateLocalWeeklyVerdicts(data.site || site, data.days, parsedProfile)
                    .then((localRes) => {
                        if (controller.signal.aborted) return;
                        if (localRes?.aiVerdicts) {
                            setForecast((prev) => (prev ? { ...prev, aiVerdict: localRes.aiVerdict, aiVerdicts: localRes.aiVerdicts } : prev));
                            onVerdictReadyRef.current?.(localRes.aiVerdict, localRes.aiVerdicts);
                        } else {
                            setWebAiError('Local AI finished without returning a verdict. Try retrying or switching to Cloud AI.');
                        }
                    })
                    .catch((err) => {
                        console.warn('[SiteForecast] WebAI local verdict error:', err.message);
                        if (!controller.signal.aborted) {
                            setWebAiError(err.message || 'Local AI inference failed on this browser GPU.');
                        }
                    })
                    .finally(() => { if (!controller.signal.aborted) setWebAiRunning(false); });
            } else if (hasServerOrUserAi && !isWebAI && data.days?.length > 0) {
                let parsedProfile = null;
                try { parsedProfile = pilotProfile ? JSON.parse(pilotProfile) : null; } catch { /* ignore */ }
                const targetToday = data.today || data.days?.[0]?.date || '';
                const effectiveProvider = hasKey ? activeProvider : 'gemini';
                const effectiveModel = hasKey ? activeModel : (serverFreeTier?.model || 'gemini-3.5-flash-lite');
                const vCacheKey = `${Number(site.lat).toFixed(3)},${Number(site.lng).toFixed(3)}:${targetToday}:${weatherModel}:${effectiveProvider}:${effectiveModel}:${profileCacheKey(parsedProfile)}`;

                const cachedCloud = readCloudVerdictCache(vCacheKey);
                if (cachedCloud?.aiVerdict && !cachedCloud.aiVerdict._fallback) {
                    const hydratedVerdict = { ...cachedCloud.aiVerdict, _isCached: true, _cachedAt: cachedCloud.ts };
                    setForecast((prev) => (prev ? { ...prev, aiVerdict: hydratedVerdict, aiVerdicts: cachedCloud.aiVerdicts } : prev));
                    onVerdictReadyRef.current?.(hydratedVerdict, cachedCloud.aiVerdicts);
                    return;
                }

                setVerdictLoading(true);
                setVerdictError(null);
                // Hard 25s client watchdog so AI verdict can never spin indefinitely
                const verdictController = new AbortController();
                const onParentAbort = () => verdictController.abort();
                controller.signal.addEventListener('abort', onParentAbort, { once: true });
                let timedOut = false;
                const verdictTimer = setTimeout(() => {
                    timedOut = true;
                    verdictController.abort();
                }, 25_000);

                fetch('/api/forecast/verdict', {
                    method: 'POST',
                    signal: verdictController.signal,
                    headers: {
                        'Content-Type': 'application/json',
                        ...aiHeaders,
                        ...(pilotProfile ? { 'x-pilot-profile': pilotProfile } : {}),
                    },
                    body: JSON.stringify({
                        site: data.site || site,
                        days: data.days.map((d) => ({
                            date: d.date,
                            dayRating: d.dayRating,
                            avgWindMph: d.avgWindMph,
                            maxGustMph: d.maxGustMph,
                            avgCloudPct: d.avgCloudPct,
                            maxPrecipMm: d.maxPrecipMm,
                            dominantWindDirs: d.dominantWindDirs,
                            soaring: d.soaring,
                        })),
                        today: targetToday,
                    }),
                })
                    .then(async (vRes) => {
                        if (!vRes.ok) {
                            let detail = `HTTP ${vRes.status}`;
                            try {
                                const body = await vRes.json();
                                if (body?.error) detail = body.error;
                            } catch { /* ignore */ }
                            throw new Error(detail);
                        }
                        return vRes.json();
                    })
                    .then((vData) => {
                        if (controller.signal.aborted || !vData) return;
                        if (vData.aiVerdicts || vData.aiVerdict) {
                            if (vData.aiVerdict && !vData.aiVerdict._fallback) {
                                writeCloudVerdictCache(vCacheKey, {
                                    aiVerdict: vData.aiVerdict,
                                    aiVerdicts: vData.aiVerdicts,
                                });
                            }
                            setForecast((prev) => (prev ? { ...prev, aiVerdict: vData.aiVerdict, aiVerdicts: vData.aiVerdicts } : prev));
                            onVerdictReadyRef.current?.(vData.aiVerdict, vData.aiVerdicts);
                        } else {
                            setVerdictError('AI returned an empty verdict. Rule-based weather forecast is shown below.');
                        }
                    })
                    .catch((err) => {
                        if (controller.signal.aborted) return;
                        const msg = timedOut
                            ? `AI model (${activeModel}) took longer than 25s. Rule-based weather rating is shown below.`
                            : (err.message || 'AI verdict request failed.');
                        console.warn('[SiteForecast] Async verdict error:', msg);
                        setVerdictError(msg);
                    })
                    .finally(() => {
                        clearTimeout(verdictTimer);
                        controller.signal.removeEventListener('abort', onParentAbort);
                        if (!controller.signal.aborted) setVerdictLoading(false);
                    });
            }
        } catch (err) {
            if (err.name === 'AbortError') return;
            setError(err.message);
            setLoading(false);
        } finally {
            if (!abortControllerRef.current || abortControllerRef.current === controller) {
                setProfileRefreshing(false);
            }
        }
    }, [site?.lat, site?.lng, weatherModel, configVersion, serverFreeTier?.enabled]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => { fetchForecastRef.current = fetchForecast; }, [fetchForecast]);
    useEffect(() => {
        fetchForecast();
        return () => abortControllerRef.current?.abort();
    }, [fetchForecast]);

    const today = forecast?.days?.[0];
    const tomorrow = forecast?.days?.[1];
    const displayDay = forecast?.days?.[activeDayIndex];
    const hasAiHero = Boolean(forecast?.aiVerdict && !forecast.aiVerdict._fallback);
    const heroRating = hasAiHero ? forecast.aiVerdict.rating : today?.dayRating;
    const heroColor = RATING_COLOR[heroRating] || RATING_COLOR.NO_GO;

    // Plan C: Instant 0ms Deterministic Pilot Brief (always available on every device & offline!)
    let storedPilotProfile = null;
    try {
        const raw = localStorage.getItem('skypilot_pilot_profile');
        storedPilotProfile = raw ? JSON.parse(raw) : null;
    } catch { /* ignore */ }
    const deterministicTodayBrief = today
        ? buildDeterministicDayBrief({
            site: forecast?.site || site,
            day: today,
            days: forecast?.days || [],
            siteGuide: forecast?.siteGuide || null,
            pilotProfile: storedPilotProfile,
        })
        : null;

    return (
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden', position: 'relative' }}>
            {profileRefreshing && (
                <div style={{
                    position: 'absolute', top: 8, left: '50%', transform: 'translateX(-50%)',
                    zIndex: 50, pointerEvents: 'none', animation: 'slide-down 0.35s cubic-bezier(0.16,1,0.3,1)',
                }}>
                    <div style={{
                        display: 'inline-flex', alignItems: 'center', gap: 9,
                        background: 'linear-gradient(135deg, rgba(124,58,237,0.92), rgba(79,70,229,0.92))',
                        border: '1px solid rgba(124,58,237,0.4)', borderRadius: 100, padding: '9px 18px',
                        backdropFilter: 'blur(14px)', color: '#fff', fontSize: '0.8rem', fontWeight: 700, whiteSpace: 'nowrap',
                    }}>
                        <div style={{ width: 14, height: 14, borderRadius: '50%', border: '2px solid rgba(255,255,255,0.4)', borderTopColor: '#fff', animation: 'spin 0.75s linear infinite' }} />
                        Recalculating AI verdict for your profile…
                    </div>
                </div>
            )}

            {/* Site Hero Header */}
            <div style={{ padding: '16px 0 14px', borderBottom: '1px solid var(--color-border-subtle)', position: 'relative' }}>
                {heroRating && (
                    <div style={{
                        position: 'absolute', top: 0, right: 0, bottom: 0, width: '40%',
                        background: `radial-gradient(ellipse at right, ${heroColor}12 0%, transparent 70%)`, pointerEvents: 'none',
                    }} />
                )}
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8, marginBottom: 10 }}>
                    <div style={{ flex: 1 }}>
                        <h3 style={{ fontFamily: 'var(--font-heading)', fontSize: '1.1rem', fontWeight: 800, color: 'var(--color-text-heading)', marginBottom: 5, display: 'flex', alignItems: 'center', gap: 8 }}>
                            {site?.name}
                            {onToggleFavorite && (
                                <button onClick={(e) => { e.stopPropagation(); onToggleFavorite(site); }} style={{
                                    background: 'transparent', border: 'none', cursor: 'pointer', padding: 0,
                                    display: 'flex', alignItems: 'center', color: isFavorite ? 'var(--color-amber)' : 'var(--color-text-dim)',
                                }}>
                                    <Star size={16} fill={isFavorite ? 'var(--color-amber)' : 'none'} />
                                </button>
                            )}
                        </h3>
                        {site?.description && <ExpandableDescription text={site.description} />}
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: '0.71rem', color: 'var(--color-text-dim)', alignItems: 'center' }}>
                            {site?.altitude > 0 && <span>⛰️ {site.altitude.toLocaleString()}ft</span>}
                            {site?.verticalDropFt > 0 && <span title="Vertical drop to nearest LZ">Δ {site.verticalDropFt.toLocaleString()}ft</span>}
                            {site?.region && <span>📍 {site.region}</span>}
                            {site?.siteTypes?.paragliding && <span>🪂 Paragliding</span>}
                            <span style={{ color: 'var(--color-border-strong)' }}>·</span>
                            <select
                                value={weatherModel}
                                onChange={(e) => setWeatherModel(e.target.value)}
                                style={{
                                    background: 'var(--color-surface-3)', border: '1px solid var(--color-border-base)',
                                    color: 'var(--color-text-primary)', fontSize: '0.67rem', padding: '2px 8px',
                                    borderRadius: 6, outline: 'none', cursor: 'pointer', fontFamily: 'inherit',
                                }}
                            >
                                <option value="best_match">Auto (HRRR+GFS)</option>
                                <option value="gfs_seamless">GFS (Global)</option>
                                <option value="ecmwf_ifs04">ECMWF</option>
                                <option value="icon_seamless">ICON</option>
                            </select>
                        </div>
                    </div>
                    {today && <div style={{ flexShrink: 0 }}><FlyabilityBadge rating={heroRating} source={hasAiHero ? 'ai' : 'rule'} /></div>}
                </div>
            </div>

            {loading && (
                <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, color: 'var(--color-text-muted)', fontSize: '0.85rem' }}>
                    <RefreshCw size={16} color="var(--color-sky)" style={{ animation: 'spin 1s linear infinite' }} />
                    Loading 7-day forecast & soaring data...
                </div>
            )}

            {error && (
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, color: 'var(--color-text-muted)', fontSize: '0.85rem', textAlign: 'center', padding: 20 }}>
                    <XCircle size={28} color="var(--color-no-go)" />
                    <div>Failed to load forecast<br /><span style={{ fontSize: '0.75rem' }}>{error}</span></div>
                    <button onClick={fetchForecast} className="btn btn-primary" style={{ fontSize: '0.8rem', padding: '8px 16px' }}>Retry</button>
                </div>
            )}

            {!loading && !error && forecast && (
                <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', paddingBottom: 20 }}>
                    {/* AI Verdict Card / Async Shimmer / Chrome Nano Progress / Instant Deterministic Brief */}
                    <div style={{ paddingTop: 12 }}>
                        {hasServerOrUserAi && forecast.aiVerdict ? (
                            <AiVerdictCard verdict={forecast.aiVerdict} />
                        ) : hasServerOrUserAi && verdictLoading ? (
                            <div style={{
                                padding: '14px 16px', borderRadius: 16,
                                background: 'var(--color-glass-subtle-bg)',
                                border: '1px solid var(--color-border-glow)',
                                display: 'flex', flexDirection: 'column', gap: 8,
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.75rem', fontWeight: 700, color: 'var(--color-sky)' }}>
                                    <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                        <RefreshCw size={12} style={{ animation: 'spin 1s linear infinite' }} />
                                        Synthesizing 7-day AI verdict…
                                    </span>
                                    <span style={{ fontSize: '0.62rem', fontFamily: 'monospace', color: 'var(--color-text-dim)' }}>
                                        {hasKey ? activeModel : `${serverFreeTier?.model || 'gemini-3.5-flash-lite'} · free`}
                                    </span>
                                </div>
                                <div className="shimmer" style={{ height: 12, width: '82%', borderRadius: 6 }} />
                                <div className="shimmer" style={{ height: 10, width: '64%', borderRadius: 6 }} />
                            </div>
                        ) : hasServerOrUserAi && !isWebAI && verdictError ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                                {deterministicTodayBrief && <AiVerdictCard verdict={deterministicTodayBrief} />}
                                <div style={{
                                    padding: '12px 14px', borderRadius: 14,
                                    background: 'var(--color-rating-marginal-bg)',
                                    border: '1px solid var(--color-rating-marginal-border)',
                                    display: 'flex', flexDirection: 'column', gap: 8,
                                }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: '0.75rem', fontWeight: 700, color: 'var(--color-marginal)' }}>
                                        <AlertTriangle size={13} /> Cloud AI verdict unavailable — showing Instant Weather Brief above
                                    </div>
                                    <div style={{ fontSize: '0.72rem', color: 'var(--color-text-secondary)', lineHeight: 1.45 }}>
                                        {verdictError}
                                    </div>
                                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                                        <button
                                            onClick={fetchForecast}
                                            style={{
                                                padding: '6px 12px', borderRadius: 100,
                                                background: 'var(--color-surface-3)', color: 'var(--color-text-primary)',
                                                border: '1px solid var(--color-border-strong)',
                                                fontSize: '0.72rem', fontWeight: 600, cursor: 'pointer',
                                                display: 'inline-flex', alignItems: 'center', gap: 5,
                                            }}
                                        >
                                            <RefreshCw size={11} /> Retry AI Verdict
                                        </button>
                                        <button
                                            onClick={openSettings}
                                            style={{
                                                padding: '6px 12px', borderRadius: 100,
                                                background: 'var(--color-sky-dim)', color: 'var(--color-sky)',
                                                border: '1px solid var(--color-border-glow)',
                                                fontSize: '0.72rem', fontWeight: 600, cursor: 'pointer',
                                                display: 'inline-flex', alignItems: 'center', gap: 5,
                                            }}
                                        >
                                            <Key size={11} /> AI Model Studio
                                        </button>
                                    </div>
                                </div>
                            </div>
                        ) : webAiRunning ? (
                            <div style={{ padding: '14px 16px', borderRadius: 16, background: 'var(--color-go-dim)', border: '1px solid var(--color-rating-go-border)' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.76rem', fontWeight: 700, color: 'var(--color-go)', marginBottom: 6 }}>
                                    <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                        <Sparkles size={13} /> Running Chrome Gemini Nano...
                                    </span>
                                    {webAiState.status === 'loading' && <span>{Math.round((webAiState.progress || 0) * 100)}%</span>}
                                </div>
                                <div style={{ height: 5, borderRadius: 99, background: 'var(--color-surface-3)', overflow: 'hidden' }}>
                                    <div style={{
                                        width: webAiState.status === 'loading' ? `${Math.max(6, Math.round((webAiState.progress || 0) * 100))}%` : '100%',
                                        height: '100%', background: 'var(--color-go)', transition: 'width 0.3s ease',
                                    }} />
                                </div>
                                <div style={{ fontSize: '0.68rem', color: 'var(--color-text-dim)', marginTop: 6 }}>
                                    {webAiState.progressText || 'Summarizing 7-day forecast with Chrome Gemini Nano...'}
                                </div>
                            </div>
                        ) : webAiError ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                                {deterministicTodayBrief && <AiVerdictCard verdict={deterministicTodayBrief} />}
                                <div style={{
                                    padding: '12px 14px', borderRadius: 14,
                                    background: 'var(--color-rating-marginal-bg)',
                                    border: '1px solid var(--color-rating-marginal-border)',
                                    display: 'flex', flexDirection: 'column', gap: 8,
                                }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: '0.75rem', fontWeight: 700, color: 'var(--color-marginal)' }}>
                                        <AlertTriangle size={13} /> Chrome Gemini Nano unavailable — showing Instant Weather Brief above
                                    </div>
                                    <div style={{ fontSize: '0.72rem', color: 'var(--color-text-secondary)', lineHeight: 1.45 }}>
                                        {webAiError}
                                    </div>
                                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                                        <button
                                            onClick={fetchForecast}
                                            style={{
                                                padding: '6px 12px', borderRadius: 100,
                                                background: 'var(--color-surface-3)', color: 'var(--color-text-primary)',
                                                border: '1px solid var(--color-border-strong)',
                                                fontSize: '0.72rem', fontWeight: 600, cursor: 'pointer',
                                                display: 'inline-flex', alignItems: 'center', gap: 5,
                                            }}
                                        >
                                            <RefreshCw size={11} /> Retry Chrome AI
                                        </button>
                                        <button
                                            onClick={openSettings}
                                            style={{
                                                padding: '6px 12px', borderRadius: 100,
                                                background: 'var(--color-sky-dim)', color: 'var(--color-sky)',
                                                border: '1px solid var(--color-border-glow)',
                                                fontSize: '0.72rem', fontWeight: 600, cursor: 'pointer',
                                                display: 'inline-flex', alignItems: 'center', gap: 5,
                                            }}
                                        >
                                            <Key size={11} /> Switch to Cloud AI
                                        </button>
                                    </div>
                                </div>
                            </div>
                        ) : !hasServerOrUserAi ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                                {deterministicTodayBrief && <AiVerdictCard verdict={deterministicTodayBrief} />}
                                <div style={{
                                    background: 'var(--color-glass-subtle-bg)', border: '1px solid var(--color-border-glow)',
                                    borderRadius: 14, padding: '10px 14px',
                                    display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap',
                                }}>
                                    <span style={{ fontSize: '0.74rem', color: 'var(--color-text-muted)', lineHeight: 1.4, flex: 1 }}>
                                        Want conversational AI coaching &amp; 7-day summaries? Add a free Gemini key or enable Chrome Gemini Nano.
                                    </span>
                                    <button
                                        onClick={openSettings}
                                        style={{
                                            padding: '6px 12px', borderRadius: 100,
                                            background: 'var(--color-surface-3)', color: 'var(--color-text-primary)',
                                            fontSize: '0.72rem', fontWeight: 600, cursor: 'pointer',
                                            display: 'inline-flex', alignItems: 'center', gap: 5,
                                            border: '1px solid var(--color-border-strong)', flexShrink: 0,
                                        }}
                                    >
                                        <Key size={12} /> AI Model Studio
                                    </button>
                                </div>
                            </div>
                        ) : null}
                    </div>

                    {/* Safety disclaimer */}
                    <div style={{
                        display: 'flex', gap: 7, padding: '8px 12px', margin: '10px 0 2px',
                        background: 'rgba(245,158,11,0.06)', borderRadius: 10, border: '1px solid rgba(245,158,11,0.14)',
                    }}>
                        <AlertTriangle size={11} color="var(--color-amber)" style={{ flexShrink: 0, marginTop: 2 }} />
                        <span style={{ fontSize: '0.65rem', color: 'var(--color-warning-text)', lineHeight: 1.5 }}>
                            Always verify with local pilots and live windsocks before launching.
                        </span>
                    </div>

                    {/* Today / Tomorrow cards */}
                    {(today || tomorrow) && (
                        <div style={{ display: 'flex', gap: 8, padding: '12px 0' }}>
                            {today && (
                                <DaySummaryCard
                                    day={today} label="Today"
                                    onClick={() => { setActiveTab('today'); setActiveDayIndex(0); }}
                                    active={activeTab === 'today'}
                                    aiVerdict={forecast?.aiVerdict}
                                />
                            )}
                            {tomorrow && (
                                <DaySummaryCard
                                    day={tomorrow} label="Tomorrow"
                                    onClick={() => { setActiveTab('tomorrow'); setActiveDayIndex(1); }}
                                    active={activeTab === 'tomorrow'}
                                    aiVerdict={forecast?.aiVerdicts?.[tomorrow.date]}
                                />
                            )}
                        </div>
                    )}

                    {/* Pill Tabs */}
                    <div style={{ display: 'flex', gap: 5, marginBottom: 14, background: 'var(--color-surface-3)', borderRadius: 12, padding: 4 }}>
                        {[
                            { key: 'today', label: '☀️ Today' },
                            { key: 'tomorrow', label: '🌤 Tomorrow' },
                            { key: 'week', label: '📅 This Week' },
                        ].map((t) => {
                            const isActive = activeTab === t.key || (activeTab === 'custom' && ((t.key === 'today' && activeDayIndex === 0) || (t.key === 'tomorrow' && activeDayIndex === 1)));
                            return (
                                <button key={t.key} onClick={() => {
                                    setActiveTab(t.key);
                                    if (t.key === 'today') setActiveDayIndex(0);
                                    else if (t.key === 'tomorrow') setActiveDayIndex(1);
                                }} style={{
                                    flex: 1, padding: '8px 10px', borderRadius: 9, border: 'none', cursor: 'pointer',
                                    fontSize: '0.78rem', fontWeight: 600,
                                    background: isActive ? 'var(--color-sky-dim)' : 'transparent',
                                    color: isActive ? 'var(--color-sky)' : 'var(--color-text-dim)',
                                    boxShadow: isActive ? 'inset 0 0 0 1px rgba(0,200,255,0.25)' : 'none',
                                }}>
                                    {t.label}
                                </button>
                            );
                        })}
                    </div>

                    {/* Daily Detail View */}
                    {activeTab !== 'week' && displayDay && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                            {activeTab === 'custom' && activeDayIndex > 1 && (
                                <div style={{ fontSize: '0.85rem', fontWeight: 700, color: 'var(--color-sky)', marginBottom: -8 }}>
                                    Viewing: {formatDayLabel(displayDay.date, activeDayIndex).top} {formatDayLabel(displayDay.date, activeDayIndex).bottom}
                                </div>
                            )}

                            {/* Daily AI or rule window callout (skip duplicate Today box when AiVerdictCard already shows at top) */}
                            {(() => {
                                const dayVerdict = forecast?.aiVerdicts?.[displayDay.date] || (activeDayIndex === 0 ? forecast?.aiVerdict : null);
                                if (activeDayIndex === 0 && hasServerOrUserAi && forecast?.aiVerdict && !forecast.aiVerdict._fallback) {
                                    return null;
                                }
                                if (dayVerdict && !dayVerdict._fallback) {
                                    const ratingColor = RATING_COLOR[dayVerdict.rating] || RATING_COLOR.NO_GO;
                                    const Icon = dayVerdict.rating === 'GO' ? CheckCircle : dayVerdict.rating === 'MARGINAL' ? MinusCircle : XCircle;
                                    return (
                                        <div style={{ padding: '12px 14px', borderRadius: 13, background: RATING_BG[dayVerdict.rating] || 'var(--color-surface-3)', border: `1px solid ${RATING_BORDER[dayVerdict.rating] || 'var(--color-border-base)'}`, display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                                            <Icon size={16} color={ratingColor} style={{ marginTop: 2, flexShrink: 0 }} />
                                            <div style={{ flex: 1 }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                                                    <span style={{ fontSize: '0.82rem', fontWeight: 700, color: ratingColor }}>
                                                        {dayVerdict.rating === 'GO' ? 'Good flying conditions' : dayVerdict.rating === 'MARGINAL' ? 'Marginal conditions' : 'Not recommended'}
                                                    </span>
                                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, background: 'var(--color-sky-dim)', borderRadius: 100, padding: '1px 6px', fontSize: '0.58rem', fontWeight: 700, color: 'var(--color-sky)' }}>
                                                        <Sparkles size={8} /> AI
                                                    </span>
                                                </div>
                                                {dayVerdict.bestWindow && <div style={{ fontSize: '0.74rem', color: 'var(--color-go)', fontWeight: 600, marginBottom: 4 }}>🕐 Best window: {dayVerdict.bestWindow}</div>}
                                                <div style={{ fontSize: '0.72rem', color: 'var(--color-text-secondary)', lineHeight: 1.5, background: 'var(--color-surface-3)', padding: '6px 8px', borderRadius: 7, marginTop: 4 }}>
                                                    {dayVerdict.reasoning}
                                                </div>
                                            </div>
                                        </div>
                                    );
                                }
                                if (displayDay.bestWindowStart && displayDay.bestWindowHours > 0) {
                                    return (
                                        <div style={{ padding: '12px 14px', borderRadius: 13, background: 'var(--color-rating-go-bg)', border: '1px solid var(--color-rating-go-border)', display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                                            <CheckCircle size={16} color="var(--color-go)" style={{ marginTop: 2, flexShrink: 0 }} />
                                            <div>
                                                <div style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--color-go)' }}>
                                                    Best window: {formatTime(displayDay.bestWindowStart)} – {formatTime(displayDay.bestWindowEnd)}
                                                </div>
                                                <div style={{ fontSize: '0.7rem', color: 'var(--color-text-dim)', marginTop: 3 }}>
                                                    {displayDay.bestWindowHours} consecutive GO hours (rule-based)
                                                </div>
                                            </div>
                                        </div>
                                    );
                                }
                                return null;
                            })()}

                            {/* Launch Wind Rose & Verified Aspect */}
                            {(() => {
                                const effectiveSite = forecast?.site || site || {};
                                const dirs = effectiveSite.windDirections || {};
                                const dirsKnown = effectiveSite.windDirectionsKnown !== false && Object.values(dirs).some((v) => Number(v) >= 1);
                                const currentDeg = forecast?.current?.windDirection10m ?? displayDay?.hours?.[0]?.windDirection ?? null;
                                return (
                                    <div style={{
                                        display: 'flex', alignItems: 'center', gap: 14,
                                        padding: '10px 14px', borderRadius: 14,
                                        background: 'var(--color-surface-2)',
                                        border: `1px solid ${dirsKnown ? 'var(--color-border-subtle)' : 'var(--color-rating-marginal-border)'}`,
                                    }}>
                                        <div style={{ flexShrink: 0 }}>
                                            <WindRose windDirections={dirs} currentWindDeg={currentDeg} size={74} />
                                        </div>
                                        <div style={{ flex: 1, minWidth: 0 }}>
                                            <div style={{ fontSize: '0.67rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: 'var(--color-text-dim)', marginBottom: 4 }}>
                                                Launch Wind Sector
                                            </div>
                                            {dirsKnown ? (
                                                <>
                                                    <div style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--color-text-heading)', lineHeight: 1.35 }}>
                                                        Faces {formatSupportedWindDirections(dirs)}
                                                        {effectiveSite.windArc && (
                                                            <span style={{ fontSize: '0.7rem', fontWeight: 600, color: 'var(--color-sky)', marginLeft: 6, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
                                                                ({effectiveSite.windArc})
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div style={{ fontSize: '0.68rem', color: 'var(--color-text-muted)', marginTop: 3 }}>
                                                        Green = ideal · Amber = marginal · Arrow = current wind
                                                        {effectiveSite.nearestLz?.name && ` · LZ ${effectiveSite.nearestLz.distanceKm} km`}
                                                    </div>
                                                </>
                                            ) : (
                                                <div style={{ fontSize: '0.76rem', color: 'var(--color-marginal)', fontWeight: 600, lineHeight: 1.4 }}>
                                                    ⚠️ Launch wind directions unverified for this pin — rating capped at Marginal until confirmed locally.
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                );
                            })()}

                            {/* Soaring & Wind Shear Cockpit Card */}
                            <SoaringMetricsCard soaring={displayDay.soaring} />

                            {/* Local Site Dossier, Radio, Access, & Structured Safety Hazards */}
                            <SiteGuideCard site={forecast?.site || site} siteGuide={forecast?.siteGuide || null} />

                            {/* Scannable Hourly Meteogram Strip */}
                            <div>
                                <div style={{ fontSize: '0.7rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--color-text-dim)', marginBottom: 8 }}>
                                    Hourly Launch Alignment Strip
                                </div>
                                <HourlyTimeline hours={displayDay.hours} selectedDate={displayDay.date} />
                            </div>

                            {/* Wind by Altitude */}
                            <div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10, position: 'relative' }}>
                                    <div style={{ fontSize: '0.7rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--color-text-dim)' }}>
                                        Wind by Altitude (ASL)
                                    </div>
                                    <AslTooltip altitude={site?.altitude || 0} leftOffset={160} />
                                </div>
                                <WindAltBar hours={displayDay.hours} baseAlt={site?.altitude || 0} />
                            </div>

                            {/* Hourly Wind Curve */}
                            <div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10, position: 'relative' }}>
                                    <div style={{ fontSize: '0.7rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--color-text-dim)' }}>
                                        Hourly Wind Forecast (ASL)
                                    </div>
                                    <AslTooltip altitude={site?.altitude || 0} leftOffset={200} />
                                </div>
                                <WindChart hours={displayDay.hours} baseAlt={site?.altitude || 0} />
                            </div>
                        </div>
                    )}

                    {/* 7-Day Heatmap Tab */}
                    {activeTab === 'week' && forecast.days && (
                        <div>
                            <div style={{ fontSize: '0.7rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--color-text-dim)', marginBottom: 14 }}>
                                7-Day Flyability Outlook
                            </div>
                            <WeekHeatmap days={forecast.days} aiVerdicts={forecast.aiVerdicts || {}} onDayClick={(idx) => {
                                setActiveDayIndex(idx);
                                setActiveTab(idx === 0 ? 'today' : idx === 1 ? 'tomorrow' : 'custom');
                            }} />
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
