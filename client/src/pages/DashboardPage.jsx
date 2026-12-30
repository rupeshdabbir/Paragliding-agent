import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import {
    Sparkles, Map as MapIcon, RefreshCw, AlertTriangle, Radio,
    Star, ArrowRight, ArrowUpRight, Wind, Clock, Compass, Mountain,
    Volume2, Square, AudioLines, LocateFixed, Loader2, Video, Users
} from 'lucide-react';
import TopCommandDock from '../components/TopCommandDock.jsx';
import SkyPilotLoader from '../components/SkyPilotLoader.jsx';
import WindGustReadout from '../components/WindGustReadout.jsx';
import { useGeolocation } from '../hooks/useGeolocation.js';
import { useAppConfig } from '../context/AppConfigContext.jsx';
import { getAIHeaders, getAIProvider, isWebAIActive } from '../utils/aiHeaders.jsx';
import { generateLocalRegionalBrief } from '../services/aiOrchestrator.js';
import { formatSupportedWindDirections } from '../../../shared/pilotProfile.js';
import { getCanonicalSiteId, normalizeForecastDay } from '../components/map/MapHelpers.jsx';
import { toast } from '../components/UpdateToast.jsx';
import { cachedFetchJson, getCachedJson, setCachedJson } from '../utils/fastCache.js';
import { prefetchRoute } from '../utils/routePrefetch.js';
import { trackEvent } from '../utils/analytics.js';

const AI_RETRY_DELAYS_MS = [800, 1500];
const AI_ATTEMPT_TIMEOUT_MS = 10000;
const AI_SLOW_NOTICE_MS = 2500;
const STAGE1_SLOW_MS = 4000;
const STAGE1_TIMEOUT_MS = 10000;
const SECONDARY_TIMEOUT_MS = 10000;

function formatStage1Failure(status, timedOut) {
    if (timedOut) return 'Weather servers timed out — please retry.';
    if (status === 429) return 'Rate limit reached — wait a moment and retry.';
    if (status === 503) return 'Weather servers are temporarily busy (503) — please retry in a moment.';
    if (status >= 500) return `Weather server returned an error (HTTP ${status}) — please retry.`;
    if (status >= 400) return `Unable to load regional forecast (HTTP ${status}) — please retry.`;
    return 'Could not reach SkyPilot weather servers — check your connection and retry.';
}

const PROVIDER_DISPLAY_NAMES = {
    gemini: 'Gemini',
    anthropic: 'Claude',
    openai: 'OpenAI',
    grok: 'Grok',
    webai: 'Chrome AI',
};

function getActiveProviderName() {
    const provider = getAIProvider?.() || 'gemini';
    return PROVIDER_DISPLAY_NAMES[provider] || 'Gemini';
}

function sleepWithAbort(ms, signal) {
    return new Promise((resolve) => {
        if (signal?.aborted) {
            resolve(false);
            return;
        }
        const onAbort = () => {
            window.clearTimeout(timer);
            resolve(false);
        };
        const timer = window.setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve(true);
        }, ms);
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}

function isBusyOrOverloaded(status, data) {
    if (status === 503 || status === 429) return true;
    if (data?.aiStatus?.busy || data?.providerBusy) return true;
    const errText = String(data?._error || data?.error || data?.aiStatus?.message || '').toLowerCase();
    return /503|429|overloaded|high demand|unavailable|busy|rate limit|timed out|timeout/.test(errText);
}

const SF_BAY_FALLBACK = { lat: 37.7749, lng: -122.4194, label: 'SF Bay Area' };
const LAST_CENTER_STORAGE_KEY = 'skypilot_last_map_center';

function readSavedMapCenter() {
    try {
        const raw = localStorage.getItem(LAST_CENTER_STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (
            parsed &&
            Number.isFinite(Number(parsed.lat)) &&
            Number.isFinite(Number(parsed.lng)) &&
            Math.abs(Number(parsed.lat)) <= 90 &&
            Math.abs(Number(parsed.lng)) <= 180
        ) {
            return { lat: Number(parsed.lat), lng: Number(parsed.lng) };
        }
    } catch {
        // Ignore storage errors
    }
    return null;
}

function saveMapCenter(coords) {
    if (!coords || !Number.isFinite(Number(coords.lat)) || !Number.isFinite(Number(coords.lng))) return;
    try {
        localStorage.setItem(LAST_CENTER_STORAGE_KEY, JSON.stringify({
            lat: Number(coords.lat),
            lng: Number(coords.lng),
        }));
    } catch {
        // Ignore storage errors
    }
}

const CARDINAL_SPOKEN = {
    N: 'north',
    NNE: 'north-northeast',
    NE: 'northeast',
    ENE: 'east-northeast',
    E: 'east',
    ESE: 'east-southeast',
    SE: 'southeast',
    SSE: 'south-southeast',
    S: 'south',
    SSW: 'south-southwest',
    SW: 'southwest',
    WSW: 'west-southwest',
    W: 'west',
    WNW: 'west-northwest',
    NW: 'northwest',
    NNW: 'north-northwest',
};

function cleanSpokenText(raw) {
    if (!raw || typeof raw !== 'string') return '';
    return raw
        .replace(/[*_`#]+/g, '')
        .replace(/[·|—–]/g, ', ')
        .replace(/\bmph\b/gi, 'miles per hour')
        .replace(/\bG\s*(\d+)/g, 'gusting to $1')
        .replace(/\s+/g, ' ')
        .replace(/\s+,/g, ',')
        .replace(/,+/g, ',')
        .trim();
}

function expandWindDirSpoken(dir) {
    if (!dir || typeof dir !== 'string') return '';
    const first = dir.trim().split(/[\s,/–-]+/)[0]?.toUpperCase();
    return CARDINAL_SPOKEN[first] || cleanSpokenText(dir);
}

function buildDashboardBriefScript({ regionLabel, topPick, briefData, observations }) {
    const region = cleanSpokenText(regionLabel) || 'your area';
    const sentences = [];

    if (topPick?.site?.name) {
        const siteName = cleanSpokenText(topPick.site.name);
        const ratingSpoken =
            topPick.rating === 'GO'
                ? 'a go'
                : topPick.rating === 'NO_GO'
                    ? 'a no-go'
                    : 'marginal';

        let s1 = `Morning flight brief for ${region}. Top pick today is ${siteName}, rated ${ratingSpoken}`;
        if (topPick.windMph != null) {
            const wind = Math.round(topPick.windMph);
            s1 += ` with winds around ${wind} miles per hour`;
            if (topPick.gustMph != null && Math.round(topPick.gustMph) > wind) {
                s1 += `, gusting to ${Math.round(topPick.gustMph)}`;
            }
            const dirSpoken = expandWindDirSpoken(topPick.windDir);
            if (dirSpoken) {
                s1 += ` from the ${dirSpoken}`;
            }
        }
        if (topPick.bestWindow && topPick.bestWindow !== 'Check hourly') {
            s1 += `, best window ${cleanSpokenText(topPick.bestWindow)}`;
        }
        sentences.push(`${s1}.`);

        const detail = cleanSpokenText(topPick.reasoning || topPick.regionHeadline || briefData?.regionHeadline || '');
        if (detail) {
            sentences.push(detail.endsWith('.') ? detail : `${detail}.`);
        }
    } else if (briefData?.regionHeadline) {
        const headline = cleanSpokenText(briefData.regionHeadline);
        sentences.push(`Morning flight brief for ${region}. ${headline.endsWith('.') ? headline : `${headline}.`}`);
    } else {
        sentences.push(`Morning flight brief for ${region}. Regional weather conditions are ready to review on your flight desk.`);
    }

    const obs = topPick?.matchingObs || observations?.[0] || null;
    if (obs?.stationId) {
        const spd = Math.round(obs.windSpeedMph ?? 0);
        let metarSentence = `Nearest airport ${obs.stationId} reports ${spd} miles per hour`;
        if (obs.windGustMph != null && Math.round(obs.windGustMph) > spd) {
            metarSentence += ` gusting to ${Math.round(obs.windGustMph)}`;
        }
        const obsSummary = cleanSpokenText(obs.summary || '');
        if (obsSummary) {
            metarSentence += `, ${obsSummary}`;
        }
        sentences.push(`${metarSentence}.`);
    }

    const combined = sentences.join(' ').replace(/\s+/g, ' ').trim();
    if (combined.length <= 540) return combined;

    // Trim cleanly at a sentence or word boundary under 550 chars
    const clipped = combined.slice(0, 536);
    const lastPeriod = clipped.lastIndexOf('.');
    if (lastPeriod >= 220) {
        return clipped.slice(0, lastPeriod + 1).trim();
    }
    const lastSpace = clipped.lastIndexOf(' ');
    return `${(lastSpace > 0 ? clipped.slice(0, lastSpace) : clipped).replace(/[,;:\s]+$/, '')}.`;
}

function getRatingMeta(rating) {
    if (rating === 'GO') {
        return {
            label: 'GO',
            bg: 'var(--go-soft)',
            color: 'var(--go)',
            border: 'var(--go-border)',
        };
    }
    if (rating === 'MARGINAL') {
        return {
            label: 'MARG',
            bg: 'var(--marg-soft)',
            color: 'var(--marg)',
            border: 'var(--marg-border)',
        };
    }
    return {
        label: 'NO-GO',
        bg: 'var(--nogo-soft)',
        color: 'var(--nogo)',
        border: 'var(--nogo-border)',
    };
}

function getPilotStatusMeta(status) {
    if (status === 'FLYABLE') {
        return {
            label: 'Flyable',
            color: 'var(--go)',
            bg: 'var(--go-soft)',
            border: 'var(--go-border)',
        };
    }
    if (status === 'PARAWAITING') {
        return {
            label: 'Parawaiting',
            color: 'var(--marg)',
            bg: 'var(--marg-soft)',
            border: 'var(--marg-border)',
        };
    }
    if (status === 'BLOWN_OUT') {
        return {
            label: 'Blown Out',
            color: 'var(--nogo)',
            bg: 'var(--nogo-soft)',
            border: 'var(--nogo-border)',
        };
    }
    return {
        label: 'Report',
        color: 'var(--accent)',
        bg: 'var(--accent-soft)',
        border: 'var(--accent-border)',
    };
}

function formatRelativeAge(ageMinutes, createdAt) {
    let mins = Number.isFinite(Number(ageMinutes)) ? Number(ageMinutes) : null;
    if (mins == null && createdAt) {
        const parsed = Date.parse(createdAt);
        if (Number.isFinite(parsed)) {
            mins = Math.max(0, Math.round((Date.now() - parsed) / 60000));
        }
    }
    if (mins == null) return '';
    if (mins < 2) return 'just now';
    if (mins < 60) return `${Math.round(mins)}m ago`;
    const hrs = Math.round(mins / 60);
    return `${hrs}h ago`;
}

function getAgreementColor(agreement) {
    if (agreement === 'matches') return 'var(--go)';
    if (agreement === 'stronger') return 'var(--nogo)';
    if (agreement === 'lighter') return 'var(--accent)';
    return 'var(--text-muted)';
}

function formatMatrixHeader(day, index, baseDateStr = null) {
    if (index === 0) return 'Today';
    if (index === 1) return 'Tomorrow';
    if (day?.date) {
        const parts = String(day.date).split('-').map(Number);
        if (parts.length === 3 && parts.every(Number.isFinite)) {
            const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12));
            return dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
        }
    }
    if (baseDateStr && typeof baseDateStr === 'string') {
        const parts = baseDateStr.split('-').map(Number);
        if (parts.length === 3 && parts.every(Number.isFinite)) {
            const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + index, 12));
            return dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
        }
    }
    const now = new Date();
    const dt = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + index, 12));
    return dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
}

function formatCompactDirs(site) {
    if (!site) return 'Verify locally';
    if (site.windArc) return site.windArc;
    if (site.windDirectionsKnown === false) return 'Verify locally';
    const text = formatSupportedWindDirections(site.windDirections);
    if (!text || text === 'Unknown') return 'Verify locally';
    return text.replace(/\s*\(ideal\)/g, '').replace(/\s*\(marginal\)/g, '*');
}

function compactWindowLabel(day) {
    const norm = normalizeForecastDay(day);
    if (!norm) return '—';
    if (norm.rating === 'NO_GO') {
        const g = norm.maxGustMph != null ? Math.round(norm.maxGustMph) : null;
        return g != null && g > 0 ? `Gust ${g} mph` : 'NO-GO';
    }
    if (norm.bestWindow) return norm.bestWindow;
    if (norm.avgWindMph != null) return `${Math.round(norm.avgWindMph)} mph`;
    return norm.rating === 'GO' ? 'GO' : 'MARG';
}

export default function DashboardPage({ hideCommandDock = false }) {
    const navigate = useNavigate();
    const { favorites, hasKey, isWebAI, hasServerOrUserAi, openAiUpsell, configVersion } = useAppConfig();
    const { location, loading: locLoading, requestLocation } = useGeolocation();

    const initialAnchor = useMemo(() => readSavedMapCenter() || { lat: SF_BAY_FALLBACK.lat, lng: SF_BAY_FALLBACK.lng }, []);
    const [activeCoords, setActiveCoords] = useState(initialAnchor);
    const [regionLabel, setRegionLabel] = useState(() => (readSavedMapCenter() ? 'Local Region' : SF_BAY_FALLBACK.label));
    const [briefData, setBriefData] = useState(null);
    const [nearbySites, setNearbySites] = useState([]);
    const [observations, setObservations] = useState([]);
    const [matrixRows, setMatrixRows] = useState([]);
    const [loadingMain, setLoadingMain] = useState(false);
    const [stage1Progress, setStage1Progress] = useState({
        sitesDone: false,
        sitesCount: 0,
        briefDone: false,
        slow: false,
    });
    const [aiBriefState, setAiBriefState] = useState({
        phase: 'idle', // 'idle' | 'refining' | 'retrying' | 'busy' | 'ready'
        attempt: 0,
        maxAttempts: 2,
        message: null,
    });
    const [loadingObs, setLoadingObs] = useState(false);
    const [obsError, setObsError] = useState(null);
    const [loadingMatrix, setLoadingMatrix] = useState(false);
    const [matrixError, setMatrixError] = useState(null);
    const [error, setError] = useState(null);
    const [ttsState, setTtsState] = useState('idle'); // 'idle' | 'loading' | 'playing'
    const [regionalPilotFeed, setRegionalPilotFeed] = useState(null);
    const [topSiteFeed, setTopSiteFeed] = useState(null);

    const abortRef = useRef(null);
    const aiAbortRef = useRef(null);
    const ttsAbortRef = useRef(null);
    const ttsAudioRef = useRef(null);
    const ttsUrlRef = useRef(null);
    const lastStage2Ref = useRef(null);
    const fetchedCoordsRef = useRef(null);
    const hasServerOrUserAiRef = useRef(hasServerOrUserAi);
    hasServerOrUserAiRef.current = hasServerOrUserAi;

    const stopVoiceBrief = useCallback(() => {
        if (ttsAbortRef.current) {
            ttsAbortRef.current.abort();
            ttsAbortRef.current = null;
        }
        if (ttsAudioRef.current) {
            const audio = ttsAudioRef.current;
            audio.onended = null;
            audio.onerror = null;
            try { audio.pause(); } catch { /* ignore */ }
            ttsAudioRef.current = null;
        }
        if (ttsUrlRef.current) {
            try { URL.revokeObjectURL(ttsUrlRef.current); } catch { /* ignore */ }
            ttsUrlRef.current = null;
        }
        setTtsState('idle');
    }, []);

    // 1. Trigger passive browser GPS (only if already granted!) + fast Edge Geo hint on mount
    useEffect(() => {
        requestLocation({ passive: true });
        const geoCtrl = new AbortController();
        fetch('/api/location', { signal: geoCtrl.signal })
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
                if (geoCtrl.signal.aborted || !data?.detected) return;
                const next = { lat: data.lat, lng: data.lng };
                saveMapCenter(next);
                setActiveCoords(next);
                if (data.city || data.region) {
                    setRegionLabel([data.city, data.region].filter(Boolean).join(', '));
                }
            })
            .catch(() => { /* ignore locally */ });
        return () => geoCtrl.abort();
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    // Prefer accurate browser GPS once resolved
    useEffect(() => {
        if (location?.lat != null && location?.lng != null) {
            const next = { lat: location.lat, lng: location.lng };
            const movedFromDefault = Math.hypot(next.lat - SF_BAY_FALLBACK.lat, next.lng - SF_BAY_FALLBACK.lng) > 0.35;
            if (movedFromDefault) {
                setRegionLabel('Your Area');
            }
            saveMapCenter(next);
            setActiveCoords(next);
        }
    }, [location?.lat, location?.lng]);

    // Stage 2 non-blocking AI refinement with 2-retry loop & transparent busy-API status pills
    const runStage2AiRefinement = useCallback(async (briefBaseUrl, headers, parentSignal = null) => {
        if (aiAbortRef.current) aiAbortRef.current.abort();
        const runController = new AbortController();
        aiAbortRef.current = runController;
        lastStage2Ref.current = { briefBaseUrl, headers };

        const onParentAbort = () => runController.abort();
        parentSignal?.addEventListener('abort', onParentAbort, { once: true });

        const providerName = getActiveProviderName();
        const maxRetries = AI_RETRY_DELAYS_MS.length; // 2 retries

        setAiBriefState({
            phase: 'refining',
            attempt: 0,
            maxAttempts: maxRetries,
            message: '✦ Refining AI brief…',
        });

        try {
            for (let attempt = 0; attempt <= maxRetries; attempt++) {
                if (runController.signal.aborted) return;

                let slowTimer = null;
                if (attempt === 0) {
                    slowTimer = window.setTimeout(() => {
                        if (!runController.signal.aborted && aiAbortRef.current === runController) {
                            setAiBriefState({
                                phase: 'retrying',
                                attempt: 1,
                                maxAttempts: maxRetries,
                                message: `${providerName} API is busy — retrying (1/${maxRetries})…`,
                            });
                        }
                    }, AI_SLOW_NOTICE_MS);
                }

                const attemptController = new AbortController();
                const onRunAbort = () => attemptController.abort();
                runController.signal.addEventListener('abort', onRunAbort, { once: true });
                const attemptTimer = window.setTimeout(() => attemptController.abort(), AI_ATTEMPT_TIMEOUT_MS);

                let status = 0;
                let aiData = null;
                let timedOutOrNetworkErr = false;

                try {
                    const res = await fetch(briefBaseUrl, { headers, signal: attemptController.signal });
                    status = res.status;
                    try {
                        aiData = await res.json();
                    } catch {
                        aiData = null;
                    }
                } catch {
                    if (runController.signal.aborted) return;
                    timedOutOrNetworkErr = true;
                } finally {
                    window.clearTimeout(attemptTimer);
                    if (slowTimer) window.clearTimeout(slowTimer);
                    runController.signal.removeEventListener('abort', onRunAbort);
                }

                if (runController.signal.aborted) return;

                const isAiResult = Boolean(
                    aiData &&
                    !aiData.aiStatus?.busy &&
                    !aiData.providerBusy &&
                    (aiData.aiGenerated === true ||
                        (aiData.usedModel &&
                            aiData.usedModel !== 'rule-based' &&
                            aiData.usedModel !== 'deterministic'))
                );

                if (status >= 200 && status < 300 && isAiResult) {
                    setCachedJson(briefBaseUrl, aiData);
                    setBriefData(aiData);
                    setAiBriefState({ phase: 'ready', attempt, maxAttempts: maxRetries, message: null });
                    return;
                }

                const busy = timedOutOrNetworkErr || isBusyOrOverloaded(status, aiData);
                if (!busy) {
                    // Clean non-busy rule-based fallback (e.g. no API key configured)
                    setAiBriefState({ phase: 'idle', attempt: 0, maxAttempts: maxRetries, message: null });
                    return;
                }

                if (attempt < maxRetries) {
                    const nextRetry = attempt + 1;
                    setAiBriefState({
                        phase: 'retrying',
                        attempt: nextRetry,
                        maxAttempts: maxRetries,
                        message: `${providerName} API is busy — retrying (${nextRetry}/${maxRetries})…`,
                    });
                    const waited = await sleepWithAbort(AI_RETRY_DELAYS_MS[attempt], runController.signal);
                    if (!waited || runController.signal.aborted) return;
                } else {
                    setAiBriefState({
                        phase: 'busy',
                        attempt: maxRetries,
                        maxAttempts: maxRetries,
                        message: `${providerName} API busy · Showing instant flight rules`,
                    });
                    return;
                }
            }
        } finally {
            parentSignal?.removeEventListener('abort', onParentAbort);
        }
    }, []);

    const runWebAiRegionalRefinement = useCallback(async (briefBaseUrl, sitesSummary, pilotProfileStr, parentSignal = null) => {
        if (!Array.isArray(sitesSummary) || sitesSummary.length === 0) return;
        if (aiAbortRef.current) aiAbortRef.current.abort();
        const runController = new AbortController();
        aiAbortRef.current = runController;

        const onParentAbort = () => runController.abort();
        parentSignal?.addEventListener('abort', onParentAbort, { once: true });

        setAiBriefState({ phase: 'refining', attempt: 0, maxAttempts: 2, message: '✦ Refining local AI brief…' });
        let parsedProfile = null;
        try { parsedProfile = pilotProfileStr ? JSON.parse(pilotProfileStr) : null; } catch { /* ignore */ }

        try {
            const localBrief = await generateLocalRegionalBrief(sitesSummary, parsedProfile);
            if (runController.signal.aborted) return;
            if (localBrief?.regionHeadline) {
                setBriefData((prev) => {
                    const merged = prev ? { ...prev, ...localBrief, aiGenerated: true } : prev;
                    if (merged) setCachedJson(briefBaseUrl, merged);
                    return merged;
                });
                setAiBriefState({ phase: 'ready', attempt: 0, maxAttempts: 2, message: null });
            } else {
                setAiBriefState({ phase: 'idle', attempt: 0, maxAttempts: 2, message: null });
            }
        } catch {
            if (!runController.signal.aborted) {
                setAiBriefState({ phase: 'idle', attempt: 0, maxAttempts: 2, message: null });
            }
        } finally {
            parentSignal?.removeEventListener('abort', onParentAbort);
        }
    }, []);

    const handleRetryAiBrief = useCallback(() => {
        if (!lastStage2Ref.current) return;
        const { briefBaseUrl, headers } = lastStage2Ref.current;
        runStage2AiRefinement(briefBaseUrl, headers, abortRef.current?.signal);
    }, [runStage2AiRefinement]);

    const handleOpenAiUpsell = useCallback((siteName = null) => {
        const detail = {
            feature: 'dashboard',
            ...(siteName ? { siteName } : {}),
        };
        if (typeof openAiUpsell === 'function') {
            openAiUpsell(detail);
        } else {
            window.dispatchEvent(new CustomEvent('open-ai-upsell', { detail }));
        }
    }, [openAiUpsell]);

    // 2. Main Dashboard Hydration (Brief + Nearby Sites -> METAR Pulse + 5-Day Matrix)
    const loadDashboard = useCallback(async (coords, { force = false } = {}) => {
        if (!coords) return;
        const coordKey = `${Number(coords.lat).toFixed(3)},${Number(coords.lng).toFixed(3)}`;
        if (!force && fetchedCoordsRef.current === coordKey) return;
        fetchedCoordsRef.current = coordKey;

        if (abortRef.current) abortRef.current.abort();
        if (aiAbortRef.current) aiAbortRef.current.abort();
        lastStage2Ref.current = null;
        const controller = new AbortController();
        abortRef.current = controller;

        const aiHeaders = getAIHeaders();
        const pilotProfile = localStorage.getItem('skypilot_pilot_profile') || '';
        const favJson = localStorage.getItem('skypilot_favorites') || '[]';
        const headers = {
            ...aiHeaders,
            ...(pilotProfile ? { 'x-pilot-profile': pilotProfile } : {}),
        };

        const briefBaseUrl = `/api/brief?lat=${coords.lat}&lng=${coords.lng}&favorites=${encodeURIComponent(favJson)}`;
        const briefStage1Url = `${briefBaseUrl}&skipAi=1`;
        const sitesUrl = `/api/sites?lat=${coords.lat}&lng=${coords.lng}&distance=100&limit=12`;

        // 0ms synchronous cache hit check so hopping Map ↔ Dashboard never flashes SkyPilotLoader!
        const cachedAiBrief = !force ? getCachedJson(briefBaseUrl) : null;
        const cachedStage1Brief = !force ? getCachedJson(briefStage1Url) : null;
        const cachedSitesData = !force ? getCachedJson(sitesUrl) : null;
        const hasStage1Cache = Boolean((cachedAiBrief || cachedStage1Brief) && cachedSitesData);

        if (hasStage1Cache) {
            setBriefData(cachedAiBrief || cachedStage1Brief);
            setNearbySites(Array.isArray(cachedSitesData?.sites) ? cachedSitesData.sites : []);
            setLoadingMain(false);
        } else {
            setLoadingMain(true);
            setStage1Progress({ sitesDone: false, sitesCount: 0, briefDone: false, slow: false });
        }

        setAiBriefState(
            cachedAiBrief
                ? { phase: 'ready', attempt: 0, maxAttempts: 2, message: null }
                : { phase: 'idle', attempt: 0, maxAttempts: 2, message: null }
        );
        setObsError(null);
        setMatrixError(null);
        setError(null);

        // Linked Stage 1 AbortController with 4s slow notice + 10s hard timeout (never spin forever!)
        const stage1Controller = new AbortController();
        const onParentAbortStage1 = () => stage1Controller.abort();
        controller.signal.addEventListener('abort', onParentAbortStage1, { once: true });
        let stage1TimedOut = false;

        const slowTimer = !hasStage1Cache
            ? window.setTimeout(() => {
                if (!controller.signal.aborted && !stage1Controller.signal.aborted) {
                    setStage1Progress((prev) => ({ ...prev, slow: true }));
                }
            }, STAGE1_SLOW_MS)
            : null;

        const hardTimeoutTimer = !hasStage1Cache
            ? window.setTimeout(() => {
                if (!controller.signal.aborted) {
                    stage1TimedOut = true;
                    stage1Controller.abort();
                }
            }, STAGE1_TIMEOUT_MS)
            : null;

        try {
            if (!hasStage1Cache) {
                trackEvent('brief_requested', { surface: 'dashboard_v12' });
            }

            // Stage 1 (0ms cached or <400ms live): fetch deterministic `?skipAi=1` brief + nearby rated sites in parallel,
            // updating live progress ticks independently as each resolves!
            let briefStatus = 0;
            let sitesStatus = 0;

            const briefPromise = cachedAiBrief
                ? Promise.resolve(cachedAiBrief)
                : cachedFetchJson(briefStage1Url, {
                    headers,
                    signal: stage1Controller.signal,
                    force,
                })
                    .then((data) => {
                        if (!controller.signal.aborted) {
                            setStage1Progress((prev) => ({ ...prev, briefDone: true }));
                        }
                        return data;
                    })
                    .catch((err) => {
                        if (controller.signal.aborted) throw err;
                        briefStatus = err?.status || 0;
                        return null;
                    });

            const sitesPromise = cachedFetchJson(sitesUrl, {
                signal: stage1Controller.signal,
                force,
            })
                .then((data) => {
                    const count = Array.isArray(data?.sites) ? data.sites.length : 0;
                    if (!controller.signal.aborted) {
                        setStage1Progress((prev) => ({ ...prev, sitesDone: true, sitesCount: count }));
                    }
                    return data;
                })
                .catch((err) => {
                    if (controller.signal.aborted) throw err;
                    sitesStatus = err?.status || 0;
                    return null;
                });

            const [briefRes, sitesRes] = await Promise.all([briefPromise, sitesPromise]);

            if (slowTimer) window.clearTimeout(slowTimer);
            if (hardTimeoutTimer) window.clearTimeout(hardTimeoutTimer);
            controller.signal.removeEventListener('abort', onParentAbortStage1);

            if (controller.signal.aborted) {
                if (abortRef.current === controller) {
                    fetchedCoordsRef.current = null;
                }
                return;
            }

            if (stage1TimedOut || (!briefRes && (!sitesRes?.sites || sitesRes.sites.length === 0))) {
                const worstStatus = briefStatus === 429 || sitesStatus === 429
                    ? 429
                    : Math.max(briefStatus, sitesStatus);
                throw new Error(formatStage1Failure(worstStatus, stage1TimedOut));
            }

            setBriefData(briefRes);
            const loadedSites = Array.isArray(sitesRes?.sites) ? sitesRes.sites : [];
            setNearbySites(loadedSites);

            if (loadedSites[0]?.region) {
                setRegionLabel((prev) => (prev === 'Local Region' ? loadedSites[0].region : prev));
            }
            setLoadingMain(false);

            // Stage 2 (Non-blocking Background AI Enhancement): skip if fresh AI brief already cached
            if (briefRes) {
                lastStage2Ref.current = {
                    briefBaseUrl,
                    headers,
                    sitesSummary: briefRes.sitesSummary || [],
                };
            }

            if (!cachedAiBrief && briefRes && isWebAIActive() && briefRes.sitesSummary?.length > 0) {
                runWebAiRegionalRefinement(briefBaseUrl, briefRes.sitesSummary, pilotProfile, controller.signal);
            } else if (
                !cachedAiBrief &&
                briefRes &&
                hasServerOrUserAiRef.current &&
                (briefRes.aiGenerated === false || briefRes.usedModel === 'rule-based' || briefRes.usedModel === 'deterministic')
            ) {
                runStage2AiRefinement(briefBaseUrl, headers, controller.signal);
            }

            // Assemble up to 5 top regional sites (Favorites first, then GO/MARGINAL/nearby)
            const ratingWeight = { GO: 0, MARGINAL: 1, NO_GO: 2, LOADING: 3 };
            const sortedNearby = [...loadedSites].sort(
                (a, b) => (ratingWeight[a.rating] ?? 3) - (ratingWeight[b.rating] ?? 3)
            );
            const candidates = [];
            const pushUnique = (site) => {
                if (!site || site.lat == null || site.lng == null) return;
                const cid = getCanonicalSiteId(site);
                const exists = candidates.some(
                    (c) =>
                        getCanonicalSiteId(c) === cid ||
                        (Math.abs(c.lat - site.lat) < 0.004 && Math.abs(c.lng - site.lng) < 0.004)
                );
                if (!exists) candidates.push(site);
            };

            // Prioritize siteOfDay first, then favorites, then best nearby
            if (briefRes?.siteOfDay) {
                const match = sortedNearby.find((s) => s.name === briefRes.siteOfDay);
                if (match) pushUnique(match);
            }
            for (const fav of favorites) {
                const enriched = sortedNearby.find(
                    (s) =>
                        (fav.id && s.id === fav.id) ||
                        (Math.abs(s.lat - fav.lat) < 0.004 && Math.abs(s.lng - fav.lng) < 0.004)
                );
                pushUnique(enriched || fav);
            }
            for (const s of sortedNearby) {
                if (candidates.length >= 8) break;
                pushUnique(s);
            }

            const topMatrixSites = candidates.slice(0, 5);

            // Pick up to 6 spatially spread regional sites so deduped METARs surface 2–3 distinct stations
            const topMetarSites = [];
            const addMetarCandidate = (site) => {
                if (!site || topMetarSites.length >= 6) return;
                if (topMetarSites.some((m) => getCanonicalSiteId(m) === getCanonicalSiteId(site))) return;
                topMetarSites.push(site);
            };
            if (candidates[0]) addMetarCandidate(candidates[0]);
            for (const site of candidates.slice(1)) {
                const farEnough = topMetarSites.every(
                    (m) => Math.hypot(site.lat - m.lat, site.lng - m.lng) > 0.12
                );
                if (farEnough) addMetarCandidate(site);
            }
            for (const site of candidates) {
                addMetarCandidate(site);
            }

            // 3. Parallel Live NOAA METAR Pulse (2-min fastCache + 10s hard timeout, deduped to up to 3 stations)
            if (topMetarSites.length > 0) {
                const obsUrls = topMetarSites.map((site) => {
                    const params = new URLSearchParams({
                        lat: String(site.lat),
                        lon: String(site.lng),
                    });
                    if (site.altitude > 0) params.set('elev', String(Math.round(site.altitude)));
                    if (site.currentWindMph != null) params.set('modelWind', String(Math.round(site.currentWindMph)));
                    return { site, url: `/api/observations?${params.toString()}` };
                });

                const allObsCached = !force && obsUrls.every(({ url }) => getCachedJson(url) !== null);
                if (!allObsCached) setLoadingObs(true);

                const obsController = new AbortController();
                const onObsParentAbort = () => obsController.abort();
                controller.signal.addEventListener('abort', onObsParentAbort, { once: true });
                let obsTimedOut = false;
                const obsTimer = window.setTimeout(() => {
                    obsTimedOut = true;
                    obsController.abort();
                }, SECONDARY_TIMEOUT_MS);

                let obsFailedCount = 0;
                Promise.all(
                    obsUrls.map(async ({ site, url }) => {
                        try {
                            const obs = await cachedFetchJson(url, { signal: obsController.signal, force });
                            return obs?.available ? { ...obs, nearSiteName: site.name, nearSiteId: getCanonicalSiteId(site) } : null;
                        } catch {
                            obsFailedCount++;
                            return null;
                        }
                    })
                )
                    .then((rawObs) => {
                        if (controller.signal.aborted) return;
                        const seenStations = new Map();
                        for (const obs of rawObs) {
                            if (!obs?.stationId) continue;
                            if (!seenStations.has(obs.stationId)) {
                                seenStations.set(obs.stationId, obs);
                            }
                        }
                        const unique = Array.from(seenStations.values()).slice(0, 3);
                        setObservations(unique);
                        if (unique.length === 0 && (obsTimedOut || obsFailedCount === topMetarSites.length)) {
                            setObsError(obsTimedOut ? 'NOAA METAR lookup timed out.' : 'Unable to reach NOAA METAR feed right now.');
                        }
                    })
                    .finally(() => {
                        window.clearTimeout(obsTimer);
                        controller.signal.removeEventListener('abort', onObsParentAbort);
                        if (!controller.signal.aborted) setLoadingObs(false);
                    });
            } else {
                setObservations([]);
                setLoadingObs(false);
            }

            // 4. Parallel 5-Day Regional Outlook Matrix (2-min fastCache + 10s hard timeout, 0ms on revisit!)
            if (topMatrixSites.length > 0) {
                const matUrls = topMatrixSites.map((site) => {
                    const params = new URLSearchParams({
                        lat: String(site.lat),
                        lng: String(site.lng),
                        skipAi: '1',
                        includeProfile: '0',
                        includeConsensus: '0',
                    });
                    if (site.id) params.set('siteId', String(site.id));
                    if (site.name) params.set('siteName', String(site.name));
                    return { site, url: `/api/forecast?${params.toString()}` };
                });

                const allMatCached = !force && matUrls.every(({ url }) => getCachedJson(url) !== null);
                if (!allMatCached) setLoadingMatrix(true);

                const matController = new AbortController();
                const onMatParentAbort = () => matController.abort();
                controller.signal.addEventListener('abort', onMatParentAbort, { once: true });
                let matTimedOut = false;
                const matTimer = window.setTimeout(() => {
                    matTimedOut = true;
                    matController.abort();
                }, SECONDARY_TIMEOUT_MS);

                let matFailCount = 0;
                Promise.all(
                    matUrls.map(async ({ site, url }) => {
                        try {
                            const fc = await cachedFetchJson(url, { signal: matController.signal, force });
                            return {
                                site,
                                days: Array.isArray(fc?.days) ? fc.days.slice(0, 5) : [],
                            };
                        } catch {
                            matFailCount++;
                            return { site, days: [] };
                        }
                    })
                )
                    .then((rows) => {
                        if (controller.signal.aborted) return;
                        const hasAnyDays = rows.some((r) => r.days.length > 0);
                        setMatrixRows(hasAnyDays ? rows : []);
                        if (!hasAnyDays && (matTimedOut || matFailCount > 0)) {
                            setMatrixError(matTimedOut ? '5-day forecast request timed out.' : 'Unable to load 5-day regional forecasts right now.');
                        }
                    })
                    .finally(() => {
                        window.clearTimeout(matTimer);
                        controller.signal.removeEventListener('abort', onMatParentAbort);
                        if (!controller.signal.aborted) setLoadingMatrix(false);
                    });
            } else {
                setMatrixRows([]);
                setLoadingMatrix(false);
            }
        } catch (err) {
            if (slowTimer) window.clearTimeout(slowTimer);
            if (hardTimeoutTimer) window.clearTimeout(hardTimeoutTimer);
            controller.signal.removeEventListener('abort', onParentAbortStage1);
            if (controller.signal.aborted) {
                if (abortRef.current === controller) {
                    fetchedCoordsRef.current = null;
                }
                return;
            }
            console.error('[DashboardPage]', err);
            if (abortRef.current === controller) {
                fetchedCoordsRef.current = null;
            }
            setError(err.message || 'Unable to load regional conditions right now.');
            setLoadingMain(false);
            setLoadingObs(false);
            setLoadingMatrix(false);
        }
    }, [favorites, runStage2AiRefinement, runWebAiRegionalRefinement]);

    useEffect(() => {
        if (activeCoords) {
            loadDashboard(activeCoords);
        }
    }, [activeCoords, loadDashboard]);

    // Smooth in-place Stage 2 AI upgrade when user connects a key or Chrome Gemini Nano (no skeleton reload!)
    const hasPersonalAi = Boolean(hasKey || isWebAI);
    const prevAiFlagsRef = useRef({ hasServerOrUserAi, hasPersonalAi });
    useEffect(() => {
        const prev = prevAiFlagsRef.current;
        prevAiFlagsRef.current = { hasServerOrUserAi, hasPersonalAi };
        const becameEnabled =
            (!prev.hasServerOrUserAi && hasServerOrUserAi) ||
            (!prev.hasPersonalAi && hasPersonalAi);
        if (!becameEnabled) return;

        const pending = lastStage2Ref.current;
        if (!pending?.briefBaseUrl || briefData?.aiGenerated === true) return;

        const aiHeaders = getAIHeaders();
        const pilotProfile = localStorage.getItem('skypilot_pilot_profile') || '';
        const freshHeaders = {
            ...aiHeaders,
            ...(pilotProfile ? { 'x-pilot-profile': pilotProfile } : {}),
        };
        lastStage2Ref.current = { ...pending, headers: freshHeaders };

        const sitesSummary = briefData?.sitesSummary?.length > 0 ? briefData.sitesSummary : pending.sitesSummary;
        if (isWebAIActive() && sitesSummary?.length > 0) {
            runWebAiRegionalRefinement(pending.briefBaseUrl, sitesSummary, pilotProfile, abortRef.current?.signal);
        } else {
            runStage2AiRefinement(pending.briefBaseUrl, freshHeaders, abortRef.current?.signal);
        }
    }, [hasServerOrUserAi, hasPersonalAi, configVersion, briefData?.aiGenerated, briefData?.sitesSummary, runStage2AiRefinement, runWebAiRegionalRefinement]);

    useEffect(() => {
        return () => {
            abortRef.current?.abort();
            aiAbortRef.current?.abort();
            stopVoiceBrief();
            fetchedCoordsRef.current = null;
        };
    }, [stopVoiceBrief]);

    // Resolve Hero "Top Pick Today" combining briefData + nearbySites + matrixRows
    const topPick = useMemo(() => {
        const rankings = briefData?.rankings || [];
        const topRank = rankings.find((r) => r.siteName === briefData?.siteOfDay) || rankings[0] || null;
        const matchedSite = (topRank && nearbySites.find((s) => s.name === topRank.siteName))
            || nearbySites.find((s) => s.rating === 'GO')
            || nearbySites[0]
            || null;
        const summaryMatch = (topRank && briefData?.sitesSummary?.find((s) => s.name === topRank.siteName))
            || briefData?.sitesSummary?.[0]
            || null;
        const matrixMatch = matchedSite
            ? matrixRows.find((r) => getCanonicalSiteId(r.site) === getCanonicalSiteId(matchedSite))
            : matrixRows[0];

        if (!topRank && !matchedSite) return null;

        const siteObj = matchedSite || {
            name: topRank.siteName,
            lat: summaryMatch?.lat,
            lng: summaryMatch?.lng,
            altitude: summaryMatch?.altitude,
            windDirections: summaryMatch?.windDirections,
        };
        const siteId = getCanonicalSiteId(siteObj);
        const matrixToday = normalizeForecastDay(matrixMatch?.days?.[0]);
        const rating = topRank?.rating || matchedSite?.rating || summaryMatch?.ruleRating || matrixToday?.rating || 'MARGINAL';
        const avgWindMph = matrixToday?.avgWindMph ?? summaryMatch?.avgWindMph ?? null;
        const maxGustMph = matrixToday?.maxGustMph ?? summaryMatch?.maxGustMph ?? null;
        const windMph = matchedSite?.currentWindMph ?? avgWindMph ?? null;
        const gustMph = matchedSite?.currentGustMph ?? maxGustMph ?? null;
        const windDir = matchedSite?.currentWindDir || summaryMatch?.windDirsToday || '';
        const windDeg = matchedSite?.currentWindDeg ?? null;
        const bestWindow = topRank?.bestWindow || matrixToday?.bestWindow || summaryMatch?.bestWindow || 'Check hourly';
        const reasoning = topRank?.reasoning || briefData?.regionHeadline || 'Favorable local conditions detected for your pilot profile.';
        const matchingObs = observations.find((o) => o.nearSiteId === siteId) || observations[0] || null;

        return {
            site: siteObj,
            siteId,
            rating,
            windMph,
            gustMph,
            windDir,
            windDeg,
            avgWindMph,
            maxGustMph,
            bestWindow,
            reasoning,
            isStarred: Boolean(topRank?.isStarred),
            usedModel: briefData?.usedModel || 'rule-based',
            aiGenerated: briefData?.aiGenerated === true || (Boolean(briefData?.usedModel) && briefData.usedModel !== 'rule-based' && briefData.usedModel !== 'deterministic'),
            regionHeadline: briefData?.regionHeadline || '',
            matchingObs,
        };
    }, [briefData, nearbySites, matrixRows, observations]);

    // Non-blocking Ground-Truth Snapshot fetch: regional Pilot Feed + top pick Live Cams/Sensors
    const regionalSiteIdsKey = useMemo(() => {
        const ids = [];
        if (topPick?.siteId) ids.push(topPick.siteId);
        for (const s of nearbySites.slice(0, 10)) {
            const id = getCanonicalSiteId(s);
            if (id && !ids.includes(id)) ids.push(id);
        }
        return ids.slice(0, 10).join(',');
    }, [topPick?.siteId, nearbySites]);

    useEffect(() => {
        const topId = topPick?.siteId;
        if (!topId) {
            setRegionalPilotFeed(null);
            setTopSiteFeed(null);
            return undefined;
        }
        const controller = new AbortController();
        const feedIdsParam = regionalSiteIdsKey || topId;
        const hasCoords = activeCoords?.lat != null && activeCoords?.lng != null;
        const pilotFeedUrl = hasCoords
            ? `/api/pilot-feed?lat=${encodeURIComponent(activeCoords.lat)}&lng=${encodeURIComponent(activeCoords.lng)}&distance=50`
            : `/api/pilot-feed?siteIds=${encodeURIComponent(feedIdsParam)}`;

        const pilotFeedReq = fetch(pilotFeedUrl, {
            signal: controller.signal,
        })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null);

        const siteFeedsReq = fetch(`/api/sites/${encodeURIComponent(topId)}/feeds`, {
            signal: controller.signal,
        })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null);

        Promise.all([pilotFeedReq, siteFeedsReq]).then(([pilotRes, siteFeedRes]) => {
            if (controller.signal.aborted) return;
            setRegionalPilotFeed(pilotRes);
            setTopSiteFeed(siteFeedRes);
        });

        return () => controller.abort();
    }, [topPick?.siteId, regionalSiteIdsKey, activeCoords?.lat, activeCoords?.lng]);

    // Enrich saved favorites with live telemetry from nearbySites / matrixRows
    const enrichedFavorites = useMemo(() => {
        if (!Array.isArray(favorites) || favorites.length === 0) return [];
        return favorites.map((fav) => {
            const live = nearbySites.find(
                (s) =>
                    (fav.id && s.id === fav.id) ||
                    (Math.abs(s.lat - fav.lat) < 0.004 && Math.abs(s.lng - fav.lng) < 0.004)
            );
            return live ? { ...fav, ...live } : fav;
        });
    }, [favorites, nearbySites]);

    const matrixColumns = useMemo(() => {
        const sampleDays = matrixRows.find((r) => r.days?.length > 0)?.days || [];
        return Array.from({ length: 5 }, (_, i) => ({
            index: i,
            label: formatMatrixHeader(sampleDays[i], i),
            date: sampleDays[i]?.date || null,
        }));
    }, [matrixRows]);

    const prefetchSpot = useCallback((site) => {
        prefetchRoute('/spot');
        const id = site ? getCanonicalSiteId(site) : null;
        if (id) {
            cachedFetchJson(`/api/sites/${encodeURIComponent(id)}`).catch(() => {});
        }
    }, []);

    const openSpot = useCallback((site, dayDate = null, hash = '') => {
        if (!site) return;
        const id = getCanonicalSiteId(site);
        const qs = dayDate ? `?day=${encodeURIComponent(dayDate)}` : '';
        const cleanHash = hash ? (hash.startsWith('#') ? hash : `#${hash}`) : '';
        navigate(`/spot/${encodeURIComponent(id)}${qs}${cleanHash}`, { state: { site } });
    }, [navigate]);

    const handlePlayVoiceBrief = useCallback(async () => {
        if (ttsState === 'loading' || ttsState === 'playing') {
            stopVoiceBrief();
            return;
        }
        if (!hasServerOrUserAi) {
            handleOpenAiUpsell(topPick?.site?.name);
            return;
        }

        const text = buildDashboardBriefScript({
            regionLabel,
            topPick,
            briefData,
            observations,
        });

        let voice = 'Fola';
        try {
            voice = localStorage.getItem('skypilot_live_voice') || 'Fola';
        } catch {
            // ignore storage errors
        }

        stopVoiceBrief();
        const controller = new AbortController();
        ttsAbortRef.current = controller;
        setTtsState('loading');
        trackEvent('dashboard_voice_brief_played', { site: topPick?.site?.name || regionLabel });

        try {
            const baseAiHeaders = getAIHeaders();
            let savedGeminiKey = '';
            try { savedGeminiKey = (localStorage.getItem('geminiApiKey') || '').trim(); } catch { /* ignore */ }
            const res = await fetch('/api/live/tts-brief', {
                method: 'POST',
                signal: controller.signal,
                headers: {
                    'Content-Type': 'application/json',
                    ...baseAiHeaders,
                    ...(savedGeminiKey && !baseAiHeaders['x-gemini-api-key']
                        ? { 'x-gemini-api-key': savedGeminiKey }
                        : {}),
                },
                body: JSON.stringify({ text, voice }),
            });

            if (controller.signal.aborted) return;

            if (res.status === 401) {
                await res.json().catch(() => ({}));
                stopVoiceBrief();
                handleOpenAiUpsell(topPick?.site?.name);
                return;
            }

            if (!res.ok) {
                const errData = await res.json().catch(() => ({}));
                stopVoiceBrief();
                if (errData?.needsGeminiKey) {
                    handleOpenAiUpsell(topPick?.site?.name);
                    return;
                }
                toast.error('Voice brief unavailable', {
                    description: errData?.error || 'Could not generate spoken brief right now.',
                });
                return;
            }

            const blob = await res.blob();
            if (controller.signal.aborted) return;

            const blobUrl = URL.createObjectURL(blob);
            ttsUrlRef.current = blobUrl;

            const audio = new Audio(blobUrl);
            ttsAudioRef.current = audio;
            audio.onended = () => {
                if (ttsAudioRef.current === audio) {
                    stopVoiceBrief();
                }
            };
            audio.onerror = () => {
                if (ttsAudioRef.current === audio) {
                    stopVoiceBrief();
                    toast.error('Audio playback failed', {
                        description: 'Unable to play the spoken brief audio.',
                    });
                }
            };

            await audio.play();
            if (controller.signal.aborted || ttsAudioRef.current !== audio) {
                try { audio.pause(); } catch { /* ignore */ }
                return;
            }
            setTtsState('playing');
        } catch (err) {
            if (err?.name === 'AbortError' || controller.signal.aborted) return;
            stopVoiceBrief();
            toast.error('Voice brief unavailable', {
                description: err?.message || 'Unable to play spoken brief right now.',
            });
        }
    }, [
        ttsState,
        stopVoiceBrief,
        hasServerOrUserAi,
        handleOpenAiUpsell,
        regionLabel,
        topPick,
        briefData,
        observations,
    ]);

    const launchVoiceBrief = useCallback(() => {
        stopVoiceBrief();
        const focusSite = topPick?.site || nearbySites[0] || null;
        const focusSiteId = focusSite ? getCanonicalSiteId(focusSite) : null;
        const windSummary = topPick?.windMph != null
            ? `${Math.round(topPick.windMph)}${topPick.gustMph != null ? ` G ${Math.round(topPick.gustMph)}` : ''} mph${topPick.windDir ? ` ${topPick.windDir}` : ''}`
            : '';
        const params = new URLSearchParams({ mode: 'voice', autostart: '1' });
        if (focusSiteId) params.set('site', focusSiteId);

        navigate(`/chat?${params.toString()}`, {
            state: {
                autoStart: true,
                returnTo: '/dashboard',
                returnLabel: 'Dashboard',
                site: focusSite,
                briefContext: {
                    region: regionLabel,
                    topPickName: topPick?.site?.name || focusSite?.name || null,
                    rating: topPick?.rating || focusSite?.rating || null,
                    bestWindow: topPick?.bestWindow || '',
                    headline: briefData?.regionHeadline || topPick?.regionHeadline || '',
                    summary: topPick?.reasoning || briefData?.regionHeadline || '',
                    windSummary,
                    metarSummary: topPick?.matchingObs?.summary || observations[0]?.summary || '',
                },
            },
        });
    }, [stopVoiceBrief, navigate, topPick, nearbySites, regionLabel, briefData, observations]);

    const handleUseMyLocation = useCallback(async () => {
        const res = await requestLocation();
        if (res?.ok && res.location) {
            saveMapCenter(res.location);
            setRegionLabel('Your Area');
            setActiveCoords(res.location);
            loadDashboard(res.location, { force: true });
            toast.success('Updated to your GPS location', {
                description: 'Refreshing regional brief, METARs & 5-day outlook.',
            });
        } else {
            toast.error('Location unavailable', {
                description: res?.error || 'Allow location permission in your browser settings and try again.',
            });
        }
    }, [requestLocation, loadDashboard]);

    return (
        <div
            className="min-h-screen w-full"
            style={{ background: 'var(--bg-canvas)', color: 'var(--text-primary)' }}
        >
            {!hideCommandDock && <TopCommandDock />}

            <main className="w-full px-2 sm:px-5 pt-24 pb-16">
                <div className="max-w-[1400px] mx-auto space-y-5">
                {/* =========================================================
                    FLIGHT DESK HEADER
                    ========================================================= */}
                <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.28 }}
                    className="flex flex-wrap items-center justify-between gap-4"
                >
                    <h1 className="text-2xl sm:text-3xl font-semibold font-display">
                        Where should you fly today?
                    </h1>

                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            onClick={handleUseMyLocation}
                            disabled={locLoading}
                            className="press px-3 py-2 rounded-xl text-xs font-semibold sp-card inline-flex items-center gap-1.5"
                            style={{ color: location ? 'var(--accent)' : 'var(--text-primary)' }}
                            title="Use my current GPS location"
                        >
                            {locLoading ? (
                                <Loader2 size={13} className="animate-spin" style={{ color: 'var(--accent)' }} />
                            ) : (
                                <LocateFixed size={13} style={{ color: 'var(--accent)' }} />
                            )}
                            <span>Use My Location</span>
                        </button>

                        <button
                            type="button"
                            onClick={handlePlayVoiceBrief}
                            disabled={loadingMain && !topPick && !briefData}
                            aria-pressed={ttsState === 'playing'}
                            aria-busy={ttsState === 'loading'}
                            className="press px-3.5 py-2 rounded-xl text-xs font-semibold sp-card inline-flex items-center gap-2 transition-colors"
                            style={
                                ttsState === 'playing'
                                    ? {
                                        color: 'var(--go)',
                                        background: 'var(--go-soft)',
                                        borderColor: 'var(--go-border)',
                                    }
                                    : { color: 'var(--text-primary)' }
                            }
                            title={
                                ttsState === 'playing'
                                    ? 'Stop spoken audio brief'
                                    : ttsState === 'loading'
                                        ? 'Cancel preparing brief'
                                        : 'Listen to a spoken summary of today’s conditions right on this page'
                            }
                        >
                            {ttsState === 'loading' ? (
                                <>
                                    <Loader2 size={13} className="animate-spin" style={{ color: 'var(--accent)' }} />
                                    <span>Preparing Brief…</span>
                                </>
                            ) : ttsState === 'playing' ? (
                                <>
                                    <span className="w-2 h-2 rounded-full live-dot" style={{ background: 'var(--go)' }} />
                                    <Square size={11} fill="currentColor" style={{ color: 'var(--go)' }} />
                                    <span>Stop Brief</span>
                                </>
                            ) : (
                                <>
                                    <Volume2 size={13} style={{ color: 'var(--accent)' }} />
                                    <span>Play Voice Brief</span>
                                </>
                            )}
                        </button>

                        <button
                            type="button"
                            onClick={() => activeCoords && loadDashboard(activeCoords, { force: true })}
                            disabled={loadingMain || !activeCoords}
                            title="Refresh flight desk"
                            aria-label="Refresh flight desk"
                            className="press w-9 h-9 rounded-xl sp-card inline-flex items-center justify-center"
                            style={{ color: 'var(--text-secondary)' }}
                        >
                            <RefreshCw size={15} className={loadingMain ? 'animate-spin' : ''} />
                        </button>

                        <button
                            type="button"
                            onClick={() => navigate('/')}
                            onMouseEnter={() => prefetchRoute('/')}
                            onFocus={() => prefetchRoute('/')}
                            className="press px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
                            style={{
                                background: 'var(--text-primary)',
                                color: 'var(--bg-canvas)',
                            }}
                        >
                            <MapIcon size={13} />
                            <span>Open Live Map</span>
                            <ArrowRight size={13} />
                        </button>
                    </div>
                </motion.div>

                {/* =========================================================
                    ERROR STATE (Dashboard always boots immediately — never blocked by an empty GPS wall!)
                    ========================================================= */}
                {error && !topPick ? (
                    <div
                        className="sp-card rounded-2xl p-8 text-center space-y-3 max-w-lg mx-auto"
                        style={{ borderColor: 'var(--nogo-border)' }}
                    >
                        <AlertTriangle size={28} className="mx-auto" style={{ color: 'var(--nogo)' }} />
                        <h2 className="text-base font-semibold font-display">Flight Desk Temporarily Unavailable</h2>
                        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>{error}</p>
                        <button
                            type="button"
                            onClick={() => activeCoords && loadDashboard(activeCoords, { force: true })}
                            className="press px-4 py-2 rounded-xl text-xs font-semibold sp-elevated inline-flex items-center gap-1.5"
                            style={{ color: 'var(--accent)', borderColor: 'var(--accent-border)' }}
                        >
                            <RefreshCw size={13} />
                            <span>Retry</span>
                        </button>
                    </div>
                ) : (
                    <>
                        {/* =========================================================
                            ROW 1: HERO "TOP PICK TODAY" (8 cols) + LIVE METAR PULSE (4 cols)
                            ========================================================= */}
                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                            {/* Hero Top Pick Today Card */}
                            <motion.section
                                initial={{ opacity: 0, y: 12 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ duration: 0.32, delay: 0.05 }}
                                className="lg:col-span-8 ai-hero-card rounded-2xl p-5 sm:p-6 flex flex-col justify-between gap-4"
                            >
                                {loadingMain && !topPick ? (
                                    <div className="py-5 flex flex-col items-center justify-center gap-3">
                                        <SkyPilotLoader
                                            size="md"
                                            label={
                                                stage1Progress.slow
                                                    ? 'Taking longer than usual — waiting on weather servers…'
                                                    : regionLabel && regionLabel !== 'Local Region' && regionLabel !== 'Your Area'
                                                        ? `Scanning ${regionLabel} launches…`
                                                        : 'Scanning nearby launches…'
                                            }
                                            sublabel={
                                                stage1Progress.slow
                                                    ? 'Still waiting for Open-Meteo & regional brief response.'
                                                    : 'Checking HRRR winds, NOAA METARs & 5-day outlooks'
                                            }
                                        />

                                        {/* Dynamic Live Progress Ticks */}
                                        <div
                                            role="status"
                                            aria-live="polite"
                                            className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11.5px] font-mono-tab"
                                        >
                                            <span style={{ color: stage1Progress.sitesDone ? 'var(--go)' : 'var(--text-muted)' }}>
                                                {stage1Progress.sitesDone
                                                    ? `✓ ${stage1Progress.sitesCount} nearby launches found`
                                                    : '◌ Finding nearby launches…'}
                                            </span>
                                            <span style={{ color: 'var(--border-strong)' }}>·</span>
                                            <span style={{ color: stage1Progress.briefDone ? 'var(--go)' : 'var(--text-muted)' }}>
                                                {stage1Progress.briefDone
                                                    ? '✓ Regional brief ready'
                                                    : '◌ Fetching HRRR winds & regional brief…'}
                                            </span>
                                        </div>

                                        {/* 4-Second Slow-Load Escape Hatch */}
                                        {stage1Progress.slow && (
                                            <button
                                                type="button"
                                                onClick={() => activeCoords && loadDashboard(activeCoords, { force: true })}
                                                className="press px-3.5 py-1.5 rounded-xl text-xs font-semibold sp-elevated inline-flex items-center gap-1.5"
                                                style={{
                                                    color: 'var(--marg)',
                                                    borderColor: 'var(--marg-border)',
                                                }}
                                            >
                                                <RefreshCw size={12} />
                                                <span>Retry Now</span>
                                            </button>
                                        )}
                                    </div>
                                ) : topPick ? (
                                    <>
                                        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
                                            <div className="space-y-2 flex-1 min-w-0">
                                                <div className="flex flex-wrap items-center gap-2">
                                                    {(() => {
                                                        const rm = getRatingMeta(topPick.rating);
                                                        return (
                                                            <span
                                                                className="text-xs font-semibold px-2.5 py-0.5 rounded-full inline-flex items-center gap-1"
                                                                style={{
                                                                    background: rm.bg,
                                                                    color: rm.color,
                                                                    border: `1px solid ${rm.border}`,
                                                                }}
                                                            >
                                                                ★ TOP PICK TODAY · {rm.label}
                                                            </span>
                                                        );
                                                    })()}
                                                    {topPick.aiGenerated ? (
                                                        <span className="badge-accent text-[11px] font-semibold px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                                                            <Sparkles size={10} /> AI
                                                        </span>
                                                    ) : (
                                                        <>
                                                            <span
                                                                className="text-[11px] font-mono-tab font-semibold px-2 py-0.5 rounded-full sp-elevated"
                                                                style={{ color: 'var(--text-muted)' }}
                                                            >
                                                                RULE
                                                            </span>
                                                            {!hasKey &&
                                                                !isWebAI &&
                                                                aiBriefState.phase !== 'refining' &&
                                                                aiBriefState.phase !== 'retrying' && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => handleOpenAiUpsell(topPick.site?.name)}
                                                                        className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full inline-flex items-center gap-1 cursor-pointer transition-all hover:brightness-110 active:scale-95 max-w-full text-left"
                                                                        style={{
                                                                            background: 'linear-gradient(135deg, rgba(56, 189, 248, 0.14) 0%, rgba(99, 102, 241, 0.18) 55%, rgba(168, 85, 247, 0.15) 100%)',
                                                                            color: 'var(--accent)',
                                                                            border: '1px solid var(--accent-border)',
                                                                        }}
                                                                        title="Connect a free Gemini API key or Chrome Gemini Nano for detailed AI flight insights"
                                                                    >
                                                                        <Sparkles size={10} className="shrink-0" />
                                                                        <span>Add AI key (free/paid) for detailed insights</span>
                                                                    </button>
                                                                )}
                                                        </>
                                                    )}
                                                    {aiBriefState.phase === 'refining' && (
                                                        <span
                                                            role="status"
                                                            aria-live="polite"
                                                            className="text-[11px] px-2.5 py-0.5 rounded-full inline-flex items-center gap-1.5"
                                                            style={{
                                                                background: 'var(--accent-soft)',
                                                                color: 'var(--accent)',
                                                                border: '1px solid var(--accent-border)',
                                                            }}
                                                        >
                                                            <Loader2 size={10} className="animate-spin" />
                                                            <span>{aiBriefState.message || '✦ Refining AI brief…'}</span>
                                                        </span>
                                                    )}
                                                    {aiBriefState.phase === 'retrying' && (
                                                        <span
                                                            role="status"
                                                            aria-live="polite"
                                                            className="text-[11px] font-medium px-2.5 py-0.5 rounded-full inline-flex items-center gap-1.5"
                                                            style={{
                                                                background: 'var(--marg-soft)',
                                                                color: 'var(--marg)',
                                                                border: '1px solid var(--marg-border)',
                                                            }}
                                                        >
                                                            <span
                                                                className="w-1.5 h-1.5 rounded-full live-dot shrink-0"
                                                                style={{ background: 'var(--marg)' }}
                                                            />
                                                            <Loader2 size={10} className="animate-spin shrink-0" />
                                                            <span>{aiBriefState.message}</span>
                                                        </span>
                                                    )}
                                                    {aiBriefState.phase === 'busy' && (
                                                        <span className="inline-flex flex-wrap items-center gap-1.5">
                                                            <span
                                                                role="status"
                                                                aria-live="polite"
                                                                className="text-[11px] font-medium px-2.5 py-0.5 rounded-full inline-flex items-center gap-1.5"
                                                                style={{
                                                                    background: 'var(--marg-soft)',
                                                                    color: 'var(--marg)',
                                                                    border: '1px solid var(--marg-border)',
                                                                }}
                                                            >
                                                                <AlertTriangle size={10} className="shrink-0" />
                                                                <span>{aiBriefState.message}</span>
                                                            </span>
                                                            <button
                                                                type="button"
                                                                onClick={handleRetryAiBrief}
                                                                className="press text-[11px] font-semibold px-2.5 py-0.5 rounded-full inline-flex items-center gap-1 sp-elevated"
                                                                style={{
                                                                    color: 'var(--accent)',
                                                                    borderColor: 'var(--accent-border)',
                                                                }}
                                                            >
                                                                <RefreshCw size={10} />
                                                                <span>Retry AI</span>
                                                            </button>
                                                        </span>
                                                    )}
                                                    {topPick.isStarred && (
                                                        <span
                                                            className="text-[11px] font-semibold px-2 py-0.5 rounded-full inline-flex items-center gap-1"
                                                            style={{
                                                                background: 'var(--marg-soft)',
                                                                color: 'var(--marg)',
                                                                border: '1px solid var(--marg-border)',
                                                            }}
                                                        >
                                                            <Star size={10} fill="currentColor" /> Saved
                                                        </span>
                                                    )}
                                                </div>

                                                <div>
                                                    <h2 className="text-2xl font-semibold font-display leading-tight">
                                                        {topPick.site.name}
                                                    </h2>
                                                    <div
                                                        className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"
                                                        style={{ color: 'var(--text-muted)' }}
                                                    >
                                                        {topPick.site.altitude > 0 && (
                                                            <span className="inline-flex items-center gap-1 font-mono-tab">
                                                                <Mountain size={12} /> {Math.round(topPick.site.altitude).toLocaleString()} ft ASL
                                                            </span>
                                                        )}
                                                        <span className="inline-flex items-center gap-1">
                                                            <Compass size={12} style={{ color: 'var(--accent)' }} />
                                                            Faces {formatCompactDirs(topPick.site)}
                                                        </span>
                                                    </div>
                                                </div>

                                                {topPick.regionHeadline && (
                                                    <p className="text-sm font-medium leading-snug" style={{ color: 'var(--text-primary)' }}>
                                                        {topPick.regionHeadline}
                                                    </p>
                                                )}
                                                <p className="text-[13.5px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                                                    {topPick.reasoning}
                                                </p>
                                            </div>

                                            {/* Unified Peak Window + Synced Wind & Gust Surge Readout */}
                                            <div className="sp-card rounded-xl px-4 py-3.5 shrink-0 w-full md:w-[292px] space-y-2.5">
                                                <div
                                                    className="pb-2 border-b flex items-center justify-between gap-2"
                                                    style={{ borderColor: 'var(--border-hairline)' }}
                                                >
                                                    <span
                                                        className="text-[10.5px] font-semibold uppercase tracking-wider"
                                                        style={{ color: 'var(--text-muted)' }}
                                                    >
                                                        Peak Window
                                                    </span>
                                                    <span
                                                        className="text-sm font-semibold font-mono-tab inline-flex items-center gap-1.5"
                                                        style={{ color: topPick.rating === 'GO' ? 'var(--go)' : topPick.rating === 'NO_GO' ? 'var(--nogo)' : 'var(--marg)' }}
                                                    >
                                                        <Clock size={13} />
                                                        <span>{topPick.bestWindow}</span>
                                                    </span>
                                                </div>

                                                <WindGustReadout
                                                    variant="dashboard"
                                                    windMph={topPick.windMph}
                                                    gustMph={topPick.gustMph}
                                                    windDir={topPick.windDir}
                                                    windDeg={topPick.windDeg}
                                                    dayAvgMph={topPick.avgWindMph}
                                                    dayPeakGustMph={topPick.maxGustMph}
                                                />
                                            </div>
                                        </div>

                                        {/* 3-Pillar Ground-Truth Snapshot: Forecast · Live Cams/Sensors · Pilots on Launch */}
                                        {(() => {
                                            const rm = getRatingMeta(topPick.rating);
                                            const windTxt = topPick.windMph != null ? Math.round(topPick.windMph) : null;
                                            const gustTxt = topPick.gustMph != null ? Math.round(topPick.gustMph) : null;
                                            const forecastLine = windTxt != null
                                                ? `${rm.label} · ${windTxt}${gustTxt != null && gustTxt > windTxt ? ` G ${gustTxt}` : ''} mph${topPick.windDir ? ` ${topPick.windDir}` : ''}`
                                                : `${rm.label} · ${topPick.bestWindow}`;

                                            const hasHubFeeds = Boolean(topSiteFeed?.hasCamsOrSensors);
                                            const camCount = Array.isArray(topSiteFeed?.cams) ? topSiteFeed.cams.length : 0;
                                            const liveSensor = Array.isArray(topSiteFeed?.sensors)
                                                ? topSiteFeed.sensors.find((s) => s?.live?.summary) || topSiteFeed.sensors[0] || null
                                                : null;

                                            let sensorMain = 'Open Live Hub';
                                            let sensorSub = 'Cams, local sensors & wind links';
                                            if (hasHubFeeds) {
                                                const parts = [];
                                                if (liveSensor?.live?.windSpeedMph != null) {
                                                    const sName = liveSensor.shortName || liveSensor.name || 'Sensor';
                                                    const sGust = liveSensor.live.windGustMph != null && liveSensor.live.windGustMph > liveSensor.live.windSpeedMph
                                                        ? ` G ${liveSensor.live.windGustMph}`
                                                        : '';
                                                    parts.push(`${sName} ${liveSensor.live.windSpeedMph}${sGust} mph`);
                                                } else if (topSiteFeed?.hubName) {
                                                    parts.push(topSiteFeed.hubName);
                                                }
                                                if (camCount > 0) {
                                                    parts.push(`${camCount} Live Cam${camCount === 1 ? '' : 's'}`);
                                                }
                                                sensorMain = parts.join(' · ') || 'Live Hub Ready';
                                                sensorSub = liveSensor?.live?.ageMinutes != null
                                                    ? `Live sensor · ${formatRelativeAge(liveSensor.live.ageMinutes)}`
                                                    : (topSiteFeed?.hubCredit || 'Local bluff sensors & cameras');
                                            } else if (topPick.matchingObs) {
                                                const obs = topPick.matchingObs;
                                                const oGust = obs.windGustMph ? ` G ${obs.windGustMph}` : '';
                                                sensorMain = `${obs.stationId} ${obs.windSpeedMph ?? 0}${oGust} mph ${obs.windDirCardinal || ''} · Live`.replace(/\s+/g, ' ').trim();
                                                sensorSub = obs.summary || 'NOAA airport ground truth';
                                            }

                                            const topReport =
                                                topSiteFeed?.pilotFeed?.latestReport ||
                                                regionalPilotFeed?.bySiteId?.[topPick.siteId]?.latestReport ||
                                                regionalPilotFeed?.latestReport ||
                                                null;
                                            const topGroundPulse =
                                                topSiteFeed?.pilotFeed?.groundPulse ||
                                                regionalPilotFeed?.bySiteId?.[topPick.siteId]?.groundPulse ||
                                                null;
                                            const reportStatus = topReport ? getPilotStatusMeta(topReport.status) : null;
                                            const reportAge = topReport ? formatRelativeAge(topReport.ageMinutes, topReport.createdAt) : '';
                                            const isOtherSiteReport = Boolean(
                                                topReport?.siteId &&
                                                topReport.siteId !== topPick.siteId &&
                                                topReport.siteName
                                            );

                                            return (
                                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                                    {/* Pillar 1: Forecast */}
                                                    <div className="sp-elevated rounded-xl px-3 py-2.5 flex flex-col justify-between gap-1 min-w-0">
                                                        <div className="flex items-center justify-between gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider">
                                                            <span className="inline-flex items-center gap-1 truncate" style={{ color: 'var(--text-muted)' }}>
                                                                <Wind size={11} className="shrink-0" style={{ color: 'var(--accent)' }} />
                                                                <span>Forecast</span>
                                                            </span>
                                                            <span
                                                                className="px-1.5 py-0.5 rounded text-[9.5px] font-mono-tab normal-case tracking-normal shrink-0"
                                                                style={{
                                                                    background: 'var(--bg-subtle)',
                                                                    color: 'var(--text-muted)',
                                                                    border: '1px solid var(--border-hairline)',
                                                                }}
                                                            >
                                                                Open-Meteo Auto
                                                            </span>
                                                        </div>
                                                        <div className="text-xs font-semibold font-mono-tab truncate" style={{ color: 'var(--text-primary)' }}>
                                                            {forecastLine}
                                                        </div>
                                                        <div className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                                                            Window {topPick.bestWindow}
                                                        </div>
                                                    </div>

                                                    {/* Pillar 2: Live Cams & Sensors */}
                                                    <button
                                                        type="button"
                                                        onClick={() => openSpot(topPick.site, null, 'live-hub')}
                                                        onMouseEnter={() => prefetchSpot(topPick.site)}
                                                        className="group press sp-elevated rounded-xl px-3 py-2.5 flex flex-col justify-between gap-1 min-w-0 text-left transition-colors hover:border-[var(--accent-border)]"
                                                    >
                                                        <div className="flex items-center justify-between gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider">
                                                            <span className="inline-flex items-center gap-1 truncate" style={{ color: 'var(--text-muted)' }}>
                                                                <Video size={11} className="shrink-0" style={{ color: 'var(--accent)' }} />
                                                                <span>Live Cams &amp; Sensors</span>
                                                            </span>
                                                            <ArrowUpRight
                                                                size={12}
                                                                className="shrink-0 opacity-60 group-hover:opacity-100 transition-opacity"
                                                                style={{ color: 'var(--accent)' }}
                                                            />
                                                        </div>
                                                        <div className="text-xs font-semibold font-mono-tab truncate" style={{ color: 'var(--text-primary)' }}>
                                                            {sensorMain}
                                                        </div>
                                                        <div className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                                                            {sensorSub}
                                                        </div>
                                                    </button>

                                                    {/* Pillar 3: Pilots on Launch */}
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            if (isOtherSiteReport && topReport?.siteId) {
                                                                navigate(`/spot/${encodeURIComponent(topReport.siteId)}#live-hub`);
                                                            } else {
                                                                openSpot(topPick.site, null, 'live-hub');
                                                            }
                                                        }}
                                                        onMouseEnter={() => prefetchSpot(topPick.site)}
                                                        className="group press sp-elevated rounded-xl px-3 py-2.5 flex flex-col justify-between gap-1 min-w-0 text-left transition-colors hover:border-[var(--accent-border)]"
                                                    >
                                                        <div className="flex items-center justify-between gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider">
                                                            <span className="inline-flex items-center gap-1 truncate" style={{ color: 'var(--text-muted)' }}>
                                                                <Users size={11} className="shrink-0" style={{ color: 'var(--accent)' }} />
                                                                <span>Pilots on Launch</span>
                                                            </span>
                                                            {reportStatus ? (
                                                                <span
                                                                    className="px-1.5 py-0.5 rounded-full text-[9.5px] font-semibold normal-case tracking-normal shrink-0"
                                                                    style={{
                                                                        background: reportStatus.bg,
                                                                        color: reportStatus.color,
                                                                        border: `1px solid ${reportStatus.border}`,
                                                                    }}
                                                                >
                                                                    {reportStatus.label}
                                                                </span>
                                                            ) : (
                                                                <ArrowUpRight
                                                                    size={12}
                                                                    className="shrink-0 opacity-60 group-hover:opacity-100 transition-opacity"
                                                                    style={{ color: 'var(--accent)' }}
                                                                />
                                                            )}
                                                        </div>

                                                        {topReport ? (
                                                            <>
                                                                <div
                                                                    className="text-xs font-medium truncate"
                                                                    style={{ color: 'var(--text-primary)' }}
                                                                    title={topReport.note || topGroundPulse || ''}
                                                                >
                                                                    {topReport.note ? `“${topReport.note}”` : topGroundPulse}
                                                                </div>
                                                                <div className="text-[11px] font-mono-tab truncate" style={{ color: 'var(--text-muted)' }}>
                                                                    {topReport.pilotName || 'Pilot'}
                                                                    {isOtherSiteReport ? ` · ${topReport.siteName}` : ''}
                                                                    {reportAge ? ` · ${reportAge}` : ''}
                                                                </div>
                                                            </>
                                                        ) : (
                                                            <>
                                                                <div className="text-xs font-medium truncate" style={{ color: 'var(--text-secondary)' }}>
                                                                    No launch reports yet
                                                                </div>
                                                                <div className="text-[11px] font-semibold truncate" style={{ color: 'var(--accent)' }}>
                                                                    Check in →
                                                                </div>
                                                            </>
                                                        )}
                                                    </button>
                                                </div>
                                            );
                                        })()}

                                        <div
                                            className="pt-3 border-t flex flex-wrap items-center justify-between gap-3"
                                            style={{ borderColor: 'var(--border-hairline)' }}
                                        >
                                            <span className="text-xs flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                                                <Sparkles size={12} style={{ color: 'var(--accent)' }} />
                                                {topPick.matchingObs ? (
                                                    <span>
                                                        <strong style={{ color: 'var(--text-secondary)' }}>{topPick.matchingObs.stationId}</strong> METAR:{' '}
                                                        <span className="font-mono-tab">
                                                            {topPick.matchingObs.windSpeedMph ?? 0}
                                                            {topPick.matchingObs.windGustMph ? ` G ${topPick.matchingObs.windGustMph}` : ''} mph{' '}
                                                            {topPick.matchingObs.windDirCardinal || ''}
                                                        </span>
                                                        {' · '}{topPick.matchingObs.summary}
                                                    </span>
                                                ) : (
                                                    <span>
                                                        Regional brief ({topPick.usedModel === 'rule-based' ? 'Deterministic Engine' : topPick.usedModel})
                                                    </span>
                                                )}
                                            </span>

                                            <div className="flex items-center gap-2">
                                                <button
                                                    type="button"
                                                    onClick={launchVoiceBrief}
                                                    onMouseEnter={() => prefetchRoute('/chat')}
                                                    onFocus={() => prefetchRoute('/chat')}
                                                    className="press px-3 py-2 rounded-xl text-xs font-semibold sp-elevated inline-flex items-center gap-1.5"
                                                    style={{ color: 'var(--text-primary)' }}
                                                >
                                                    <AudioLines size={14} style={{ color: 'var(--accent)' }} />
                                                    <span>Ask Pilot Live</span>
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => openSpot(topPick.site)}
                                                    onMouseEnter={() => prefetchSpot(topPick.site)}
                                                    onFocus={() => prefetchSpot(topPick.site)}
                                                    className="press px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
                                                    style={{ background: 'var(--accent-solid)', color: '#ffffff' }}
                                                >
                                                    <span>Open Full Cockpit</span>
                                                    <ArrowRight size={14} />
                                                </button>
                                            </div>
                                        </div>
                                    </>
                                ) : (
                                    <div className="py-6 text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
                                        No nearby launches found within 65 miles. Open the Live Map to explore another region.
                                    </div>
                                )}
                            </motion.section>

                            {/* Live Regional NOAA METAR Pulse Card (4 cols) */}
                            <motion.section
                                initial={{ opacity: 0, y: 12 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ duration: 0.32, delay: 0.1 }}
                                className="lg:col-span-4 sp-card rounded-2xl p-5 flex flex-col gap-3"
                            >
                                <div className="flex items-center justify-between text-xs">
                                    <span
                                        className="font-semibold uppercase tracking-wider inline-flex items-center gap-1.5"
                                        style={{ color: 'var(--text-muted)' }}
                                    >
                                        <Radio size={13} style={{ color: 'var(--accent)' }} />
                                        Live NOAA METAR Pulse
                                    </span>
                                    <span className="font-mono-tab inline-flex items-center gap-1.5" style={{ color: 'var(--go)' }}>
                                        <span className="w-1.5 h-1.5 rounded-full live-dot" style={{ background: 'var(--go)' }} />
                                        Real-Time
                                    </span>
                                </div>

                                {loadingObs ? (
                                    <div className="space-y-2.5 animate-pulse">
                                        {[0, 1, 2].map((i) => (
                                            <div key={i} className="h-14 rounded-xl" style={{ background: 'var(--bg-elevated)' }} />
                                        ))}
                                    </div>
                                ) : observations.length > 0 ? (
                                    <div className="flex-1 flex flex-col justify-between gap-3">
                                        <div className="space-y-2.5">
                                            {observations.map((obs) => (
                                                <a
                                                    key={obs.stationId}
                                                    href={`https://aviationweather.gov/data/metar/?ids=${encodeURIComponent(obs.stationId)}&decoded=1`}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    title={`View live NOAA METAR for ${obs.stationId} on AviationWeather.gov`}
                                                    className="group press sp-elevated rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs transition-colors hover:border-[var(--accent-border)]"
                                                    style={{ textDecoration: 'none' }}
                                                >
                                                    <div className="min-w-0">
                                                        <div className="font-semibold truncate flex items-center gap-1" style={{ color: 'var(--text-primary)' }}>
                                                            <span className="font-mono-tab">{obs.stationId}</span>
                                                            {obs.stationName ? <span className="truncate">· {obs.stationName.split(',')[0]}</span> : null}
                                                            <ArrowUpRight
                                                                size={12}
                                                                className="shrink-0 opacity-45 transition-all group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                                                                style={{ color: 'var(--accent)' }}
                                                            />
                                                        </div>
                                                        <div className="truncate mt-0.5" style={{ color: 'var(--text-muted)' }}>
                                                            Near {obs.nearSiteName?.split(',')[0]}
                                                            {obs.ageMinutes != null ? ` · ${obs.ageMinutes}m ago` : ''}
                                                            {obs.distanceMi != null ? ` · ${obs.distanceMi} mi` : ''}
                                                        </div>
                                                    </div>
                                                    <div className="text-right font-mono-tab shrink-0">
                                                        <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                                                            {obs.windSpeedMph != null ? `${Math.round(obs.windSpeedMph)}` : '0'}
                                                            {obs.windGustMph != null && obs.windGustMph > (obs.windSpeedMph || 0)
                                                                ? ` G ${Math.round(obs.windGustMph)}`
                                                                : ''}{' '}
                                                            mph
                                                        </div>
                                                        <div
                                                            className="text-[11px] mt-0.5"
                                                            style={{ color: getAgreementColor(obs.agreement) }}
                                                        >
                                                            {obs.summary
                                                                ? obs.summary.replace(/(\d+)\s*G\s*(\d+)/g, '$1 G $2')
                                                                : (obs.windDirCardinal ? `${obs.windDirCardinal} live` : 'Observed')}
                                                        </div>
                                                    </div>
                                                </a>
                                            ))}
                                        </div>

                                        {/* Regional Wind Summary Footer for Visual Balance */}
                                        <div
                                            className="pt-2.5 border-t flex items-center justify-between gap-2 text-[11px]"
                                            style={{ borderColor: 'var(--border-hairline)', color: 'var(--text-muted)' }}
                                        >
                                            <span>
                                                {observations.length} {observations.length === 1 ? 'station' : 'stations'} reporting · Regional avg
                                            </span>
                                            <span className="font-mono-tab font-semibold" style={{ color: 'var(--text-secondary)' }}>
                                                {Math.round(
                                                    observations.reduce((sum, o) => sum + (Number(o.windSpeedMph) || 0), 0) / observations.length
                                                )}{' '}
                                                mph
                                                {observations.some((o) => o.windGustMph > (o.windSpeedMph || 0))
                                                    ? ` · peak G ${Math.round(Math.max(...observations.map((o) => Number(o.windGustMph) || 0)))} mph`
                                                    : ''}
                                            </span>
                                        </div>
                                    </div>
                                ) : (
                                    <div
                                        className="flex-1 rounded-xl p-4 flex flex-col items-center justify-center text-center text-xs gap-2"
                                        style={{
                                            background: 'var(--bg-subtle)',
                                            border: '1px solid var(--border-hairline)',
                                            color: 'var(--text-muted)',
                                        }}
                                    >
                                        <Radio size={18} className="opacity-60" />
                                        <div>{obsError || 'No live NOAA METAR stations reporting within 60 miles right now.'}</div>
                                        {obsError && (
                                            <button
                                                type="button"
                                                onClick={() => activeCoords && loadDashboard(activeCoords, { force: true })}
                                                className="press px-3 py-1 rounded-lg text-[11px] font-semibold sp-elevated inline-flex items-center gap-1"
                                                style={{ color: 'var(--accent)' }}
                                            >
                                                <RefreshCw size={11} />
                                                <span>Retry</span>
                                            </button>
                                        )}
                                    </div>
                                )}
                            </motion.section>
                        </div>

                        {/* =========================================================
                            ROW 2: SAVED LAUNCHES QUICK STRIP (if user has starred favorites)
                            ========================================================= */}
                        {enrichedFavorites.length > 0 && (
                            <motion.section
                                initial={{ opacity: 0, y: 12 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ duration: 0.32, delay: 0.14 }}
                                className="space-y-2.5"
                            >
                                <div className="flex items-center justify-between">
                                    <h3
                                        className="text-xs font-semibold uppercase tracking-wider flex items-center gap-1.5"
                                        style={{ color: 'var(--text-muted)' }}
                                    >
                                        <Star size={12} fill="var(--marg)" style={{ color: 'var(--marg)' }} />
                                        Saved Launches
                                    </h3>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                                    {enrichedFavorites.slice(0, 4).map((site) => {
                                        const rm = getRatingMeta(site.rating || 'MARGINAL');
                                        return (
                                            <button
                                                key={getCanonicalSiteId(site)}
                                                type="button"
                                                onClick={() => openSpot(site)}
                                                onMouseEnter={() => prefetchSpot(site)}
                                                onFocus={() => prefetchSpot(site)}
                                                className="press sp-card sp-card-hover rounded-2xl p-3.5 text-left flex items-center justify-between gap-3"
                                            >
                                                <div className="min-w-0">
                                                    <div className="font-semibold text-sm truncate" style={{ color: 'var(--text-primary)' }}>
                                                        {site.name}
                                                    </div>
                                                    <div className="text-xs font-mono-tab mt-0.5 truncate" style={{ color: 'var(--text-muted)' }}>
                                                        {site.currentWindMph != null
                                                            ? `${site.currentWindDir || ''} ${Math.round(site.currentWindMph)}${site.currentGustMph ? ` G ${Math.round(site.currentGustMph)}` : ''} mph`
                                                            : `Faces ${formatCompactDirs(site)}`}
                                                    </div>
                                                </div>
                                                {site.rating && (
                                                    <span
                                                        className="px-2 py-0.5 rounded-full text-[11px] font-semibold font-mono-tab shrink-0"
                                                        style={{
                                                            background: rm.bg,
                                                            color: rm.color,
                                                            border: `1px solid ${rm.border}`,
                                                        }}
                                                    >
                                                        {rm.label}
                                                    </span>
                                                )}
                                            </button>
                                        );
                                    })}
                                </div>
                            </motion.section>
                        )}

                        {/* =========================================================
                            ROW 3: CLICKABLE 5-DAY REGIONAL OUTLOOK MATRIX
                            ========================================================= */}
                        <motion.section
                            initial={{ opacity: 0, y: 12 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: 0.32, delay: 0.18 }}
                            className="sp-card rounded-2xl p-4 sm:p-5 space-y-4"
                        >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                    <h3 className="text-base font-semibold font-display">
                                        5-Day Regional Outlook Matrix
                                    </h3>
                                    <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                                        Tap any cell to jump straight to that launch&apos;s Meteogram, Windgram &amp; Emagram for that day.
                                    </p>
                                </div>
                                <div className="flex items-center gap-2 text-[11px] font-mono-tab">
                                    <span className="inline-flex items-center gap-1" style={{ color: 'var(--go)' }}>● GO</span>
                                    <span className="inline-flex items-center gap-1" style={{ color: 'var(--marg)' }}>● MARG</span>
                                    <span className="inline-flex items-center gap-1" style={{ color: 'var(--nogo)' }}>● NO-GO</span>
                                </div>
                            </div>

                            <div className="overflow-x-auto">
                                <table className="w-full text-left border-collapse min-w-[580px] sm:min-w-[620px]">
                                    <thead>
                                        <tr
                                            className="text-xs border-b"
                                            style={{
                                                borderColor: 'var(--border-hairline)',
                                                color: 'var(--text-muted)',
                                            }}
                                        >
                                            <th className="py-2.5 pr-2 sm:pr-4 font-semibold min-w-[136px] max-w-[150px] sm:min-w-[200px] sm:max-w-none">Launch Site</th>
                                            {matrixColumns.map((col) => (
                                                <th key={col.index} className="py-2.5 px-1 sm:px-2 text-center font-semibold whitespace-nowrap">
                                                    {col.label}
                                                </th>
                                            ))}
                                        </tr>
                                    </thead>

                                    <tbody className="text-xs">
                                        {loadingMatrix && matrixRows.length === 0 ? (
                                            [0, 1, 2, 3].map((idx) => (
                                                <tr
                                                    key={idx}
                                                    className="border-b animate-pulse"
                                                    style={{ borderColor: 'var(--border-hairline)' }}
                                                >
                                                    <td className="py-3.5 pr-4">
                                                        <div className="h-4 w-40 rounded-md" style={{ background: 'var(--bg-elevated)' }} />
                                                        <div className="h-3 w-24 rounded-md mt-1.5" style={{ background: 'var(--bg-subtle)' }} />
                                                    </td>
                                                    {[0, 1, 2, 3, 4].map((c) => (
                                                        <td key={c} className="py-3 px-2 text-center">
                                                            <div className="h-8 w-20 mx-auto rounded-lg" style={{ background: 'var(--bg-elevated)' }} />
                                                        </td>
                                                    ))}
                                                </tr>
                                            ))
                                        ) : matrixRows.length > 0 ? (
                                            matrixRows.map(({ site, days }) => {
                                                const cid = getCanonicalSiteId(site);
                                                return (
                                                    <tr
                                                        key={cid}
                                                        className="border-b last:border-b-0"
                                                        style={{ borderColor: 'var(--border-hairline)' }}
                                                    >
                                                        <td className="py-3 pr-2 sm:pr-4 min-w-[136px] max-w-[150px] sm:min-w-[200px] sm:max-w-none">
                                                            <button
                                                                type="button"
                                                                onClick={() => openSpot(site)}
                                                                className="press text-left group w-full min-w-0"
                                                            >
                                                                <div
                                                                    className="font-semibold text-[13px] sm:text-sm group-hover:underline truncate"
                                                                    style={{ color: 'var(--text-primary)' }}
                                                                >
                                                                    {site.name}
                                                                </div>
                                                                <div className="text-[11px] sm:text-[11.5px] truncate" style={{ color: 'var(--text-muted)' }}>
                                                                    {[
                                                                        site.region,
                                                                        site.altitude > 0 ? `${Math.round(site.altitude).toLocaleString()} ft` : null,
                                                                        `Faces ${formatCompactDirs(site)}`,
                                                                    ].filter(Boolean).join(' · ')}
                                                                </div>
                                                            </button>
                                                        </td>

                                                        {Array.from({ length: 5 }, (_, dayIdx) => {
                                                            const day = days?.[dayIdx];
                                                            if (!day) {
                                                                return (
                                                                    <td key={dayIdx} className="py-2.5 px-1 sm:px-2 text-center">
                                                                        <span
                                                                            className="inline-block w-20 py-1.5 rounded-lg font-mono-tab text-[11px]"
                                                                            style={{
                                                                                background: 'var(--bg-subtle)',
                                                                                color: 'var(--text-muted)',
                                                                            }}
                                                                        >
                                                                            —
                                                                        </span>
                                                                    </td>
                                                                );
                                                            }
                                                            const norm = normalizeForecastDay(day);
                                                            const rm = getRatingMeta(norm?.rating);
                                                            return (
                                                                <td key={day.date || dayIdx} className="py-2.5 px-1 sm:px-2 text-center">
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => openSpot(site, day.date)}
                                                                        onMouseEnter={() => prefetchSpot(site)}
                                                                        onFocus={() => prefetchSpot(site)}
                                                                        title={`${site.name} · ${day.dayName || day.date}: ${rm.label} (${Math.round(norm?.avgWindMph ?? 0)} G ${Math.round(norm?.maxGustMph ?? 0)} mph)`}
                                                                        className="press w-full max-w-[92px] sm:max-w-[104px] py-1.5 px-1.5 sm:px-2 rounded-lg font-mono-tab font-semibold text-[11px] sm:text-[11.5px] whitespace-nowrap transition-transform"
                                                                        style={{
                                                                            background: rm.bg,
                                                                            color: rm.color,
                                                                            border: `1px solid ${rm.border}`,
                                                                        }}
                                                                    >
                                                                        {compactWindowLabel(day)}
                                                                    </button>
                                                                </td>
                                                            );
                                                        })}
                                                    </tr>
                                                );
                                            })
                                        ) : (
                                            <tr>
                                                <td
                                                    colSpan={6}
                                                    className="py-8 text-center text-xs"
                                                    style={{ color: 'var(--text-muted)' }}
                                                >
                                                    <div className="inline-flex flex-col items-center gap-2">
                                                        <span>{matrixError || 'No regional forecasts available for this area yet.'}</span>
                                                        {matrixError && (
                                                            <button
                                                                type="button"
                                                                onClick={() => activeCoords && loadDashboard(activeCoords, { force: true })}
                                                                className="press px-3 py-1.5 rounded-lg text-xs font-semibold sp-elevated inline-flex items-center gap-1.5"
                                                                style={{ color: 'var(--accent)', borderColor: 'var(--accent-border)' }}
                                                            >
                                                                <RefreshCw size={12} />
                                                                <span>Retry</span>
                                                            </button>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </motion.section>

                        {/* Regional Safety Note */}
                        {briefData?.overallSafetyNote && (
                            <motion.div
                                initial={{ opacity: 0, y: 8 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ duration: 0.28, delay: 0.22 }}
                                className="rounded-2xl px-4 py-3 flex items-start gap-2.5 text-xs"
                                style={{
                                    background: 'var(--marg-soft)',
                                    border: '1px solid var(--marg-border)',
                                    color: 'var(--text-secondary)',
                                }}
                            >
                                <AlertTriangle size={15} style={{ color: 'var(--marg)', flexShrink: 0, marginTop: 1 }} />
                                <p className="leading-relaxed">
                                    <strong style={{ color: 'var(--marg)' }}>Safety Note: </strong>
                                    {briefData.overallSafetyNote}
                                </p>
                            </motion.div>
                        )}
                    </>
                )}
                </div>
            </main>
        </div>
    );
}
