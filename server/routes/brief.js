import express from 'express';
import { getSites } from '../tools/getSites.js';
import { getBatchWeather, getWeather } from '../tools/getWeather.js';
import { getRegionalComparativeVerdict } from '../services/aiVerdict.js';
import { resolveRequestAiCredentials, consumeFreeTierQuota } from '../services/freeTier.js';
import { parseCoordinates, parseBoundedNumber, parseAIRequestHeaders, parsePilotProfileHeader } from '../utils/validation.js';

const router = express.Router();

/**
 * GET /api/brief?lat=&lng=&radius=
 * Returns a ranked "Morning Brief" of nearby paragliding sites.
 */
router.get('/', async (req, res) => {
    const { lat, lng, radius = 80, favorites } = req.query;
    const coords = parseCoordinates(lat, lng);
    if (coords.error) return res.status(400).json({ error: coords.error });

    const fLat = coords.lat;
    const fLng = coords.lng;
    const fRadius = parseBoundedNumber(radius, 80, { min: 5, max: 300 });

    try {
        let favSites = [];
        try {
            if (favorites) {
                favSites = JSON.parse(favorites);
                favSites = favSites.map(s => ({ ...s, starred: true }));
            }
        } catch (e) {
            console.error('[brief] Failed to parse favorites:', e.message);
        }

        let nearbySites = [];
        try {
            nearbySites = await getSites({ lat: fLat, lng: fLng, distance: fRadius, limit: 15 });
        } catch (siteErr) {
            console.warn('[brief] getSites failed, continuing with favorites:', siteErr.message);
        }

        const combined = [...favSites];
        for (const site of nearbySites) {
            if (combined.length >= 4) break;
            const isDuplicate = combined.some(s =>
                (s.id && site.id && s.id === site.id) ||
                (Math.abs(s.lat - site.lat) < 0.005 && Math.abs(s.lng - site.lng) < 0.005)
            );
            if (!isDuplicate) {
                combined.push(site);
            }
        }

        const topSites = combined.slice(0, 4);

        if (topSites.length === 0) {
            return res.json({
                regionHeadline: 'No paragliding sites found in your area.',
                siteOfDay: null,
                rankings: [],
                overallSafetyNote: 'Try broadening your search radius.',
                sitesSummary: [],
            });
        }

        // Fetch all top sites' weather in ONE batched Open-Meteo request (instead of 4 separate 7d calls)
        let perSiteWeather = [];
        try {
            perSiteWeather = await getBatchWeather(
                topSites.map((s) => ({ lat: s.lat, lng: s.lng })),
                { forecastDays: 2 }
            );
        } catch (batchErr) {
            console.warn('[brief] Batched weather failed, falling back to search-center weather:', batchErr.message);
            const fallbackWeather = await getWeather({ lat: fLat, lng: fLng });
            perSiteWeather = topSites.map(() => fallbackWeather);
        }

        const validSitesData = topSites
            .map((site, idx) => {
                const weather = perSiteWeather[idx];
                return weather ? { site, weather } : null;
            })
            .filter(Boolean);

        const headerAuth = parseAIRequestHeaders(req);
        const auth = resolveRequestAiCredentials(req, headerAuth);
        const pilotProfile = parsePilotProfileHeader(req);

        const brief = await getRegionalComparativeVerdict(
            validSitesData,
            auth.apiKey,
            pilotProfile,
            auth.provider,
            auth.preferredModel
        );
        if (auth.sponsored && brief?.aiPowered && !brief._isCached) {
            consumeFreeTierQuota(req);
        }

        res.json(brief);
    } catch (err) {
        console.error('[brief] Route error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

export default router;
