import express from 'express';
import { discoverProviderModels } from '../services/modelDiscovery.js';
import { AI_PROVIDERS } from '../config/aiCatalog.js';

const router = express.Router();

/**
 * POST /api/validate
 * Validates a BYOK API key via the provider's lightweight `/models` endpoint
 * (never burns billable inference tokens) AND returns the provider's live
 * discovered models in the same round-trip so the UI updates instantly.
 */
router.post('/', async (req, res) => {
    const { provider, apiKey } = req.body || {};

    if (!provider) {
        return res.status(400).json({ valid: false, error: 'Provider is required.' });
    }

    const normalizedProvider = String(provider).toLowerCase().trim();
    if (!AI_PROVIDERS[normalizedProvider]) {
        return res.status(400).json({ valid: false, error: `Unknown provider: ${provider}` });
    }

    // Local Browser AI requires no server API key
    if (normalizedProvider === 'webai') {
        const result = await discoverProviderModels('webai', null);
        return res.json({ valid: true, models: result.models, source: 'catalog' });
    }

    if (!apiKey || !String(apiKey).trim()) {
        return res.status(400).json({ valid: false, error: 'Provider and API key are required.' });
    }

    try {
        const discovered = await discoverProviderModels(normalizedProvider, apiKey, { forceRefresh: true });
        return res.json({
            valid: true,
            models: discovered.models,
            source: discovered.source,
            fetchedAt: discovered.fetchedAt,
        });
    } catch (err) {
        if (err.status === 401) {
            return res.json({ valid: false, error: err.message });
        }
        console.error(`[validate] Error checking ${normalizedProvider} key:`, err.message);
        return res.json({ valid: false, error: `Failed to validate key: ${err.message}` });
    }
});

export default router;
