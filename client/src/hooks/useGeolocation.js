import { useState, useCallback } from 'react';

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
                    const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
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
