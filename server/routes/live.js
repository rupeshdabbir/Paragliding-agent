import express from 'express';
import { GoogleGenAI } from '@google/genai';
import { getSitesDeclaration, getSites } from '../tools/getSites.js';
import { getWeatherDeclaration, getWeather } from '../tools/getWeather.js';
import { analyzeFlyingConditionsDeclaration, analyzeFlyingConditions } from '../tools/analyzeFlyingConditions.js';
import { executeToolCall } from '../utils/aiClient.js';
import { SYSTEM_PROMPT, buildContextStr } from '../services/gemini.js';
import { resolveLiveCredentials, consumeLiveDemoQuota } from '../services/freeTier.js';
import { parsePilotProfileHeader } from '../utils/validation.js';
import { logTelemetry } from '../utils/telemetry.js';
import {
    LIVE_VOICES,
    LiveSessionRequestSchema,
    LiveToolRequestSchema,
} from '../schemas/contracts.js';

const router = express.Router();

const VOICE_COACH_ADDENDUM = `

VOICE CONVERSATION RULES (CRITICAL — YOU ARE SPEAKING ALOUD TO A PILOT):
- Speak naturally, warmly, and concisely like a seasoned local paragliding flight co-pilot on radio/hands-free.
- Keep normal replies to 2-4 crisp spoken sentences unless the pilot asks for a deep dive.
- NEVER read markdown formatting, asterisks, hashtags, bullet characters, URLs, or raw JSON aloud.
- Always state wind speeds in miles per hour ("12 to 16 miles per hour from the west-southwest"), never km/h.
- Lead immediately with the bottom-line call ("It's a solid GO", "Marginal — watch the gusts", or "No-go today") followed by the single biggest reason (wind direction vs launch face, gust spread, shear, or cloudbase).
- If the pilot asks about another launch site, another day, or nearby alternatives not in your current site context, call the appropriate tool right away and summarize the real numbers cleanly.
- If the pilot interrupts you, stop gracefully and answer their new question immediately.`;

function buildLiveTools() {
    return [getSitesDeclaration, getWeatherDeclaration, analyzeFlyingConditionsDeclaration].map((decl) => ({
        type: 'function',
        name: decl.name,
        description: decl.description,
        parameters: decl.parameters,
    }));
}

/**
 * Extract the user's Gemini BYOK key from headers (supports `x-gemini-api-key` even when
 * the user's default text chat provider is Claude/OpenAI!).
 */
function extractGeminiKeyFromHeaders(req) {
    const headers = req?.headers || {};
    const directGemini = typeof headers['x-gemini-api-key'] === 'string' ? headers['x-gemini-api-key'].trim() : '';
    if (directGemini) return directGemini;
    const provider = String(headers['x-ai-provider'] || 'gemini').toLowerCase().trim();
    const genericKey = typeof headers['x-ai-api-key'] === 'string' ? headers['x-ai-api-key'].trim() : '';
    return provider === 'gemini' ? genericKey : '';
}

/**
 * GET /api/live/voices
 * Returns curated voice presets and live mode metadata for the Live Voice cockpit UI.
 */
router.get('/voices', (req, res) => {
    res.json({
        defaultVoice: 'Fola',
        voices: LIVE_VOICES,
        models: [
            {
                id: 'gemini-live-1',
                label: 'Live 1 (Standard)',
                badge: 'Free Tier · 20/day',
                description: 'Stable, responsive voice co-pilot with text barge-in, 70+ languages, and live SkyPilot tools.',
            },
            {
                id: 'gemini-live-duplex-1',
                label: 'Live Duplex (Preview)',
                badge: 'Natural Overlap',
                description: 'Full-duplex overlapping conversation with natural backchannels & effortless interruption (English).',
            },
        ],
    });
});

/**
 * POST /api/live/session
 * Creates a Gemini Live Interactions session (`v1beta`, `store: false`) with SkyPilot
 * site context & tools, mints a short-lived interaction-scoped ephemeral `auth_token`
 * for direct browser WebRTC, and NEVER exposes `GEMINI_API_KEY` to the browser.
 */
router.post('/session', async (req, res) => {
    try {
        const parsed = LiveSessionRequestSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({ error: 'Invalid live session request payload' });
        }

        const { model: requestedModel, voice, location, history } = parsed.data;
        const userGeminiKey = extractGeminiKeyFromHeaders(req);
        const auth = resolveLiveCredentials(req, {
            geminiKey: userGeminiKey,
            requestedModel,
        });

        if (auth.quotaExceeded) {
            return res.status(429).json({
                error: `Daily free Live Voice demo limit (${auth.limit}/day) reached. Add your own free Google AI Studio API key in AI Model Studio for 20 free live sessions/day.`,
                quotaExceeded: true,
                needsGeminiKey: true,
                limit: auth.limit,
            });
        }

        if (!auth.apiKey) {
            return res.status(401).json({
                error: 'Gemini Live Voice requires a free Google AI Studio API key (20 free sessions/day). Connect one in AI Model Studio.',
                needsGeminiKey: true,
            });
        }

        const pilotProfile = parsePilotProfileHeader(req);
        const contextStr = buildContextStr(location, pilotProfile);
        const systemInstruction = `${SYSTEM_PROMPT}${contextStr}${VOICE_COACH_ADDENDUM}`;

        // Pin v1beta explicitly — required for Live Interactions & Ephemeral Auth Tokens
        const ai = new GoogleGenAI({ apiKey: auth.apiKey, apiVersion: 'v1beta' });

        // Lowercase thinking_level on Live Interactions (`minimal` is rejected on Duplex 1 -> use `low`)
        const thinkingLevel = auth.model === 'gemini-live-duplex-1' ? 'low' : 'minimal';

        // Optional silent history seeding so voice picks up seamlessly from existing text chat
        const silentSeedLines = (history || [])
            .filter((h) => h?.content && String(h.content).trim())
            .map((h) => `${h.role === 'user' ? 'Pilot' : 'SkyPilot'}: ${String(h.content).trim().slice(0, 400)}`);

        /** @type {Record<string, any>} */
        const createParams = {
            model: auth.model,
            store: false,
            system_instruction: systemInstruction,
            tools: buildLiveTools(),
            generation_config: {
                thinking_level: thinkingLevel,
                // speech_config MUST be an array on Live Interactions
                speech_config: [{ voice: voice || 'Fola', language: 'en-US' }],
            },
            api_version: 'v1beta',
        };

        if (silentSeedLines.length > 0) {
            createParams.input = [
                {
                    type: 'text',
                    text: `Prior text conversation context (do not repeat verbatim, just remember it):\n${silentSeedLines.join('\n')}`,
                },
            ];
            createParams.input_mode = 'silent';
        }

        const t0 = Date.now();
        const interaction = await ai.interactions.create(createParams);
        if (!interaction?.id) {
            throw new Error('Gemini Live API did not return an interaction ID');
        }

        const tokenRes = await ai.interactions.authTokens.create(interaction.id, {
            api_version: 'v1beta',
        });
        const authToken = tokenRes?.auth_token;
        if (!authToken) {
            throw new Error('Gemini Live API did not return an ephemeral auth_token');
        }

        let quota = null;
        if (auth.sponsored) {
            quota = consumeLiveDemoQuota(req);
        }

        logTelemetry('live_session_created', {
            reqId: req.reqId,
            model: auth.model,
            voice,
            sponsored: auth.sponsored,
            hasSiteContext: Boolean(location?.name),
            durationMs: Date.now() - t0,
        });

        res.setHeader('Cache-Control', 'no-store');
        return res.json({
            interactionId: interaction.id,
            authToken,
            model: auth.model,
            voice,
            sponsored: auth.sponsored,
            maxDurationSec: auth.maxDurationSec,
            quotaRemaining: quota ? quota.remaining : null,
            quotaLimit: quota ? quota.limit : null,
        });
    } catch (err) {
        const status = Number(err?.status || err?.statusCode || 0);
        const msg = String(err?.message || 'Failed to start Gemini Live session');
        logTelemetry('live_session_error', { reqId: req.reqId, status, error: msg.slice(0, 180) }, 'error');

        if (status === 401 || status === 403 || /api_key_invalid|invalid api key|permission/i.test(msg)) {
            return res.status(401).json({
                error: 'Your Gemini API key was rejected for Gemini Live. Verify your key in AI Model Studio.',
                needsGeminiKey: true,
            });
        }
        if (status === 429 || /quota|rate limit|resource_exhausted/i.test(msg)) {
            return res.status(429).json({
                error: 'Gemini Live rate limit reached (Free Tier allows 5 RPM / 20 sessions/day on Live 1). Please wait a moment and try again.',
            });
        }
        return res.status(502).json({ error: msg });
    }
});

/**
 * POST /api/live/tool
 * Executes whitelisted SkyPilot domain tools when Gemini Live emits a `function_call`
 * over the WebRTC DataChannel, returning grounded mph wind/shear/site data cleanly.
 */
router.post('/tool', async (req, res) => {
    try {
        const parsed = LiveToolRequestSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({ error: 'Invalid or unsupported live tool call' });
        }

        const { name, args } = parsed.data;
        const pilotProfile = parsePilotProfileHeader(req);
        const toolResults = [];

        const toolHandlers = {
            get_paragliding_sites: getSites,
            get_weather_forecast: getWeather,
            analyze_flying_conditions: (toolArgs) =>
                analyzeFlyingConditions({
                    ...toolArgs,
                    pilotProfile,
                }),
        };

        const { ok, payload } = await executeToolCall({
            provider: 'gemini-live',
            model: 'gemini-live-1',
            name,
            args,
            toolHandlers,
            toolResults,
            reqId: req.reqId,
        });

        return res.json({ ok, name, result: payload });
    } catch (err) {
        console.error('[live/tool] Error:', err.message);
        return res.status(500).json({ ok: false, error: err.message });
    }
});

/**
 * POST /api/live/revoke
 * Best-effort revokes an active ephemeral auth token when a Live session closes.
 */
router.post('/revoke', async (req, res) => {
    try {
        const { interactionId, authToken } = req.body || {};
        if (!interactionId || !authToken) {
            return res.status(400).json({ error: 'interactionId and authToken are required' });
        }
        const userGeminiKey = extractGeminiKeyFromHeaders(req);
        const auth = resolveLiveCredentials(req, { geminiKey: userGeminiKey });
        if (!auth.apiKey) {
            return res.json({ revoked: false });
        }
        const ai = new GoogleGenAI({ apiKey: auth.apiKey, apiVersion: 'v1beta' });
        await ai.interactions.authTokens.delete(String(interactionId), String(authToken), {
            api_version: 'v1beta',
        }).catch(() => {});
        return res.json({ revoked: true });
    } catch {
        return res.json({ revoked: false });
    }
});

export default router;
