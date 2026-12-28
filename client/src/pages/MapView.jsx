import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { MapContainer, TileLayer, Marker, Circle } from 'react-leaflet';
import { motion, AnimatePresence } from 'motion/react';
import {
    LocateFixed, SlidersHorizontal, MapPin, Star, Clock, Loader2
} from 'lucide-react';
import TopCommandDock from '../components/TopCommandDock.jsx';
import SkyPilotLoader from '../components/SkyPilotLoader.jsx';
import DisclaimerModal from '../components/DisclaimerModal.jsx';
import ChatDrawer from '../components/map/ChatDrawer.jsx';
import RadiusFilterControl from '../components/map/RadiusFilterControl.jsx';
import QuickLookFlightCard from '../components/map/QuickLookFlightCard.jsx';
import {
    useIsMobile,
    createMarkerIcon,
    getCanonicalSiteId,
    UserMarker,
    FlyTo,
    MapClickHandler,
    MapMoveHandler,
    MapController,
} from '../components/map/MapHelpers.jsx';
import { useGeolocation } from '../hooks/useGeolocation.js';
import { useTheme } from '../context/ThemeContext.jsx';
import { useAppConfig } from '../context/AppConfigContext.jsx';
import { toast } from '../components/UpdateToast.jsx';
import { cachedFetchJson, getCachedJson, setCachedJson } from '../utils/fastCache.js';
import { trackEvent } from '../utils/analytics.js';

const CARDINAL_DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

function degToCardinal(deg) {
    if (!Number.isFinite(Number(deg))) return '—';
    const idx = Math.round((((Number(deg) % 360) + 360) % 360) / 45) % 8;
    return CARDINAL_DIRS[idx];
}

function getWindAspectScore(windDirections, deg) {
    if (!windDirections || typeof windDirections !== 'object') return null;
    const entries = Object.entries(windDirections).filter(([, v]) => Number(v) >= 1);
    if (entries.length === 0) return null;
    const cardinal = degToCardinal(deg);
    const val = Number(windDirections[cardinal] ?? 0);
    return Number.isFinite(val) ? val : 0;
}

/**
 * Deterministic client-side Time-Travel pin evaluation combining a site's
 * verified workable windDirections map with real Open-Meteo regional forecast hours.
 * Mirrors backend safety thresholds (mph): gust spread, speed ceilings, and score-0 rotor exclusion.
 */
function computeTimeTravelTelemetry(site, slot, regionalForecast, siteForecast) {
    if (!slot || slot.id === 'now') {
        return {
            rating: site.rating || 'LOADING',
            windMph: site.currentWindMph ?? null,
            gustMph: site.currentGustMph ?? null,
            windDeg: site.currentWindDeg ?? null,
            windDir: site.currentWindDir || (site.currentWindDeg != null ? degToCardinal(site.currentWindDeg) : '—'),
        };
    }

    // Prefer site-specific forecast if loaded (e.g. selected site), else regional forecast
    const sourceForecast = siteForecast || regionalForecast;
    const dayObj = sourceForecast?.days?.[slot.dayOffset];
    if (!dayObj) {
        return {
            rating: site.rating || 'LOADING',
            windMph: site.currentWindMph ?? null,
            gustMph: site.currentGustMph ?? null,
            windDeg: site.currentWindDeg ?? null,
            windDir: site.currentWindDir || '—',
        };
    }

    const [startHr, endHr] = slot.hourRange || [10, 17];
    const hours = (dayObj.hours || []).filter((h) => {
        const hr = typeof h.hour === 'number'
            ? h.hour
            : parseInt(String(h.time || '').slice(11, 13), 10);
        return hr >= startHr && hr <= endHr;
    });

    if (hours.length === 0) {
        return {
            rating: dayObj.dayRating || dayObj.rating || site.rating || 'NO_GO',
            windMph: dayObj.avgWindMph ?? dayObj.avgWind ?? site.currentWindMph ?? null,
            gustMph: dayObj.maxGustMph ?? dayObj.maxGust ?? site.currentGustMph ?? null,
            windDeg: site.currentWindDeg ?? null,
            windDir: site.currentWindDir || '—',
        };
    }

    // If this forecast belongs directly to this site, trust its exact precomputed hourly ratings
    if (siteForecast) {
        let goCount = 0;
        let margCount = 0;
        for (const h of hours) {
            const r = h.rating || h.flyability;
            if (r === 'GO') goCount++;
            else if (r === 'MARGINAL') margCount++;
        }
        const rep = hours[Math.floor(hours.length / 2)] || hours[0];
        const rating = goCount >= Math.ceil(hours.length * 0.4)
            ? 'GO'
            : (goCount > 0 || margCount >= Math.ceil(hours.length * 0.4) ? 'MARGINAL' : 'NO_GO');
        const windMph = Math.round(rep.wind ?? rep.windSpeed10m ?? dayObj.avgWindMph ?? dayObj.avgWind ?? 0);
        const gustMph = Math.round(rep.gust ?? rep.windGusts ?? dayObj.maxGustMph ?? dayObj.maxGust ?? windMph);
        const windDeg = rep.dir ?? rep.windDirection ?? rep.windDirection10m ?? null;
        return {
            rating,
            windMph,
            gustMph,
            windDeg,
            windDir: rep.dirCardinal || rep.windDirectionCardinal || rep.windDirCardinal || degToCardinal(windDeg),
        };
    }

    // Otherwise combine regional hourly wind vector with THIS site's verified launch aspect
    const windDirectionsKnown = site.windDirectionsKnown !== false &&
        Object.values(site.windDirections || {}).some((v) => Number(v) >= 1);
    const isRidge = Boolean(site.siteTypes?.ridgeSoaring);
    const maxSteady = isRidge ? 18 : 15;
    const maxGust = isRidge ? 22 : 18;

    let goHours = 0;
    let margHours = 0;
    for (const h of hours) {
        const spd = Number(h.wind ?? h.windSpeed10m ?? 0);
        const gst = Number(h.gust ?? h.windGusts ?? spd);
        const deg = Number(h.dir ?? h.windDirection ?? h.windDirection10m ?? 0);
        const precip = Number(h.precipMm ?? h.precipitation ?? 0);
        const aspect = getWindAspectScore(site.windDirections, deg);
        const spread = gst - spd;

        if (precip > 0.3 || spd > maxSteady + 4 || gst > maxGust + 4 || spread > 10) {
            continue;
        }
        if (windDirectionsKnown && aspect === 0) {
            continue; // Lee-side rotor / unworkable direction
        }
        const speedIdeal = spd >= 4 && spd <= maxSteady && gst <= maxGust && spread <= 6;
        if (!windDirectionsKnown) {
            if (speedIdeal) margHours++;
        } else if (aspect === 2 && speedIdeal) {
            goHours++;
        } else if (aspect >= 1 && spd <= maxSteady + 2 && gst <= maxGust + 2) {
            margHours++;
        }
    }

    const rep = hours[Math.floor(hours.length / 2)] || hours[0];
    const windMph = Math.round(rep.wind ?? rep.windSpeed10m ?? 0);
    const gustMph = Math.round(rep.gust ?? rep.windGusts ?? windMph);
    const windDeg = rep.dir ?? rep.windDirection ?? rep.windDirection10m ?? null;

    let rating = 'NO_GO';
    if (goHours >= Math.ceil(hours.length * 0.4) && goHours > 0) rating = 'GO';
    else if (goHours > 0 || margHours >= Math.ceil(hours.length * 0.4)) rating = 'MARGINAL';

    return {
        rating,
        windMph,
        gustMph,
        windDeg,
        windDir: rep.dirCardinal || rep.windDirectionCardinal || rep.windDirCardinal || degToCardinal(windDeg),
    };
}

const DEFAULT_CENTER = { lat: 37.7749, lng: -122.4194 };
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
        // Ignore storage parse errors
    }
    return null;
}

function saveMapCenter(loc) {
    if (!loc || !Number.isFinite(Number(loc.lat)) || !Number.isFinite(Number(loc.lng))) return;
    try {
        localStorage.setItem(LAST_CENTER_STORAGE_KEY, JSON.stringify({
            lat: Number(loc.lat),
            lng: Number(loc.lng),
        }));
    } catch {
        // Ignore storage quota errors
    }
}

function formatShortDayLabel(dateStr, offsetDays = 0, baseDateStr = null) {
    if (dateStr && typeof dateStr === 'string') {
        const parts = dateStr.split('-').map(Number);
        if (parts.length === 3 && parts.every(Number.isFinite)) {
            const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12));
            return dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
        }
    }
    if (baseDateStr && typeof baseDateStr === 'string') {
        const parts = baseDateStr.split('-').map(Number);
        if (parts.length === 3 && parts.every(Number.isFinite)) {
            const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + offsetDays, 12));
            return dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
        }
    }
    const now = new Date();
    const dt = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + offsetDays, 12));
    return dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
}

export default function MapView({ hideCommandDock = false }) {
    const navigate = useNavigate();
    const { theme } = useTheme();
    const { toggleFavorite, isFavorite } = useAppConfig();
    const [searchParams, setSearchParams] = useSearchParams();
    const { location, loading: locLoading, requestLocation } = useGeolocation();
    const isMobile = useIsMobile();

    const initialAnchor = useMemo(() => readSavedMapCenter() || DEFAULT_CENTER, []);
    const [sites, setSites] = useState([]);
    const [loadingSites, setLoadingSites] = useState(false);
    const [loadingWeather, setLoadingWeather] = useState(false);
    const [selectedSite, setSelectedSite] = useState(null);
    const [distance, setDistance] = useState(35);
    const [flyToTarget, setFlyToTarget] = useState(() => ({
        lat: initialAnchor.lat,
        lng: initialAnchor.lng,
        zoom: 10,
        ts: 0,
    }));
    const [filter, setFilter] = useState('all'); // 'all' | 'GO' | 'fav'
    const [activeSlotId, setActiveSlotId] = useState('now');
    const [chatOpen, setChatOpen] = useState(false);
    const [showFilters, setShowFilters] = useState(false);
    const [chatWidthPx, setChatWidthPx] = useState(440);
    const [chatContextSite, setChatContextSite] = useState(null);
    const [searchedSite, setSearchedSite] = useState(null);
    const [searchCenter, setSearchCenter] = useState(initialAnchor);
    const [showSearchHere, setShowSearchHere] = useState(false);
    const [viewportCenter, setViewportCenter] = useState(null);

    // Quick-Look site forecast + regional Time-Travel forecast
    const [selectedForecast, setSelectedForecast] = useState(null);
    const [loadingSelectedForecast, setLoadingSelectedForecast] = useState(false);
    const [regionalForecast, setRegionalForecast] = useState(null);
    const [loadingTimeTravel, setLoadingTimeTravel] = useState(false);
    const [siteLocalToday, setSiteLocalToday] = useState(null);

    const filterRef = useRef(null);
    const lastFetchCenter = useRef(null);
    const sitesAbortRef = useRef(null);
    const selectedForecastAbortRef = useRef(null);
    const forecastCacheRef = useRef(new Map());
    const regionalForecastCenterRef = useRef(null);
    const leafletMapRef = useRef(null);
    const isDraggingChat = useRef(false);
    const dragStartXChat = useRef(0);
    const dragStartWChat = useRef(440);

    // Forecast day slots derived cleanly from site-local forecast dates (never "Day 3" / "Day 4" placeholders!)
    const timeSlots = useMemo(() => {
        const days = regionalForecast?.days || selectedForecast?.days || [];
        const baseDate = days[0]?.date || siteLocalToday || null;
        return [
            { id: 'now', label: 'Now', dayOffset: 0, hourRange: null },
            { id: 'today_pm', label: 'Today PM', dayOffset: 0, hourRange: [13, 18] },
            { id: 'tomorrow', label: 'Tomorrow', dayOffset: 1, hourRange: [10, 17] },
            { id: 'day3', label: formatShortDayLabel(days[2]?.date, 2, baseDate), dayOffset: 2, hourRange: [10, 17] },
            { id: 'day4', label: formatShortDayLabel(days[3]?.date, 3, baseDate), dayOffset: 3, hourRange: [10, 17] },
        ];
    }, [regionalForecast?.days, selectedForecast?.days, siteLocalToday]);

    const activeTimeSlot = useMemo(
        () => timeSlots.find((s) => s.id === activeSlotId) || timeSlots[0],
        [timeSlots, activeSlotId]
    );

    const syncSiteUrlParam = useCallback((site) => {
        const next = new URLSearchParams(searchParams);
        if (site) {
            const id = getCanonicalSiteId(site);
            if (next.get('site') === id) return;
            next.set('site', id);
        } else {
            if (!next.has('site')) return;
            next.delete('site');
        }
        setSearchParams(next, { replace: true });
    }, [searchParams, setSearchParams]);

    const flyMapTo = useCallback((lat, lng, zoom = 11) => {
        setFlyToTarget({ lat, lng, zoom, ts: Date.now() });
    }, []);

    const selectSiteOnMap = useCallback((site, { fly = false, syncUrl = true } = {}) => {
        if (!site) {
            setSelectedSite(null);
            setSelectedForecast(null);
            if (syncUrl) syncSiteUrlParam(null);
            return;
        }
        setSelectedSite(site);
        setChatOpen(false);
        if (fly && site.lat != null && site.lng != null) {
            flyMapTo(site.lat, site.lng, 12);
        }
        if (syncUrl) syncSiteUrlParam(site);
    }, [syncSiteUrlParam, flyMapTo]);

    // Fetch individual site forecast whenever selectedSite changes (cached in memory)
    useEffect(() => {
        if (selectedForecastAbortRef.current) selectedForecastAbortRef.current.abort();
        if (!selectedSite?.lat || !selectedSite?.lng) {
            setSelectedForecast(null);
            setLoadingSelectedForecast(false);
            return;
        }

        const cacheKey = `${Number(selectedSite.lat).toFixed(4)},${Number(selectedSite.lng).toFixed(4)}`;
        const cached = forecastCacheRef.current.get(cacheKey);
        if (cached) {
            setSelectedForecast(cached);
            setLoadingSelectedForecast(false);
            return;
        }

        const params = new URLSearchParams({
            lat: String(selectedSite.lat),
            lng: String(selectedSite.lng),
            skipAi: '1',
            includeProfile: '0',
            includeConsensus: '0',
        });
        if (selectedSite.id) params.set('siteId', String(selectedSite.id));
        if (selectedSite.name) params.set('siteName', String(selectedSite.name));
        const forecastUrl = `/api/forecast?${params.toString()}`;

        const fastHit = getCachedJson(forecastUrl);
        if (fastHit) {
            forecastCacheRef.current.set(cacheKey, fastHit);
            setSelectedForecast(fastHit);
            setLoadingSelectedForecast(false);
            return;
        }

        const controller = new AbortController();
        selectedForecastAbortRef.current = controller;
        setLoadingSelectedForecast(true);
        setSelectedForecast(null);

        cachedFetchJson(forecastUrl, { signal: controller.signal })
            .then((data) => {
                if (controller.signal.aborted || !data) return;
                forecastCacheRef.current.set(cacheKey, data);
                setSelectedForecast(data);
            })
            .catch((err) => {
                if (err.name !== 'AbortError') console.warn('[MapView] Quick-look forecast failed:', err.message);
            })
            .finally(() => {
                if (selectedForecastAbortRef.current === controller) {
                    setLoadingSelectedForecast(false);
                }
            });

        return () => controller.abort();
    }, [selectedSite?.id, selectedSite?.lat, selectedSite?.lng, selectedSite?.name]);

    // Fetch regional multi-day forecast lazily when Time-Travel moves off 'now' (or center moves)
    useEffect(() => {
        if (activeSlotId === 'now') return;
        const anchor = searchCenter || location || { lat: flyToTarget.lat, lng: flyToTarget.lng };
        if (!anchor) return;
        const key = `${Number(anchor.lat).toFixed(2)},${Number(anchor.lng).toFixed(2)}`;
        if (regionalForecastCenterRef.current === key && regionalForecast) return;

        const regionalUrl = `/api/forecast?lat=${anchor.lat}&lng=${anchor.lng}&skipAi=1&includeProfile=0&includeConsensus=0`;
        const cachedRegional = getCachedJson(regionalUrl);
        if (cachedRegional) {
            regionalForecastCenterRef.current = key;
            setRegionalForecast(cachedRegional);
            setLoadingTimeTravel(false);
            return;
        }

        const controller = new AbortController();
        setLoadingTimeTravel(true);

        cachedFetchJson(regionalUrl, { signal: controller.signal })
            .then((data) => {
                if (controller.signal.aborted || !data) return;
                regionalForecastCenterRef.current = key;
                setRegionalForecast(data);
            })
            .catch((err) => {
                if (err.name !== 'AbortError') console.warn('[MapView] Regional Time-Travel fetch failed:', err.message);
            })
            .finally(() => {
                if (!controller.signal.aborted) setLoadingTimeTravel(false);
            });

        return () => controller.abort();
    }, [activeSlotId, searchCenter, location, flyToTarget.lat, flyToTarget.lng, regionalForecast]);

    const panToSiteInView = useCallback((site, rightPanelW = 0) => {
        const map = leafletMapRef.current;
        if (!map || !site?.lat || !site?.lng) return;
        const container = map.getContainer();
        const visibleCenterX = (container.offsetWidth - rightPanelW) / 2;
        const visibleCenterY = container.offsetHeight * 0.46;
        const sitePoint = map.latLngToContainerPoint([site.lat, site.lng]);
        const panX = sitePoint.x - visibleCenterX;
        const panY = sitePoint.y - visibleCenterY;
        if (Math.abs(panX) > 48 || Math.abs(panY) > 48) {
            map.panBy([panX, panY], { animate: true, duration: 0.5 });
        }
    }, []);

    useEffect(() => {
        if (!selectedSite || isMobile) return;
        const t = setTimeout(() => panToSiteInView(selectedSite, 376), 140);
        return () => clearTimeout(t);
    }, [selectedSite, isMobile, panToSiteInView]);

    useEffect(() => {
        const handler = () => setShowFilters(true);
        window.addEventListener('open-filters', handler);
        return () => window.removeEventListener('open-filters', handler);
    }, []);

    useEffect(() => {
        const handleClickOutside = (event) => {
            if (filterRef.current && !filterRef.current.contains(event.target)) setShowFilters(false);
        };
        if (showFilters) document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [showFilters]);

    const fetchSites = useCallback(async (loc, dist, { keepSelection = false } = {}) => {
        if (!loc) return;
        if (sitesAbortRef.current) sitesAbortRef.current.abort();
        const controller = new AbortController();
        sitesAbortRef.current = controller;

        if (!keepSelection) {
            setSelectedSite(null);
            setSearchedSite(null);
        }
        setSearchCenter({ lat: loc.lat, lng: loc.lng });
        setShowSearchHere(false);

        const distKm = (dist * 1.60934).toFixed(1);
        const baseUrl = `/api/sites?lat=${loc.lat}&lng=${loc.lng}&distance=${distKm}&limit=60`;

        // 0ms synchronous cache hit when returning from Dashboard/Spot within 2 minutes
        const cachedHydrated = getCachedJson(baseUrl);
        if (cachedHydrated?.sites?.length > 0) {
            setSites(cachedHydrated.sites);
            if (cachedHydrated.weather?.time) {
                setSiteLocalToday(String(cachedHydrated.weather.time).slice(0, 10));
            }
            lastFetchCenter.current = { lat: loc.lat, lng: loc.lng };
            setLoadingSites(false);
            setLoadingWeather(false);
            return;
        }

        setLoadingSites(true);
        setLoadingWeather(false);

        try {
            trackEvent('sites_fetched', { distance: dist });

            // Stage 1 (~30-80ms): Paint all nearby launch pins immediately from local catalog
            // while Stage 2 fetches lean 5-variable live wind colors in parallel!
            const pinsPromise = fetch(`${baseUrl}&skipWeather=1`, { signal: controller.signal })
                .then((r) => (r.ok ? r.json() : null))
                .catch(() => null);
            const weatherPromise = fetch(baseUrl, { signal: controller.signal })
                .then((r) => {
                    if (!r.ok) throw new Error('Failed to fetch sites');
                    return r.json();
                })
                .catch((err) => {
                    if (err?.name === 'AbortError' || controller.signal.aborted) return null;
                    return { __error: err };
                });

            const pinsData = await pinsPromise;
            if (controller.signal.aborted) return;
            if (pinsData?.sites?.length > 0) {
                setSites(pinsData.sites);
                lastFetchCenter.current = { lat: loc.lat, lng: loc.lng };
                setLoadingSites(false);
                if (pinsData.weatherPending) {
                    setLoadingWeather(true);
                }
            }

            const weatherData = await weatherPromise;
            if (!weatherData || controller.signal.aborted) return;
            if (weatherData.__error) throw weatherData.__error;
            setCachedJson(baseUrl, weatherData);
            if (weatherData.weather?.time) {
                setSiteLocalToday(String(weatherData.weather.time).slice(0, 10));
            }
            const hydrated = weatherData.sites || [];
            setSites(hydrated);
            lastFetchCenter.current = { lat: loc.lat, lng: loc.lng };

            // Refresh selected site live telemetry if it's in the newly loaded batch
            setSelectedSite((prev) => {
                if (!prev) return prev;
                const match = hydrated.find(
                    (s) => (prev.id && s.id === prev.id) ||
                        (Math.abs(s.lat - prev.lat) < 0.0008 && Math.abs(s.lng - prev.lng) < 0.0008)
                );
                return match ? { ...prev, ...match } : prev;
            });
        } catch (err) {
            if (err.name !== 'AbortError') console.error(err);
        } finally {
            if (sitesAbortRef.current === controller) {
                setLoadingSites(false);
                setLoadingWeather(false);
            }
        }
    }, []);

    useEffect(() => {
        return () => {
            sitesAbortRef.current?.abort();
            selectedForecastAbortRef.current?.abort();
            lastFetchCenter.current = null;
        };
    }, []);

    // Immediate initial launch hydration (never show an empty map on localhost/no-GPS!)
    // plus parallel Edge Geo hint & browser GPS refinement.
    const siteIdParam = searchParams.get('site');
    useEffect(() => {
        fetchSites(initialAnchor, distance, { keepSelection: Boolean(siteIdParam) });
        requestLocation({ passive: true });

        const geoController = new AbortController();
        fetch('/api/location', { signal: geoController.signal })
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
                if (geoController.signal.aborted || !data?.detected) return;
                const fc = lastFetchCenter.current;
                const alreadyNear = fc && Math.hypot(data.lat - fc.lat, data.lng - fc.lng) < 0.05;
                if (!alreadyNear) {
                    saveMapCenter({ lat: data.lat, lng: data.lng });
                    if (!siteIdParam) {
                        flyMapTo(data.lat, data.lng, 10);
                    }
                    fetchSites({ lat: data.lat, lng: data.lng }, distance, { keepSelection: Boolean(siteIdParam) });
                }
            })
            .catch(() => { /* ignore locally or if aborted */ });

        return () => geoController.abort();
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        if (location) {
            saveMapCenter(location);
            const fc = lastFetchCenter.current;
            const alreadyNear = fc && Math.hypot(location.lat - fc.lat, location.lng - fc.lng) < 0.05;
            if (!siteIdParam) {
                flyMapTo(location.lat, location.lng, 11);
            }
            if (!alreadyNear) {
                fetchSites(location, distance, { keepSelection: Boolean(siteIdParam) });
            }
        }
    }, [location]); // eslint-disable-line react-hooks/exhaustive-deps

    // Direct URL deep-link: `/?site=<id>` -> match viewport site or fetch `GET /api/sites/:id`
    useEffect(() => {
        if (!siteIdParam || !siteIdParam.trim()) return;
        const target = siteIdParam.trim();
        const targetLower = target.toLowerCase();

        // Already selected?
        if (selectedSite && getCanonicalSiteId(selectedSite).toLowerCase() === targetLower) {
            return;
        }

        // Check loaded map sites first
        const inViewport = sites.find((s) => {
            const cid = getCanonicalSiteId(s).toLowerCase();
            return cid === targetLower || String(s.id || '').toLowerCase() === targetLower;
        });
        if (inViewport) {
            selectSiteOnMap(inViewport, { fly: true, syncUrl: false });
            return;
        }

        // Fallback to O(1) `GET /api/sites/:id` if outside current map viewport
        const controller = new AbortController();
        fetch(`/api/sites/${encodeURIComponent(target)}`, { signal: controller.signal })
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
                if (controller.signal.aborted || !data?.site) return;
                const found = data.site;
                setSearchedSite(found);
                selectSiteOnMap(found, { fly: true, syncUrl: false });
            })
            .catch((err) => {
                if (err.name !== 'AbortError') console.warn('[MapView] Site URL lookup failed:', err.message);
            });

        return () => controller.abort();
    }, [siteIdParam, sites, selectedSite, selectSiteOnMap]);

    const handleSiteSearchSelect = useCallback((site) => {
        if (site?.lat && site?.lng) {
            const existing = sites.find(
                (s) => (site.id && s.id === site.id) || (Math.abs(s.lat - site.lat) < 0.0008 && Math.abs(s.lng - site.lng) < 0.0008)
            );
            const resolved = existing ? { ...site, ...existing } : site;
            setSearchedSite(resolved);
            selectSiteOnMap(resolved, { fly: true, syncUrl: true });
        }
    }, [sites, selectSiteOnMap]);

    // Legacy `/?search=<name>` deep-link compatibility
    const searchQueryParam = searchParams.get('search');
    useEffect(() => {
        if (!searchQueryParam || searchQueryParam.trim().length < 2) return;
        const controller = new AbortController();
        fetch(`/api/search?q=${encodeURIComponent(searchQueryParam.trim())}&limit=5`, { signal: controller.signal })
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
                const match = data?.results?.[0];
                if (match?.lat && match?.lng) handleSiteSearchSelect(match);
                const next = new URLSearchParams(searchParams);
                next.delete('search');
                setSearchParams(next, { replace: true });
            })
            .catch((err) => {
                if (err.name !== 'AbortError') console.warn('[MapView] Deep-link search failed:', err.message);
            });
        return () => controller.abort();
    }, [searchQueryParam, handleSiteSearchSelect, searchParams, setSearchParams]);

    const fetchSitesHere = useCallback(() => {
        if (viewportCenter) {
            saveMapCenter(viewportCenter);
            fetchSites(viewportCenter, distance);
        }
    }, [viewportCenter, distance, fetchSites]);

    const handleMapMoveEnd = useCallback((center) => {
        setViewportCenter((prev) => {
            if (prev && Math.abs(prev.lat - center.lat) < 0.0001 && Math.abs(prev.lng - center.lng) < 0.0001) return prev;
            return center;
        });
        const fc = lastFetchCenter.current;
        if (!fc) return;
        const distDeg = Math.hypot(center.lat - fc.lat, center.lng - fc.lng);
        setShowSearchHere(distDeg > 0.15);
    }, []);

    const handleDistanceChange = (v) => {
        setDistance(v);
        const anchor = searchCenter || location;
        if (anchor) fetchSites(anchor, v, { keepSelection: Boolean(selectedSite) });
    };

    // Compute per-site telemetry for the active Time-Travel slot
    const sitesWithSlot = useMemo(() => {
        return sites.map((site) => {
            const isSel = selectedSite && getCanonicalSiteId(selectedSite) === getCanonicalSiteId(site);
            const slotTelemetry = computeTimeTravelTelemetry(
                site,
                activeTimeSlot,
                regionalForecast,
                isSel ? selectedForecast : null
            );
            return { site, slotTelemetry };
        });
    }, [sites, activeTimeSlot, regionalForecast, selectedSite, selectedForecast]);

    const counts = useMemo(() => {
        let GO = 0;
        let MARGINAL = 0;
        let NO_GO = 0;
        for (const item of sitesWithSlot) {
            const r = item.slotTelemetry.rating;
            if (r === 'GO') GO++;
            else if (r === 'MARGINAL') MARGINAL++;
            else if (r === 'NO_GO') NO_GO++;
        }
        return { GO, MARGINAL, NO_GO };
    }, [sitesWithSlot]);

    const filteredSiteItems = useMemo(() => {
        if (filter === 'GO') return sitesWithSlot.filter((item) => item.slotTelemetry.rating === 'GO');
        if (filter === 'fav') return sitesWithSlot.filter((item) => isFavorite(item.site));
        return sitesWithSlot;
    }, [sitesWithSlot, filter, isFavorite]);

    const selectedSiteTelemetry = useMemo(() => {
        if (!selectedSite) return null;
        return computeTimeTravelTelemetry(selectedSite, activeTimeSlot, regionalForecast, selectedForecast);
    }, [selectedSite, activeTimeSlot, regionalForecast, selectedForecast]);

    const userPosition = useMemo(
        () => (location ? [location.lat, location.lng] : null),
        [location?.lat, location?.lng]
    );

    const handleOpenCockpit = useCallback((site) => {
        const siteId = getCanonicalSiteId(site);
        const dayDate = activeTimeSlot?.dayOffset > 0
            ? (selectedForecast?.days?.[activeTimeSlot.dayOffset]?.date || regionalForecast?.days?.[activeTimeSlot.dayOffset]?.date)
            : null;
        const qs = dayDate ? `?day=${encodeURIComponent(dayDate)}` : '';
        navigate(`/spot/${encodeURIComponent(siteId)}${qs}`, { state: { site } });
    }, [navigate, activeTimeSlot, selectedForecast, regionalForecast]);

    const handleAskAi = useCallback((site) => {
        const siteId = getCanonicalSiteId(site);
        navigate(`/chat?site=${encodeURIComponent(siteId)}`, { state: { site } });
    }, [navigate]);

    const startChatDrag = (e) => {
        isDraggingChat.current = true;
        dragStartXChat.current = e.clientX;
        dragStartWChat.current = chatWidthPx;
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
        const onMove = (me) => {
            if (!isDraggingChat.current) return;
            const delta = dragStartXChat.current - me.clientX;
            setChatWidthPx(Math.min(960, Math.max(340, dragStartWChat.current + delta)));
        };
        const onUp = () => {
            isDraggingChat.current = false;
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    const showOutsideSearchedPin = Boolean(
        searchedSite &&
        searchedSite.lat &&
        searchedSite.lng &&
        !filteredSiteItems.some(
            ({ site }) =>
                (searchedSite.id && site.id === searchedSite.id) ||
                (Math.abs(site.lat - searchedSite.lat) < 0.0008 && Math.abs(site.lng - searchedSite.lng) < 0.0008)
        )
    );

    const searchedSiteTelemetry = useMemo(() => {
        if (!showOutsideSearchedPin || !searchedSite) return null;
        const isSel = selectedSite && getCanonicalSiteId(selectedSite) === getCanonicalSiteId(searchedSite);
        return computeTimeTravelTelemetry(searchedSite, activeTimeSlot, regionalForecast, isSel ? selectedForecast : null);
    }, [showOutsideSearchedPin, searchedSite, selectedSite, activeTimeSlot, regionalForecast, selectedForecast]);

    const handleManualLocate = useCallback(async () => {
        const res = await requestLocation();
        if (res?.ok && res.location) {
            saveMapCenter(res.location);
            flyMapTo(res.location.lat, res.location.lng, 11);
            setSearchCenter(res.location);
            fetchSites(res.location, distance, { keepSelection: Boolean(selectedSite) });
            toast.success('Centered on your location', {
                description: 'Loading nearby paragliding launches.',
            });
            return;
        }
        // If fresh GPS failed (e.g. macOS kCLErrorLocationUnknown) but we already have a known GPS blue dot,
        // still fly smoothly back to that known user location!
        if (location?.lat != null && location?.lng != null) {
            saveMapCenter(location);
            flyMapTo(location.lat, location.lng, 11);
            setSearchCenter(location);
            fetchSites(location, distance, { keepSelection: Boolean(selectedSite) });
            toast('Centered on your last known location', {
                description: 'Fresh GPS fix unavailable right now.',
            });
            return;
        }
        toast.error('Location unavailable', {
            description: res?.error || 'Allow location permission in your browser settings to center on your GPS.',
        });
    }, [requestLocation, location, flyMapTo, fetchSites, distance, selectedSite]);

    const tileConfig = useMemo(() => {
        const stadiaKey = import.meta.env.VITE_STADIA_API_KEY;

        if (theme === 'light') {
            return {
                url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
                attribution: 'Tiles &copy; Esri &mdash; Esri, Garmin, USGS, NPS',
                maxZoom: 18,
            };
        }

        return {
            url: stadiaKey
                ? `https://tiles.stadiamaps.com/tiles/alidade_smooth_dark/{z}/{x}/{y}{r}.png?api_key=${encodeURIComponent(stadiaKey)}`
                : 'https://tiles.stadiamaps.com/tiles/alidade_smooth_dark/{z}/{x}/{y}{r}.png',
            attribution: '&copy; <a href="https://stadiamaps.com/" target="_blank">Stadia Maps</a> &copy; <a href="https://openmaptiles.org/" target="_blank">OpenMapTiles</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
            maxZoom: 19,
        };
    }, [theme]);

    const selectedCanonicalId = selectedSite ? getCanonicalSiteId(selectedSite) : null;

    return (
        <div
            data-tour="map-stage"
            className="relative w-full overflow-hidden flex flex-col"
            style={{ height: '100dvh', background: 'var(--bg-canvas)' }}
        >
            {!hideCommandDock && <TopCommandDock />}
            <DisclaimerModal />

            <div className="relative flex-1 w-full overflow-hidden">
                {/* Full-Bleed Leaflet Map Canvas (exact same dark & light tile layers!) */}
                <MapContainer
                    center={[initialAnchor.lat, initialAnchor.lng]}
                    zoom={10}
                    style={{ width: '100%', height: '100%' }}
                    zoomControl={false}
                >
                    <FlyTo
                        center={[flyToTarget.lat, flyToTarget.lng]}
                        zoom={flyToTarget.zoom}
                        ts={flyToTarget.ts}
                        offsetX={!isMobile && selectedSite ? 165 : 0}
                    />
                    <MapClickHandler onClick={() => { selectSiteOnMap(null); setChatOpen(false); }} />
                    <MapMoveHandler onMoveEnd={handleMapMoveEnd} />
                    <MapController mapRef={leafletMapRef} />

                    <TileLayer
                        key={theme}
                        url={tileConfig.url}
                        attribution={tileConfig.attribution}
                        maxZoom={tileConfig.maxZoom}
                    />

                    {userPosition && <UserMarker position={userPosition} />}

                    {(searchCenter || location) && (
                        <Circle
                            center={[
                                (searchCenter || location).lat,
                                (searchCenter || location).lng,
                            ]}
                            radius={distance * 1609.34}
                            pathOptions={{
                                color: 'rgba(56, 189, 248, 0.30)',
                                fillColor: 'rgba(56, 189, 248, 0.03)',
                                fillOpacity: 1,
                                weight: 1.5,
                                dashArray: '6 6',
                            }}
                        />
                    )}

                    {/* Directional Launch Compass Pins */}
                    {filteredSiteItems.map(({ site, slotTelemetry }, i) => {
                        if (!site.lat || !site.lng) return null;
                        const cid = getCanonicalSiteId(site);
                        const isSel = cid === selectedCanonicalId;
                        return (
                            <Marker
                                key={cid || `${site.name}-${i}`}
                                position={[site.lat, site.lng]}
                                zIndexOffset={isSel ? 900 : slotTelemetry.rating === 'GO' ? 200 : 0}
                                icon={createMarkerIcon(slotTelemetry.rating, site._aiRated, {
                                    windDeg: slotTelemetry.windDeg,
                                    windMph: slotTelemetry.windMph,
                                    selected: isSel,
                                    name: site.name,
                                })}
                                eventHandlers={{
                                    click: () => selectSiteOnMap(site, { fly: false, syncUrl: true }),
                                }}
                            />
                        );
                    })}

                    {/* Pin for URL-linked or searched site outside current radius */}
                    {showOutsideSearchedPin && searchedSiteTelemetry && (
                        <Marker
                            key={`searched-${getCanonicalSiteId(searchedSite)}`}
                            position={[searchedSite.lat, searchedSite.lng]}
                            zIndexOffset={950}
                            icon={createMarkerIcon(searchedSiteTelemetry.rating, searchedSite._aiRated, {
                                windDeg: searchedSiteTelemetry.windDeg,
                                windMph: searchedSiteTelemetry.windMph,
                                selected: getCanonicalSiteId(searchedSite) === selectedCanonicalId,
                                name: searchedSite.name,
                            })}
                            eventHandlers={{
                                click: () => selectSiteOnMap(searchedSite, { fly: false, syncUrl: true }),
                            }}
                        />
                    )}
                </MapContainer>

                {/* Mobile Radius Modal */}
                {isMobile && showFilters && (
                    <RadiusFilterControl
                        variant="modal"
                        distance={distance}
                        onDistanceChange={handleDistanceChange}
                        sitesCount={sites.length}
                        counts={counts}
                        onClose={() => setShowFilters(false)}
                    />
                )}

                {/* Centered Top Floating Action Pills (ONLY "Search this area" on pan or loading status) */}
                <AnimatePresence>
                    {showSearchHere && !loadingSites && (
                        <motion.div
                            key="search-here"
                            initial={{ opacity: 0, y: -8 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -8 }}
                            transition={{ duration: 0.18 }}
                            style={{
                                position: 'absolute',
                                top: 78,
                                left: '50%',
                                transform: 'translateX(-50%)',
                                zIndex: 1300,
                            }}
                        >
                            <button
                                type="button"
                                onClick={fetchSitesHere}
                                className="press sp-glass rounded-full px-4 py-2 flex items-center gap-2 text-xs font-semibold whitespace-nowrap"
                                style={{
                                    color: 'var(--accent)',
                                    borderColor: 'var(--accent-border)',
                                }}
                            >
                                <MapPin size={13} />
                                <span>Search this area</span>
                            </button>
                        </motion.div>
                    )}

                    {(loadingSites || loadingWeather || loadingTimeTravel) && (
                        <motion.div
                            key="map-loader-pill"
                            initial={{ opacity: 0, y: -6 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -6 }}
                            className="sp-glass rounded-full pl-1.5 pr-3.5 py-1 whitespace-nowrap"
                            style={{
                                position: 'absolute',
                                top: 78,
                                left: '50%',
                                transform: 'translateX(-50%)',
                                zIndex: 1300,
                                borderColor: 'var(--accent-border)',
                            }}
                        >
                            <SkyPilotLoader
                                size="xs"
                                compact
                                label={
                                    loadingSites && sites.length === 0
                                        ? 'Finding nearby launches…'
                                        : loadingTimeTravel
                                            ? `Loading ${activeTimeSlot?.label || 'forecast'} winds…`
                                            : loadingSites
                                                ? 'Refreshing nearby launches…'
                                                : 'Loading live winds…'
                                }
                            />
                        </motion.div>
                    )}
                </AnimatePresence>

                {/* =========================================================
                    BOTTOM-RIGHT COMPACT MAP CONTROLS (Locate + Radius — Apple Maps / Windy placement)
                    ========================================================= */}
                {!(isMobile && selectedSite) && (
                    <div
                        className="flex items-center gap-1.5"
                        style={{
                            position: 'absolute',
                            bottom: isMobile ? 90 : 28,
                            right: isMobile ? 12 : 16,
                            zIndex: 1260,
                        }}
                    >
                        <button
                            type="button"
                            onClick={handleManualLocate}
                            disabled={locLoading}
                            title="Center on my location"
                            aria-label="Center on my location"
                            className="press sp-glass w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                            style={{ color: location ? 'var(--accent)' : 'var(--text-primary)' }}
                        >
                            {locLoading
                                ? <Loader2 size={16} className="animate-spin" style={{ color: 'var(--accent)' }} />
                                : <LocateFixed size={16} />}
                        </button>

                        <div className="relative shrink-0" ref={filterRef}>
                            <button
                                type="button"
                                onClick={() => setShowFilters((v) => !v)}
                                title="Adjust search radius"
                                aria-label="Adjust search radius"
                                className="press sp-glass h-10 px-3 rounded-xl flex items-center gap-1.5 text-xs font-semibold font-mono-tab shrink-0"
                                style={{
                                    color: showFilters ? 'var(--accent)' : 'var(--text-primary)',
                                    borderColor: showFilters ? 'var(--accent-border)' : 'var(--border-hairline)',
                                }}
                            >
                                <SlidersHorizontal size={13} style={{ color: 'var(--accent)' }} />
                                <span>{distance}mi</span>
                            </button>

                            {!isMobile && showFilters && (
                                <RadiusFilterControl
                                    variant="popover"
                                    placement="top"
                                    distance={distance}
                                    onDistanceChange={handleDistanceChange}
                                    sitesCount={sites.length}
                                    counts={counts}
                                    onClose={() => setShowFilters(false)}
                                />
                            )}
                        </div>
                    </div>
                )}

                {/* =========================================================
                    QUICK-LOOK FLIGHT CARD (Desktop Floating Glass / Mobile Vaul Sheet)
                    ========================================================= */}
                <QuickLookFlightCard
                    site={selectedSite}
                    forecast={selectedForecast}
                    loadingForecast={loadingSelectedForecast}
                    timeSlot={activeTimeSlot}
                    slotTelemetry={selectedSiteTelemetry}
                    isMobile={isMobile}
                    isFavorite={isFavorite(selectedSite)}
                    onToggleFavorite={toggleFavorite}
                    onClose={() => selectSiteOnMap(null)}
                    onOpenCockpit={handleOpenCockpit}
                    onAskAi={handleAskAi}
                />

                {/* =========================================================
                    BOTTOM FLOATING TIME-TRAVEL SCRUBBER + FILTER PILL
                    (Hidden on mobile while Vaul Quick-Look sheet is open!)
                    ========================================================= */}
                {!(isMobile && selectedSite) && (
                    <div
                        className="pointer-events-none flex justify-center"
                        style={{
                            position: 'absolute',
                            bottom: isMobile ? 16 : 20,
                            left: 12,
                            right: 12,
                            zIndex: 1250,
                        }}
                    >
                        <div
                            data-tour="time-scrubber"
                            className="pointer-events-auto sp-glass rounded-2xl p-1.5 flex flex-wrap sm:flex-nowrap items-center justify-center gap-1.5 max-w-full overflow-x-auto"
                        >
                            {/* Filter Pill: All / GO / ★ Saved */}
                            <div
                                role="tablist"
                                aria-label="Filter launches"
                                className="inline-flex items-center p-0.5 rounded-xl shrink-0"
                                style={{
                                    background: 'var(--bg-subtle)',
                                    border: '1px solid var(--border-hairline)',
                                }}
                            >
                                {[
                                    { id: 'all', label: `All ${sites.length || ''}`.trim(), color: 'var(--text-primary)' },
                                    { id: 'GO', label: `GO ${counts.GO}`, color: 'var(--go)' },
                                    { id: 'fav', label: 'Saved', icon: Star, color: 'var(--marg)' },
                                ].map((item) => {
                                    const active = filter === item.id;
                                    const Icon = item.icon;
                                    return (
                                        <button
                                            key={item.id}
                                            type="button"
                                            role="tab"
                                            aria-selected={active}
                                            onClick={() => setFilter(item.id)}
                                            className="press relative z-10 px-2.5 py-1.5 rounded-[9px] text-xs font-medium whitespace-nowrap inline-flex items-center gap-1"
                                            style={{
                                                color: active ? item.color : 'var(--text-secondary)',
                                                fontWeight: active ? 600 : 500,
                                            }}
                                        >
                                            {active && (
                                                <motion.span
                                                    layoutId="map-filter-pill"
                                                    transition={{ type: 'spring', stiffness: 440, damping: 32 }}
                                                    className="absolute inset-0 rounded-[9px] -z-10"
                                                    style={{
                                                        background: 'var(--bg-surface)',
                                                        border: '1px solid var(--border-hairline)',
                                                        boxShadow: '0 2px 6px rgba(0,0,0,0.14)',
                                                    }}
                                                />
                                            )}
                                            {Icon && <Icon size={11} fill={active ? 'currentColor' : 'none'} />}
                                            <span className="font-mono-tab">{item.label}</span>
                                        </button>
                                    );
                                })}
                            </div>

                            {/* Divider */}
                            <div
                                className="hidden sm:block w-px h-6 shrink-0"
                                style={{ background: 'var(--border-hairline)' }}
                            />

                            {/* Forecast Day Scrubber */}
                            <div
                                role="tablist"
                                aria-label="Forecast window"
                                className="inline-flex items-center gap-0.5 overflow-x-auto max-w-full"
                            >
                                <span
                                    className="hidden md:inline-flex items-center gap-1 px-2 text-[11px] font-medium whitespace-nowrap"
                                    style={{ color: 'var(--text-muted)' }}
                                >
                                    <Clock size={12} />
                                    Forecast
                                </span>
                                {timeSlots.map((slot) => {
                                    const active = slot.id === activeSlotId;
                                    return (
                                        <button
                                            key={slot.id}
                                            type="button"
                                            role="tab"
                                            aria-selected={active}
                                            onClick={() => setActiveSlotId(slot.id)}
                                            className="press relative z-10 px-2.5 sm:px-3 py-1.5 rounded-xl text-xs whitespace-nowrap"
                                            style={{
                                                color: active ? 'var(--bg-canvas)' : 'var(--text-secondary)',
                                                fontWeight: active ? 600 : 500,
                                            }}
                                        >
                                            {active && (
                                                <motion.span
                                                    layoutId="map-time-pill"
                                                    transition={{ type: 'spring', stiffness: 440, damping: 32 }}
                                                    className="absolute inset-0 rounded-xl -z-10"
                                                    style={{ background: 'var(--text-primary)' }}
                                                />
                                            )}
                                            <span>{slot.label}</span>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    </div>
                )}

                {/* Preserved ChatDrawer (mounted only when open so off-screen DOM can never scroll the map container) */}
                {chatOpen && (
                    <ChatDrawer
                        open={chatOpen}
                        onClose={() => setChatOpen(false)}
                        location={location}
                        contextSite={chatContextSite}
                        isMobile={isMobile}
                        chatWidthPx={chatWidthPx}
                        setChatWidthPx={setChatWidthPx}
                        onDragStart={startChatDrag}
                    />
                )}
            </div>
        </div>
    );
}
