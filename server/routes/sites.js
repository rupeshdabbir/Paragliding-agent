import express from 'express';
import { getSites } from '../tools/getSites.js';
import { getWeather, getLeanMapWeatherBatch } from '../tools/getWeather.js';
import { getSiteById, getSiteGuide, getSiblingSites } from '../services/siteCatalog.js';
import { getLiveSiteFeedForSite } from '../services/siteFeeds.js';
import {
    degreesToCardinal,
    getSiteWindScore,
    isWindSpeedFlyable,
    computeWindShear,
    computeThermalQuality,
    scoreFlyingConditions,
} from '../utils/windUtils.js';
import { parseCoordinates, parseBoundedNumber } from '../utils/validation.js';

const router = express.Router();

function evaluateSiteWithWeather(site, weather) {
    const today =
        weather.current?.time?.slice(0, 10) ||
        weather.hourly?.times?.[0]?.slice(0, 10) ||
        new Date().toISOString().slice(0, 10);

    const daylightIndices = (weather.hourly?.times || [])
        .map((t, i) => ({ t, i }))
        .filter(({ t }) => {
            const hr = parseInt(t.slice(11, 13), 10);
            return t.startsWith(today) && hr >= 7 && hr <= 19;
        });

    const currentWindMph = Math.round(weather.current?.windSpeed10m ?? 0);
    const currentGustMph = Math.round(weather.current?.windGusts ?? 0);
    const currentWindDeg = weather.current?.windDirection10m ?? 0;
    const currentWindDir = degreesToCardinal(currentWindDeg);

    const windDirectionsKnown = site.windDirectionsKnown !== false && Object.values(site.windDirections || {}).some((v) => Number(v) >= 1);

    if (daylightIndices.length === 0) {
        const windCheck = isWindSpeedFlyable(weather.current?.windSpeed10m, weather.current?.windGusts, site.siteTypes);
        const windScore = getSiteWindScore(site.windDirections, currentWindDeg);
        const conditions = scoreFlyingConditions({
            windScore,
            windCheck,
            cloudCover: weather.current?.cloudCover ?? 0,
            visibility: weather.current?.visibility ?? 10000,
            precipitation: weather.current?.precipitation ?? 0,
            weatherCode: weather.current?.weatherCode ?? null,
            windDirectionsKnown,
        });
        return {
            ...site,
            windDirectionsKnown,
            rating: conditions.rating,
            windScore,
            currentWindMph,
            currentGustMph,
            currentWindDir,
            currentWindDeg,
            shearRisk: 'LOW',
        };
    }

    let goCount = 0;
    const total = daylightIndices.length;
    let representativeWindScore = 0;
    let worstShear = 'LOW';

    for (const { i } of daylightIndices) {
        const windSpeed = weather.hourly.windSpeed10m[i] ?? 0;
        const windGusts = weather.hourly.windGusts[i] ?? 0;
        const windDir = weather.hourly.windDirection10m[i] ?? 0;
        const cloudCover = weather.hourly.cloudCover[i] ?? 0;
        const visibility = weather.hourly.visibility[i] ?? 10000;
        const precipitation = weather.hourly.precipitation[i] ?? 0;

        const windCheck = isWindSpeedFlyable(windSpeed, windGusts, site.siteTypes);
        const windScore = getSiteWindScore(site.windDirections, windDir);
        const windShear = computeWindShear({
            speed10m: windSpeed,
            dir10m: windDir,
            speed80m: weather.hourly.windSpeed80m?.[i],
            dir80m: weather.hourly.windDirection80m?.[i],
            speed180m: weather.hourly.windSpeed180m?.[i],
            dir180m: weather.hourly.windDirection180m?.[i],
        });
        const thermal = computeThermalQuality({
            cape: weather.hourly.cape?.[i],
            boundaryLayerHeightM: weather.hourly.boundaryLayerHeight?.[i],
            shortwaveRadiation: weather.hourly.shortwaveRadiation?.[i],
            cloudCover,
        });

        const conditions = scoreFlyingConditions({
            windScore,
            windCheck,
            cloudCover,
            visibility,
            precipitation,
            weatherCode: weather.hourly.weatherCode?.[i] ?? null,
            windShear,
            thermal,
            windDirectionsKnown,
        });

        if (conditions.rating === 'GO') goCount++;
        if (windScore > representativeWindScore) representativeWindScore = windScore;
        if (windShear.level === 'SEVERE') worstShear = 'SEVERE';
        else if (windShear.level === 'MODERATE' && worstShear === 'LOW') worstShear = 'MODERATE';
    }

    let rating;
    if (goCount === 0) rating = windDirectionsKnown ? 'NO_GO' : 'MARGINAL';
    else if (goCount >= total * 0.5) rating = 'GO';
    else rating = 'MARGINAL';

    return {
        ...site,
        windDirectionsKnown,
        rating,
        windScore: representativeWindScore,
        currentWindMph,
        currentGustMph,
        currentWindDir,
        currentWindDeg,
        shearRisk: worstShear,
    };
}

// GET /api/sites?lat=&lng=&distance=&limit=&skipWeather=1
router.get('/', async (req, res) => {
    const coords = parseCoordinates(req.query.lat, req.query.lng);
    if (coords.error) return res.status(400).json({ error: coords.error });

    const distance = parseBoundedNumber(req.query.distance ?? req.query.radius, 50, { min: 1, max: 500 });
    const limit = parseBoundedNumber(req.query.limit, 25, { min: 1, max: 80, integer: true });
    const skipWeather = req.query.skipWeather === '1' || req.query.skipWeather === 'true';

    try {
        const t0 = Date.now();
        const sites = await getSites({ lat: coords.lat, lng: coords.lng, distance, limit });
        const sitesMs = Date.now() - t0;

        // Stage 1 progressive fast path (`?skipWeather=1`): return all nearby launches in ~2ms
        // so the map renders pins immediately while Stage 2 hydrates live wind colors in background.
        if (skipWeather) {
            res.setHeader('Server-Timing', `sites;dur=${sitesMs}`);
            res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
            return res.json({
                sites: sites.map((site) => ({
                    ...site,
                    rating: 'LOADING',
                    weatherPending: true,
                })),
                weather: null,
                weatherPending: true,
            });
        }

        if (sites.length === 0) {
            const centerWeather = await getWeather({ lat: coords.lat, lng: coords.lng });
            res.setHeader('Server-Timing', `sites;dur=${sitesMs}`);
            return res.json({ sites: [], weather: centerWeather.current });
        }

        // Stage 2: Lean 5-variable Open-Meteo batch (~9x smaller payload -> ~300-600ms for 60 sites)
        const tw0 = Date.now();
        let perSiteWeather = [];
        try {
            perSiteWeather = await getLeanMapWeatherBatch(
                sites.map((s) => ({ lat: s.lat, lng: s.lng }))
            );
        } catch (batchErr) {
            console.warn('[sites] Lean batched Open-Meteo failed, falling back to search-center weather:', batchErr.message);
            const fallbackWeather = await getWeather({ lat: coords.lat, lng: coords.lng });
            perSiteWeather = sites.map(() => fallbackWeather);
        }
        const weatherMs = Date.now() - tw0;

        const enriched = sites.map((site, idx) => {
            const siteWeather = perSiteWeather[idx] || perSiteWeather[0];
            return evaluateSiteWithWeather(site, siteWeather);
        });

        res.setHeader('Server-Timing', `sites;dur=${sitesMs}, weather;dur=${weatherMs}`);
        // 5-min edge cache so regional map loads stay fresh while feeling instant across nearby pilots
        res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
        res.json({
            sites: enriched,
            weather: perSiteWeather[0]?.current || null,
            perSiteWeatherEnabled: true,
        });
    } catch (err) {
        console.error('[sites] Error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// GET /api/sites/:id/feeds — Extensible local cams, bluff sensors (with 5-min cached live readings), & pilot feed
router.get('/:id/feeds', async (req, res) => {
    try {
        const rawId = String(req.params.id || '').trim();
        if (!rawId) {
            return res.status(400).json({ available: false, error: 'Site id is required' });
        }

        const site = getSiteById(rawId);
        if (!site) {
            return res.status(404).json({ available: false, error: 'Site not found', id: rawId });
        }

        const t0 = Date.now();
        const feedPayload = await getLiveSiteFeedForSite(site);
        res.setHeader('Server-Timing', `feeds;dur=${Date.now() - t0}`);
        res.setHeader('Cache-Control', 'no-store');
        return res.json(feedPayload);
    } catch (err) {
        console.error('[sites/:id/feeds] Error:', err.message);
        return res.json({ available: false });
    }
});

// GET /api/sites/:id — O(1) local catalog lookup for instant cold-load shareable `/spot/:id` URLs
router.get('/:id', async (req, res) => {
    try {
        const rawId = String(req.params.id || '').trim();
        if (!rawId) {
            return res.status(400).json({ error: 'Site id is required' });
        }

        const site = getSiteById(rawId);
        if (!site) {
            return res.status(404).json({ error: 'Site not found', id: rawId });
        }

        const siteGuide = getSiteGuide(site.id);
        const siblingSites = getSiblingSites(site);
        res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
        return res.json({
            site,
            siteGuide: siteGuide || null,
            siblingSites,
        });
    } catch (err) {
        console.error('[sites/:id] Error:', err.message);
        return res.status(500).json({ error: err.message });
    }
});

export default router;
