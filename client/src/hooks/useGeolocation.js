import { useState, useCallback } from 'react';

export const LAST_LOCATION_KEY = 'skypilot_last_location';

export function normalizeLocationObject(loc) {
    if (!loc || typeof loc !== 'object') return null;
    const lat = Number(loc.lat);
    const lng = Number(loc.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
        return null;
    }
    const cityRegion = [loc.city, loc.region].filter(Boolean).join(', ');
    const name = (typeof loc.name === 'string' && loc.name.trim()) ? loc.name.trim() : (cityRegion || undefined);
    return {
        lat,
        lng,
        ...(name ? { name } : {}),
        ...(loc.city ? { city: loc.city } : {}),
        ...(loc.region ? { region: loc.region } : {}),
        ...(loc.source ? { source: loc.source } : {}),
    };
}

export function readCachedLastLocation() {
    try {
        const raw = localStorage.getItem(LAST_LOCATION_KEY);
        if (!raw) return null;
        return normalizeLocationObject(JSON.parse(raw));
    } catch {
        return null;
    }
}

export function saveCachedLastLocation(loc) {
    const clean = normalizeLocationObject(loc);
    if (!clean) return null;
    try {
        localStorage.setItem(
            LAST_LOCATION_KEY,
            JSON.stringify({ ...clean, timestamp: Date.now() })
        );
    } catch {
        // Ignore storage quota errors
    }
    return clean;
}

/**
 * Fetch zero-permission approximate coordinates from `/api/location` (Vercel Edge Geo).
 * Resolves to normalized `{ lat, lng, name, city, region, source }` or `null`.
 */
export async function fetchEdgeLocation({ timeoutMs = 1200, signal = null } = {}) {
    const controller = new AbortController();
    const timer = typeof window !== 'undefined'
        ? window.setTimeout(() => controller.abort(), timeoutMs)
        : null;
    const onParentAbort = () => controller.abort();
    if (signal) {
        if (signal.aborted) {
            if (timer) window.clearTimeout(timer);
            return null;
        }
        signal.addEventListener('abort', onParentAbort, { once: true });
    }

    try {
        const res = await fetch('/api/location', { signal: controller.signal });
        if (!res.ok) return null;
        const data = await res.json().catch(() => null);
        if (!data?.detected) return null;
        return normalizeLocationObject(data);
    } catch {
        return null;
    } finally {
        if (timer) window.clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onParentAbort);
    }
}

function mapGeolocationError(err) {
    const code = err?.code;
    if (code === 1) {
        return 'Location permission is blocked. Allow location access in your browser site settings and try again.';
    }
    if (code === 2) {
        return 'Your device could not determine a GPS position right now (Location Services unavailable). Try again or use ⌘K to jump to a launch.';
    }
    if (code === 3) {
        return 'Location lookup timed out. Check your signal or try again.';
    }
    return err?.message || 'Unable to access your current location.';
}

export function useGeolocation() {
    const [location, setLocation] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);

    /**
     * Request browser GPS position.
     * - `{ passive: true }` (mount auto-locate): checks `navigator.permissions.query({ name: 'geolocation' })`
     *   first and ONLY calls `getCurrentPosition` when permission is already `'granted'`. Prevents triggering
     *   macOS CoreLocation (`kCLErrorLocationUnknown`) spam on every page load!
     * - `{ passive: false }` (default, explicit button click): always invokes `getCurrentPosition` directly
     *   and resolves `{ ok, location, lat, lng, error, friendlyMessage, code }`.
     */
    const requestLocation = useCallback(async ({ passive = false } = {}) => {
        if (typeof navigator === 'undefined' || !navigator.geolocation) {
            const msg = 'Geolocation is not supported by your browser.';
            if (!passive) setError(msg);
            return { ok: false, code: 0, error: msg, message: msg, friendlyMessage: msg };
        }

        if (passive) {
            try {
                if (!navigator.permissions?.query) {
                    return { ok: false, skipped: true, code: 0 };
                }
                const status = await navigator.permissions.query({ name: 'geolocation' });
                if (status?.state !== 'granted') {
                    return { ok: false, skipped: true, code: 0 };
                }
            } catch {
                // Safari or restricted context — skip passive call cleanly rather than spamming CoreLocation
                return { ok: false, skipped: true, code: 0 };
            }
        }

        if (!passive) {
            setLoading(true);
            setError(null);
        }

        return new Promise((resolve) => {
            navigator.geolocation.getCurrentPosition(
                (pos) => {
                    const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude, source: 'gps' };
                    saveCachedLastLocation(coords);
                    setLocation(coords);
                    setLoading(false);
                    setError(null);
                    resolve({ ok: true, location: coords, lat: coords.lat, lng: coords.lng });
                },
                (err) => {
                    const friendlyMessage = mapGeolocationError(err);
                    if (!passive) setError(friendlyMessage);
                    setLoading(false);
                    resolve({
                        ok: false,
                        code: err?.code ?? -1,
                        error: friendlyMessage,
                        message: err?.message || friendlyMessage,
                        friendlyMessage,
                    });
                },
                { timeout: 10000, maximumAge: 300000 }
            );
        });
    }, []);

    return { location, loading, error, requestLocation };
}
