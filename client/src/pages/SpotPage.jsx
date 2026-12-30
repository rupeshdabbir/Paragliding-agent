import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useParams, useSearchParams, useNavigate, useLocation } from 'react-router-dom';
import { motion } from 'motion/react';
import {
    ArrowLeft,
    Star,
    Share2,
    AlertTriangle,
    RefreshCw,
    Compass,
    Search,
    ArrowRight,
    CheckCircle2,
    ChevronDown,
    Layers,
    Info,
} from 'lucide-react';
import TopCommandDock from '../components/TopCommandDock.jsx';
import SkyPilotLoader from '../components/SkyPilotLoader.jsx';
import { toast } from '../components/UpdateToast.jsx';
import AiCommandBrief from '../components/spot/AiCommandBrief.jsx';
import SiteLiveHub from '../components/spot/SiteLiveHub.jsx';
import WindyMeteogram from '../components/spot/WindyMeteogram.jsx';
import VerticalProfile from '../components/spot/VerticalProfile.jsx';
import SiteInfoDossier from '../components/spot/SiteInfoDossier.jsx';
import { useAppConfig } from '../context/AppConfigContext.jsx';
import { getAIHeaders } from '../utils/aiHeaders.jsx';
import { cachedFetchJson, getCachedJson, setCachedJson } from '../utils/fastCache.js';
import { generateLocalWeeklyVerdicts } from '../services/aiOrchestrator.js';
import { trackEvent } from '../utils/analytics.js';
import { WEATHER_MODEL_LIST, resolveWeatherModel } from '../../../shared/weatherModels.js';
import { profileCacheKey } from '../../../shared/pilotProfile.js';
import { buildDeterministicDayBrief } from '../../../shared/deterministicBrief.js';

const CLOUD_VERDICT_CACHE_PREFIX = 'skypilot_cloud_verdict_v1:';
const CLOUD_VERDICT_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const PLAY_INTERVAL_MS = 850;
const COLD_LOAD_SLOW_MS = 4_000;
const COLD_LOAD_TIMEOUT_MS = 12_000;
const SPOT_CACHE_TTL_MS = 120_000; // 2-min SWR cache for 0ms revisit & model switching
const VERDICT_MAX_RETRIES = 2;

function buildSpotSiteUrl(siteId) {
    return siteId ? `/api/sites/${encodeURIComponent(siteId)}` : null;
}

function buildSpotFeedsUrl(siteId) {
    return siteId ? `/api/sites/${encodeURIComponent(siteId)}/feeds` : null;
}

function buildSpotForecastRequest(activeSite, modelId) {
    const params = new URLSearchParams({
        lat: String(activeSite.lat),
        lng: String(activeSite.lng),
        model: modelId,
        skipAi: '1',
    });
    if (activeSite.id) params.set('siteId', String(activeSite.id));
    if (activeSite.name) params.set('siteName', activeSite.name);
    if (activeSite.altitude) params.set('siteAlt', String(activeSite.altitude));
    if (activeSite.windDirections) params.set('windDirs', JSON.stringify(activeSite.windDirections));
    if (activeSite.siteTypes) params.set('siteTypes', JSON.stringify(activeSite.siteTypes));
    const url = `/api/forecast?${params.toString()}`;
    const cacheKey = `/api/forecast?id=${activeSite.id || ''}&lat=${Number(activeSite.lat).toFixed(4)}&lng=${Number(activeSite.lng).toFixed(4)}&model=${modelId}&skipAi=1`;
    return { url, cacheKey };
}

function buildSpotObsUrl(activeSite) {
    const params = new URLSearchParams({
        lat: String(activeSite.lat),
        lon: String(activeSite.lng),
    });
    if (activeSite.altitude) params.set('elev', String(activeSite.altitude));
    return `/api/observations?${params.toString()}`;
}

function buildSpotNearbyUrl(activeSite) {
    const params = new URLSearchParams({
        lat: String(activeSite.lat),
        lng: String(activeSite.lng),
        distance: '40',
        radius: '40',
        limit: '14',
        skipWeather: '1',
    });
    return `/api/sites?${params.toString()}`;
}
const VERDICT_RETRY_BACKOFF_MS = [800, 1500];
const VERDICT_ATTEMPT_TIMEOUT_MS = 18_000;

function sleepWithSignal(ms, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
            return;
        }
        const onAbort = () => {
            clearTimeout(timer);
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}

function isBusyAiSignal(status, body, text = '') {
    if (status === 503) return true;
    if (body?.providerBusy || body?.aiStatus?.busy) return true;
    const combined = `${body?.error || ''} ${body?.aiStatus?.message || ''} ${text || ''}`.toLowerCase();
    if (body?.quotaExceeded) return false;
    return (
        combined.includes('503') ||
        combined.includes('overloaded') ||
        combined.includes('high demand') ||
        combined.includes('temporarily busy') ||
        combined.includes('service unavailable') ||
        combined.includes('unavailable')
    );
}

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

function readStoredPilotProfile() {
    try {
        const raw = localStorage.getItem('skypilot_pilot_profile');
        return raw ? JSON.parse(raw) : null;
    } catch {
        return null;
    }
}

function computeDistanceMi(lat1, lng1, lat2, lng2) {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const R = 3958.8;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return Math.round(2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function findInitialHourIndex(hourly, currentIso, requestedDay) {
    if (!Array.isArray(hourly) || hourly.length === 0) return 0;

    const todayPrefix = currentIso && typeof currentIso === 'string'
        ? currentIso.slice(0, 10)
        : null;

    // Only jump to noon (12:00 PM) when a future/non-today day was explicitly requested (?day=YYYY-MM-DD)
    if (requestedDay && requestedDay !== todayPrefix) {
        const noonIdx = hourly.findIndex((h) => h.time?.startsWith(requestedDay) && h.hour === 12);
        if (noonIdx !== -1) return noonIdx;
        const dayIdx = hourly.findIndex((h) => h.time?.startsWith(requestedDay));
        if (dayIdx !== -1) return dayIdx;
    }

    // For today (no ?day= OR ?day=today), always start squarely on site-local "Now"
    if (currentIso && typeof currentIso === 'string') {
        const hourPrefix = currentIso.slice(0, 13); // YYYY-MM-DDTHH
        const exactIdx = hourly.findIndex((h) => h.time?.startsWith(hourPrefix));
        if (exactIdx !== -1) return exactIdx;
    }

    // Fallback to first noon or hour 0
    const firstNoon = hourly.findIndex((h) => h.hour === 12);
    return firstNoon !== -1 ? firstNoon : 0;
}

async function copyTextToClipboard(text) {
    if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
}

/**
 * Full Spot Flight Cockpit (`/spot/:id?day=&model=`)
 *
 * Layout hierarchy:
 * 1. Floating TopCommandDock + Spot Header Breadcrumb, Nearby Switcher, Weather Model Spring Pills, Favorite & Share ↗
 * 2. HERO TOP SLOT: AiCommandBrief (AI verdict + Consensus + Live NOAA METAR + Inline Ask SkyPilot)
 * 3. Smart "Flyable Nearby Instead" Banner (shown automatically when current site/day is NO-GO and a nearby site is GO)
 * 4. Windy-Style Multi-Day Forecast Meteogram + 360° Tactical Wind Compass
 * 5. Interactive Vertical Profile (9-Level/4-Level Windgram + Live Emagram Sounding + Multi-Model Table + SiteGuideCard)
 */
export default function SpotPage({ hideDock = false }) {
    const { id } = useParams();
    const [searchParams, setSearchParams] = useSearchParams();
    const navigate = useNavigate();
    const location = useLocation();

    const {
        hasKey,
        hasServerOrUserAi,
        serverFreeTier,
        isWebAI,
        provider: activeProvider,
        model: activeModel,
        configVersion,
        isFavorite,
        toggleFavorite,
    } = useAppConfig();

    const modelSpec = useMemo(
        () => resolveWeatherModel(searchParams.get('model') || 'auto'),
        [searchParams]
    );
    const activeModelId = modelSpec.id;
    const requestedDay = searchParams.get('day') || '';

    // Site cold-load state (0ms synchronous hydration from fastCache or router state)
    const initialSiteUrl = buildSpotSiteUrl(id);
    const cachedSiteEntry = initialSiteUrl ? getCachedJson(initialSiteUrl, SPOT_CACHE_TTL_MS) : null;
    const initialPassedSite = location.state?.site && String(location.state.site.id) === String(id)
        ? location.state.site
        : (cachedSiteEntry?.site || null);
    const initialCachedForecast = initialPassedSite?.lat != null && initialPassedSite?.lng != null
        ? getCachedJson(buildSpotForecastRequest(initialPassedSite, activeModelId).cacheKey, SPOT_CACHE_TTL_MS)
        : null;
    const initialCachedObs = initialPassedSite?.lat != null && initialPassedSite?.lng != null
        ? getCachedJson(buildSpotObsUrl(initialPassedSite), SPOT_CACHE_TTL_MS)
        : null;
    const initialFeedsUrl = buildSpotFeedsUrl(initialPassedSite?.id || id);
    const initialCachedFeed = initialFeedsUrl ? getCachedJson(initialFeedsUrl, SPOT_CACHE_TTL_MS) : null;

    const [site, setSite] = useState(initialPassedSite);
    const [siteGuide, setSiteGuide] = useState(cachedSiteEntry?.siteGuide || null);
    const [siblingSites, setSiblingSites] = useState(
        Array.isArray(cachedSiteEntry?.siblingSites) ? cachedSiteEntry.siblingSites : []
    );
    const [siteLoading, setSiteLoading] = useState(!initialPassedSite);
    const [notFound, setNotFound] = useState(false);
    const [siteError, setSiteError] = useState(null);
    const [siteReloadKey, setSiteReloadKey] = useState(0);
    const [coldLoadSlow, setColdLoadSlow] = useState(false);

    // Parallel telemetry states
    const [forecast, setForecast] = useState(initialCachedForecast);
    const [forecastLoading, setForecastLoading] = useState(
        !initialCachedForecast || !initialCachedForecast.consensus?.available
    );
    const [forecastError, setForecastError] = useState(null);

    const [observation, setObservation] = useState(initialCachedObs);
    const [obsLoading, setObsLoading] = useState(!initialCachedObs);
    const [siteFeed, setSiteFeed] = useState(initialCachedFeed);

    const [nearbySites, setNearbySites] = useState([]);
    const [betterNearbySite, setBetterNearbySite] = useState(null);

    // Async AI verdict state
    const [verdictLoading, setVerdictLoading] = useState(false);
    const [verdictError, setVerdictError] = useState(null);
    const [verdictStatus, setVerdictStatus] = useState({
        phase: 'idle',
        attempt: 0,
        maxAttempts: VERDICT_MAX_RETRIES,
        message: null,
    });
    const [pilotVersion, setPilotVersion] = useState(0);
    const verdictAbortRef = useRef(null);
    const cockpitAbortRef = useRef(null);

    // Unified synchronized cockpit timeline state (anchored to site-local "Now" on initial load)
    const [selectedHourIndex, setSelectedHourIndex] = useState(() => (
        initialCachedForecast?.hourly?.length
            ? findInitialHourIndex(initialCachedForecast.hourly, initialCachedForecast.current?.time, requestedDay)
            : 0
    ));
    const [isPlaying, setIsPlaying] = useState(false);
    const didInitHourRef = useRef(false);
    const selectedHourTimeRef = useRef(
        initialCachedForecast?.hourly?.[
            initialCachedForecast?.hourly?.length
                ? findInitialHourIndex(initialCachedForecast.hourly, initialCachedForecast.current?.time, requestedDay)
                : 0
        ]?.time || null
    );
    const lastSiteIdRef = useRef(initialPassedSite?.id || id || null);
    const lastRequestedDayRef = useRef(requestedDay);

    // Re-anchor timeline cleanly whenever navigating to a different site or external ?day= target
    useEffect(() => {
        const nextSiteKey = site?.id || id || null;
        if (nextSiteKey !== lastSiteIdRef.current) {
            lastSiteIdRef.current = nextSiteKey;
            didInitHourRef.current = false;
            selectedHourTimeRef.current = null;
        }
    }, [site?.id, id]);

    useEffect(() => {
        if (requestedDay === lastRequestedDayRef.current) return;
        lastRequestedDayRef.current = requestedDay;
        if (!forecast?.hourly?.length) {
            didInitHourRef.current = false;
            selectedHourTimeRef.current = null;
            return;
        }
        // If user didn't already jump into this day via Meteogram day pill, anchor cleanly via findInitialHourIndex
        if (!requestedDay || !selectedHourTimeRef.current?.startsWith(requestedDay)) {
            const targetIdx = findInitialHourIndex(forecast.hourly, forecast.current?.time, requestedDay);
            setSelectedHourIndex(targetIdx);
            selectedHourTimeRef.current = forecast.hourly[targetIdx]?.time || null;
            didInitHourRef.current = true;
        }
    }, [requestedDay, forecast?.hourly, forecast?.current?.time]);

    useEffect(() => () => {
        verdictAbortRef.current?.abort();
        cockpitAbortRef.current?.abort();
    }, []);

    // Listen for pilot profile updates to refresh verdicts cleanly
    useEffect(() => {
        const handleProfileChange = () => setPilotVersion((v) => v + 1);
        window.addEventListener('pilot-profile-saved', handleProfileChange);
        window.addEventListener('pilot-profile-changed', handleProfileChange);
        return () => {
            window.removeEventListener('pilot-profile-saved', handleProfileChange);
            window.removeEventListener('pilot-profile-changed', handleProfileChange);
        };
    }, []);

    // 1. Cold-load canonical site metadata via GET /api/sites/:id (with 0ms fastCache + 12s hard timeout)
    useEffect(() => {
        if (!id) {
            setNotFound(true);
            setSiteLoading(false);
            return;
        }
        const siteUrl = buildSpotSiteUrl(id);
        const forceRefresh = siteReloadKey > 0;
        const cachedEntry = !forceRefresh && siteUrl ? getCachedJson(siteUrl, SPOT_CACHE_TTL_MS) : null;

        setNotFound(false);
        setSiteError(null);
        setBetterNearbySite(null);
        setIsPlaying(false);
        didInitHourRef.current = false;
        selectedHourTimeRef.current = null;

        if (cachedEntry?.site) {
            setSite(cachedEntry.site);
            setSiteGuide(cachedEntry.siteGuide || null);
            setSiblingSites(Array.isArray(cachedEntry.siblingSites) ? cachedEntry.siblingSites : []);
            setSiteLoading(false);
            if (cachedEntry.site?.name) {
                document.title = `${cachedEntry.site.name} · SkyPilot Cockpit`;
            }
            return () => {
                document.title = 'SkyPilot — Paragliding Weather Cockpit';
            };
        }

        const controller = new AbortController();
        let timedOut = false;
        const timeoutId = setTimeout(() => {
            timedOut = true;
            controller.abort();
        }, COLD_LOAD_TIMEOUT_MS);

        if (!initialPassedSite || String(initialPassedSite.id) !== String(id)) {
            setSite(null);
            setSiteGuide(null);
            setSiblingSites([]);
            setForecast(null);
            setObservation(null);
            setSiteFeed(null);
            setForecastLoading(true);
            setSiteLoading(true);
        }

        cachedFetchJson(siteUrl, {
            ttlMs: SPOT_CACHE_TTL_MS,
            signal: controller.signal,
            force: forceRefresh,
        })
            .then((data) => {
                if (controller.signal.aborted || !data) return;
                setSite(data.site);
                setSiteGuide(data.siteGuide || null);
                setSiblingSites(Array.isArray(data.siblingSites) ? data.siblingSites : []);
                setSiteLoading(false);
                if (data.site?.name) {
                    document.title = `${data.site.name} · SkyPilot Cockpit`;
                }
            })
            .catch((err) => {
                if (timedOut) {
                    setSiteError('Launch lookup timed out after 12s — please retry.');
                    setSiteLoading(false);
                    return;
                }
                if (err.name === 'AbortError') return;
                if (err.status === 404) {
                    setNotFound(true);
                    setSiteLoading(false);
                    return;
                }
                if (err.status === 429) {
                    setSiteError('Server rate limit reached — wait a moment and retry.');
                    setSiteLoading(false);
                    return;
                }
                if (err.status === 503) {
                    setSiteError('Site service temporarily busy — please retry in a moment.');
                    setSiteLoading(false);
                    return;
                }
                setSiteError(err.message || 'Could not load launch site.');
                setSiteLoading(false);
            })
            .finally(() => {
                clearTimeout(timeoutId);
            });

        return () => {
            clearTimeout(timeoutId);
            controller.abort();
            document.title = 'SkyPilot — Paragliding Weather Cockpit';
        };
    }, [id, siteReloadKey]); // eslint-disable-line react-hooks/exhaustive-deps

    // Async AI Verdict runner (Cloud POST /api/forecast/verdict w/ transparent 2-retry 503 loop or Chrome Built-in AI)
    const runAsyncVerdict = useCallback(async (forecastData, activeSite, parentSignal, { forceFresh = false } = {}) => {
        if (!forecastData?.days?.length || !activeSite) return;

        // Abort any prior in-flight verdict cycle cleanly
        verdictAbortRef.current?.abort();
        const runController = new AbortController();
        verdictAbortRef.current = runController;

        const onParentAbort = () => runController.abort();
        if (parentSignal?.aborted) {
            runController.abort();
            return;
        }
        parentSignal?.addEventListener('abort', onParentAbort, { once: true });

        const pilotProfileRaw = localStorage.getItem('skypilot_pilot_profile') || '';
        const parsedProfile = readStoredPilotProfile();
        const targetToday = forecastData.today || forecastData.days[0]?.date || '';

        const cleanupParent = () => {
            parentSignal?.removeEventListener('abort', onParentAbort);
        };

        if (isWebAI) {
            setVerdictLoading(true);
            setVerdictError(null);
            setVerdictStatus({
                phase: 'loading',
                attempt: 0,
                maxAttempts: VERDICT_MAX_RETRIES,
                message: 'Refining AI brief…',
            });
            try {
                const localRes = await generateLocalWeeklyVerdicts(forecastData.site || activeSite, forecastData.days, parsedProfile);
                if (runController.signal.aborted) return;
                if (localRes?.aiVerdicts) {
                    setForecast((prev) => (prev ? { ...prev, aiVerdict: localRes.aiVerdict, aiVerdicts: localRes.aiVerdicts } : prev));
                    setVerdictStatus({ phase: 'ready', attempt: 0, maxAttempts: VERDICT_MAX_RETRIES, message: null });
                } else {
                    setVerdictStatus({ phase: 'idle', attempt: 0, maxAttempts: VERDICT_MAX_RETRIES, message: null });
                }
            } catch (err) {
                if (!runController.signal.aborted) {
                    setVerdictError(err.message || 'Local AI unavailable — showing instant rule-based brief.');
                    setVerdictStatus({ phase: 'idle', attempt: 0, maxAttempts: VERDICT_MAX_RETRIES, message: null });
                }
            } finally {
                cleanupParent();
                if (!runController.signal.aborted) setVerdictLoading(false);
            }
            return;
        }

        if (!hasServerOrUserAi) {
            cleanupParent();
            return;
        }

        const effectiveProvider = hasKey ? activeProvider : 'gemini';
        const effectiveModel = hasKey ? activeModel : (serverFreeTier?.model || 'gemini-3.5-flash-lite');
        const vCacheKey = `${Number(activeSite.lat).toFixed(3)},${Number(activeSite.lng).toFixed(3)}:${targetToday}:${activeModelId}:${effectiveProvider}:${effectiveModel}:${profileCacheKey(parsedProfile)}`;

        if (!forceFresh) {
            const cachedCloud = readCloudVerdictCache(vCacheKey);
            if (cachedCloud?.aiVerdict && !cachedCloud.aiVerdict._fallback) {
                const hydratedVerdict = { ...cachedCloud.aiVerdict, _isCached: true, _cachedAt: cachedCloud.ts };
                setForecast((prev) => (prev ? { ...prev, aiVerdict: hydratedVerdict, aiVerdicts: cachedCloud.aiVerdicts } : prev));
                setVerdictStatus({ phase: 'ready', attempt: 0, maxAttempts: VERDICT_MAX_RETRIES, message: null });
                cleanupParent();
                return;
            }
        }

        setVerdictLoading(true);
        setVerdictError(null);
        setVerdictStatus({
            phase: 'loading',
            attempt: 0,
            maxAttempts: VERDICT_MAX_RETRIES,
            message: 'Refining AI brief…',
        });

        const requestBody = JSON.stringify({
            site: forecastData.site || activeSite,
            days: forecastData.days.map((d) => ({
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
        });

        try {
            for (let attempt = 0; attempt <= VERDICT_MAX_RETRIES; attempt++) {
                if (runController.signal.aborted) return;

                if (attempt > 0) {
                    setVerdictStatus({
                        phase: 'retrying',
                        attempt,
                        maxAttempts: VERDICT_MAX_RETRIES,
                        message: `Gemini API is busy — retrying (${attempt}/${VERDICT_MAX_RETRIES})…`,
                    });
                }

                const attemptController = new AbortController();
                const onRunAbort = () => attemptController.abort();
                runController.signal.addEventListener('abort', onRunAbort, { once: true });

                let timedOut = false;
                const watchdog = setTimeout(() => {
                    timedOut = true;
                    attemptController.abort();
                }, VERDICT_ATTEMPT_TIMEOUT_MS);

                // If the initial attempt takes > 2.5s (e.g. server-side 503 retries), reassure the user
                const slowTimer = attempt === 0
                    ? setTimeout(() => {
                        if (!runController.signal.aborted && !attemptController.signal.aborted) {
                            setVerdictStatus((prev) => (
                                prev.phase === 'loading'
                                    ? {
                                        phase: 'retrying',
                                        attempt: 1,
                                        maxAttempts: VERDICT_MAX_RETRIES,
                                        message: 'Gemini API is busy — retrying (1/2)…',
                                    }
                                    : prev
                            ));
                        }
                    }, 2500)
                    : null;

                let res = null;
                let body = null;
                let fetchErr = null;
                try {
                    res = await fetch('/api/forecast/verdict', {
                        method: 'POST',
                        signal: attemptController.signal,
                        headers: {
                            'Content-Type': 'application/json',
                            ...getAIHeaders(),
                            ...(pilotProfileRaw ? { 'x-pilot-profile': pilotProfileRaw } : {}),
                        },
                        body: requestBody,
                    });
                    body = await res.json().catch(() => ({}));
                } catch (err) {
                    fetchErr = err;
                } finally {
                    clearTimeout(watchdog);
                    if (slowTimer) clearTimeout(slowTimer);
                    runController.signal.removeEventListener('abort', onRunAbort);
                }

                if (runController.signal.aborted) return;

                // Evaluate whether this attempt succeeded cleanly, hit transient 503/busy, or hit a non-retryable error
                const isFallbackBusy = Boolean(
                    res?.ok && (
                        body?.aiStatus?.busy ||
                        (body?.aiVerdict?._fallback && isBusyAiSignal(200, body, body?.aiVerdict?._error))
                    )
                );
                const isHttpOrNetBusy = Boolean(
                    timedOut ||
                    (!res?.ok && isBusyAiSignal(res?.status, body, fetchErr?.message))
                );

                if (res?.ok && !isFallbackBusy) {
                    if (body?.aiVerdicts || body?.aiVerdict) {
                        if (body.aiVerdict && !body.aiVerdict._fallback) {
                            writeCloudVerdictCache(vCacheKey, {
                                aiVerdict: body.aiVerdict,
                                aiVerdicts: body.aiVerdicts,
                            });
                        }
                        setForecast((prev) => (prev ? { ...prev, aiVerdict: body.aiVerdict, aiVerdicts: body.aiVerdicts } : prev));
                    }
                    setVerdictStatus({ phase: 'ready', attempt, maxAttempts: VERDICT_MAX_RETRIES, message: null });
                    return;
                }

                if (isFallbackBusy || isHttpOrNetBusy) {
                    if (attempt < VERDICT_MAX_RETRIES) {
                        const nextAttempt = attempt + 1;
                        setVerdictStatus({
                            phase: 'retrying',
                            attempt: nextAttempt,
                            maxAttempts: VERDICT_MAX_RETRIES,
                            message: `Gemini API is busy — retrying (${nextAttempt}/${VERDICT_MAX_RETRIES})…`,
                        });
                        await sleepWithSignal(VERDICT_RETRY_BACKOFF_MS[attempt] || 1200, runController.signal);
                        continue;
                    }
                    // Exhausted retries — keep 0ms deterministic brief visible & show non-alarming busy pill + Retry AI
                    setVerdictError(null);
                    setVerdictStatus({
                        phase: 'busy',
                        attempt: VERDICT_MAX_RETRIES,
                        maxAttempts: VERDICT_MAX_RETRIES,
                        message: 'Gemini API busy · Showing instant flight rules',
                    });
                    return;
                }

                // Non-busy error (e.g. invalid API key, quota limit)
                const detail = body?.error || fetchErr?.message || (res ? `HTTP ${res.status}` : 'AI verdict unavailable.');
                setVerdictError(detail);
                setVerdictStatus({ phase: 'idle', attempt: 0, maxAttempts: VERDICT_MAX_RETRIES, message: null });
                return;
            }
        } catch (err) {
            if (err?.name === 'AbortError' || runController.signal.aborted) return;
            setVerdictError(err.message || 'AI verdict unavailable — showing instant deterministic brief.');
            setVerdictStatus({ phase: 'idle', attempt: 0, maxAttempts: VERDICT_MAX_RETRIES, message: null });
        } finally {
            cleanupParent();
            if (!runController.signal.aborted) setVerdictLoading(false);
        }
    }, [isWebAI, hasServerOrUserAi, hasKey, activeProvider, activeModel, serverFreeTier?.model, activeModelId]);

    // 2. Parallel fetch: Forecast (?skipAi=1) + Live NOAA METAR Observations + Nearby Sites (?skipWeather=1)
    // Uses 2-min fastCache so revisiting from /chat or switching HRRR <-> Auto <-> ECMWF renders in 0ms!
    const loadCockpitData = useCallback(({ force = false } = {}) => {
        if (site?.lat == null || site?.lng == null) return undefined;

        cockpitAbortRef.current?.abort();
        const controller = new AbortController();
        cockpitAbortRef.current = controller;

        const { url: forecastUrl, cacheKey: forecastCacheKey } = buildSpotForecastRequest(site, activeModelId);
        const obsUrl = buildSpotObsUrl(site);
        const nearbyUrl = buildSpotNearbyUrl(site);
        const feedsUrl = buildSpotFeedsUrl(site.id || id);

        const cachedForecast = !force ? getCachedJson(forecastCacheKey, SPOT_CACHE_TTL_MS) : null;
        const needsConsensusRefresh = Boolean(cachedForecast && !cachedForecast.consensus?.available);
        const cachedObs = !force ? getCachedJson(obsUrl, SPOT_CACHE_TTL_MS) : null;
        const cachedNearby = !force ? getCachedJson(nearbyUrl, SPOT_CACHE_TTL_MS) : null;
        const cachedFeed = !force && feedsUrl ? getCachedJson(feedsUrl, SPOT_CACHE_TTL_MS) : null;

        setForecastError(null);
        setVerdictLoading(false);
        setVerdictError(null);
        setVerdictStatus({ phase: 'idle', attempt: 0, maxAttempts: VERDICT_MAX_RETRIES, message: null });

        trackEvent('spot_cockpit_loaded', { siteId: site.id, model: activeModelId, cached: Boolean(cachedForecast) });

        const applyForecastData = (data, { keepLoading = false, isBackgroundRefresh = false } = {}) => {
            setForecast((prev) => {
                if (isBackgroundRefresh && prev && !data.aiVerdict && !data.aiVerdicts && (prev.aiVerdict || prev.aiVerdicts)) {
                    return { ...data, aiVerdict: prev.aiVerdict, aiVerdicts: prev.aiVerdicts };
                }
                return data;
            });
            if (data.siteGuide && !siteGuide) setSiteGuide(data.siteGuide);
            if (!keepLoading) setForecastLoading(false);

            const nextHourly = data.hourly || [];
            if (!didInitHourRef.current) {
                const initIdx = findInitialHourIndex(nextHourly, data.current?.time, requestedDay);
                setSelectedHourIndex(initIdx);
                selectedHourTimeRef.current = nextHourly[initIdx]?.time || null;
                didInitHourRef.current = true;
            } else {
                // Preserve the exact selected clock hour (ISO time) across weather model switches,
                // falling back cleanly to site-local "Now" if the new model's horizon doesn't include it.
                const prevTime = selectedHourTimeRef.current;
                const matchedIdx = prevTime
                    ? nextHourly.findIndex((h) => h.time === prevTime || h.time?.slice(0, 13) === prevTime.slice(0, 13))
                    : -1;
                const nextIdx = matchedIdx !== -1
                    ? matchedIdx
                    : findInitialHourIndex(nextHourly, data.current?.time, null);
                setSelectedHourIndex(nextIdx);
                selectedHourTimeRef.current = nextHourly[nextIdx]?.time || null;
            }

            // Trigger non-blocking AI verdict right away (hits 0ms localStorage cache if already computed!)
            if (!isBackgroundRefresh && !data.aiVerdict && !data.aiVerdicts) {
                runAsyncVerdict(data, data.site || site, controller.signal);
            }
        };

        const pilotProfileRaw = localStorage.getItem('skypilot_pilot_profile') || '';
        const pendingRequests = [];
        let forecastTimeoutId = null;

        if (cachedForecast) {
            // Hydrate charts immediately; if consensus was missing in the degraded cache entry,
            // keep loading state active for consensus while refreshing cleanly in the background.
            applyForecastData(cachedForecast, { keepLoading: needsConsensusRefresh });
        }

        if (!cachedForecast || needsConsensusRefresh) {
            setForecastLoading(true);
            const forecastController = new AbortController();
            const onCockpitAbort = () => forecastController.abort();
            controller.signal.addEventListener('abort', onCockpitAbort, { once: true });

            let forecastTimedOut = false;
            forecastTimeoutId = setTimeout(() => {
                forecastTimedOut = true;
                forecastController.abort();
            }, COLD_LOAD_TIMEOUT_MS);

            pendingRequests.push(
                cachedFetchJson(forecastUrl, {
                    ttlMs: SPOT_CACHE_TTL_MS,
                    cacheKey: forecastCacheKey,
                    signal: forecastController.signal,
                    force: force || needsConsensusRefresh,
                    headers: {
                        ...getAIHeaders(),
                        ...(pilotProfileRaw ? { 'x-pilot-profile': pilotProfileRaw } : {}),
                    },
                })
                    .then((data) => {
                        if (controller.signal.aborted || forecastController.signal.aborted || !data) return;
                        applyForecastData(data, { isBackgroundRefresh: needsConsensusRefresh });
                    })
                    .catch((err) => {
                        if (needsConsensusRefresh) {
                            // Keep the cached charts visible; clear loading so the Retry Models button surfaces cleanly.
                            if (!controller.signal.aborted) setForecastLoading(false);
                            return;
                        }
                        if (forecastTimedOut && !controller.signal.aborted) {
                            setForecastError('Forecast timed out waiting on Open-Meteo (12s). Please retry.');
                            setForecastLoading(false);
                            return;
                        }
                        if (err.name === 'AbortError') return;
                        if (err.status === 429) {
                            setForecastError('Weather rate limit reached — wait a moment and retry.');
                        } else if (err.status === 503) {
                            setForecastError('Weather server is temporarily busy — please retry in a moment.');
                        } else {
                            setForecastError(err.message || 'Failed to load forecast.');
                        }
                        setForecastLoading(false);
                    })
                    .finally(() => {
                        clearTimeout(forecastTimeoutId);
                        controller.signal.removeEventListener('abort', onCockpitAbort);
                    })
            );
        }

        if (cachedObs) {
            setObservation(cachedObs);
            setObsLoading(false);
        } else {
            setObsLoading(true);
            pendingRequests.push(
                cachedFetchJson(obsUrl, { ttlMs: SPOT_CACHE_TTL_MS, signal: controller.signal, force })
                    .then((data) => {
                        if (controller.signal.aborted) return;
                        setObservation(data || { available: false, reason: 'METAR service unavailable' });
                        setObsLoading(false);
                    })
                    .catch((err) => {
                        if (err.name === 'AbortError') return;
                        setObservation({ available: false, reason: 'Could not reach NOAA METAR feed' });
                        setObsLoading(false);
                    })
            );
        }

        if (cachedNearby) {
            setNearbySites(Array.isArray(cachedNearby?.sites) ? cachedNearby.sites : []);
        } else {
            pendingRequests.push(
                cachedFetchJson(nearbyUrl, { ttlMs: SPOT_CACHE_TTL_MS, signal: controller.signal, force })
                    .then((data) => {
                        if (controller.signal.aborted) return;
                        const list = Array.isArray(data?.sites) ? data.sites : [];
                        setNearbySites(list);
                    })
                    .catch(() => { /* non-fatal */ })
            );
        }

        if (cachedFeed) {
            setSiteFeed(cachedFeed);
        } else if (feedsUrl) {
            pendingRequests.push(
                cachedFetchJson(feedsUrl, { ttlMs: SPOT_CACHE_TTL_MS, signal: controller.signal, force })
                    .then((data) => {
                        if (controller.signal.aborted) return;
                        setSiteFeed(data?.available ? data : null);
                    })
                    .catch(() => {
                        if (!controller.signal.aborted) setSiteFeed(null);
                    })
            );
        }

        if (pendingRequests.length > 0) {
            Promise.allSettled(pendingRequests);
        }

        return () => {
            if (forecastTimeoutId) clearTimeout(forecastTimeoutId);
            controller.abort();
        };
    }, [site?.id, site?.lat, site?.lng, activeModelId, configVersion, pilotVersion, serverFreeTier?.enabled]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        const cleanup = loadCockpitData();
        return () => cleanup?.();
    }, [loadCockpitData]);

    // Derived hourly, current hour index, selected hour, selected day, and active verdict
    const hourly = useMemo(() => forecast?.hourly || [], [forecast]);
    const days = useMemo(() => forecast?.days || [], [forecast]);
    const todayStr = forecast?.today || days[0]?.date || null;

    const currentHourIndex = useMemo(() => {
        if (!hourly.length) return 0;
        const curIso = forecast?.current?.time;
        if (curIso) {
            const idx = hourly.findIndex((h) => h.time?.startsWith(curIso.slice(0, 13)));
            if (idx !== -1) return idx;
        }
        return 0;
    }, [hourly, forecast?.current?.time]);

    const clampedHourIdx = Math.max(0, Math.min(Math.max(0, hourly.length - 1), selectedHourIndex));
    const selectedHour = hourly[clampedHourIdx] || null;
    useEffect(() => {
        if (selectedHour?.time) {
            selectedHourTimeRef.current = selectedHour.time;
        }
    }, [selectedHour?.time]);
    const selectedDate = selectedHour?.time?.slice(0, 10) || todayStr;
    const selectedDay = useMemo(
        () => days.find((d) => d.date === selectedDate) || days[0] || null,
        [days, selectedDate]
    );

    const pilotProfile = useMemo(() => readStoredPilotProfile(), [pilotVersion]); // eslint-disable-line react-hooks/exhaustive-deps

    const deterministicBrief = useMemo(() => {
        if (!selectedDay) return null;
        return buildDeterministicDayBrief({
            site: forecast?.site || site || {},
            day: selectedDay,
            days,
            siteGuide: siteGuide || forecast?.siteGuide || null,
            pilotProfile,
        });
    }, [forecast?.site, site, selectedDay, days, siteGuide, forecast?.siteGuide, pilotProfile]);

    const rawAiDayVerdict = selectedDate
        ? (forecast?.aiVerdicts?.[selectedDate] || (selectedDate === todayStr ? forecast?.aiVerdict : null))
        : forecast?.aiVerdict;
    const hasRealAiVerdict = Boolean(rawAiDayVerdict && !rawAiDayVerdict._fallback);
    const activeVerdict = hasRealAiVerdict ? rawAiDayVerdict : deterministicBrief;

    const effectiveDayRating = activeVerdict?.rating || selectedDay?.dayRating || null;

    // 3. When current site/day is NO_GO, hydrate nearby ratings (batched lean weather) to find a GO alternative
    useEffect(() => {
        if (effectiveDayRating !== 'NO_GO' || !site?.lat || !site?.lng) {
            setBetterNearbySite(null);
            return;
        }
        const controller = new AbortController();
        const params = new URLSearchParams({
            lat: String(site.lat),
            lng: String(site.lng),
            distance: '40',
            limit: '12',
        });

        fetch(`/api/sites?${params.toString()}`, { signal: controller.signal })
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
                if (controller.signal.aborted || !Array.isArray(data?.sites)) return;
                const goCandidate = data.sites.find(
                    (s) => s.rating === 'GO' && String(s.id) !== String(site.id)
                );
                if (goCandidate) {
                    const distMi = computeDistanceMi(site.lat, site.lng, goCandidate.lat, goCandidate.lng);
                    setBetterNearbySite({ ...goCandidate, distMi });
                } else {
                    setBetterNearbySite(null);
                }
            })
            .catch(() => { /* ignore */ });

        return () => controller.abort();
    }, [effectiveDayRating, site?.id, site?.lat, site?.lng]);

    // 4. Play Timeline auto-sweep timer
    useEffect(() => {
        if (!isPlaying) return undefined;
        const maxVisible = Math.min(hourly.length, 120);
        if (maxVisible <= 1) {
            setIsPlaying(false);
            return undefined;
        }
        const timer = setInterval(() => {
            setSelectedHourIndex((prev) => {
                if (prev + 1 >= maxVisible) {
                    setIsPlaying(false);
                    return prev;
                }
                return prev + 1;
            });
        }, PLAY_INTERVAL_MS);
        return () => clearInterval(timer);
    }, [isPlaying, hourly.length]);

    // Handlers
    const handleSelectModel = useCallback((nextModelId) => {
        const resolved = resolveWeatherModel(nextModelId);
        setSearchParams((prev) => {
            const next = new URLSearchParams(prev);
            next.set('model', resolved.id);
            return next;
        }, { replace: true });
        toast(`Forecast switched to ${resolved.shortLabel}`);
    }, [setSearchParams]);

    const handleSelectDay = useCallback((dateStr) => {
        if (!dateStr) return;
        setSearchParams((prev) => {
            const next = new URLSearchParams(prev);
            next.set('day', dateStr);
            return next;
        }, { replace: true });
    }, [setSearchParams]);

    const handleSelectHour = useCallback((idx) => {
        setSelectedHourIndex(idx);
    }, []);

    const handleJumpToNow = useCallback(() => {
        setIsPlaying(false);
        setSelectedHourIndex(currentHourIndex);
        toast('Jumped to current local hour');
    }, [currentHourIndex]);

    const handleTogglePlay = useCallback(() => {
        setIsPlaying((prev) => !prev);
    }, []);

    const handleRetryConsensus = useCallback(() => {
        loadCockpitData({ force: true });
    }, [loadCockpitData]);

    const handleScrollToSiteInfo = useCallback(() => {
        document.getElementById('site')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, []);

    const handleShare = useCallback(async () => {
        try {
            const url = window.location.href;
            await copyTextToClipboard(url);
            toast.success('Spot link copied', {
                description: `${site?.name || id} · ${modelSpec.shortLabel}`,
            });
        } catch {
            toast.error('Could not copy link');
        }
    }, [site?.name, id, modelSpec.shortLabel]);

    const handleToggleFav = useCallback(() => {
        if (!site) return;
        const alreadyFav = isFavorite(site);
        toggleFavorite(site);
        toast(alreadyFav ? `Removed ${site.name} from Saved` : `Saved ${site.name} to Favorites`);
    }, [site, isFavorite, toggleFavorite]);

    const handleSwitchSpot = useCallback((nextSiteId) => {
        if (!nextSiteId || String(nextSiteId) === String(site?.id)) return;
        const qs = new URLSearchParams();
        if (activeModelId !== 'auto') qs.set('model', activeModelId);
        const querySuffix = qs.toString() ? `?${qs.toString()}` : '';
        navigate(`/spot/${encodeURIComponent(nextSiteId)}${querySuffix}`);
    }, [site?.id, activeModelId, navigate]);

    const isColdLoading = Boolean(siteLoading || (!forecast && forecastLoading && !forecastError && !siteError));

    // 4-second slow-load notice timer while cold-loading (abort/cleanup safe)
    useEffect(() => {
        if (!isColdLoading) {
            setColdLoadSlow(false);
            return undefined;
        }
        const slowTimer = setTimeout(() => setColdLoadSlow(true), COLD_LOAD_SLOW_MS);
        return () => clearTimeout(slowTimer);
    }, [isColdLoading]);

    const handleColdLoadRetry = useCallback(() => {
        setColdLoadSlow(false);
        if (!site || siteError) {
            setSiteReloadKey((k) => k + 1);
        } else {
            loadCockpitData({ force: true });
        }
    }, [site, siteError, loadCockpitData]);

    const effectiveSite = forecast?.site || site;
    const effectiveGuide = siteGuide || forecast?.siteGuide || null;
    const isFav = Boolean(effectiveSite && isFavorite(effectiveSite));

    // Smoothly scroll to #site or #live-hub when arriving via deep link hash once the cockpit renders
    useEffect(() => {
        if (isColdLoading || notFound || !location.hash) return;
        const targetId = location.hash.replace(/^#/, '');
        if (targetId !== 'site' && targetId !== 'live-hub') return;
        const timer = setTimeout(() => {
            document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 120);
        return () => clearTimeout(timer);
    }, [isColdLoading, notFound, location.hash, effectiveSite?.id]);

    const effectiveSiblings = useMemo(() => {
        if (Array.isArray(siblingSites) && siblingSites.length > 0) {
            return siblingSites;
        }
        if (!effectiveSite || effectiveSite.lat == null || effectiveSite.lng == null || !Array.isArray(nearbySites)) {
            return [];
        }
        const selfId = String(effectiveSite.id || '');
        return nearbySites
            .filter((ns) => {
                if (!ns?.id || String(ns.id) === selfId || ns.lat == null || ns.lng == null) return false;
                const distKm = computeDistanceMi(effectiveSite.lat, effectiveSite.lng, ns.lat, ns.lng) * 1.60934;
                return Number.isFinite(distKm) && distKm <= 5;
            })
            .slice(0, 6);
    }, [siblingSites, effectiveSite, nearbySites]);

    const switcherOptions = useMemo(() => {
        const list = [];
        const seen = new Set();
        if (effectiveSite?.id) {
            list.push(effectiveSite);
            seen.add(String(effectiveSite.id));
        }
        for (const ns of nearbySites) {
            if (ns?.id && !seen.has(String(ns.id))) {
                list.push(ns);
                seen.add(String(ns.id));
            }
        }
        return list;
    }, [effectiveSite, nearbySites]);

    return (
        <div
            className="min-h-screen flex flex-col"
            style={{ background: 'var(--bg-canvas)', color: 'var(--text-primary)' }}
        >
            {!hideDock && <TopCommandDock />}

            <main
                className="flex-1 w-full px-2 sm:px-5 pb-12 pt-[74px] sm:pt-[82px] min-w-0 overflow-x-clip"
            >
                <div className="max-w-[1400px] mx-auto w-full min-w-0">
                {/* Clean 404 State */}
                {notFound ? (
                    <div className="max-w-lg mx-auto mt-12 sp-card rounded-2xl p-6 sm:p-8 text-center space-y-4 screen-enter">
                        <div
                            className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center badge-accent"
                            aria-hidden="true"
                        >
                            <Compass size={22} />
                        </div>
                        <div className="space-y-1.5">
                            <h1 className="text-xl font-semibold font-display m-0" style={{ color: 'var(--text-primary)' }}>
                                Launch Not Found
                            </h1>
                            <p className="text-xs sm:text-sm m-0" style={{ color: 'var(--text-secondary)' }}>
                                We couldn’t find a flying site matching{' '}
                                <code className="font-mono-tab px-1.5 py-0.5 rounded" style={{ background: 'var(--bg-elevated)' }}>
                                    /spot/{id}
                                </code>
                                .
                            </p>
                        </div>
                        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                            <button
                                type="button"
                                onClick={() => navigate('/')}
                                className="press px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
                                style={{ background: 'var(--accent-solid)', color: '#ffffff' }}
                            >
                                <ArrowLeft size={13} />
                                Back to Live Map
                            </button>
                            <button
                                type="button"
                                onClick={() => window.dispatchEvent(new CustomEvent('open-command-palette'))}
                                className="press px-4 py-2 rounded-xl text-xs font-semibold sp-elevated inline-flex items-center gap-1.5"
                                style={{ color: 'var(--text-primary)' }}
                            >
                                <Search size={13} />
                                Search Launches (⌘K)
                            </button>
                        </div>
                    </div>
                ) : isColdLoading ? (
                    <div className="sp-card rounded-2xl p-8 sm:p-12 mt-4 min-h-[380px] flex flex-col items-center justify-center gap-5 screen-enter">
                        <SkyPilotLoader
                            size="lg"
                            label={site ? `Reading ${site.name}…` : 'Loading site dossier…'}
                            sublabel={
                                coldLoadSlow
                                    ? 'Taking longer than usual — waiting on Open-Meteo…'
                                    : site
                                        ? `Fetching ${modelSpec.shortLabel}, 9-level Windgram & Emagram…`
                                        : 'Resolving launch elevation, aspect & nearby weather stations'
                            }
                        />

                        {/* Live Cold-Load Step Ticks */}
                        <div className="flex flex-wrap items-center justify-center gap-2 text-[11.5px] font-mono-tab">
                            <span
                                className="px-2.5 py-1 rounded-full inline-flex items-center gap-1.5"
                                style={{
                                    background: site ? 'var(--go-soft)' : 'var(--bg-elevated)',
                                    border: `1px solid ${site ? 'var(--go-border)' : 'var(--border-hairline)'}`,
                                    color: site ? 'var(--go)' : 'var(--text-secondary)',
                                }}
                            >
                                {site ? (
                                    <>
                                        <CheckCircle2 size={12} />
                                        <span>Found {site.name}</span>
                                    </>
                                ) : (
                                    <>
                                        <RefreshCw size={11} className="animate-spin" style={{ color: 'var(--accent)' }} />
                                        <span>Loading site dossier…</span>
                                    </>
                                )}
                            </span>

                            {site && (
                                <span
                                    className="px-2.5 py-1 rounded-full inline-flex items-center gap-1.5"
                                    style={{
                                        background: coldLoadSlow ? 'var(--marg-soft)' : 'var(--bg-elevated)',
                                        border: `1px solid ${coldLoadSlow ? 'var(--marg-border)' : 'var(--border-hairline)'}`,
                                        color: coldLoadSlow ? 'var(--marg)' : 'var(--text-secondary)',
                                    }}
                                >
                                    <RefreshCw size={11} className="animate-spin" />
                                    <span>
                                        {coldLoadSlow
                                            ? 'Waiting on Open-Meteo…'
                                            : `Fetching ${modelSpec.shortLabel}, Windgram & Emagram…`}
                                    </span>
                                </span>
                            )}

                            {site && observation && (
                                <span
                                    className="px-2.5 py-1 rounded-full inline-flex items-center gap-1.5"
                                    style={{
                                        background: 'var(--go-soft)',
                                        border: '1px solid var(--go-border)',
                                        color: 'var(--go)',
                                    }}
                                >
                                    <CheckCircle2 size={12} />
                                    <span>{observation.available ? `METAR ${observation.stationId}` : 'METAR checked'}</span>
                                </span>
                            )}
                        </div>

                        {coldLoadSlow && (
                            <button
                                type="button"
                                onClick={handleColdLoadRetry}
                                className="press px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 sp-elevated hover:border-[var(--accent-border)]"
                                style={{ color: 'var(--text-primary)' }}
                            >
                                <RefreshCw size={12} style={{ color: 'var(--accent)' }} />
                                <span>Retry Now</span>
                            </button>
                        )}
                    </div>
                ) : (siteError || (!forecast && forecastError)) ? (
                    <div className="max-w-lg mx-auto mt-12 sp-card rounded-2xl p-6 sm:p-8 text-center space-y-4 screen-enter">
                        <div
                            className="w-11 h-11 rounded-2xl mx-auto flex items-center justify-center badge-nogo"
                            aria-hidden="true"
                        >
                            <AlertTriangle size={20} />
                        </div>
                        <div className="space-y-1">
                            <h2 className="text-base font-semibold font-display m-0" style={{ color: 'var(--text-primary)' }}>
                                {siteError ? 'Could not load launch' : `Could not load ${site?.name || 'forecast'}`}
                            </h2>
                            <p className="text-xs sm:text-sm m-0" style={{ color: 'var(--text-secondary)' }}>
                                {siteError || forecastError}
                            </p>
                        </div>
                        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                            <button
                                type="button"
                                onClick={() => navigate('/')}
                                className="press px-3.5 py-2 rounded-xl text-xs font-semibold sp-elevated inline-flex items-center gap-1.5"
                                style={{ color: 'var(--text-primary)' }}
                            >
                                <ArrowLeft size={13} />
                                <span>Back to Map</span>
                            </button>
                            <button
                                type="button"
                                onClick={handleColdLoadRetry}
                                className="press px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
                                style={{ background: 'var(--accent-solid)', color: '#ffffff' }}
                            >
                                <RefreshCw size={12} />
                                <span>Retry</span>
                            </button>
                        </div>
                    </div>
                ) : (
                    <div className="space-y-4 screen-enter">
                        {/* Row 1: Clean Spot Header — Back to Map, Site Switcher (custom centered chevron), Favorite & Compact Share */}
                        <div className="flex items-center justify-between gap-2.5">
                            <div className="flex items-center gap-2 min-w-0">
                                <button
                                    type="button"
                                    onClick={() => navigate('/')}
                                    className="press px-2.5 py-1.5 rounded-xl text-xs font-medium sp-elevated hover:border-[var(--border-strong)] inline-flex items-center gap-1 shrink-0"
                                    style={{ color: 'var(--text-secondary)' }}
                                >
                                    <ArrowLeft size={13} />
                                    <span>Map</span>
                                </button>

                                {switcherOptions.length > 1 ? (
                                    <div className="relative inline-flex items-center min-w-0 max-w-[220px] sm:max-w-[380px]">
                                        <select
                                            aria-label="Switch nearby launch"
                                            value={String(effectiveSite?.id || '')}
                                            onChange={(e) => handleSwitchSpot(e.target.value)}
                                            className="appearance-none w-full pl-3 pr-9 py-1.5 rounded-xl text-xs sm:text-sm font-semibold font-display sp-elevated hover:border-[var(--border-strong)] outline-none truncate cursor-pointer"
                                            style={{ color: 'var(--text-primary)' }}
                                        >
                                            {switcherOptions.map((opt) => (
                                                <option key={opt.id} value={String(opt.id)}>
                                                    {opt.name}
                                                    {opt.region ? ` · ${opt.region}` : ''}
                                                    {opt.altitude > 0 ? ` (${opt.altitude.toLocaleString()} ft)` : ''}
                                                </option>
                                            ))}
                                        </select>
                                        <ChevronDown
                                            size={14}
                                            aria-hidden="true"
                                            className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2"
                                            style={{ color: 'var(--text-muted)' }}
                                        />
                                    </div>
                                ) : (
                                    <div
                                        className="px-3 py-1.5 rounded-xl text-xs sm:text-sm font-semibold font-display sp-elevated truncate max-w-[220px] sm:max-w-md min-w-0"
                                        style={{ color: 'var(--text-primary)' }}
                                    >
                                        {effectiveSite?.name}
                                        {effectiveSite?.altitude > 0 ? ` (${effectiveSite.altitude.toLocaleString()} ft)` : ''}
                                    </div>
                                )}
                            </div>

                            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                                <button
                                    type="button"
                                    onClick={handleScrollToSiteInfo}
                                    aria-label="Site Info"
                                    title="Jump to Site Info & Launch Dossier"
                                    className="press sp-elevated hover:border-[var(--accent-border)] rounded-xl px-2.5 py-1.5 text-xs font-medium inline-flex items-center gap-1.5 shrink-0"
                                    style={{ color: 'var(--text-secondary)' }}
                                >
                                    <Info size={13} style={{ color: 'var(--accent)' }} />
                                    <span className="hidden sm:inline">Site Info</span>
                                </button>

                                <button
                                    type="button"
                                    onClick={handleToggleFav}
                                    aria-label={isFav ? 'Remove from favorites' : 'Save to favorites'}
                                    title={isFav ? 'Saved launch' : 'Save launch'}
                                    className="press w-8 h-8 rounded-xl sp-elevated hover:border-[var(--border-strong)] flex items-center justify-center shrink-0"
                                    style={{ color: isFav ? 'var(--marg)' : 'var(--text-muted)' }}
                                >
                                    <Star size={15} fill={isFav ? 'var(--marg)' : 'none'} />
                                </button>

                                <button
                                    type="button"
                                    onClick={handleShare}
                                    aria-label="Share spot link"
                                    className="press sp-elevated hover:border-[var(--accent-border)] rounded-xl px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                                    style={{ color: 'var(--accent)' }}
                                >
                                    <Share2 size={13} />
                                    <span>Share</span>
                                </button>
                            </div>
                        </div>

                        {/* Row 2: Dedicated Full-Width Page-Wide Weather Model Bar */}
                        <div
                            className="sp-card rounded-2xl px-3.5 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5"
                            aria-label="Weather Model Controls"
                        >
                            <div className="flex flex-wrap items-center gap-2.5 min-w-0 max-w-full">
                                <span
                                    className="text-[10.5px] font-bold uppercase tracking-[0.09em] inline-flex items-center gap-1.5 shrink-0"
                                    style={{ color: 'var(--text-muted)' }}
                                >
                                    <Layers size={12} style={{ color: 'var(--accent)' }} />
                                    <span>Weather Model</span>
                                </span>

                                <div
                                    role="tablist"
                                    aria-label="Weather forecast model"
                                    className="relative inline-flex items-center p-[3px] rounded-xl overflow-x-auto max-w-full"
                                    style={{
                                        background: 'var(--bg-subtle)',
                                        border: '1px solid var(--border-hairline)',
                                    }}
                                >
                                    {WEATHER_MODEL_LIST.map((m) => {
                                        const active = activeModelId === m.id;
                                        return (
                                            <button
                                                key={m.id}
                                                type="button"
                                                role="tab"
                                                aria-selected={active}
                                                onClick={() => handleSelectModel(m.id)}
                                                className="press relative z-10 px-2.5 sm:px-3 py-1.5 text-xs rounded-[9px] whitespace-nowrap"
                                                style={{
                                                    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                                                    fontWeight: active ? 600 : 500,
                                                }}
                                            >
                                                {active && (
                                                    <motion.span
                                                        layoutId="spot-model-pill"
                                                        transition={{ type: 'spring', stiffness: 420, damping: 32, mass: 0.8 }}
                                                        className="absolute inset-0 rounded-[9px] -z-10"
                                                        style={{
                                                            background: 'var(--bg-surface)',
                                                            border: '1px solid var(--border-hairline)',
                                                            boxShadow: '0 2px 6px rgba(0, 0, 0, 0.14)',
                                                        }}
                                                    />
                                                )}
                                                <span className="hidden sm:inline">{m.shortLabel}</span>
                                                <span className="sm:hidden">{m.label}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
                                <span className="hidden lg:inline" style={{ color: 'var(--text-muted)' }}>
                                    Drives AI, Meteogram &amp; Sounding
                                </span>
                                {forecast?.consensus?.available && (
                                    <span
                                        className={`${forecast.consensus.warning ? 'badge-marg' : 'badge-go'} px-2.5 py-0.5 rounded-full font-mono-tab text-[11px] font-semibold`}
                                    >
                                        {forecast.consensus.agreementLabel}
                                    </span>
                                )}
                            </div>
                        </div>

                        {/* HERO TOP SLOT: SkyPilot AI Command Brief + METAR + Inline Ask AI */}
                        <AiCommandBrief
                            site={effectiveSite}
                            verdict={activeVerdict}
                            isAiVerdict={hasRealAiVerdict}
                            verdictLoading={verdictLoading}
                            verdictStatus={verdictStatus}
                            verdictError={verdictError}
                            onRetryVerdict={() => {
                                if (forecast && effectiveSite) {
                                    runAsyncVerdict(forecast, effectiveSite, undefined, { forceFresh: true });
                                }
                            }}
                            consensus={forecast?.consensus}
                            observation={observation}
                            obsLoading={obsLoading}
                            selectedHour={selectedHour}
                            selectedDay={selectedDay}
                            today={todayStr}
                            modelMeta={forecast?.modelMeta || modelSpec}
                        />

                        {/* Smart Alternative Banner when Site/Day is NO-GO and a Nearby Site is GO */}
                        {effectiveDayRating === 'NO_GO' && betterNearbySite && (
                            <div
                                className="sp-card rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 expand-in"
                                style={{
                                    borderColor: 'var(--go-border)',
                                    background: 'var(--go-soft)',
                                }}
                            >
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                    <CheckCircle2 size={15} style={{ color: 'var(--go)' }} className="shrink-0" />
                                    <span className="font-semibold" style={{ color: 'var(--go)' }}>
                                        Flyable Nearby Instead:
                                    </span>
                                    <span style={{ color: 'var(--text-primary)' }}>
                                        <strong>{betterNearbySite.name}</strong> is <strong>GO</strong>
                                        {betterNearbySite.currentWindMph != null && (
                                            <>
                                                {' '}·{' '}
                                                <span className="font-mono-tab">
                                                    {betterNearbySite.currentWindDir} {betterNearbySite.currentWindMph}
                                                    {betterNearbySite.currentGustMph ? ` G ${betterNearbySite.currentGustMph}` : ''} mph
                                                </span>
                                            </>
                                        )}
                                        {betterNearbySite.distMi != null && ` · ${betterNearbySite.distMi} mi away`}
                                    </span>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => handleSwitchSpot(betterNearbySite.id)}
                                    className="press px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1"
                                    style={{ background: 'var(--go)', color: '#052e16' }}
                                >
                                    <span>Switch to {betterNearbySite.name}</span>
                                    <ArrowRight size={12} />
                                </button>
                            </div>
                        )}

                        {/* LIVE AT LAUNCH 3-PILLAR GROUND-TRUTH HUB */}
                        <SiteLiveHub
                            feed={siteFeed}
                            site={effectiveSite}
                            selectedHour={selectedHour}
                            dayRating={effectiveDayRating}
                            observation={observation}
                            onPilotFeedUpdated={(nextPilotFeed) => {
                                setSiteFeed((prev) => {
                                    const updated = prev
                                        ? { ...prev, available: true, pilotFeed: nextPilotFeed }
                                        : {
                                            available: true,
                                            hasCamsOrSensors: false,
                                            cams: [],
                                            sensors: [],
                                            pilotFeed: nextPilotFeed,
                                        };
                                    const feedsUrl = buildSpotFeedsUrl(effectiveSite?.id || id);
                                    if (feedsUrl) setCachedJson(feedsUrl, updated);
                                    return updated;
                                });
                            }}
                        />

                        {/* Forecast Error Banner */}
                        {forecastError && (
                            <div
                                className="sp-card rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3"
                                style={{ borderColor: 'var(--nogo-border)', background: 'var(--nogo-soft)' }}
                            >
                                <div className="flex items-center gap-2.5 text-xs" style={{ color: 'var(--nogo)' }}>
                                    <AlertTriangle size={16} />
                                    <span>{forecastError}</span>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => loadCockpitData({ force: true })}
                                    className="press px-3 py-1.5 rounded-xl text-xs font-semibold sp-card inline-flex items-center gap-1.5"
                                    style={{ color: 'var(--text-primary)' }}
                                >
                                    <RefreshCw size={12} />
                                    Retry Forecast
                                </button>
                            </div>
                        )}

                        {/* Loading Medallion for Charts if forecast is temporarily absent */}
                        {forecastLoading && !forecast ? (
                            <div className="sp-card rounded-2xl p-8 flex items-center justify-center min-h-[280px]">
                                <SkyPilotLoader
                                    size="lg"
                                    label={effectiveSite ? `Reading ${effectiveSite.name}…` : 'Loading flight cockpit…'}
                                    sublabel="Syncing HRRR 3km, 9-level Windgram, Emagram & live NOAA METAR"
                                />
                            </div>
                        ) : forecast ? (
                            <>
                                {/* SECTION 2: Windy-Style Multi-Day Meteogram + 360° Tactical Compass */}
                                <WindyMeteogram
                                    hourly={hourly}
                                    days={days}
                                    today={todayStr}
                                    site={effectiveSite}
                                    modelMeta={forecast.modelMeta || modelSpec}
                                    selectedHourIndex={clampedHourIdx}
                                    currentHourIndex={currentHourIndex}
                                    onSelectHour={handleSelectHour}
                                    onSelectDay={handleSelectDay}
                                    isPlaying={isPlaying}
                                    onTogglePlay={handleTogglePlay}
                                    onJumpToNow={handleJumpToNow}
                                />

                                {/* SECTION 3: Vertical Profile (Windgram + Emagram) + Full-Width Multi-Model Consensus */}
                                <VerticalProfile
                                    verticalProfile={forecast.verticalProfile}
                                    hourly={hourly}
                                    site={effectiveSite}
                                    consensus={forecast.consensus}
                                    selectedHourIndex={clampedHourIdx}
                                    onSelectHour={handleSelectHour}
                                    activeModelId={activeModelId}
                                    onSelectModel={handleSelectModel}
                                    loading={forecastLoading}
                                    onRetryConsensus={handleRetryConsensus}
                                />
                            </>
                        ) : null}

                        {/* SECTION 4: #site Flagship Site Intelligence & Launch Dossier */}
                        <SiteInfoDossier
                            site={effectiveSite}
                            siteGuide={effectiveGuide}
                            siteFeed={siteFeed}
                            observation={observation}
                            selectedHour={selectedHour}
                            siblingSites={effectiveSiblings}
                        />

                        {/* Safety Disclaimer Footer */}
                        <footer
                            className="rounded-xl px-3.5 py-2.5 flex items-center gap-2 text-[11.5px]"
                            style={{
                                background: 'var(--marg-soft)',
                                border: '1px solid var(--marg-border)',
                                color: 'var(--text-secondary)',
                            }}
                        >
                            <AlertTriangle size={13} style={{ color: 'var(--marg)' }} className="shrink-0" />
                            <span>
                                Weather models and AI briefs are advisory only. Always verify live windsocks, METARs, airspace, and local club protocols before launching.
                            </span>
                        </footer>
                    </div>
                )}
                </div>
            </main>
        </div>
    );
}
