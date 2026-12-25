/**
 * Shared HTTP input validation helpers for SkyPilot Express routes.
 */

/**
 * Parse and validate latitude/longitude query or body inputs.
 * Returns `{ lat, lng }` or `{ error }` when missing or out of bounds.
 */
export function parseCoordinates(rawLat, rawLng) {
    if (rawLat === undefined || rawLat === null || rawLat === '' || rawLng === undefined || rawLng === null || rawLng === '') {
        return { error: 'lat and lng are required' };
    }
    const lat = Number(rawLat);
    const lng = Number(rawLng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        return { error: 'lat and lng must be valid finite numbers' };
    }
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        return { error: 'lat must be within [-90, 90] and lng within [-180, 180]' };
    }
    return { lat, lng };
}

/**
 * Clamp a numeric query parameter into safe bounds.
 */
export function parseBoundedNumber(raw, fallback, { min = 0, max = Infinity, integer = false } = {}) {
    const parsed = integer ? parseInt(raw, 10) : parseFloat(raw);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, parsed));
}

/**
 * Safely parse the optional `x-pilot-profile` JSON header.
 */
export function parsePilotProfileHeader(req) {
    const raw = req?.headers?.['x-pilot-profile'];
    if (!raw || typeof raw !== 'string' || !raw.trim()) return null;
    try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
        return null;
    }
}

/**
 * Safely extract AI request headers (`provider`, `preferredModel`, `apiKey`).
 */
export function parseAIRequestHeaders(req) {
    const headers = req?.headers || {};
    return {
        provider: String(headers['x-ai-provider'] || 'gemini').toLowerCase().trim(),
        preferredModel: headers['x-ai-model'] ? String(headers['x-ai-model']).trim() : null,
        apiKey: headers['x-ai-api-key'] || headers['x-gemini-api-key'] || null,
    };
}
