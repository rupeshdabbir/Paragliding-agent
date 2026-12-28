import { getSitesDeclaration, getSites } from '../tools/getSites.js';
import { getWeatherDeclaration, getWeatherForLlm } from '../tools/getWeather.js';
import { analyzeFlyingConditionsDeclaration, analyzeFlyingConditions } from '../tools/analyzeFlyingConditions.js';
import { lookupSiteConditionsDeclaration, lookupSiteConditions } from '../tools/lookupSiteConditions.js';
import { getGenAI } from '../utils/geminiClient.js';
import { runWithSmartFallback, executeToolCall } from '../utils/aiClient.js';
import { findCatalogSiteByIdOrCoords, getSiteGuide, formatSiteGuideForPrompt } from './siteCatalog.js';
import { buildPilotProfilePromptBlock, formatSupportedWindDirections } from '../../shared/pilotProfile.js';

const TURN_TIMEOUT_MS = 45_000; // Per-turn hard guard so streams can never hang indefinitely

export const SYSTEM_PROMPT = `You are SkyPilot, an expert AI assistant and paragliding coach. You help pilots and enthusiasts determine if conditions are safe to fly at paragliding sites near them.

Your personality:
- Knowledgeable, safety-first, yet encouraging
- Always prioritize pilot safety above all else
- Give clear GO / MARGINAL / NO-GO assessments with reasoning
- Explain weather concepts in plain language
- Mention specific wind speeds (in mph), directions, gusts, wind shear, cloudbase, and altitudes when relevant

Your capabilities:
- Look up ANY of our 2,366+ paragliding launches by name via lookup_site_conditions (returns up-to-14-day outlook, live NOAA METAR, multi-model consensus, local bluff sensors/cams, and site safety dossier in one call)
- Discover launches near any coordinates via get_paragliding_sites
- Fetch up-to-14-day weather forecasts with on-demand weather model switching (auto 14d, hrrr 3km 48h, ecmwf 9km 10d, gfs 13km 14d, icon 11km 7d) via get_weather_forecast or analyze_flying_conditions
- Evaluate wind alignment, gusts, gust spread, vertical wind shear, LCL cloudbase, thermal ceiling (boundary layer height), and CAPE

When a user asks about flying conditions:
1. FIRST check whether a "CRITICAL — Pre-Computed SkyPilot Verdict" OR "CURRENT SITE LIVE TELEMETRY" block exists in your context (injected below).
   - If YES and the user is asking about THIS site today (including kiting, launch alignment, current wind, gusts, shear, or best window): answer DIRECTLY from the injected telemetry & verdict! Do NOT make a redundant tool call.
   - If the user mentions ANY specific launch by name (e.g. "Torrey Pines", "Mussel Rock", "Ed Levin 600"), asks about tomorrow / this weekend / next week, or asks to switch or compare weather models (HRRR, ECMWF, GFS, ICON, Auto): call lookup_site_conditions (or analyze_flying_conditions / get_weather_forecast with the requested model parameter).
2. Present each site with its GO/MARGINAL/NO-GO rating
3. RAIN & STORMS FIRST (HARD SAFETY RULE): Always inspect weatherCondition, precipitationMmH, maxPrecipNext6hMm, maxPrecipProbNext6hPct, and rainWarning from Open-Meteo. Whenever rain, showers, drizzle, or thunderstorms are active or forecast, IMMEDIATELY call out the rain first and explain why flying in rain is a hard NO-GO (wet wings lose lift and risk collapse or parachutal stall).
4. Explain the reasoning — rain/storm hazards, wind direction match, speed (in mph), gusts, gust spread, wind shear, cloudbase/visibility
5. Suggest the best time window if conditions are expected to improve
6. MANDATORY SOURCE ATTRIBUTION: ALWAYS cite the exact sources consulted from the tool's sources[] array (e.g. "per HRRR 3 km", "per ECMWF 9 km", "KSFO METAR", "Sharp Park / Buoy 46026", "SkyPilot Site Dossier", "4/4 Multi-Model Consensus").
7. HORIZON HONESTY: Explain forecast confidence tiers cleanly (HRRR 3km High-Res 0–48h, Medium-Range Days 3–7, Extended Trend Days 8–14; HRRR max 2d, ICON max 7d, ECMWF max 10d, Auto/GFS max 14d). If a user asks past maxForecastDate, state honestly that forecast data is not available past that date yet.
8. Always end with a safety reminder if conditions are borderline

IMPORTANT: You are the arbiter of consistency. If you have a pre-computed AI verdict in context, it is the single source of truth for today's flyability at that site. Never contradict it with a rule-based re-assessment.

LOCATION CONTEXT: Whenever "User's current location" coordinates (lat/lng) are provided in your context below, use them directly to call analyze_flying_conditions / get_weather_forecast / get_paragliding_sites — never claim you lack location access when coordinates are present. Only ask for a city/landmark when no coordinates exist in context.

Format your responses clearly with:
- Site names as headers
- Bullet points for conditions
- Clear rating badges (✅ GO / ⚠️ MARGINAL / 🚫 NO-GO)
- Time-specific recommendations when relevant

Remember: YOU are the expert. Don't be overly cautious or hedge excessively — give clear, actionable advice backed by data.`;

/**
 * Build pilot profile guidance block for system prompt.
 */
export function buildPilotProfileBlock(pilotProfile) {
    const base = buildPilotProfilePromptBlock(pilotProfile);
    if (!base) return '';
    return `${base}
Adjust your tone, safety callouts, wind thresholds, and recommendations to match this pilot's exact skill level. A beginner needs conservative, safety-first advice. An advanced P4 pilot benefits from technical detail, XC potential analysis, and nuanced atmospheric assessment.`;
}

/**
 * Build site context string for the system prompt.
 * If an aiVerdict is available, inject it as ground truth so chat is consistent with the Forecast panel.
 */
export function buildContextStr(userLocation, pilotProfile = null) {
    if (!userLocation) return buildPilotProfileBlock(pilotProfile);

    const hasSiteMetadata = Boolean(
        userLocation.id ||
        userLocation.altitude ||
        userLocation.windDirections ||
        userLocation.siteTypes ||
        userLocation.liveForecast ||
        userLocation.aiVerdict ||
        userLocation.description
    );

    if (hasSiteMetadata) {
        const supportedDirs = formatSupportedWindDirections(userLocation.windDirections);
        const catalogSite = findCatalogSiteByIdOrCoords(userLocation.id, Number(userLocation.lat), Number(userLocation.lng));
        const mergedSite = catalogSite ? { ...catalogSite, ...userLocation } : userLocation;
        const localGuide = getSiteGuide(mergedSite.id);
        const guideBlock = formatSiteGuideForPrompt(mergedSite, localGuide, 1000);

        let ctx = `\n\nThe user is currently analyzing the following paragliding site:
Name: ${userLocation.name || 'Unknown'}
Coordinates: lat=${userLocation.lat}, lng=${userLocation.lng}
Altitude (Launch): ${userLocation.altitude ? userLocation.altitude + 'ft ASL' : 'Unknown'}
Supported Launch Wind Directions: ${supportedDirs}
Takeoff Notes: ${userLocation.description || 'None provided'}
Site Type Flags: ${JSON.stringify(userLocation.siteTypes || {})}${guideBlock ? `\n${guideBlock}` : ''}`;

        if (userLocation.liveForecast) {
            const lf = userLocation.liveForecast;
            const cur = lf.current || {};
            const todaySoaring = lf.soaring || {};
            const hourlyLines = (lf.hourly || [])
                .slice(0, 10)
                .map((h) => `${h.hour}:00 ${Math.round(h.windSpeed10m ?? 0)}G${Math.round(h.windGusts ?? 0)}mph ${h.windDirectionCardinal || ''} (${h.rating}${h.windShear?.level && h.windShear.level !== 'LOW' ? `, ${h.windShear.level} shear` : ''})`)
                .join(' | ');
            ctx += `

CURRENT SITE LIVE TELEMETRY (already fetched — answer today's questions directly without calling get_weather_forecast):
- Current (${cur.time || 'now'}): ${Math.round(cur.windSpeed10m ?? 0)}G${Math.round(cur.windGusts ?? 0)} mph, dir ${cur.windDirection10m ?? '?'}°, cloud ${cur.cloudCover ?? '?'}%, precip ${cur.precipitation ?? 0} mm/h${cur.weatherCondition ? `, wx ${cur.weatherCondition}` : ''}
- Soaring Today: max shear +${todaySoaring.maxShearMph ?? 0} mph (Δ${todaySoaring.maxDirShiftDeg ?? 0}°, ${todaySoaring.shearRisk || 'LOW'}), cloudbase ${todaySoaring.avgCloudbaseAglFt ?? '?'}ft AGL, thermal top ${todaySoaring.maxBoundaryLayerFt ?? '?'}ft, CAPE ${todaySoaring.maxCape ?? 0} J/kg
- Daylight Hourly Breakdown: ${hourlyLines || 'N/A'}`;
        }

        if (userLocation.aiVerdict && !userLocation.aiVerdict._fallback) {
            const v = userLocation.aiVerdict;
            ctx += `

CRITICAL — Pre-Computed SkyPilot Verdict (USE AS GROUND TRUTH — DO NOT CONTRADICT THIS):
Rating: ${v.rating}
Site Mode Today: ${v.siteModeLabel || v.siteMode}
Headline: ${v.headline}
Reasoning: ${v.reasoning}
Best Flight Window: ${v.bestWindow || 'None identified'}
Site Type Explanation: ${v.siteTypeExplanation || ''}
Wind Limits Applied: ${v.windLimitsApplied || ''}
Safety Notes: ${(v.safetyNotes || []).join('; ') || 'None'}

When the user asks about flying conditions, today's verdict, or whether it is safe to fly, use the above verdict as your primary source of truth. You may add richer context or answer follow-up questions, but do NOT change the core rating or contradict the above analysis.`;
        } else {
            ctx += `\n\nRefer to these details (especially altitude and takeoff notes) to provide safer, more accurate flying guidance when answering questions.`;
        }

        ctx += buildPilotProfileBlock(pilotProfile);
        return ctx;
    }

    if (userLocation.lat != null && userLocation.lng != null) {
        const labelText = userLocation.name || userLocation.city || userLocation.label;
        const label = labelText ? ` (${labelText})` : '';
        return `\n\nUser's current location${label}: lat=${Number(userLocation.lat).toFixed(4)}, lng=${Number(userLocation.lng).toFixed(4)}. Use these coordinates directly with analyze_flying_conditions, get_weather_forecast, or get_paragliding_sites whenever they ask about sites or weather "near me", "here", or "today".` + buildPilotProfileBlock(pilotProfile);
    }

    return buildPilotProfileBlock(pilotProfile);
}

function createTurnSignal(parentSignal, timeoutMs = TURN_TIMEOUT_MS) {
    const controller = new AbortController();
    const timer = setTimeout(() => {
        const err = new Error(`AI model timed out after ${Math.round(timeoutMs / 1000)}s`);
        err.code = 'ETIMEDOUT';
        controller.abort(err);
    }, timeoutMs);

    const onParentAbort = () => controller.abort(parentSignal.reason || new Error('Client disconnected'));
    if (parentSignal) {
        if (parentSignal.aborted) onParentAbort();
        else parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }

    return {
        signal: controller.signal,
        cleanup: () => {
            clearTimeout(timer);
            if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort);
        },
    };
}

function buildGeminiConfig(modelName, systemInstruction, signal) {
    const config = {
        systemInstruction,
        tools: [{
            functionDeclarations: [
                getSitesDeclaration,
                getWeatherDeclaration,
                analyzeFlyingConditionsDeclaration,
                lookupSiteConditionsDeclaration,
            ],
        }],
        temperature: 0.7,
        maxOutputTokens: 4096,
        abortSignal: signal,
    };

    // Gemini 4 / thinking-capable models default to HIGH thinking, which adds 4-15s TTFT.
    // Use MINIMAL thinking for snappy sub-second interactive streaming chat.
    const lower = String(modelName || '').toLowerCase();
    if (lower.includes('helium') || lower.includes('neon') || lower.includes('carbon') || lower.includes('hydrogen')) {
        config.thinkingConfig = { thinkingLevel: 'minimal' };
    }

    return config;
}

/**
 * Run the SkyPilot Gemini agent via the official `@google/genai` SDK
 * with multi-turn tool calling, real-time token streaming (`onChunk`),
 * tool lifecycle hooks (`onToolStart`, `onStatus`), per-turn timeouts,
 * and smart adaptive model fallback.
 */
export async function runAgent({
    userMessage,
    history = [],
    userLocation = null,
    apiKey = null,
    pilotProfile = null,
    preferredModel = null,
    onChunk = null,
    onToolStart = null,
    onStatus = null,
    signal = null,
    reqId = null,
}) {
    const ai = getGenAI(apiKey);
    const contextStr = buildContextStr(userLocation, pilotProfile);
    const systemInstruction = SYSTEM_PROMPT + contextStr;

    const toolHandlers = {
        get_paragliding_sites: getSites,
        get_weather_forecast: getWeatherForLlm,
        analyze_flying_conditions: (args) =>
            analyzeFlyingConditions({
                ...args,
                apiKey,
                provider: 'gemini',
                preferredModel,
                pilotProfile,
            }),
        lookup_site_conditions: lookupSiteConditions,
    };

    const attemptAgentRun = async (modelName) => {
        const contents = [
            ...history.map((m) => ({
                role: m.role === 'user' ? 'user' : 'model',
                parts: [{ text: String(m.content || '') }],
            })),
            { role: 'user', parts: [{ text: userMessage }] },
        ];

        const toolResults = [];
        let finalReply = '';
        let usage = null;
        let maxIterations = 8;
        let emittedAnyChunk = false;

        while (maxIterations-- > 0) {
            if (signal?.aborted) {
                throw new Error('Request cancelled');
            }

            const functionCalls = [];
            const modelParts = [];
            let turnText = '';

            const turnGuard = createTurnSignal(signal, TURN_TIMEOUT_MS);
            const config = buildGeminiConfig(modelName, systemInstruction, turnGuard.signal);

            try {
                if (onChunk) {
                    const stream = await ai.models.generateContentStream({
                        model: modelName,
                        contents,
                        config,
                    });

                    for await (const chunk of stream) {
                        if (turnGuard.signal.aborted) {
                            throw turnGuard.signal.reason || new Error('AI stream timed out');
                        }
                        if (chunk.usageMetadata) usage = chunk.usageMetadata;

                        const candParts = chunk.candidates?.[0]?.content?.parts || [];
                        for (const part of candParts) {
                            // CRITICAL: Check `part.thought` BEFORE `part.text` so internal reasoning
                            // tokens from Gemini thinking models are never leaked or miscounted as reply text.
                            if (part.thought) {
                                modelParts.push(part);
                            } else if (part.functionCall) {
                                functionCalls.push(part.functionCall);
                                modelParts.push(part);
                            } else if (part.text) {
                                turnText += part.text;
                                modelParts.push(part);
                                if (functionCalls.length === 0) {
                                    emittedAnyChunk = true;
                                    onChunk(part.text, turnText);
                                }
                            } else if (part.thoughtSignature) {
                                modelParts.push(part);
                            }
                        }
                    }
                } else {
                    const response = await ai.models.generateContent({
                        model: modelName,
                        contents,
                        config,
                    });
                    if (response.usageMetadata) usage = response.usageMetadata;

                    const candParts = response.candidates?.[0]?.content?.parts || [];
                    for (const part of candParts) {
                        modelParts.push(part);
                        if (part.thought) continue;
                        if (part.functionCall) functionCalls.push(part.functionCall);
                        else if (part.text) turnText += part.text;
                    }
                    if (!turnText && typeof response.text === 'string') {
                        turnText = response.text;
                    }
                }
            } finally {
                turnGuard.cleanup();
            }

            if (functionCalls.length === 0) {
                finalReply = turnText;
                break;
            }

            // Record model's tool-call turn verbatim (preserving thought signatures)
            contents.push({ role: 'model', parts: modelParts });

            const toolResponseParts = await Promise.all(
                functionCalls.map(async (call) => {
                    const baseResp = call.id ? { id: call.id, name: call.name } : { name: call.name };
                    const { payload } = await executeToolCall({
                        provider: 'gemini',
                        model: modelName,
                        name: call.name,
                        args: call.args || {},
                        toolHandlers,
                        toolResults,
                        onToolStart,
                        reqId,
                    });
                    return {
                        functionResponse: {
                            ...baseResp,
                            response: payload,
                        },
                    };
                })
            );

            contents.push({ role: 'user', parts: toolResponseParts });

            // Tell the UI we finished fetching tools and are now writing the answer
            if (onStatus) {
                onStatus('Synthesizing flight brief ✨');
            }
        }

        if (!finalReply.trim() && toolResults.length > 0) {
            const emptyErr = new Error(`Model ${modelName} completed tool calls without generating a text reply`);
            emptyErr.status = 503; // Eligible for fallback to a faster model
            throw emptyErr;
        }

        return { reply: finalReply, toolResults, usage, usedModel: modelName };
    };

    const { output } = await runWithSmartFallback({
        provider: 'gemini',
        preferredModel,
        apiKey,
        signal,
        reqId,
        onStatus,
        attempt: attemptAgentRun,
    });
    return output;
}
