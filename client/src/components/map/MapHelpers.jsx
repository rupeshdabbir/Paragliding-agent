import { useState, useEffect } from 'react';
import { Marker, useMap } from 'react-leaflet';
import L from 'leaflet';

export function useIsMobile() {
    const [isMobile, setIsMobile] = useState(() =>
        typeof window !== 'undefined' ? window.innerWidth < 768 : false
    );
    useEffect(() => {
        const handler = () => setIsMobile(window.innerWidth < 768);
        window.addEventListener('resize', handler);
        return () => window.removeEventListener('resize', handler);
    }, []);
    return isMobile;
}

export function getCanonicalSiteId(site) {
    if (!site) return '';
    if (site.id != null && String(site.id).trim()) return String(site.id).trim();
    return String(site.name || 'launch')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '');
}

function formatIsoHourCompact(iso) {
    if (!iso || typeof iso !== 'string') return null;
    const hr = parseInt(iso.slice(11, 13), 10);
    if (!Number.isFinite(hr)) return null;
    if (hr === 0) return '12a';
    if (hr === 12) return '12p';
    return hr < 12 ? `${hr}a` : `${hr - 12}p`;
}

/**
 * Normalize a day object from `GET /api/forecast` across both canonical server fields
 * (`dayRating`, `avgWindMph`, `maxGustMph`, `bestWindowStart`/`bestWindowEnd`,
 * `flyableDaylightHours`) and legacy/mocked aliases (`rating`, `avgWind`, `maxGust`, `bestWindow`).
 */
export function normalizeForecastDay(day) {
    if (!day) return null;
    const rating = day.dayRating || day.rating || 'NO_GO';
    const avgWindMph = day.avgWindMph ?? day.avgWind ?? null;
    const maxGustMph = day.maxGustMph ?? day.maxGust ?? null;
    const goHours = day.flyableDaylightHours ?? day.goHours ?? 0;
    const totalDaylightHours = day.totalDaylightHours ?? 12;

    let bestWindow = null;
    if (day.bestWindow && day.bestWindow !== 'None' && day.bestWindow !== 'Check hourly') {
        bestWindow = String(day.bestWindow)
            .replace(/\s*-\s*/g, '–')
            .replace(/am/gi, 'a')
            .replace(/pm/gi, 'p');
    } else if (day.bestWindowStart && day.bestWindowEnd) {
        const start = formatIsoHourCompact(day.bestWindowStart);
        const end = formatIsoHourCompact(day.bestWindowEnd);
        if (start && end) {
            bestWindow = start === end ? start : `${start}–${end}`;
        }
    }

    return {
        rating,
        avgWindMph,
        maxGustMph,
        goHours,
        totalDaylightHours,
        bestWindow,
    };
}

function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

const PIN_STATUS_COLORS = {
    GO: '#34d399',
    MARGINAL: '#fbbf24',
    NO_GO: '#fb7185',
    LOADING: '#38bdf8',
};

const PIN_GLOW_COLORS = {
    GO: 'rgba(52, 211, 153, 0.38)',
    MARGINAL: 'rgba(251, 191, 36, 0.36)',
    NO_GO: 'rgba(251, 113, 133, 0.34)',
    LOADING: 'rgba(56, 189, 248, 0.32)',
};

const MAX_MARKER_ICON_CACHE = 400;
const markerIconCache = new Map();

/**
 * SkyPilot v12 Directional Launch Compass Pin (`L.divIcon`).
 * Displays a crisp circular flyability ring (`--go` / `--marg` / `--nogo`) +
 * live meteorological wind-flow arrow (downward vector rotated by windDeg = blows downwind).
 * Memoized in a bounded 400-entry LRU Map to prevent Leaflet icon churn on pans/filters.
 * Backwards-compatible with `createMarkerIcon(rating, aiRated)`.
 */
export function createMarkerIcon(rating, aiRated = false, options = {}) {
    const {
        windDeg = null,
        windMph = null,
        selected = false,
        name = '',
    } = options || {};

    const normalized = PIN_STATUS_COLORS[rating] ? rating : 'NO_GO';
    const hasWind = normalized !== 'LOADING' && Number.isFinite(Number(windDeg));
    const roundedDeg = hasWind ? (Math.round(Number(windDeg) / 5) * 5) % 360 : null;
    const roundedMph = hasWind && Number.isFinite(Number(windMph)) ? Math.round(Number(windMph)) : null;
    const shortName = selected && name ? escapeHtml(name.split(',')[0].slice(0, 22)) : '';

    const cacheKey = `${normalized}|${aiRated ? 1 : 0}|${roundedDeg ?? 'n'}|${roundedMph ?? 'n'}|${selected ? 1 : 0}|${shortName}`;
    const cached = markerIconCache.get(cacheKey);
    if (cached) {
        markerIconCache.delete(cacheKey);
        markerIconCache.set(cacheKey, cached);
        return cached;
    }

    const color = PIN_STATUS_COLORS[normalized];
    const glow = PIN_GLOW_COLORS[normalized];
    const size = selected ? 42 : 36;
    const rot = roundedDeg ?? 0;
    const mphLabel = roundedMph != null ? `${roundedMph}` : '';

    const innerSvg = normalized === 'LOADING'
        ? `<span style="width:9px;height:9px;border-radius:999px;background:${color};opacity:0.85;display:block;animation:pulseDot 1.8s ease-in-out infinite;"></span>`
        : hasWind
            ? `<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" style="transform:rotate(${rot}deg);transition:transform 360ms cubic-bezier(0.34,1.4,0.64,1);display:block;">
                 <path d="M12 4v14m0 0l-4-4m4 4l4-4" stroke="${color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
               </svg>`
            : `<span style="width:10px;height:10px;border-radius:999px;background:${color};display:block;"></span>`;

    const aiDot = aiRated
        ? `<span style="position:absolute;top:-3px;right:-3px;width:14px;height:14px;border-radius:999px;background:${color};color:#070b16;font-size:8px;font-weight:800;display:flex;align-items:center;justify-content:center;border:1.5px solid var(--bg-surface);box-shadow:0 2px 6px rgba(0,0,0,0.35);">✦</span>`
        : '';

    const mphPill = !selected && mphLabel
        ? `<span style="position:absolute;bottom:-7px;left:50%;transform:translateX(-50%);padding:0 4px;border-radius:999px;background:var(--bg-surface);border:1px solid ${color};color:var(--text-primary);font-family:var(--font-mono);font-size:9px;font-weight:700;line-height:13px;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.3);">${mphLabel}</span>`
        : '';

    const labelPill = shortName
        ? `<div style="margin-top:4px;padding:2px 7px;border-radius:7px;background:var(--bg-glass);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);border:1px solid ${color};color:var(--text-primary);font-family:var(--font-body);font-size:11px;font-weight:600;white-space:nowrap;box-shadow:0 6px 16px rgba(2,6,23,0.4);pointer-events:none;">${shortName}</div>`
        : '';

    const html = `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-50%);pointer-events:auto;">
      <div style="position:relative;width:${size}px;height:${size}px;border-radius:999px;background:var(--bg-surface);border:2.5px solid ${color};display:flex;align-items:center;justify-content:center;box-shadow:${selected ? `0 0 0 5px ${glow}, 0 10px 24px rgba(2,6,23,0.55)` : '0 6px 16px rgba(2,6,23,0.42)'};transition:transform 220ms cubic-bezier(0.34,1.56,0.64,1), box-shadow 220ms ease;transform:${selected ? 'scale(1.08)' : 'scale(1)'};">
        ${innerSvg}
        ${aiDot}
        ${mphPill}
      </div>
      ${labelPill}
    </div>`;

    const icon = L.divIcon({
        html,
        className: 'sp-compass-marker',
        iconSize: [0, 0],
        iconAnchor: [0, 0],
        popupAnchor: [0, -24],
    });

    markerIconCache.set(cacheKey, icon);
    if (markerIconCache.size > MAX_MARKER_ICON_CACHE) {
        const oldest = markerIconCache.keys().next().value;
        if (oldest !== undefined) markerIconCache.delete(oldest);
    }

    return icon;
}

const USER_MARKER_ICON = L.divIcon({
    html: `<div style="position:relative;width:22px;height:22px">
      <div style="position:absolute;inset:0;border-radius:50%;background:rgba(56,189,248,0.28);animation:pulse-ring 1.8s ease-out infinite;transform-origin:center"></div>
      <div style="position:absolute;inset:0;border-radius:50%;background:rgba(56,189,248,0.14);animation:pulse-ring 1.8s ease-out 0.6s infinite;transform-origin:center"></div>
      <div style="position:absolute;inset:3px;border-radius:50%;background:#38bdf8;border:2.5px solid white;box-shadow:0 0 16px rgba(56,189,248,0.85)"></div>
    </div>`,
    className: '',
    iconSize: [22, 22],
    iconAnchor: [11, 11],
});

export function UserMarker({ position }) {
    return <Marker position={position} icon={USER_MARKER_ICON} />;
}

export function FlyTo({ center, zoom, offsetX = 0, ts = null }) {
    const map = useMap();
    const lat = center?.[0];
    const lng = center?.[1];

    useEffect(() => {
        if (lat == null || lng == null) return;
        // Skip initial mount placeholder (ts === 0) since MapContainer already opens at initialAnchor
        if (ts === 0) return;
        const targetZoom = zoom ?? map.getZoom();
        if (offsetX && map.getSize().x > 0) {
            const pt = map.project([lat, lng], targetZoom);
            const shifted = map.unproject([pt.x + offsetX, pt.y], targetZoom);
            map.flyTo(shifted, targetZoom, { duration: 0.85 });
        } else {
            map.flyTo([lat, lng], targetZoom, { duration: 0.85 });
        }
    }, [lat, lng, zoom, ts, map]); // eslint-disable-line react-hooks/exhaustive-deps
    return null;
}

export function MapClickHandler({ onClick }) {
    const map = useMap();
    useEffect(() => {
        const handler = (e) => {
            if (e.originalEvent.target.closest('.leaflet-marker-icon')) return;
            onClick(e);
        };
        map.on('click', handler);
        return () => map.off('click', handler);
    }, [map, onClick]);
    return null;
}

export function MapMoveHandler({ onMoveEnd }) {
    const map = useMap();
    useEffect(() => {
        const handler = () => {
            const c = map.getCenter();
            onMoveEnd({ lat: c.lat, lng: c.lng });
        };
        map.on('moveend', handler);
        return () => map.off('moveend', handler);
    }, [map, onMoveEnd]);
    return null;
}

export function MapController({ mapRef }) {
    const map = useMap();
    useEffect(() => { mapRef.current = map; }, [map, mapRef]);
    return null;
}
