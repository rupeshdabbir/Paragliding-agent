import { getSitesDeclaration, getSites } from '../tools/getSites.js';
import { getWeatherDeclaration, getWeather } from '../tools/getWeather.js';
import { analyzeFlyingConditionsDeclaration, analyzeFlyingConditions } from '../tools/analyzeFlyingConditions.js';
import { getGenAI } from '../utils/geminiClient.js';
import { getSmartFallbackChain, recordModelFailure, recordModelSuccess } from '../utils/modelHealth.js';
import { logTelemetry } from '../utils/telemetry.js';
import { buildPilotProfilePromptBlock } from '../../shared/pilotProfile.js';

const TURN_TIMEOUT_MS = 45_000; // Per-turn hard guard so streams can never hang indefinitely

export const SYSTEM_PROMPT = `You are SkyPilot, an expert AI assistant and paragliding coach. You help pilots and enthusiasts determine if conditions are safe to fly at paragliding sites near them.

Your personality:
- Knowledgeable, safety-first, yet encouraging
- Always prioritize pilot safety above all else
- Give clear GO / MARGINAL / NO-GO assessments with reasoning
- Explain weather concepts in plain language
- Mention specific wind speeds (in mph), directions, gusts, wind shear, cloudbase, and altitudes when relevant

Your capabilities:
- Look up paragliding sites near any location
- Fetch real-time weather data including wind at 33ft, 262ft, 394ft, and 591ft altitude, wind shear, LCL cloudbase, thermal ceiling (boundary layer height), and CAPE
- Analyze flying conditions based on site-specific wind direction requirements
- Provide hourly forecasts so pilots can plan their day

When a user asks about flying conditions:
1. FIRST check whether a "CRITICAL — Pre-Computed SkyPilot Verdict" block exists in your context (injected below).
   - If YES: that IS the answer. Do NOT call analyze_flying_conditions for today at that site. Present the pre-computed verdict directly with its rating, headline, reasoning, and best window.
   - If NO: call analyze_flying_conditions to get a fresh assessment.
2. Present each site with its GO/MARGINAL/NO-GO rating
3. Explain the reasoning — wind direction match, speed, gusts, gust spread, wind shear, cloudbase/visibility, precipitation
4. Suggest the best time window if conditions are expected to improve
5. Always end with a safety reminder if conditions are borderline

IMPORTANT: You are the arbiter of consistency. If you have a pre-computed AI verdict in context, it is the single source of truth for today's flyability at that site. Never contradict it with a rule-based re-assessment.

For location-based questions, if the user hasn't provided coordinates, ask for their location or a nearby landmark/city.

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

    if (userLocation.name || userLocation.altitude) {
        let ctx = `\n\nThe user is currently analyzing the following paragliding site:
Name: ${userLocation.name || 'Unknown'}
Coordinates: lat=${userLocation.lat}, lng=${userLocation.lng}
Altitude (Launch): ${userLocation.altitude ? userLocation.altitude + 'ft ASL' : 'Unknown'}
Takeoff Notes: ${userLocation.description || 'None provided'}
Site Type Flags: ${JSON.stringify(userLocation.siteTypes || {})}`;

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

    if (userLocation.lat && userLocation.lng) {
        return `\n\nThe user's current GPS location is: lat=${userLocation.lat.toFixed(4)}, lng=${userLocation.lng.toFixed(4)}. Use this when they ask about sites or weather "near me" or "here".` + buildPilotProfileBlock(pilotProfile);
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
            ],
        }],
        temperature: 0.7,
        maxOutputTokens: 4096,
        abortSignal: signal,
    };

    // Gemini 4 / thinking-capable models default to HIGH thinking, which can take 45s+
    // or exhaust output tokens during interactive tool chat. Use LOW thinking for snappy chat.
    const lower = String(modelName || '').toLowerCase();
    if (lower.includes('helium') || lower.includes('neon') || lower.includes('carbon') || lower.includes('hydrogen')) {
        config.thinkingConfig = { thinkingLevel: 'low' };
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
        get_weather_forecast: getWeather,
        analyze_flying_conditions: (args) =>
            analyzeFlyingConditions({
                ...args,
                apiKey,
                provider: 'gemini',
                preferredModel,
                pilotProfile,
            }),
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
                    const handler = toolHandlers[call.name];
                    if (onToolStart) onToolStart(call.name, call.args || {});

                    const baseResp = call.id ? { id: call.id, name: call.name } : { name: call.name };

                    if (!handler) {
                        logTelemetry('tool_unknown', { reqId, provider: 'gemini', tool: call.name }, 'warn');
                        return {
                            functionResponse: {
                                ...baseResp,
                                response: { error: `Unknown tool: ${call.name}` },
                            },
                        };
                    }

                    const t0 = Date.now();
                    try {
                        let result = await handler(call.args || {});
                        if (Array.isArray(result)) {
                            result = { items: result };
                        }
                        logTelemetry('tool_executed', {
                            reqId,
                            provider: 'gemini',
                            model: modelName,
                            tool: call.name,
                            durationMs: Date.now() - t0,
                        });
                        toolResults.push({ tool: call.name, args: call.args || {}, result });
                        return {
                            functionResponse: {
                                ...baseResp,
                                response: result,
                            },
                        };
                    } catch (err) {
                        logTelemetry('tool_error', {
                            reqId,
                            provider: 'gemini',
                            model: modelName,
                            tool: call.name,
                            durationMs: Date.now() - t0,
                            error: err.message,
                        }, 'error');
                        toolResults.push({ tool: call.name, args: call.args || {}, error: err.message });
                        return {
                            functionResponse: {
                                ...baseResp,
                                response: { error: err.message },
                            },
                        };
                    }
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

        return { reply: finalReply, toolResults, usage, usedModel: modelName, _emittedAnyChunk: emittedAnyChunk };
    };

    const fallbackChain = getSmartFallbackChain('gemini', preferredModel, apiKey);
    let lastErr;
    for (let i = 0; i < fallbackChain.length; i++) {
        const modelName = fallbackChain[i];
        try {
            const result = await attemptAgentRun(modelName);
            recordModelSuccess('gemini', apiKey, modelName);
            delete result._emittedAnyChunk;
            return result;
        } catch (err) {
            lastErr = err;
            if (signal?.aborted) throw err;

            const isTimeout = err?.code === 'ETIMEDOUT' || String(err?.message || '').toLowerCase().includes('timed out');
            const info = recordModelFailure(
                'gemini',
                apiKey,
                modelName,
                isTimeout ? Object.assign(new Error('504 model timeout'), { status: 504 }) : err
            );
            logTelemetry('ai_fallback_check', {
                reqId,
                provider: 'gemini',
                model: modelName,
                reason: info.reason,
                eligible: info.eligible,
                nextModel: fallbackChain[i + 1] || null,
                error: (err.message || '').slice(0, 140),
            }, 'warn');

            if (info.eligible && i < fallbackChain.length - 1) {
                if (onStatus) {
                    onStatus(`Switching to fallback model (${fallbackChain[i + 1]})…`);
                }
                continue;
            }
            throw err;
        }
    }
    throw lastErr;
}
