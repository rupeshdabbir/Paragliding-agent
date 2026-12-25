import express from 'express';
import { discoverProviderModels } from '../services/modelDiscovery.js';

const router = express.Router();

/**
 * POST /api/models
 * Dynamically discovers the latest chat-capable models from a cloud provider's
 * official `/models` API using the user's BYOK key (passed via `x-ai-api-key` header).
 * Falls back gracefully to the curated catalog when no key is provided.
 */
router.post('/', async (req, res) => {
    const provider = String(req.body?.provider || req.headers['x-ai-provider'] || 'gemini').toLowerCase().trim();
    const forceRefresh = Boolean(req.body?.forceRefresh);
    const apiKey = req.headers['x-ai-api-key'] || req.headers['x-gemini-api-key'] || null;

    try {
        const result = await discoverProviderModels(provider, apiKey, { forceRefresh });
        res.json(result);
    } catch (err) {
        const status = err.status || 500;
        console.warn(`[models] Discovery error for ${provider}:`, err.message);
        res.status(status).json({ error: err.message || 'Failed to discover provider models' });
    }
});

export default router;
