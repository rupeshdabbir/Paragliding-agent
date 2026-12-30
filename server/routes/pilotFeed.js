import express from 'express';
import rateLimit from 'express-rate-limit';
import { PilotReportCreateSchema } from '../schemas/contracts.js';
import { getSiteById } from '../services/siteCatalog.js';
import { getSiteLiveFeedConfig } from '../../shared/siteFeeds.js';
import {
    addPilotCheckIn,
    getPilotFeedForSite,
    getRegionalPilotFeed,
} from '../services/pilotFeed.js';
import { getSites } from '../tools/getSites.js';
import { parseCoordinates, parseBoundedNumber } from '../utils/validation.js';

const router = express.Router();

const checkInLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: process.env.NODE_ENV === 'test' ? 100 : 12,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many pilot check-ins from this IP. Please wait 15 minutes before posting again.' },
});

/**
 * GET /api/pilot-feed?siteIds=id1,id2,... OR ?lat=&lng=&distance=
 * Batched regional Pilot Feed summary for the Morning Flight Desk Dashboard.
 */
router.get('/', async (req, res) => {
    try {
        const rawSiteIds = typeof req.query.siteIds === 'string' ? req.query.siteIds.trim() : '';
        let targetSites = [];
        let center = null;
        let distance = 50;

        if (rawSiteIds) {
            const ids = rawSiteIds
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
                .slice(0, 20);
            targetSites = ids.map((id) => getSiteById(id) || { id, name: id });
        } else if (req.query.lat !== undefined || req.query.lng !== undefined) {
            const coords = parseCoordinates(req.query.lat, req.query.lng);
            if (coords.error) {
                return res.status(400).json({ error: coords.error });
            }
            center = { lat: coords.lat, lng: coords.lng };
            distance = parseBoundedNumber(req.query.distance ?? req.query.radius, 50, { min: 1, max: 300 });
            targetSites = await getSites({ lat: coords.lat, lng: coords.lng, distance, limit: 15 });
        } else {
            return res.status(400).json({ error: 'Provide either siteIds or lat/lng query parameters' });
        }

        const regional = await getRegionalPilotFeed(targetSites, {
            center,
            distanceKm: distance,
            resolveSiteById: getSiteById,
        });
        res.setHeader('Cache-Control', 'no-store');
        return res.json(regional);
    } catch (err) {
        console.error('[pilot-feed] GET / error:', err.message);
        return res.status(500).json({ error: err.message });
    }
});

/**
 * GET /api/pilot-feed/:siteId
 * Unified live Pilot Feed (1-tap check-ins + optional Telegram bridge) for any launch.
 */
router.get('/:siteId', async (req, res) => {
    try {
        const siteId = String(req.params.siteId || '').trim();
        if (!siteId) {
            return res.status(400).json({ error: 'siteId is required' });
        }

        const site = getSiteById(siteId);
        const canonicalId = site?.id || siteId;
        const hubCfg = site ? getSiteLiveFeedConfig(site) : null;

        const pilotFeed = await getPilotFeedForSite({
            siteId: canonicalId,
            siteName: site?.name || (typeof req.query.siteName === 'string' ? req.query.siteName : canonicalId),
            hubId: hubCfg?.id || null,
            telegramChannel: hubCfg?.telegramChannel || null,
        });

        res.setHeader('Cache-Control', 'no-store');
        return res.json(pilotFeed);
    } catch (err) {
        console.error('[pilot-feed] GET /:siteId error:', err.message);
        return res.status(500).json({ error: err.message });
    }
});

/**
 * POST /api/pilot-feed/:siteId
 * Rate-limited (12 / 15 min per IP), Zod-validated 1-tap pilot launch check-in.
 */
router.post('/:siteId', checkInLimiter, async (req, res) => {
    try {
        const rawSiteId = String(req.params.siteId || '').trim();
        const site = getSiteById(rawSiteId);
        const canonicalId = site?.id || rawSiteId;

        const parsed = PilotReportCreateSchema.safeParse({
            ...(req.body || {}),
            siteId: canonicalId,
            siteName: req.body?.siteName || site?.name || canonicalId,
        });

        if (!parsed.success) {
            const detail = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
            return res.status(400).json({ error: `Invalid pilot check-in: ${detail}` });
        }

        const report = addPilotCheckIn(parsed.data);
        const hubCfg = site ? getSiteLiveFeedConfig(site) : null;
        const pilotFeed = await getPilotFeedForSite({
            siteId: canonicalId,
            siteName: parsed.data.siteName || site?.name || canonicalId,
            hubId: hubCfg?.id || null,
            telegramChannel: hubCfg?.telegramChannel || null,
        });

        res.setHeader('Cache-Control', 'no-store');
        return res.status(201).json({ ok: true, report, pilotFeed });
    } catch (err) {
        console.error('[pilot-feed] POST /:siteId error:', err.message);
        return res.status(500).json({ error: err.message });
    }
});

export default router;
