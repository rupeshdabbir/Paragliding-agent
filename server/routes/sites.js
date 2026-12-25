import express from 'express';
import { getSites } from '../tools/getSites.js';
import { getWeather } from '../tools/getWeather.js';
import { getSiteWindScore, isWindSpeedFlyable, scoreFlyingConditions } from '../utils/windUtils.js';
import { parseCoordinates, parseBoundedNumber } from '../utils/validation.js';

const router = express.Router();

// GET /api/sites?lat=&lng=&distance=&limit=
router.get('/', async (req, res) => {
    const coords = parseCoordinates(req.query.lat, req.query.lng);
    if (coords.error) return res.status(400).json({ error: coords.error });

    const distance = parseBoundedNumber(req.query.distance, 50, { min: 1, max: 500 });
    const limit = parseBoundedNumber(req.query.limit, 10, { min: 1, max: 50, integer: true });

    try {
        const [sites, weather] = await Promise.all([
            getSites({ lat: coords.lat, lng: coords.lng, distance, limit }),
            getWeather({ lat: coords.lat, lng: coords.lng }),
        ]);

        // Use site-local date from Open-Meteo (timezone: 'auto') rather than server UTC date,
        // preventing after-4pm Pacific mismatches with /api/forecast.
        const today =
            weather.current?.time?.slice(0, 10) ||
            weather.hourly?.times?.[0]?.slice(0, 10) ||
            new Date().toISOString().slice(0, 10);

        const daylightIndices = weather.hourly.times
            .map((t, i) => ({ t, i }))
            .filter(({ t }) => {
                const hr = parseInt(t.slice(11, 13), 10);
                return t.startsWith(today) && hr >= 7 && hr <= 19;
            });

        const enriched = sites.map(site => {
            if (daylightIndices.length === 0) {
                const windCheck = isWindSpeedFlyable(weather.current.windSpeed10m, weather.current.windGusts, site.siteTypes);
                const windScore = getSiteWindScore(site.windDirections, weather.current.windDirection10m);
                const conditions = scoreFlyingConditions({
                    windScore, windCheck,
                    cloudCover: weather.current.cloudCover,
                    visibility: weather.current.visibility,
                    precipitation: weather.current.precipitation,
                });
                return { ...site, rating: conditions.rating, windScore };
            }

            let goCount = 0;
            const total = daylightIndices.length;
            let representativeWindScore = 0;

            for (const { i } of daylightIndices) {
                const windSpeed = weather.hourly.windSpeed10m[i] ?? 0;
                const windGusts = weather.hourly.windGusts[i] ?? 0;
                const windDir = weather.hourly.windDirection10m[i] ?? 0;
                const cloudCover = weather.hourly.cloudCover[i] ?? 0;
                const visibility = weather.hourly.visibility[i] ?? 10000;
                const precipitation = weather.hourly.precipitation[i] ?? 0;

                const windCheck = isWindSpeedFlyable(windSpeed, windGusts, site.siteTypes);
                const windScore = getSiteWindScore(site.windDirections, windDir);
                const conditions = scoreFlyingConditions({ windScore, windCheck, cloudCover, visibility, precipitation });

                if (conditions.rating === 'GO') goCount++;
                if (windScore > representativeWindScore) representativeWindScore = windScore;
            }

            let rating;
            if (goCount === 0) rating = 'NO_GO';
            else if (goCount >= total * 0.5) rating = 'GO';
            else rating = 'MARGINAL';

            return { ...site, rating, windScore: representativeWindScore };
        });

        res.json({ sites: enriched, weather: weather.current });
    } catch (err) {
        console.error('[sites] Error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

export default router;
