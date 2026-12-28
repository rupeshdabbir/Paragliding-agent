import express from 'express';
import { getSites } from '../tools/getSites.js';
import { getBatchWeather, getWeather } from '../tools/getWeather.js';
import { getRegionalComparativeVerdict, buildRuleBasedRegionalBrief } from '../services/aiVerdict.js';
import { resolveRequestAiCredentials, consumeFreeTierQuota } from '../services/freeTier.js';
import { parseCoordinates, parseBoundedNumber, parseAIRequestHeaders, parsePilotProfileHeader } from '../utils/validation.js';

const router = express.Router();

/**
 * GET /api/brief?lat=&lng=&radius=&distance=&skipAi=1
 * Returns a ranked "Morning Brief" of nearby paragliding sites.
 * Supports `?skipAi=1` for instant (<400ms) deterministic brief rendering before
 * optional background LLM enhancement.
 */
router.get('/', async (req, res) => {
    const { lat, lng, radius, distance, favorites, skipAi = '0' } = req.query;
    const coords = parseCoordinates(lat, lng);
    if (coords.error) return res.status(400).json({ error: coords.error });

    const fLat = coords.lat;
    const fLng = coords.lng;
    const fRadius = parseBoundedNumber(radius ?? distance, 80, { min: 5, max: 300 });
    const shouldSkipAi = skipAi === '1' || skipAi === 'true';

    try {
        const t0 = Date.now();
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
                topPick: null,
                rankings: [],
                overallSafetyNote: 'Try broadening your search radius.',
                sitesSummary: [],
                usedModel: 'rule-based',
                aiGenerated: false,
                aiPowered: false,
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
        const weatherMs = Date.now() - t0;

        const validSitesData = topSites
            .map((site, idx) => {
                const weather = perSiteWeather[idx];
                return weather ? { site, weather } : null;
            })
            .filter(Boolean);

        // Fast Stage 1 path (`?skipAi=1`): return sites, weather, topPick, and 0ms deterministic
        // regional brief immediately without waiting on any LLM call.
        if (shouldSkipAi) {
            const deterministicBrief = buildRuleBasedRegionalBrief(validSitesData);
            res.setHeader('Server-Timing', `weather;dur=${weatherMs}`);
            return res.json(deterministicBrief);
        }

        const headerAuth = parseAIRequestHeaders(req);
        const auth = resolveRequestAiCredentials(req, headerAuth);
        const pilotProfile = parsePilotProfileHeader(req);

        const tLlm = Date.now();
        const brief = await getRegionalComparativeVerdict(
            validSitesData,
            auth.apiKey,
            pilotProfile,
            auth.provider,
            auth.preferredModel
        );
        const llmMs = Date.now() - tLlm;
        if (auth.sponsored && brief?.aiPowered && !brief._isCached) {
            consumeFreeTierQuota(req);
        }

        res.setHeader('Server-Timing', `weather;dur=${weatherMs}, llm;dur=${llmMs}`);
        res.json({
            ...brief,
            aiStatus: brief?.aiStatus || { busy: false, retries: 0, fallbackUsed: false, message: null },
        });
    } catch (err) {
        console.error('[brief] Route error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

export default router;
