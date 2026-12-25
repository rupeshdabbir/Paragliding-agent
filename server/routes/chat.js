import express from 'express';
import { runProviderAgent } from '../utils/aiClient.js';
import { getSitesDeclaration, getSites } from '../tools/getSites.js';
import { getWeatherDeclaration, getWeather } from '../tools/getWeather.js';
import { analyzeFlyingConditionsDeclaration, analyzeFlyingConditions } from '../tools/analyzeFlyingConditions.js';
import { SYSTEM_PROMPT, buildContextStr } from '../services/gemini.js';
import { resolveProviderModel } from '../config/aiCatalog.js';
import { parseAIRequestHeaders, parsePilotProfileHeader } from '../utils/validation.js';
import { logTelemetry } from '../utils/telemetry.js';

const SSE_KEEPALIVE_MS = 12_000;

const router = express.Router();

const TOOL_DECLARATIONS = [
    getSitesDeclaration,
    getWeatherDeclaration,
    analyzeFlyingConditionsDeclaration,
];

const TOOL_STEP_LABELS = {
    get_paragliding_sites: 'Discovering nearby launch sites 🗺️',
    get_weather_forecast: 'Reading multi-altitude wind & soaring data ⛰️',
    analyze_flying_conditions: 'Evaluating launch alignment, shear & gusts 🪂',
};

function prepareChatContext(req) {
    const { message, history = [], location = null } = req.body || {};

    if (!message || typeof message !== 'string') {
        return { status: 400, error: 'message is required' };
    }

    const { provider, preferredModel, apiKey } = parseAIRequestHeaders(req);
    if (provider === 'webai') {
        return {
            status: 400,
            error: 'Local Browser AI runs in your browser via aiOrchestrator and does not use /api/chat.',
        };
    }

    const safeMessage = message.slice(0, 2000);
    const safeHistory = Array.isArray(history) ? history.slice(-20) : [];
    const pilotProfile = parsePilotProfileHeader(req);
    const contextStr = buildContextStr(location, pilotProfile);
    const systemPrompt = SYSTEM_PROMPT + contextStr;

    const normalizedHistory = safeHistory.map((m) => ({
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

    return {
        provider,
        preferredModel,
        apiKey,
        safeMessage,
        normalizedHistory,
        location,
        pilotProfile,
        systemPrompt,
        toolHandlers,
    };
}

// POST /api/chat (standard JSON response)
router.post('/', async (req, res) => {
    const ctx = prepareChatContext(req);
    if (ctx.error) return res.status(ctx.status).json({ error: ctx.error });

    try {
        const { reply, toolResults, usage, usedModel } = await runProviderAgent({
            provider: ctx.provider,
            apiKey: ctx.apiKey,
            preferredModel: ctx.preferredModel,
            userMessage: ctx.safeMessage,
            history: ctx.normalizedHistory,
            userLocation: ctx.location,
            pilotProfile: ctx.pilotProfile,
            systemPrompt: ctx.systemPrompt,
            toolDeclarations: TOOL_DECLARATIONS,
            toolHandlers: ctx.toolHandlers,
        });

        res.json({ reply, toolResults, usage, usedModel });
    } catch (err) {
        console.error('[chat] Error:', err.message);
        const attemptedModel = resolveProviderModel(ctx.provider, ctx.preferredModel);
        res.status(500).json({
            error: err.message || 'Internal server error from AI service',
            usedModel: attemptedModel,
        });
    }
});

// POST /api/chat/stream (Server-Sent Events: real-time tool status, keepalive heartbeat & live token streaming)
router.post('/stream', async (req, res) => {
    const ctx = prepareChatContext(req);
    if (ctx.error) return res.status(ctx.status).json({ error: ctx.error });

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    let closed = false;
    const streamAbort = new AbortController();
    const startMs = Date.now();

    // Note: on POST requests, `req` emits 'close' once the request body finishes reading in Node 18+.
    // Listen to `res.on('close')` guarded by `!res.writableEnded` to detect true client disconnects!
    res.on('close', () => {
        if (!res.writableEnded) {
            closed = true;
            streamAbort.abort(new Error('Client closed SSE stream'));
        }
    });

    const sendEvent = (eventName, payload) => {
        if (closed || res.writableEnded) return;
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    // Keepalive comment pings prevent proxies / browsers from idling out long tool+thinking turns
    const keepalive = setInterval(() => {
        if (!closed && !res.writableEnded) {
            res.write(': keepalive\n\n');
        }
    }, SSE_KEEPALIVE_MS);

    try {
        sendEvent('status', { step: 'Connecting to flight advisor ✨' });

        const result = await runProviderAgent({
            provider: ctx.provider,
            apiKey: ctx.apiKey,
            preferredModel: ctx.preferredModel,
            userMessage: ctx.safeMessage,
            history: ctx.normalizedHistory,
            userLocation: ctx.location,
            pilotProfile: ctx.pilotProfile,
            systemPrompt: ctx.systemPrompt,
            toolDeclarations: TOOL_DECLARATIONS,
            toolHandlers: ctx.toolHandlers,
            signal: streamAbort.signal,
            reqId: req.reqId,
            onToolStart: (toolName) => {
                sendEvent('status', {
                    tool: toolName,
                    step: TOOL_STEP_LABELS[toolName] || `Running ${toolName}…`,
                });
            },
            onStatus: (step) => {
                if (step) sendEvent('status', { step });
            },
            onChunk: (delta) => {
                if (delta) sendEvent('chunk', { delta });
            },
        });

        logTelemetry('chat_stream_done', {
            reqId: req.reqId,
            provider: ctx.provider,
            model: result.usedModel,
            tools: result.toolResults?.length || 0,
            durationMs: Date.now() - startMs,
        });
        sendEvent('done', result);
    } catch (err) {
        const attemptedModel = resolveProviderModel(ctx.provider, ctx.preferredModel);
        logTelemetry('chat_stream_error', {
            reqId: req.reqId,
            provider: ctx.provider,
            model: attemptedModel,
            durationMs: Date.now() - startMs,
            error: err.message,
        }, 'error');
        sendEvent('error', {
            error: err.message || 'Internal server error from AI service',
            usedModel: attemptedModel,
            reqId: req.reqId,
        });
    } finally {
        clearInterval(keepalive);
        if (!res.writableEnded) res.end();
    }
});

export default router;
