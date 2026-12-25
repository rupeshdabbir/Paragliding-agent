import express from 'express';
import { getWeather } from '../tools/getWeather.js';
import { parseCoordinates } from '../utils/validation.js';

const router = express.Router();

// GET /api/weather?lat=&lng=
router.get('/', async (req, res) => {
    const coords = parseCoordinates(req.query.lat, req.query.lng);
    if (coords.error) return res.status(400).json({ error: coords.error });

    try {
        const weather = await getWeather({ lat: coords.lat, lng: coords.lng });
        res.json(weather);
    } catch (err) {
        console.error('[weather] Error:', err.message);
        res.status(500).json({ error: err.message || 'Failed to fetch weather' });
    }
});

export default router;
