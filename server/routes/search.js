import express from 'express';
import axios from 'axios';
import { cache } from '../services/cache.js';
import { searchCatalogSites, tokenizeQuery } from '../services/siteCatalog.js';
import { getSites } from '../tools/getSites.js';
import { parseBoundedNumber } from '../utils/validation.js';

const router = express.Router();

/**
 * GET /api/search?q=Ed+Levin&limit=8
 * Instant Local-First multi-launch search:
 *  1. Queries local verified catalog (`sitesCatalog.json`) in ~1ms with tokenized multi-launch ranking
 *     (e.g. "Ed Levin" returns 1750 / 600 / 300 / Training Hill; "Ed Levin 600" ranks 600 #1).
 *  2. If local catalog already yields strong matches, returns immediately without waiting on Nominatim.
 *  3. Otherwise geocodes place/city names via Nominatim and pulls nearby launches via local-first `getSites()`.
 */
router.get('/', async (req, res) => {
    const tStart = performance.now();
    const { q, limit = 8 } = req.query;
    if (!q || String(q).trim().length < 2) {
        return res.status(400).json({ error: 'Query must be at least 2 characters' });
    }

    const query = String(q).trim();
    const qLower = query.toLowerCase();
    const maxLimit = parseBoundedNumber(limit, 8, { min: 1, max: 25, integer: true });
    const cacheKey = `search:${qLower}:${maxLimit}:${req.query.lat || 'gl'}:${req.query.lng || 'gl'}`;

    const cached = cache.getSearch(cacheKey);
    if (cached) {
        res.setHeader('Server-Timing', `cache;dur=${(performance.now() - tStart).toFixed(1)}`);
        return res.json(cached);
    }

    try {
        const parsedLat = req.query.lat ? Number(req.query.lat) : NaN;
        const parsedLng = req.query.lng ? Number(req.query.lng) : NaN;
        const hasValidRef = Number.isFinite(parsedLat) && Number.isFinite(parsedLng) && Math.abs(parsedLat) <= 90 && Math.abs(parsedLng) <= 180;
        const refLat = hasValidRef ? parsedLat : 37.7749;
        const refLng = hasValidRef ? parsedLng : -122.4194;

        // Step 1: Instant tokenized catalog search (< 2ms, zero network calls)
        const { results: localMatches, exactMatchCount } = searchCatalogSites(query, {
            refLat,
            refLng,
            limit: maxLimit,
        });

        const queryTokens = tokenizeQuery(query);
        const hasStrongLocalCoverage =
            (exactMatchCount >= 1 && localMatches.length >= Math.min(3, maxLimit)) ||
            (exactMatchCount >= 1 && queryTokens.length >= 2);

        if (hasStrongLocalCoverage) {
            const response = { results: localMatches, query, source: 'catalog' };
            cache.setSearch(cacheKey, response);
            res.setHeader('Server-Timing', `catalog;dur=${(performance.now() - tStart).toFixed(1)}`);
            return res.json(response);
        }

        // Step 2: Geocode city / mountain / unimported region via Nominatim, then resolve launches nearby
        const siteResults = new Map();
        for (const site of localMatches) {
            const key = site.id || `${site.name.toLowerCase()}:${Number(site.lat).toFixed(4)},${Number(site.lng).toFixed(4)}`;
            siteResults.set(key, site);
        }

        const searchPoints = [];
        try {
            const nominatimRes = await axios.get('https://nominatim.openstreetmap.org/search', {
                params: { q: query, format: 'json', limit: 2, addressdetails: 0 },
                headers: { 'User-Agent': 'SkyPilot-ParaglidingApp/2.1' },
                timeout: 3500,
            });

            if (Array.isArray(nominatimRes.data) && nominatimRes.data.length > 0) {
                nominatimRes.data.forEach((place) => {
                    const pLat = parseFloat(place.lat);
                    const pLng = parseFloat(place.lon);
                    if (Number.isFinite(pLat) && Number.isFinite(pLng)) {
                        searchPoints.push({ lat: pLat, lng: pLng, source: 'geocode' });
                    }
                });
            }
        } catch (nomErr) {
            console.warn('[search] Nominatim geocoding skipped:', nomErr.message);
        }

        if (searchPoints.length === 0 && hasValidRef) {
            searchPoints.push({ lat: refLat, lng: refLng, source: 'local_map' });
        }

        for (const point of searchPoints.slice(0, 2)) {
            const sites = await getSites({ lat: point.lat, lng: point.lng, distance: 45, limit: 25 });
            for (const site of sites) {
                const key = site.id || `${site.name.toLowerCase()}:${Number(site.lat).toFixed(4)},${Number(site.lng).toFixed(4)}`;
                if (!siteResults.has(key)) {
                    siteResults.set(key, site);
                }
            }
        }

        // Preserve local ranked matches first, then nearby geocoded sites sorted by distance
        const localKeys = new Set(
            localMatches.map((s) => s.id || `${s.name.toLowerCase()}:${Number(s.lat).toFixed(4)},${Number(s.lng).toFixed(4)}`)
        );
        const extraResults = [...siteResults.entries()]
            .filter(([key]) => !localKeys.has(key))
            .map(([, site]) => site)
            .sort((a, b) => {
                const aMatch = a.name.toLowerCase().includes(qLower);
                const bMatch = b.name.toLowerCase().includes(qLower);
                if (aMatch && !bMatch) return -1;
                if (!aMatch && bMatch) return 1;
                return (a.distanceFromSearch || 0) - (b.distanceFromSearch || 0);
            });

        const results = [...localMatches, ...extraResults].slice(0, maxLimit);
        const response = { results, query, source: searchPoints.length > 0 ? 'catalog+geocode' : 'catalog' };
        cache.setSearch(cacheKey, response);
        res.setHeader('Server-Timing', `total;dur=${(performance.now() - tStart).toFixed(1)}`);
        return res.json(response);
    } catch (err) {
        console.error('[search]', err.message);
        return res.status(500).json({ error: err.message });
    }
});

export default router;
