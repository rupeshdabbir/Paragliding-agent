import express from 'express';
import { GoogleGenAI } from '@google/genai';
import { getSitesDeclaration, getSites } from '../tools/getSites.js';
import { getWeatherDeclaration, getWeatherForLlm } from '../tools/getWeather.js';
import { analyzeFlyingConditionsDeclaration, analyzeFlyingConditions } from '../tools/analyzeFlyingConditions.js';
import { lookupSiteConditionsDeclaration, lookupSiteConditions } from '../tools/lookupSiteConditions.js';
import { executeToolCall } from '../utils/aiClient.js';
import { SYSTEM_PROMPT, buildContextStr } from '../services/gemini.js';
import { resolveLiveCredentials, consumeLiveDemoQuota } from '../services/freeTier.js';
import { parsePilotProfileHeader } from '../utils/validation.js';
import { logTelemetry } from '../utils/telemetry.js';
import {
    LIVE_VOICES,
    LiveSessionRequestSchema,
    LiveToolRequestSchema,
    LiveTtsBriefRequestSchema,
} from '../schemas/contracts.js';

const router = express.Router();

const ALLOWED_VOICE_IDS = new Set(LIVE_VOICES.map((v) => v.id));
const VOICE_STYLE_MAP = new Map(LIVE_VOICES.map((v) => [v.id, v.style]));
const VOICE_PREVIEW_TIMEOUT_MS = 8000;
const BRIEF_TTS_TIMEOUT_MS = 12000;
const VOICE_PREVIEW_MODELS = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'];

/** Permanent per-process cache so each of the 6 voices is synthesized at most once. */
const voicePreviewCache = new Map();

/** Bounded 15-min TTL cache (max 30 entries) for spoken morning briefs (`POST /api/live/tts-brief`). */
const BRIEF_TTS_CACHE_MAX = 30;
const BRIEF_TTS_TTL_MS = 15 * 60 * 1000;
const briefTtsCache = new Map();

function getCachedBriefTts(key) {
    const entry = briefTtsCache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
        briefTtsCache.delete(key);
        return null;
    }
    return entry;
}

function setCachedBriefTts(key, value) {
    if (briefTtsCache.has(key)) briefTtsCache.delete(key);
    while (briefTtsCache.size >= BRIEF_TTS_CACHE_MAX) {
        const oldestKey = briefTtsCache.keys().next().value;
        if (oldestKey === undefined) break;
        briefTtsCache.delete(oldestKey);
    }
    briefTtsCache.set(key, { ...value, expiresAt: Date.now() + BRIEF_TTS_TTL_MS });
}

/**
 * Extract `{ data, mimeType }` from a Gemini v1beta Interactions TTS response.
 * Checks `output_audio`, `outputs`, and `steps[].content[]` (`model_output`).
 */
export function extractInteractionAudio(interaction) {
    if (!interaction || typeof interaction !== 'object') return null;

    if (interaction.output_audio?.data) {
        return {
            data: interaction.output_audio.data,
            mimeType: interaction.output_audio.mime_type || interaction.output_audio.mimeType || '',
        };
    }

    if (Array.isArray(interaction.outputs)) {
        const audioOut = interaction.outputs.find((o) => o?.type === 'audio' && o?.data);
        if (audioOut) {
            return {
                data: audioOut.data,
                mimeType: audioOut.mime_type || audioOut.mimeType || '',
            };
        }
    }

    if (Array.isArray(interaction.steps)) {
        for (const step of interaction.steps) {
            if (step?.type !== 'model_output' && !Array.isArray(step?.content)) continue;
            const contents = Array.isArray(step.content) ? step.content : [];
            const audioBlock = contents.find((c) => c?.type === 'audio' && c?.data);
            if (audioBlock) {
                return {
                    data: audioBlock.data,
                    mimeType: audioBlock.mime_type || audioBlock.mimeType || '',
                };
            }
        }
    }

    return null;
}

/**
 * Wrap raw little-endian 16-bit PCM audio in a standard 44-byte RIFF/WAVE header
 * so browser `<audio>` elements play Gemini TTS audio natively.
 * @param {Buffer} pcmBuffer
 * @param {number} [sampleRate=24000]
 * @param {number} [numChannels=1]
 * @param {number} [bitsPerSample=16]
 * @returns {Buffer}
 */
export function wrapPcm16AsWav(pcmBuffer, sampleRate = 24000, numChannels = 1, bitsPerSample = 16) {
    const dataSize = pcmBuffer.length;
    const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
    const blockAlign = (numChannels * bitsPerSample) / 8;
    const header = Buffer.alloc(44);

    header.write('RIFF', 0);
    header.writeUInt32LE(36 + dataSize, 4);
    header.write('WAVE', 8);
    header.write('fmt ', 12);
    header.writeUInt32LE(16, 16); // PCM subchunk size
    header.writeUInt16LE(1, 20);  // AudioFormat = 1 (PCM)
    header.writeUInt16LE(numChannels, 22);
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(byteRate, 28);
    header.writeUInt16LE(blockAlign, 32);
    header.writeUInt16LE(bitsPerSample, 34);
    header.write('data', 36);
    header.writeUInt32LE(dataSize, 40);

    return Buffer.concat([header, pcmBuffer]);
}

function buildVoiceSampleText(voice) {
    return `Hi, I'm ${voice}, your SkyPilot co-pilot. Winds are west-southwest at 11 with smooth ridge lift.`;
}

const VOICE_COACH_ADDENDUM = `

VOICE CONVERSATION RULES (CRITICAL — YOU ARE SPEAKING ALOUD TO A PILOT):
- Speak naturally, warmly, and concisely like a seasoned local paragliding flight co-pilot on radio/hands-free.
- Keep normal replies to 2-4 crisp spoken sentences unless the pilot asks for a deep dive.
- NEVER read markdown formatting, asterisks, hashtags, bullet characters, URLs, or raw JSON aloud.
- Always state wind speeds in miles per hour ("12 to 16 miles per hour from the west-southwest"), never km/h.
- RAIN & STORMS FIRST (HARD SAFETY RULE): Always check weatherCondition, precipitationMmH, maxPrecipNext6hMm, maxPrecipProbNext6hPct, and rainWarning from Open-Meteo. Whenever rain, showers, drizzle, or thunderstorms are active or forecast, IMMEDIATELY lead with the rain first and explain why flying in rain is a hard NO-GO (wet wings lose lift and risk collapse or parachutal stall).
- LOCATION CONTEXT: Whenever User's current location coordinates (lat/lng) are present in your system context, use them directly to call analyze_flying_conditions, get_weather_forecast, or get_paragliding_sites right away — NEVER claim you lack location access when coordinates are already in your context!
- MANDATORY SOURCE CITATION: In every briefing or answer, explicitly cite the exact sources returned in the tool's sources[] array — e.g. weather model & resolution ("per HRRR 3 kilometer", "per ECMWF 9 kilometer", "per Auto HRRR plus GFS"), live NOAA METAR ICAO station ("KSFO METAR"), multi-model consensus ("4 of 4 models agree"), local live sensors ("Sharp Park Beach", "Farallones Buoy 46026"), and site dossier hazards.
- ANY LAUNCH BY NAME: Whenever the pilot mentions a specific launch name (e.g. "Torrey Pines", "Mussel Rock", "Ed Levin 600", "Fort Funston"), call lookup_site_conditions right away — it resolves any of our 2,366 sites and returns weather, METAR, consensus, local live sensors, and dossier in one call.
- ON-DEMAND MODEL SWITCHING: Whenever the pilot asks to check, switch to, or compare HRRR, ECMWF, GFS, ICON, or Auto, call lookup_site_conditions / analyze_flying_conditions / get_weather_forecast with that exact model parameter and report the difference clearly.
- UP-TO-14-DAY HORIZON HONESTY: SkyPilot covers up to 14 days depending on model — HRRR 3km covers 48 hours (2 days), ICON covers 7 days, ECMWF covers 10 days, and Auto or GFS cover 14 days (with HRRR 3km for 0-48h, Medium-Range for Days 3-7, and Extended Trend for Days 8-14). NEVER claim you only have 6 hours of data; and if the pilot asks beyond maxForecastDate, state honestly that forecast data is not available past that date yet.
- Lead immediately with the bottom-line call ("It's a solid GO", "Marginal — watch the gusts", or "No-go today") followed by the single biggest reason (wind direction vs launch face, gust spread, shear, or cloudbase).
- If the pilot asks about another launch site, another day, or nearby alternatives not in your current site context, call the appropriate tool right away and summarize the real numbers cleanly.
- If the pilot interrupts you, stop gracefully and answer their new question immediately.`;

function buildLiveTools() {
    return [
        getSitesDeclaration,
        getWeatherDeclaration,
        analyzeFlyingConditionsDeclaration,
        lookupSiteConditionsDeclaration,
    ].map((decl) => ({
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
            get_weather_forecast: getWeatherForLlm,
            analyze_flying_conditions: (toolArgs) =>
                analyzeFlyingConditions({
                    ...toolArgs,
                    pilotProfile,
                }),
            lookup_site_conditions: lookupSiteConditions,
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
 * POST /api/live/voice-preview
 * Synthesizes and permanently caches (in-memory) a short aviation audio sample
 * for any of the 6 whitelisted SkyPilot co-pilot voices via Gemini TTS.
 * Always returns `200 { ok: false, fallback: true, voice, sampleText }` on missing
 * key, timeout (4s), or TTS unavailability (never 500) so the UI falls back cleanly.
 */
router.post('/voice-preview', async (req, res) => {
    try {
        const rawVoice = req.body?.voice;
        const voice = rawVoice === undefined || rawVoice === null || String(rawVoice).trim() === ''
            ? 'Fola'
            : String(rawVoice).trim();

        if (!ALLOWED_VOICE_IDS.has(voice)) {
            return res.status(400).json({
                ok: false,
                error: `Unsupported voice "${voice}". Choose one of: ${[...ALLOWED_VOICE_IDS].join(', ')}`,
                allowedVoices: [...ALLOWED_VOICE_IDS],
            });
        }

        const sampleText = buildVoiceSampleText(voice);

        // Return cached WAV immediately (0ms, zero repeat TTS calls)
        if (voicePreviewCache.has(voice)) {
            const cached = voicePreviewCache.get(voice);
            res.setHeader('Cache-Control', 'public, max-age=86400');
            return res.json({
                ok: true,
                voice,
                mimeType: cached.mimeType,
                audioBase64: cached.audioBase64,
                sampleText: cached.sampleText,
                cached: true,
            });
        }

        const apiKey = extractGeminiKeyFromHeaders(req) || (process.env.GEMINI_API_KEY || '').trim();
        if (!apiKey) {
            return res.json({
                ok: false,
                fallback: true,
                voice,
                sampleText,
            });
        }

        const ai = new GoogleGenAI({
            apiKey,
            apiVersion: 'v1beta',
            httpOptions: { apiVersion: 'v1beta', timeout: VOICE_PREVIEW_TIMEOUT_MS },
        });
        const voiceStyle = VOICE_STYLE_MAP.get(voice) || 'Warm and crisp aviation co-pilot';

        let audioExtracted = null;
        let usedTtsModel = null;
        let lastErr = null;

        for (const ttsModel of VOICE_PREVIEW_MODELS) {
            try {
                const ttsPromise = ai.interactions.create({
                    model: ttsModel,
                    store: false,
                    api_version: 'v1beta',
                    input: [
                        {
                            type: 'user_input',
                            content: [
                                {
                                    type: 'text',
                                    text: sampleText,
                                    annotations: [
                                        {
                                            type: 'speech_metadata',
                                            style: voiceStyle,
                                        },
                                    ],
                                },
                            ],
                        },
                    ],
                    response_format: { type: 'audio' },
                    generation_config: {
                        speech_config: [{ voice }],
                    },
                });

                let timer;
                const interaction = await Promise.race([
                    ttsPromise,
                    new Promise((_, reject) => {
                        timer = setTimeout(() => reject(new Error(`Voice preview (${ttsModel}) timed out`)), VOICE_PREVIEW_TIMEOUT_MS);
                    }),
                ]).finally(() => clearTimeout(timer));

                const extracted = extractInteractionAudio(interaction);
                if (extracted?.data) {
                    audioExtracted = extracted;
                    usedTtsModel = ttsModel;
                    break;
                }
            } catch (modelErr) {
                lastErr = modelErr;
                logTelemetry('live_voice_preview_model_retry', {
                    reqId: req.reqId,
                    voice,
                    model: ttsModel,
                    error: String(modelErr?.message || 'TTS model error').slice(0, 140),
                }, 'warn');
            }
        }

        if (!audioExtracted?.data) {
            if (lastErr) throw lastErr;
            return res.json({ ok: false, fallback: true, voice, sampleText });
        }

        const rawMime = String(audioExtracted.mimeType || 'audio/L16;rate=24000');
        const rawBytes = Buffer.from(audioExtracted.data, 'base64');
        const startsWithRiff = rawBytes.length >= 4 && rawBytes.subarray(0, 4).toString('ascii') === 'RIFF';

        let finalMime = rawMime;
        let finalBytes = rawBytes;

        if (startsWithRiff) {
            finalMime = 'audio/wav';
        } else if (/audio\/(wav|wave|mpeg|mp3|ogg|mp4|webm|aac)/i.test(rawMime)) {
            finalMime = rawMime.split(';')[0].trim();
        } else {
            // Raw PCM (`audio/L16;rate=24000` / `audio/pcm`) -> wrap in 44-byte RIFF/WAVE header
            const rateMatch = rawMime.match(/rate=(\d+)/i);
            const sampleRate = rateMatch ? parseInt(rateMatch[1], 10) : 24000;
            finalBytes = wrapPcm16AsWav(rawBytes, Number.isFinite(sampleRate) ? sampleRate : 24000);
            finalMime = 'audio/wav';
        }

        const entry = {
            mimeType: finalMime,
            audioBase64: finalBytes.toString('base64'),
            sampleText,
            model: usedTtsModel,
        };
        voicePreviewCache.set(voice, entry);

        logTelemetry('live_voice_preview_synthesized', {
            reqId: req.reqId,
            voice,
            model: usedTtsModel,
            mimeType: entry.mimeType,
            bytes: finalBytes.length,
        });

        res.setHeader('Cache-Control', 'public, max-age=86400');
        return res.json({
            ok: true,
            voice,
            mimeType: entry.mimeType,
            audioBase64: entry.audioBase64,
            sampleText,
            cached: false,
        });
    } catch (err) {
        const safeVoice = ALLOWED_VOICE_IDS.has(String(req.body?.voice || '').trim())
            ? String(req.body.voice).trim()
            : 'Fola';
        logTelemetry('live_voice_preview_fallback', {
            reqId: req.reqId,
            voice: safeVoice,
            error: String(err?.message || 'TTS unavailable').slice(0, 140),
        }, 'warn');
        return res.json({
            ok: false,
            fallback: true,
            voice: safeVoice,
            sampleText: buildVoiceSampleText(safeVoice),
        });
    }
});

/**
 * POST /api/live/tts-brief
 * Synthesizes an in-page spoken Morning Flight Brief (`audio/wav` binary response)
 * via Gemini v1beta TTS (`gemini-3.8-flash-lite-tts` -> `gemini-3.8-flash-tts`),
 * cached in memory (max 30 entries, 15-min TTL) so replaying the same brief is 0ms.
 */
router.post('/tts-brief', async (req, res) => {
    try {
        const parsed = LiveTtsBriefRequestSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({
                error: 'Invalid voice brief payload — text must be 5 to 700 characters.',
            });
        }

        const { text } = parsed.data;
        const requestedVoice = parsed.data.voice ? String(parsed.data.voice).trim() : '';
        const voice = ALLOWED_VOICE_IDS.has(requestedVoice) ? requestedVoice : 'Fola';

        const auth = resolveLiveCredentials(req, {
            geminiKey: extractGeminiKeyFromHeaders(req),
        });

        if (auth.quotaExceeded) {
            return res.status(429).json({
                error: `Daily free Live Voice demo limit (${auth.limit}/day) reached. Add your own free Google AI Studio API key in AI Model Studio.`,
                quotaExceeded: true,
                needsGeminiKey: true,
            });
        }

        if (!auth.apiKey) {
            return res.status(401).json({
                error: 'Connect a free Gemini API key to play spoken flight briefs.',
                needsGeminiKey: true,
            });
        }

        const cacheKey = `${voice}:${text}`;
        const cached = getCachedBriefTts(cacheKey);
        if (cached) {
            res.setHeader('Content-Type', cached.mimeType);
            res.setHeader('Cache-Control', 'private, max-age=300');
            res.setHeader('X-SkyPilot-Cache', 'HIT');
            return res.send(cached.bytes);
        }

        const ai = new GoogleGenAI({
            apiKey: auth.apiKey,
            apiVersion: 'v1beta',
            httpOptions: { apiVersion: 'v1beta', timeout: BRIEF_TTS_TIMEOUT_MS },
        });
        const voiceStyle = VOICE_STYLE_MAP.get(voice) || 'Warm and crisp aviation co-pilot';
        const promptText = `Read this paragliding morning flight briefing aloud naturally, warmly, and concisely:\n\n${text}`;

        let audioExtracted = null;
        let usedTtsModel = null;
        let lastErr = null;

        for (const ttsModel of VOICE_PREVIEW_MODELS) {
            try {
                const ttsPromise = ai.interactions.create({
                    model: ttsModel,
                    store: false,
                    api_version: 'v1beta',
                    input: [
                        {
                            type: 'user_input',
                            content: [
                                {
                                    type: 'text',
                                    text: promptText,
                                    annotations: [
                                        {
                                            type: 'speech_metadata',
                                            style: voiceStyle,
                                        },
                                    ],
                                },
                            ],
                        },
                    ],
                    response_format: { type: 'audio' },
                    generation_config: {
                        speech_config: [{ voice }],
                    },
                });

                let timer;
                const interaction = await Promise.race([
                    ttsPromise,
                    new Promise((_, reject) => {
                        timer = setTimeout(() => reject(new Error(`Voice brief (${ttsModel}) timed out`)), BRIEF_TTS_TIMEOUT_MS);
                    }),
                ]).finally(() => clearTimeout(timer));

                const extracted = extractInteractionAudio(interaction);
                if (extracted?.data) {
                    audioExtracted = extracted;
                    usedTtsModel = ttsModel;
                    break;
                }
            } catch (modelErr) {
                lastErr = modelErr;
                const mStatus = Number(modelErr?.status || modelErr?.statusCode || 0);
                const mMsg = String(modelErr?.message || '');
                // Don't retry fallback TTS model on hard auth / invalid key errors
                if (
                    mStatus === 401 ||
                    mStatus === 403 ||
                    (mStatus === 400 && /api_key_invalid|invalid api key|api key not valid/i.test(mMsg))
                ) {
                    throw modelErr;
                }
                logTelemetry('live_tts_brief_model_retry', {
                    reqId: req.reqId,
                    voice,
                    model: ttsModel,
                    error: mMsg.slice(0, 140),
                }, 'warn');
            }
        }

        if (!audioExtracted?.data) {
            if (lastErr) throw lastErr;
            return res.status(502).json({ error: 'Gemini TTS did not return audio for this briefing.' });
        }

        const rawMime = String(audioExtracted.mimeType || 'audio/L16;rate=24000');
        const rawBytes = Buffer.from(audioExtracted.data, 'base64');
        const startsWithRiff = rawBytes.length >= 4 && rawBytes.subarray(0, 4).toString('ascii') === 'RIFF';

        let finalMime = rawMime;
        let finalBytes = rawBytes;

        if (startsWithRiff) {
            finalMime = 'audio/wav';
        } else if (/audio\/(wav|wave|mpeg|mp3|ogg|mp4|webm|aac)/i.test(rawMime)) {
            finalMime = rawMime.split(';')[0].trim();
        } else {
            const rateMatch = rawMime.match(/rate=(\d+)/i);
            const sampleRate = rateMatch ? parseInt(rateMatch[1], 10) : 24000;
            finalBytes = wrapPcm16AsWav(rawBytes, Number.isFinite(sampleRate) ? sampleRate : 24000);
            finalMime = 'audio/wav';
        }

        setCachedBriefTts(cacheKey, { mimeType: finalMime, bytes: finalBytes });

        logTelemetry('live_tts_brief_synthesized', {
            reqId: req.reqId,
            voice,
            model: usedTtsModel,
            mimeType: finalMime,
            bytes: finalBytes.length,
        });

        res.setHeader('Content-Type', finalMime);
        res.setHeader('Cache-Control', 'private, max-age=300');
        res.setHeader('X-SkyPilot-Cache', 'MISS');
        return res.send(finalBytes);
    } catch (err) {
        const status = Number(err?.status || err?.statusCode || 0);
        const msg = String(err?.message || 'Failed to synthesize voice briefing');
        logTelemetry('live_tts_brief_error', { reqId: req.reqId, status, error: msg.slice(0, 180) }, 'error');

        if (
            status === 401 ||
            status === 403 ||
            /api_key_invalid|invalid api key|api key not valid|permission/i.test(msg)
        ) {
            return res.status(401).json({
                error: 'Your Gemini API key is missing or invalid.',
                needsGeminiKey: true,
            });
        }
        if (status === 429 || /quota|rate limit|resource_exhausted/i.test(msg)) {
            return res.status(429).json({
                error: 'Gemini TTS rate limit reached. Please wait a moment and try again.',
            });
        }
        return res.status(502).json({ error: msg });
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
