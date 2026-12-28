import express from 'express';
import { parseCoordinates } from '../utils/validation.js';
import { getNearbyObservation } from '../services/observations.js';

const router = express.Router();

/**
 * GET /api/observations?lat=&lon=&elev=&modelWind=
 * Also accepts `lng` as an alias for `lon` for consistency with other SkyPilot routes.
 * Returns nearest live NOAA METAR observation in mph compared against model wind.
 */
router.get('/', async (req, res) => {
    const rawLon = req.query.lon !== undefined ? req.query.lon : req.query.lng;
    const coords = parseCoordinates(req.query.lat, rawLon);
    if (coords.error) return res.status(400).json({ error: coords.error });

    const launchElevFt = req.query.elev !== undefined && req.query.elev !== '' && Number.isFinite(Number(req.query.elev))
        ? Number(req.query.elev)
        : null;
    const modelWindMph = req.query.modelWind !== undefined && req.query.modelWind !== '' && Number.isFinite(Number(req.query.modelWind))
        ? Number(req.query.modelWind)
        : null;

    try {
        const t0 = Date.now();
        const observation = await getNearbyObservation({
            lat: coords.lat,
            lon: coords.lng,
            launchElevFt,
            modelWindMph,
        });

        res.setHeader('Server-Timing', `metar;dur=${Date.now() - t0}`);
        res.setHeader('Cache-Control', 'public, s-maxage=180, stale-while-revalidate=300');
        return res.json(observation);
    } catch (err) {
        console.error('[observations] Error:', err.message);
        return res.json({ available: false, reason: 'Observation service unavailable' });
    }
});

export default router;
