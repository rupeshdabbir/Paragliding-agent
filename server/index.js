import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Load root .env, then root .env.local (override), then optional server/.env (override)
// so both server/ and client/ can share a single gitignored root `.env.local`.
dotenv.config({ path: join(__dirname, '..', '.env') });
dotenv.config({ path: join(__dirname, '..', '.env.local'), override: true });
dotenv.config({ path: join(__dirname, '.env'), override: true });

import express from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import chatRouter from './routes/chat.js';
import sitesRouter from './routes/sites.js';
import weatherRouter from './routes/weather.js';
import searchRouter from './routes/search.js';
import forecastRouter from './routes/forecast.js';
import briefRouter from './routes/brief.js';
import validateRouter from './routes/validate.js';
import modelsRouter from './routes/models.js';
import liveRouter from './routes/live.js';
import observationsRouter from './routes/observations.js';
import pilotFeedRouter from './routes/pilotFeed.js';
import { requestTelemetryMiddleware, logTelemetry } from './utils/telemetry.js';
import { getCatalogStats } from './services/siteCatalog.js';
import { getFreeTierConfig } from './services/freeTier.js';

const app = express();
const PORT = process.env.PORT || 3001;

// Trust first proxy (Vercel / reverse proxy) so rate limiting uses real client IP
app.set('trust proxy', 1);

// Basic security headers
app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
});

// Middleware
app.use(cors({
    origin: process.env.NODE_ENV === 'production'
        ? ['https://canifly.me', 'https://www.canifly.me']
        : ['http://localhost:5173', 'http://localhost:3000']
}));
app.use(express.json({ limit: '500kb' }));

// Rate limiting (Global — strict 100/10m in production, generous 1000/10m in local dev/test)
const limiter = rateLimit({
    windowMs: 10 * 60 * 1000, // 10 minutes
    max: process.env.NODE_ENV === 'production' ? 100 : 1000,
    message: { error: 'Too many requests from this IP, please try again after 10 minutes' }
});
app.use(limiter);

// Structured request telemetry & correlation ID (`x-request-id`)
app.use(requestTelemetryMiddleware);

// API Routes
app.use('/api/chat', chatRouter);
app.use('/api/sites', sitesRouter);
app.use('/api/weather', weatherRouter);
app.use('/api/search', searchRouter);
app.use('/api/forecast', forecastRouter);
app.use('/api/brief', briefRouter);
app.use('/api/validate', validateRouter);
app.use('/api/models', modelsRouter);
app.use('/api/live', liveRouter);
app.use('/api/observations', observationsRouter);
app.use('/api/pilot-feed', pilotFeedRouter);

// Edge IP geolocation hint (0ms on Vercel production, zero stale localStorage)
app.get('/api/location', (req, res) => {
    const rawLat = req.headers['x-vercel-ip-latitude'];
    const rawLng = req.headers['x-vercel-ip-longitude'];
    const lat = rawLat != null ? Number(rawLat) : NaN;
    const lng = rawLng != null ? Number(rawLng) : NaN;

    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        const city = typeof req.headers['x-vercel-ip-city'] === 'string'
            ? decodeURIComponent(req.headers['x-vercel-ip-city'])
            : null;
        const region = typeof req.headers['x-vercel-ip-country-region'] === 'string'
            ? req.headers['x-vercel-ip-country-region']
            : null;
        res.setHeader('Cache-Control', 'no-store');
        return res.json({ detected: true, lat, lng, city, region, source: 'edge-geo' });
    }

    res.setHeader('Cache-Control', 'no-store');
    return res.json({ detected: false, source: 'none' });
});

// Health check
app.get('/api/health', (req, res) => {
    const catalog = getCatalogStats();
    const freeTier = getFreeTierConfig();
    res.json({
        status: 'ok',
        timestamp: new Date().toISOString(),
        gemini: !!process.env.GEMINI_API_KEY,
        freeTierEnabled: freeTier.enabled,
        freeTierDailyLimit: freeTier.dailyLimit,
        freeTierModel: freeTier.model,
        catalogCount: catalog.count,
        catalogWindVerified: catalog.windVerifiedCount,
        guideCount: catalog.guideCount,
        enrichedGuideCount: catalog.enrichedGuideCount,
        catalogSources: catalog.sources,
    });
});

// Global error handler
app.use((err, req, res, next) => {
    logTelemetry('http_unhandled_error', {
        reqId: req.reqId,
        method: req.method,
        path: req.path,
        error: err.message,
    }, 'error');

    // Strip stack traces and internal paths in production
    const isProd = process.env.NODE_ENV === 'production';
    res.status(500).json({
        error: isProd ? 'Internal server error' : (err.message || 'Internal server error'),
        reqId: req.reqId,
    });
});

if (process.env.NODE_ENV !== 'production' && process.env.NODE_ENV !== 'test') {
    app.listen(PORT, () => {
        console.log(`\n🪂 SkyPilot API running at http://localhost:${PORT}`);
        console.log(`   Gemini SDK: @google/genai (BYOK + live model discovery)`);
        console.log(`   Server fallback key: ${process.env.GEMINI_API_KEY ? '✅ configured' : '— BYOK mode'}\n`);
    });
}

export default app;
