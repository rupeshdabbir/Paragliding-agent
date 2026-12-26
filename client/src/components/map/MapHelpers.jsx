import { useState, useEffect } from 'react';
import { Marker, useMap } from 'react-leaflet';
import L from 'leaflet';

export function useIsMobile() {
    const [isMobile, setIsMobile] = useState(() => window.innerWidth < 768);
    useEffect(() => {
        const handler = () => setIsMobile(window.innerWidth < 768);
        window.addEventListener('resize', handler);
        return () => window.removeEventListener('resize', handler);
    }, []);
    return isMobile;
}

export function createMarkerIcon(rating, aiRated = false) {
    const colors = {
        GO: '#22c55e',
        MARGINAL: '#f59e0b',
        NO_GO: '#ef4444',
        LOADING: '#00c8ff',
    };
    const color = colors[rating] || '#ef4444';

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="34" height="44" viewBox="0 0 34 44">
      <defs>
        <filter id="dropshadow${rating}">
          <feGaussianBlur in="SourceAlpha" stdDeviation="2.5"/>
          <feOffset dx="0" dy="2"/>
          <feComponentTransfer><feFuncA type="linear" slope="0.4"/></feComponentTransfer>
          <feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge>
        </filter>
      </defs>
      <path d="M17 1C9.8 1 4 6.8 4 14c0 9 13 28 13 28S30 23 30 14C30 6.8 24.2 1 17 1z"
        fill="${color}" filter="url(#dropshadow${rating})" opacity="0.95"/>
      <circle cx="17" cy="14" r="6.5" fill="white" opacity="0.97"/>
      <circle cx="17" cy="14" r="3.5" fill="${color}" opacity="0.7"/>
      ${aiRated ? `<circle cx="27" cy="7" r="5.5" fill="${color}" opacity="0.95" stroke="white" stroke-width="1.5"/>
      <text x="27" y="10.5" text-anchor="middle" font-size="7" fill="white" font-weight="bold">✦</text>` : ''}
    </svg>`;

    return L.divIcon({
        html: svg,
        className: '',
        iconSize: [34, 44],
        iconAnchor: [17, 44],
        popupAnchor: [0, -44],
    });
}

export function UserMarker({ position }) {
    const icon = L.divIcon({
        html: `<div style="position:relative;width:22px;height:22px">
          <div style="position:absolute;inset:0;border-radius:50%;background:rgba(0,200,255,0.25);animation:pulse-ring 1.8s ease-out infinite;transform-origin:center"></div>
          <div style="position:absolute;inset:0;border-radius:50%;background:rgba(0,200,255,0.12);animation:pulse-ring 1.8s ease-out 0.6s infinite;transform-origin:center"></div>
          <div style="position:absolute;inset:3px;border-radius:50%;background:#00c8ff;border:2.5px solid white;box-shadow:0 0 16px rgba(0,200,255,0.9)"></div>
        </div>`,
        className: '',
        iconSize: [22, 22],
        iconAnchor: [11, 11],
    });
    return <Marker position={position} icon={icon} />;
}

export function FlyTo({ center, zoom, offsetX = 0 }) {
    const map = useMap();
    useEffect(() => {
        if (!center) return;
        if (offsetX && map.getSize().x > 0) {
            const targetZoom = zoom ?? map.getZoom();
            const pt = map.project(center, targetZoom);
            const shifted = map.unproject([pt.x - offsetX, pt.y], targetZoom);
            map.flyTo(shifted, targetZoom, { duration: 0.9 });
        } else {
            map.flyTo(center, zoom, { duration: 0.9 });
        }
    }, [center, zoom, map]); // eslint-disable-line react-hooks/exhaustive-deps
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
