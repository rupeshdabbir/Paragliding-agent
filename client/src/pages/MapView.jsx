import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { MapContainer, TileLayer, Marker, Popup, Circle } from 'react-leaflet';
import {
    LocateFixed, SlidersHorizontal, X, AlertCircle,
    Minimize2, Maximize2, Columns, Sparkles, GripVertical, MapPin
} from 'lucide-react';
import SiteSearch from '../components/SiteSearch.jsx';
import SiteForecast from '../components/SiteForecast.jsx';
import QuickStatsBar from '../components/QuickStatsBar.jsx';
import DisclaimerModal from '../components/DisclaimerModal.jsx';
import ChatDrawer from '../components/map/ChatDrawer.jsx';
import MobileForecastSheet from '../components/map/MobileForecastSheet.jsx';
import RadiusFilterControl from '../components/map/RadiusFilterControl.jsx';
import SitePopupContent from '../components/map/SitePopupContent.jsx';
import {
    useIsMobile,
    createMarkerIcon,
    UserMarker,
    FlyTo,
    MapClickHandler,
    MapMoveHandler,
    MapController,
} from '../components/map/MapHelpers.jsx';
import { useGeolocation } from '../hooks/useGeolocation.js';
import { useTheme } from '../context/ThemeContext.jsx';
import { useAppConfig } from '../context/AppConfigContext.jsx';
import { trackEvent } from '../utils/analytics.js';

const MIN_MAP_WIDTH = 380;

export default function MapView() {
    const { theme } = useTheme();
    const { toggleFavorite, isFavorite } = useAppConfig();
    const [searchParams, setSearchParams] = useSearchParams();
    const { location, loading: locLoading, requestLocation } = useGeolocation();
    const isMobile = useIsMobile();

    const [sites, setSites] = useState([]);
    const [loadingSites, setLoadingSites] = useState(false);
    const [loadingWeather, setLoadingWeather] = useState(false);
    const [selectedSite, setSelectedSite] = useState(null);
    const [distance, setDistance] = useState(35);
    const [mapCenter, setMapCenter] = useState([37.7749, -122.4194]);
    const [mapZoom, setMapZoom] = useState(10);
    const [filter, setFilter] = useState('all');
    const [chatOpen, setChatOpen] = useState(false);
    const [showFilters, setShowFilters] = useState(false);
    const [portalTarget, setPortalTarget] = useState(null);
    const [forecastWidthPx, setForecastWidthPx] = useState(440);
    const [chatWidthPx, setChatWidthPx] = useState(440);
    const [chatContextSite, setChatContextSite] = useState(null);
    const [siteAiVerdict, setSiteAiVerdict] = useState(null);
    const [siteLiveForecast, setSiteLiveForecast] = useState(null);
    const [searchedSite, setSearchedSite] = useState(null);
    const [searchCenter, setSearchCenter] = useState(null);
    const [showSearchHere, setShowSearchHere] = useState(false);
    const [viewportCenter, setViewportCenter] = useState(null);

    const filterRef = useRef(null);
    const lastFetchCenter = useRef(null);
    const sitesAbortRef = useRef(null);
    const leafletMapRef = useRef(null);
    const isDraggingForecast = useRef(false);
    const dragStartXForecast = useRef(0);
    const dragStartWForecast = useRef(440);
    const isDraggingChat = useRef(false);
    const dragStartXChat = useRef(0);
    const dragStartWChat = useRef(440);

    const handleVerdictReady = useCallback((aiVerdict, aiVerdicts) => {
        setSiteAiVerdict(aiVerdict);
        if (!aiVerdict || aiVerdict._fallback) return;
        const firstDate = aiVerdict.date || Object.keys(aiVerdicts || {}).sort()[0];
        const todayRating = aiVerdict?.rating || (firstDate ? aiVerdicts?.[firstDate]?.rating : null);
        if (!todayRating) return;
        setSites((prev) => prev.map((s) =>
            (s.lat === selectedSite?.lat && s.lng === selectedSite?.lng)
                ? { ...s, rating: todayRating, _aiRated: true }
                : s
        ));
        setSearchedSite((prev) =>
            (prev && prev.lat === selectedSite?.lat && prev.lng === selectedSite?.lng)
                ? { ...prev, rating: todayRating, _aiRated: true }
                : prev
        );
    }, [selectedSite]);

    const handleForecastReady = useCallback((payload) => {
        setSiteLiveForecast(payload);
        if (!payload?.todayRating) return;
        const targetLat = payload.site?.lat ?? selectedSite?.lat;
        const targetLng = payload.site?.lng ?? selectedSite?.lng;
        if (targetLat == null || targetLng == null) return;
        // Sync deterministic todayRating onto searchedSite pin so it never flashes a wrong color
        setSearchedSite((prev) =>
            (prev && Math.abs(prev.lat - targetLat) < 0.001 && Math.abs(prev.lng - targetLng) < 0.001 && !prev._aiRated)
                ? {
                    ...prev,
                    rating: payload.todayRating,
                    currentWindMph: Math.round(payload.current?.windSpeed10m ?? prev.currentWindMph ?? 0),
                    currentGustMph: Math.round(payload.current?.windGusts ?? prev.currentGustMph ?? 0),
                }
                : prev
        );
    }, [selectedSite]);

    const panToSiteInView = useCallback((site, leftPanelW = 0, rightPanelW = 0) => {
        const map = leafletMapRef.current;
        if (!map || !site?.lat || !site?.lng) return;
        const container = map.getContainer();
        const visibleCenterX = leftPanelW + (container.offsetWidth - leftPanelW - rightPanelW) / 2;
        const visibleCenterY = container.offsetHeight * 0.42;
        const sitePoint = map.latLngToContainerPoint([site.lat, site.lng]);
        const panX = sitePoint.x - visibleCenterX;
        const panY = sitePoint.y - visibleCenterY;
        if (Math.abs(panX) > 40 || Math.abs(panY) > 40) {
            map.panBy([panX, panY], { animate: true, duration: 0.55 });
        }
    }, []);

    const openChatPanel = useCallback((contextSite = null) => {
        if (contextSite) setChatContextSite(contextSite);
        const forecastIsOpen = !!selectedSite;
        const totalPanelW = (forecastIsOpen ? forecastWidthPx : 0) + chatWidthPx;
        const shouldCollapse = forecastIsOpen && (totalPanelW > window.innerWidth - MIN_MAP_WIDTH);
        if (shouldCollapse) setSelectedSite(null);
        setChatOpen(true);
        const site = contextSite || (forecastIsOpen && selectedSite) || null;
        if (site && !isMobile) {
            setTimeout(() => {
                panToSiteInView(site, shouldCollapse ? 0 : (forecastIsOpen ? forecastWidthPx : 0), chatWidthPx);
            }, 180);
        }
    }, [selectedSite, forecastWidthPx, chatWidthPx, isMobile, panToSiteInView]);

    useEffect(() => {
        if (!selectedSite || isMobile) return;
        const t = setTimeout(() => panToSiteInView(selectedSite, forecastWidthPx, chatOpen ? chatWidthPx : 0), 160);
        return () => clearTimeout(t);
    }, [selectedSite]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        if (!chatOpen || isMobile) return;
        const site = chatContextSite || selectedSite;
        if (!site) return;
        const t = setTimeout(() => panToSiteInView(site, selectedSite ? forecastWidthPx : 0, chatWidthPx), 180);
        return () => clearTimeout(t);
    }, [chatOpen]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        const handler = () => setShowFilters(true);
        window.addEventListener('open-filters', handler);
        return () => window.removeEventListener('open-filters', handler);
    }, []);

    useEffect(() => {
        requestLocation();
        setPortalTarget(document.getElementById('navbar-portal-target'));

        // Fast 0ms Vercel Edge Geo hint (no stale localStorage!) so production opens
        // immediately on the user's current city while browser GPS refines in parallel.
        const geoController = new AbortController();
        fetch('/api/location', { signal: geoController.signal })
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
                if (geoController.signal.aborted || !data?.detected) return;
                // Only use edge-geo if browser GPS hasn't already resolved & fetched
                if (!lastFetchCenter.current) {
                    setMapCenter([data.lat, data.lng]);
                    setMapZoom(10);
                    fetchSites({ lat: data.lat, lng: data.lng }, distance);
                }
            })
            .catch(() => { /* ignore locally or if aborted */ });

        return () => geoController.abort();
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        const handleClickOutside = (event) => {
            if (filterRef.current && !filterRef.current.contains(event.target)) setShowFilters(false);
        };
        if (showFilters) document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [showFilters]);

    const handleSiteSearchSelect = useCallback((site) => {
        if (site?.lat && site?.lng) {
            // Merge live rating/weather if this site is already loaded on the map
            const existing = sites.find(
                (s) => (site.id && s.id === site.id) || (Math.abs(s.lat - site.lat) < 0.0008 && Math.abs(s.lng - site.lng) < 0.0008)
            );
            const resolved = existing ? { ...site, ...existing } : site;
            setMapCenter([resolved.lat, resolved.lng]);
            setMapZoom(12);
            setSiteAiVerdict(null);
            setSiteLiveForecast(null);
            setSelectedSite(resolved);
            setSearchedSite(resolved);
            setChatOpen(false);
        }
    }, [sites]);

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

    const fetchSites = useCallback(async (loc, dist) => {
        if (!loc) return;
        if (sitesAbortRef.current) sitesAbortRef.current.abort();
        const controller = new AbortController();
        sitesAbortRef.current = controller;

        setLoadingSites(true);
        setLoadingWeather(false);
        setSelectedSite(null);
        setSearchedSite(null);
        setSearchCenter({ lat: loc.lat, lng: loc.lng });
        setShowSearchHere(false);

        const distKm = (dist * 1.60934).toFixed(1);
        const baseUrl = `/api/sites?lat=${loc.lat}&lng=${loc.lng}&distance=${distKm}&limit=60`;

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
                });

            const pinsData = await pinsPromise;
            if (controller.signal.aborted) return;
            if (pinsData?.sites?.length > 0) {
                setSites(pinsData.sites);
                lastFetchCenter.current = { lat: loc.lat, lng: loc.lng };
                setLoadingSites(false);
                // If Stage 1 already returned rated sites (e.g. mocked tests), don't show weather pending pill
                if (pinsData.weatherPending) {
                    setLoadingWeather(true);
                }
            }

            const weatherData = await weatherPromise;
            if (controller.signal.aborted) return;
            setSites(weatherData.sites || []);
            lastFetchCenter.current = { lat: loc.lat, lng: loc.lng };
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
        return () => sitesAbortRef.current?.abort();
    }, []);

    useEffect(() => {
        if (location) {
            const fc = lastFetchCenter.current;
            // If Edge Geo already fetched within ~5km of real GPS, keep pins seamless without flicker!
            const alreadyNear = fc && Math.hypot(location.lat - fc.lat, location.lng - fc.lng) < 0.05;
            setMapCenter([location.lat, location.lng]);
            setMapZoom(11);
            if (!alreadyNear) {
                fetchSites(location, distance);
            }
        }
    }, [location]); // eslint-disable-line react-hooks/exhaustive-deps

    const fetchSitesHere = useCallback(() => {
        if (viewportCenter) fetchSites(viewportCenter, distance);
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
        if (anchor) fetchSites(anchor, v);
    };

    const filteredSites = filter === 'all' ? sites : sites.filter((s) => s.rating === filter);
    const counts = {
        GO: sites.filter((s) => s.rating === 'GO').length,
        MARGINAL: sites.filter((s) => s.rating === 'MARGINAL').length,
        NO_GO: sites.filter((s) => s.rating === 'NO_GO').length,
    };
    const userPosition = useMemo(
        () => (location ? [location.lat, location.lng] : null),
        [location?.lat, location?.lng]
    );
    const bestSite = sites.find((s) => s.rating === 'GO') || sites.find((s) => s.rating === 'MARGINAL');

    const startPanelDrag = (e, isDraggingRef, startXRef, startWRef, currentW, setW, inverted = false) => {
        isDraggingRef.current = true;
        startXRef.current = e.clientX;
        startWRef.current = currentW;
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
        const onMove = (me) => {
            if (!isDraggingRef.current) return;
            const delta = inverted ? startXRef.current - me.clientX : me.clientX - startXRef.current;
            setW(Math.min(1100, Math.max(340, startWRef.current + delta)));
        };
        const onUp = () => {
            isDraggingRef.current = false;
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    const openSiteForecast = (site) => {
        setSelectedSite(site);
        setSiteAiVerdict(null);
        setSiteLiveForecast(null);
        setChatOpen(false);
    };

    return (
        <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', background: 'var(--color-surface-1)', paddingTop: 'var(--navbar-height)' }}>
            <DisclaimerModal />
            <div style={{ flex: 1, display: 'flex', position: 'relative', overflow: 'hidden' }}>

                {/* Map Canvas */}
                <div style={{ flex: 1, position: 'relative', transition: 'all 0.3s ease' }}>
                    <MapContainer center={mapCenter} zoom={mapZoom} style={{ width: '100%', height: '100%' }} zoomControl={!isMobile}>
                        <FlyTo center={mapCenter} zoom={mapZoom} offsetX={!isMobile && selectedSite ? Math.round(forecastWidthPx / 2) : 0} />
                        <MapClickHandler onClick={() => { setSelectedSite(null); setChatOpen(false); }} />
                        <MapMoveHandler onMoveEnd={handleMapMoveEnd} />
                        <MapController mapRef={leafletMapRef} />
                        <TileLayer
                            key={theme}
                            url={theme === 'light'
                                ? 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png'
                                : 'https://tiles.stadiamaps.com/tiles/alidade_smooth_dark/{z}/{x}/{y}{r}.png'}
                            attribution={theme === 'light'
                                ? '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
                                : '&copy; <a href="https://stadiamaps.com/" target="_blank">Stadia Maps</a> &copy; <a href="https://openmaptiles.org/" target="_blank">OpenMapTiles</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}
                            maxZoom={19}
                        />
                        {userPosition && <UserMarker position={userPosition} />}
                        {(searchCenter || location) && (
                            <Circle
                                center={[
                                    (searchCenter || location).lat,
                                    (searchCenter || location).lng,
                                ]}
                                radius={distance * 1609.34}
                                pathOptions={{ color: 'rgba(0,200,255,0.28)', fillColor: 'rgba(0,200,255,0.03)', fillOpacity: 1, weight: 1.5, dashArray: '6 6' }}
                            />
                        )}
                        {filteredSites.map((site, i) => site.lat && site.lng && (
                            <Marker
                                key={site.id || `${site.name}-${i}`}
                                position={[site.lat, site.lng]}
                                icon={createMarkerIcon(site.rating, site._aiRated)}
                                eventHandlers={{ click: () => openSiteForecast(site) }}
                            >
                                <Popup>
                                    <SitePopupContent
                                        site={site}
                                        isFavorite={isFavorite(site)}
                                        onToggleFavorite={toggleFavorite}
                                        onOpenForecast={openSiteForecast}
                                        onAskAi={openChatPanel}
                                    />
                                </Popup>
                            </Marker>
                        ))}
                        {searchedSite && searchedSite.lat && searchedSite.lng &&
                            !filteredSites.some((s) => (searchedSite.id && s.id === searchedSite.id) || (Math.abs(s.lat - searchedSite.lat) < 0.0008 && Math.abs(s.lng - searchedSite.lng) < 0.0008)) && (
                                <Marker
                                    key="searched-site"
                                    position={[searchedSite.lat, searchedSite.lng]}
                                    icon={createMarkerIcon(searchedSite.rating || 'LOADING', searchedSite._aiRated)}
                                    eventHandlers={{ click: () => openSiteForecast(searchedSite) }}
                                >
                                    <Popup>
                                        <SitePopupContent
                                            site={searchedSite}
                                            isFavorite={isFavorite(searchedSite)}
                                            onToggleFavorite={toggleFavorite}
                                            onOpenForecast={openSiteForecast}
                                            onAskAi={openChatPanel}
                                            outsideRadius
                                        />
                                    </Popup>
                                </Marker>
                            )}
                    </MapContainer>

                    {/* Map Overlays */}
                    {showSearchHere && !loadingSites && (
                        <div style={{ position: 'absolute', top: 14, left: '50%', transform: 'translateX(-50%)', zIndex: 1400, animation: 'fade-up 0.22s ease' }}>
                            <button onClick={fetchSitesHere} style={{
                                display: 'flex', alignItems: 'center', gap: 8, padding: '9px 18px',
                                background: 'var(--color-surface-overlay)', backdropFilter: 'blur(20px)',
                                border: '1px solid var(--color-border-glow)', borderRadius: 100, cursor: 'pointer',
                                color: 'var(--color-sky)', fontSize: '0.82rem', fontWeight: 700,
                                boxShadow: '0 4px 20px rgba(0,200,255,0.18)', whiteSpace: 'nowrap',
                            }}>
                                <MapPin size={13} /> Search this area
                            </button>
                        </div>
                    )}

                    {location && !loadingSites && !showSearchHere && (
                        <button onClick={() => setShowFilters(true)} style={{
                            position: 'absolute', top: 14, right: 14, zIndex: 1300,
                            display: 'flex', alignItems: 'center', gap: 6, padding: '5px 10px', borderRadius: 100,
                            background: 'var(--color-surface-overlay)', backdropFilter: 'blur(16px)',
                            border: '1px solid rgba(0,200,255,0.2)', fontSize: '0.72rem', fontWeight: 600,
                            color: 'var(--color-text-secondary)', cursor: 'pointer',
                        }}>
                            <span style={{ color: 'var(--color-sky)' }}>{distance} mi</span>
                            {sites.length > 0 && (<><span style={{ color: 'var(--color-border-base)' }}>·</span><span>{sites.length} sites</span></>)}
                        </button>
                    )}

                    {sites.length > 0 && !loadingSites && !loadingWeather && !showSearchHere && <QuickStatsBar sites={sites} bestSite={bestSite} />}

                    {(loadingSites || loadingWeather) && (
                        <div style={{
                            position: 'absolute', top: 14, left: '50%', transform: 'translateX(-50%)',
                            background: 'var(--color-surface-overlay)', backdropFilter: 'blur(16px)',
                            border: '1px solid var(--color-border-base)', borderRadius: 100,
                            padding: '8px 20px', display: 'flex', alignItems: 'center', gap: 10,
                            color: 'var(--color-text-primary)', fontSize: '0.82rem', zIndex: 1300,
                            boxShadow: 'var(--color-elevation-md)',
                        }}>
                            <div style={{ width: 13, height: 13, border: '2px solid var(--color-sky)', borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
                            {loadingSites ? 'Loading nearby launches...' : 'Updating live wind colors...'}
                        </div>
                    )}

                    {!location && !locLoading && (
                        <div style={{
                            position: 'absolute', top: 14, left: '50%', transform: 'translateX(-50%)',
                            background: 'var(--color-surface-overlay)', backdropFilter: 'blur(16px)',
                            border: '1px solid rgba(255,179,71,0.3)', borderRadius: 16,
                            padding: '12px 20px', display: 'flex', alignItems: 'center', gap: 10,
                            color: 'var(--color-text-primary)', fontSize: '0.85rem', zIndex: 1300, whiteSpace: 'nowrap',
                            boxShadow: 'var(--color-elevation-md)',
                        }}>
                            <AlertCircle size={16} color="var(--color-amber)" />
                            Enable location to see sites near you
                            <button onClick={requestLocation} className="btn btn-primary" style={{ padding: '6px 14px', fontSize: '0.78rem' }}>Allow</button>
                        </div>
                    )}

                    {sites.length > 0 && (
                        <div style={{
                            position: 'absolute', bottom: isMobile ? 80 : 20, left: '50%', transform: 'translateX(-50%)',
                            display: 'flex', gap: 7, zIndex: 1200, overflowX: 'auto',
                            maxWidth: isMobile ? 'calc(100vw - 100px)' : 'auto',
                        }}>
                            {[
                                { key: 'all', label: `All ${sites.length}`, color: 'var(--color-text-primary)' },
                                { key: 'GO', label: `✓ GO ${counts.GO}`, color: 'var(--color-go)' },
                                { key: 'MARGINAL', label: `⚠ ${counts.MARGINAL}`, color: 'var(--color-marginal)' },
                                { key: 'NO_GO', label: `✗ ${counts.NO_GO}`, color: 'var(--color-no-go)' },
                            ].map(({ key, label, color }) => (
                                <button key={key} onClick={() => setFilter(key)} style={{
                                    background: filter === key ? 'var(--color-surface-overlay)' : 'var(--color-glass-subtle-bg)',
                                    backdropFilter: 'blur(14px)',
                                    border: `1px solid ${filter === key ? color : 'var(--color-border-base)'}`,
                                    borderRadius: 100, padding: '7px 14px',
                                    color: filter === key ? color : 'var(--color-text-muted)',
                                    fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0,
                                }}>
                                    {label}
                                </button>
                            ))}
                        </div>
                    )}

                    {/* Navbar Search Portal */}
                    {portalTarget && createPortal(
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center', width: '100%', maxWidth: 760, justifyContent: 'center', pointerEvents: 'auto' }}>
                            <div style={{ flex: 1, maxWidth: isMobile ? 200 : 520 }}>
                                <SiteSearch onSiteSelect={handleSiteSearchSelect} center={mapCenter} />
                            </div>
                            {!isMobile && (
                                <button
                                    onClick={() => { requestLocation(); if (location) { setMapCenter([location.lat, location.lng]); setMapZoom(11); fetchSites(location, distance); } }}
                                    title="Detect my location"
                                    style={{
                                        width: 38, height: 38, display: 'flex', alignItems: 'center', justifyContent: 'center',
                                        background: location ? 'var(--color-sky-dim)' : 'transparent',
                                        border: `1px solid ${location ? 'rgba(0,200,255,0.3)' : 'var(--color-border-base)'}`,
                                        borderRadius: 10, color: location ? 'var(--color-sky)' : 'var(--color-text-secondary)', cursor: 'pointer',
                                    }}
                                >
                                    {locLoading
                                        ? <div style={{ width: 14, height: 14, border: '2px solid var(--color-sky)', borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
                                        : <LocateFixed size={15} />}
                                </button>
                            )}
                            {!isMobile && (
                                <div style={{ position: 'relative' }} ref={filterRef}>
                                    <button
                                        onClick={() => setShowFilters((v) => !v)}
                                        title="Search radius"
                                        style={{
                                            width: 38, height: 38, display: 'flex', alignItems: 'center', justifyContent: 'center',
                                            background: showFilters ? 'var(--color-sky-dim)' : 'transparent',
                                            border: `1px solid ${showFilters ? 'rgba(0,200,255,0.3)' : 'var(--color-border-base)'}`,
                                            borderRadius: 10, color: showFilters ? 'var(--color-sky)' : 'var(--color-text-secondary)', cursor: 'pointer',
                                        }}
                                    >
                                        <SlidersHorizontal size={15} />
                                    </button>
                                    {showFilters && (
                                        <RadiusFilterControl
                                            variant="popover"
                                            distance={distance}
                                            onDistanceChange={handleDistanceChange}
                                            sitesCount={sites.length}
                                            counts={counts}
                                            onClose={() => setShowFilters(false)}
                                        />
                                    )}
                                </div>
                            )}
                        </div>,
                        portalTarget
                    )}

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

                    {/* Desktop Forecast Panel */}
                    {!isMobile && selectedSite && (
                        <div style={{
                            position: 'absolute', left: 12, top: 12, bottom: 12, width: forecastWidthPx,
                            background: 'var(--color-sheet-bg)', backdropFilter: 'blur(24px)',
                            borderRadius: 18, border: '1px solid var(--color-border-base)',
                            overflowY: 'auto', padding: '14px 16px', zIndex: 2000,
                            animation: 'slide-in-right 0.3s ease', display: 'flex', flexDirection: 'column',
                            boxShadow: 'var(--color-elevation-lg)',
                            transition: isDraggingForecast.current ? 'none' : 'width 0.25s ease',
                        }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4, flexShrink: 0 }}>
                                <span style={{ fontSize: '0.72rem', color: 'var(--color-sky)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em' }}>
                                    Flyability Forecast
                                </span>
                                <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                                    <button
                                        onClick={() => openChatPanel({ ...selectedSite, aiVerdict: siteAiVerdict, liveForecast: siteLiveForecast })}
                                        style={{
                                            display: 'flex', alignItems: 'center', gap: 5, padding: '5px 10px', borderRadius: 8,
                                            border: 'none', cursor: 'pointer', background: 'var(--color-sky-gradient)',
                                            color: '#fff', fontSize: '0.72rem', fontWeight: 700, boxShadow: '0 2px 8px rgba(0,200,255,0.3)',
                                        }}
                                    >
                                        <Sparkles size={11} fill="currentColor" /> Ask SkyPilot
                                    </button>
                                    {[[440, <Minimize2 size={12} />, 'Compact'], [680, <Columns size={12} />, 'Wide'], [940, <Maximize2 size={12} />, 'Expand']].map(([w, icon, label]) => (
                                        <button key={w} onClick={() => setForecastWidthPx(w)} title={label} style={{
                                            background: forecastWidthPx === w ? 'var(--color-sky-dim)' : 'var(--color-surface-3)',
                                            border: `1px solid ${forecastWidthPx === w ? 'rgba(0,200,255,0.35)' : 'var(--color-border-subtle)'}`,
                                            borderRadius: 7, width: 26, height: 26, cursor: 'pointer',
                                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                                            color: forecastWidthPx === w ? 'var(--color-sky)' : 'var(--color-text-dim)',
                                        }}>{icon}</button>
                                    ))}
                                    <button onClick={() => setSelectedSite(null)} style={{
                                        background: 'var(--color-surface-3)', border: 'none', borderRadius: 7, width: 26, height: 26,
                                        cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
                                        color: 'var(--color-text-secondary)', marginLeft: 2,
                                    }}>
                                        <X size={13} />
                                    </button>
                                </div>
                            </div>
                            <SiteForecast
                                site={selectedSite}
                                onClose={() => setSelectedSite(null)}
                                onVerdictReady={handleVerdictReady}
                                onForecastReady={handleForecastReady}
                                isFavorite={isFavorite(selectedSite)}
                                onToggleFavorite={toggleFavorite}
                            />
                            <div
                                onMouseDown={(e) => startPanelDrag(e, isDraggingForecast, dragStartXForecast, dragStartWForecast, forecastWidthPx, setForecastWidthPx, false)}
                                style={{
                                    position: 'absolute', right: -12, top: '50%', transform: 'translateY(-50%)',
                                    width: 24, height: 80, cursor: 'col-resize', zIndex: 10,
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                }}
                            >
                                <div style={{
                                    width: 14, height: 56, borderRadius: 8, background: 'rgba(0,136,204,0.35)',
                                    border: '1px solid var(--color-border-strong)', display: 'flex', alignItems: 'center', justifyContent: 'center',
                                }}>
                                    <GripVertical size={11} color="#fff" />
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Mobile Forecast Bottom Sheet */}
                    {isMobile && selectedSite && (
                        <MobileForecastSheet
                            site={selectedSite}
                            onClose={() => setSelectedSite(null)}
                            siteAiVerdict={siteAiVerdict}
                            siteLiveForecast={siteLiveForecast}
                            onVerdictReady={handleVerdictReady}
                            onForecastReady={handleForecastReady}
                            isFavorite={isFavorite(selectedSite)}
                            onToggleFavorite={toggleFavorite}
                            openChatPanel={openChatPanel}
                        />
                    )}
                </div>

                {/* Chat Drawer */}
                <ChatDrawer
                    open={chatOpen}
                    onClose={() => setChatOpen(false)}
                    location={location}
                    contextSite={chatContextSite}
                    isMobile={isMobile}
                    chatWidthPx={chatWidthPx}
                    setChatWidthPx={setChatWidthPx}
                    onDragStart={(e) => startPanelDrag(e, isDraggingChat, dragStartXChat, dragStartWChat, chatWidthPx, setChatWidthPx, true)}
                />

                {/* Chat Trigger FAB / Desktop Vertical Tab */}
                {!chatOpen && (
                    isMobile ? (
                        <div style={{ position: 'absolute', bottom: 130, right: 20, zIndex: 1000, display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center' }}>
                            <button
                                onClick={() => { requestLocation(); if (location) { setMapCenter([location.lat, location.lng]); setMapZoom(11); fetchSites(location, distance); } }}
                                title="Detect my location"
                                style={{
                                    width: 44, height: 44, borderRadius: '50%',
                                    background: location ? 'var(--color-sky)' : 'var(--color-surface-overlay)',
                                    color: location ? '#fff' : 'var(--color-text-secondary)',
                                    border: `1px solid ${location ? 'transparent' : 'var(--color-border-base)'}`,
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    boxShadow: 'var(--color-elevation-md)', cursor: 'pointer',
                                }}
                            >
                                {locLoading ? <div style={{ width: 14, height: 14, border: '2px solid currentColor', borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} /> : <LocateFixed size={18} />}
                            </button>
                            <button
                                className="fab"
                                onClick={() => openChatPanel(selectedSite ? { ...selectedSite, aiVerdict: siteAiVerdict, liveForecast: siteLiveForecast } : null)}
                                title="Ask SkyPilot"
                                style={{ position: 'relative', right: 'unset', bottom: 'unset' }}
                            >
                                <Sparkles size={22} fill="currentColor" />
                            </button>
                        </div>
                    ) : (
                        <button
                            onClick={() => openChatPanel(selectedSite ? { ...selectedSite, aiVerdict: siteAiVerdict, liveForecast: siteLiveForecast } : null)}
                            style={{
                                position: 'absolute', right: 0, top: '50%', transform: 'translateY(-50%)', zIndex: 3000,
                                background: 'var(--color-sky-gradient)', border: 'none', borderRadius: '12px 0 0 12px',
                                padding: '14px 10px', cursor: 'pointer', boxShadow: '-4px 0 24px rgba(0,200,255,0.35)',
                                display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
                                color: '#fff', writingMode: 'vertical-rl',
                            }}
                        >
                            <Sparkles size={16} fill="currentColor" />
                            <span style={{ fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase' }}>
                                Ask SkyPilot
                            </span>
                        </button>
                    )
                )}
            </div>
        </div>
    );
}
