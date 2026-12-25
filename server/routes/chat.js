import express from 'express';
import { runProviderAgent } from '../utils/aiClient.js';
import { getSitesDeclaration, getSites } from '../tools/getSites.js';
import { getWeatherDeclaration, getWeather } from '../tools/getWeather.js';
import { analyzeFlyingConditionsDeclaration, analyzeFlyingConditions } from '../tools/analyzeFlyingConditions.js';
import { SYSTEM_PROMPT, buildContextStr } from '../services/gemini.js';
import { resolveProviderModel } from '../config/aiCatalog.js';
import { parseAIRequestHeaders, parsePilotProfileHeader } from '../utils/validation.js';

const router = express.Router();

const TOOL_DECLARATIONS = [
    getSitesDeclaration,
    getWeatherDeclaration,
    analyzeFlyingConditionsDeclaration,
];

// POST /api/chat
// Body: { message: string, history: Array, location?: {lat, lng} }
router.post('/', async (req, res) => {
    const { message, history = [], location = null } = req.body;

    if (!message || typeof message !== 'string') {
        return res.status(400).json({ error: 'message is required' });
    }

    // Hard truncate to prevent massive prompt-stuffing OOM attacks
    const safeMessage = message.slice(0, 2000);
    const safeHistory = Array.isArray(history) ? history.slice(-20) : [];

    const { provider, preferredModel, apiKey } = parseAIRequestHeaders(req);
    if (provider === 'webai') {
        return res.status(400).json({
            error: 'WebAI runs locally in your browser via aiOrchestrator and does not use /api/chat.',
        });
    }

    try {
        const pilotProfile = parsePilotProfileHeader(req);

        const contextStr = buildContextStr(location, pilotProfile);
        const systemPrompt = SYSTEM_PROMPT + contextStr;

        const normalizedHistory = safeHistory.map(m => ({
            role: m.role === 'user' ? 'user' : 'model',
            content: String(m.content || '').slice(0, 4000),
        }));

        const toolHandlers = {
            get_paragliding_sites: getSites,
            get_weather_forecast: getWeather,
            analyze_flying_conditions: (args) =>
                analyzeFlyingConditions({
                    ...args,
                    apiKey,
                    provider,
                    preferredModel,
                    pilotProfile,
                }),
        };

        const { reply, toolResults, usage, usedModel } = await runProviderAgent({
            provider,
            apiKey,
            preferredModel,
            userMessage: safeMessage,
            history: normalizedHistory,
            userLocation: location,
            pilotProfile,
            systemPrompt,
            toolDeclarations: TOOL_DECLARATIONS,
            toolHandlers,
        });

        res.json({ reply, toolResults, usage, usedModel });
    } catch (err) {
        console.error(`[chat] Error:`, err.message);
        const attemptedModel = resolveProviderModel(provider, preferredModel);

        res.status(500).json({
            error: err.message || 'Internal server error from AI service',
            usedModel: attemptedModel,
        });
    }
});

export default router;
