/**
 * AI-powered flyability verdict service — 7-day weekly analysis & regional Morning Brief.
 * Uses a SINGLE LLM call to analyze the entire week at once, returning
 * a per-day verdict keyed by date.
 *
 * Supports: gemini (default), openai, grok, anthropic
 * Driven by shared/aiCatalog.js for model resolution & fallback chains.
 */
import NodeCache from 'node-cache';
import { getGenAI } from '../utils/geminiClient.js';
import {
    degreesToCardinal,
    getSiteWindScore,
    isWindSpeedFlyable,
    scoreFlyingConditions,
    describeWeatherCode,
} from '../utils/windUtils.js';
import {
    runWithSmartFallback,
    isProviderBusyError,
    formatProviderDisplayName,
    sanitizeProviderErrorMessage,
} from '../utils/aiClient.js';
import {
    parseWeeklyVerdictsJson,
    parseRegionalBriefJson,
} from '../schemas/contracts.js';
import {
    findCatalogSiteByIdOrCoords,
    getSiteGuide,
    formatSiteGuideForPrompt,
} from './siteCatalog.js';
import {
    buildPilotProfilePromptBlock,
    formatSupportedWindDirections,
    profileCacheKey,
    CERT_LABELS,
    STYLE_LABELS,
    normalizeFlyingStyle,
} from '../../shared/pilotProfile.js';

const VERDICT_CACHE_TTL_SEC = 6 * 60 * 60; // 6 hours
const BRIEF_CACHE_TTL_SEC = 2 * 60 * 60;   // 2 hours

const verdictCache = new NodeCache({
    stdTTL: VERDICT_CACHE_TTL_SEC,
    checkperiod: 600,
    maxKeys: 500,
    useClones: false,
});

const briefCache = new NodeCache({
    stdTTL: BRIEF_CACHE_TTL_SEC,
    checkperiod: 300,
    maxKeys: 200,
    useClones: false,
});

// ─── Provider-agnostic JSON completion ───────────────────────────────────────

const VERDICT_MODEL_TIMEOUT_MS = 10_000; // Hard per-model timeout so verdicts never hang >10s/model
const VERDICT_MAX_FALLBACK_ATTEMPTS = 3; // Cap cascade to 3 fast models (bounded <25s total)

async function withFallbackChain(provider, preferredModel, apiKey, fn, opts = {}) {
    const { output, usedModel, retries, fallbackUsed, statusNote } = await runWithSmartFallback({
        provider,
        preferredModel,
        apiKey,
        maxAttempts: opts.maxAttempts ?? VERDICT_MAX_FALLBACK_ATTEMPTS,
        attempt: fn,
    });
    return { ...output, usedModel, retries, fallbackUsed, statusNote };
}

/**
 * Race a promise against a hard timeout so a stalled upstream SDK call can never hang forever.
 */
function withTimeout(promise, ms, label = 'LLM request') {
    let timer;
    return Promise.race([
        promise,
        new Promise((_, reject) => {
            timer = setTimeout(() => {
                const err = new Error(`${label} timed out after ${Math.round(ms / 1000)}s`);
                err.name = 'TimeoutError';
                err.status = 504;
                reject(err);
            }, ms);
        }),
    ]).finally(() => clearTimeout(timer));
}

/**
 * Call any cloud provider with a prompt and return the model's response as a cleaned JSON string.
 */
async function callJsonLLM(prompt, provider = 'gemini', apiKey = null, opts = {}) {
    const temperature = opts.temperature ?? 0.2;
    const maxTokens = opts.maxTokens ?? 4096;
    const timeoutMs = opts.timeoutMs ?? VERDICT_MODEL_TIMEOUT_MS;
    const preferredModel = opts.preferredModel || opts.modelOverrides?.[provider] || null;

    // ── Gemini (Official @google/genai SDK — fast thinking + hard 10s per-model timeout) ─
    if (provider === 'gemini') {
        const ai = getGenAI(apiKey);
        return withFallbackChain('gemini', preferredModel, apiKey, async (modelName) => {
            const lower = String(modelName || '').toLowerCase();
            const config = {
                temperature,
                maxOutputTokens: maxTokens,
                responseMimeType: 'application/json',
                httpOptions: { timeout: timeoutMs },
                abortSignal: AbortSignal.timeout(timeoutMs + 1000),
            };
            // Gemini thinking models default to HIGH thinking (5-15s latency).
            // Use MINIMAL/LOW for fast structured JSON verdicts (~1-3s) per model family.
            if (lower.includes('2.5-flash')) {
                config.thinkingConfig = { thinkingBudget: 0 };
            } else if (lower.includes('helium') || /\b3\.\d+-flash/.test(lower) || lower.includes('3-flash')) {
                config.thinkingConfig = { thinkingLevel: 'MINIMAL' };
            } else if (lower.includes('neon') || lower.includes('carbon') || lower.includes('hydrogen') || lower.includes('3-pro')) {
                config.thinkingConfig = { thinkingLevel: 'LOW' };
            }

            const result = await withTimeout(
                ai.models.generateContent({
                    model: modelName,
                    contents: prompt,
                    config,
                }),
                timeoutMs + 1500,
                `Gemini (${modelName})`
            );
            const raw = typeof result?.text === 'string' ? result.text.trim() : '';
            return { raw, cleaned: stripFences(raw) };
        });
    }

    // ── OpenAI / Grok ─────────────────────────────────────────────────────────
    if (provider === 'openai' || provider === 'grok') {
        if (!apiKey) throw new Error(`Missing API key for ${provider}. Configure your key in Settings.`);
        const { default: OpenAI } = await import('openai');
        const BASE_URLS = { openai: undefined, grok: 'https://api.x.ai/v1' };
        const client = new OpenAI({ apiKey, baseURL: BASE_URLS[provider], timeout: timeoutMs, maxRetries: 0 });

        return withFallbackChain(provider, preferredModel, apiKey, async (modelName) => {
            console.log(`[aiVerdict] Calling ${provider} (${modelName}) for JSON completion…`);
            const response = await withTimeout(
                client.chat.completions.create({
                    model: modelName,
                    temperature,
                    max_tokens: maxTokens,
                    response_format: { type: 'json_object' },
                    messages: [
                        {
                            role: 'system',
                            content: 'You are an expert paragliding safety analyst. Always respond with valid JSON only — no markdown, no prose.',
                        },
                        { role: 'user', content: prompt },
                    ],
                }),
                timeoutMs + 1500,
                `${provider} (${modelName})`
            );
            const raw = response.choices[0]?.message?.content?.trim() || '';
            return { raw, cleaned: stripFences(raw) };
        });
    }

    // ── Anthropic ─────────────────────────────────────────────────────────────
    if (provider === 'anthropic') {
        if (!apiKey) throw new Error('Missing API key for Anthropic Claude. Configure your key in Settings.');
        const Anthropic = (await import('@anthropic-ai/sdk')).default;
        const client = new Anthropic({ apiKey, timeout: timeoutMs, maxRetries: 0 });

        return withFallbackChain('anthropic', preferredModel, apiKey, async (modelName) => {
            console.log(`[aiVerdict] Calling Anthropic (${modelName}) for JSON completion…`);
            const response = await withTimeout(
                client.messages.create({
                    model: modelName,
                    max_tokens: Math.min(maxTokens, 4096),
                    temperature,
                    system: 'You are an expert paragliding safety analyst. Always respond with a single valid JSON object — no markdown fences, no prose, no explanation before or after the JSON.',
                    messages: [{ role: 'user', content: prompt }],
                }),
                timeoutMs + 1500,
                `Anthropic (${modelName})`
            );
            const raw = response.content.filter(b => b.type === 'text').map(b => b.text).join('').trim();
            return { raw, cleaned: stripFences(raw) };
        });
    }

    throw new Error(`Unknown provider for JSON LLM: ${provider}`);
}

/**
 * Strip markdown code fences from a string.
 */
export function stripFences(raw) {
    return (raw || '')
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
}

// ─── Day summary builder ─────────────────────────────────────────────────────

/**
 * Build a compact per-day weather summary (daylight hours only).
 */
export function buildDaySummary(hours = [], date) {
    const daylight = hours.filter(h => {
        const hr = parseInt(h.time.slice(11, 13), 10);
        return hr >= 6 && hr <= 20;
    });
    if (daylight.length === 0) return `  ${date}: No data`;

    const avgWind = daylight.reduce((s, h) => s + (h.windSpeed10m || 0), 0) / daylight.length;
    const maxGust = Math.max(...daylight.map(h => h.windGusts || 0));
    const avgCloud = daylight.reduce((s, h) => s + (h.cloudCover || 0), 0) / daylight.length;
    const maxPrecip = Math.max(...daylight.map(h => h.precipitation || 0));
    const codes = daylight.map(h => h.weatherCode).filter(v => v != null && Number.isFinite(Number(v))).map(Number);
    const worstCond = codes.length > 0 ? describeWeatherCode(Math.max(...codes)) : null;
    const dirs = [...new Set(daylight.map(h => degreesToCardinal(h.windDirection || 0)))].join('/');

    const blhs = daylight.map(h => h.boundaryLayerHeight).filter(v => v != null);
    const maxBlhFt = blhs.length > 0 ? Math.round(Math.max(...blhs) * 3.28084) : null;
    const capes = daylight.map(h => h.cape).filter(v => v != null);
    const maxCape = capes.length > 0 ? Math.round(Math.max(...capes)) : null;
    const maxAloft180 = Math.max(...daylight.map(h => h.windSpeed180m || 0));
    const soaringExtra = [
        worstCond ? `wx ${worstCond}` : null,
        maxAloft180 > 0 ? `591ft wind up to ${Math.round(maxAloft180)} mph` : null,
        maxBlhFt != null ? `thermal top ~${maxBlhFt}ft` : null,
        maxCape != null ? `CAPE ${maxCape} J/kg` : null,
    ].filter(Boolean).join(', ');

    return `  ${date}: avg wind ${avgWind.toFixed(0)} mph from ${dirs}, max gusts ${maxGust.toFixed(0)} mph, cloud ${avgCloud.toFixed(0)}%, precip ${maxPrecip.toFixed(2)} mm/h${soaringExtra ? `, ${soaringExtra}` : ''}`;
}

// ─── Weekly verdict ───────────────────────────────────────────────────────────

/**
 * Get AI-generated flyability verdicts for a full 7-day period.
 * Returns a map of { [date]: verdict } for all available days.
 */
export async function getAiWeeklyVerdicts(
    site,
    weather,
    apiKey = null,
    pilotProfile = null,
    provider = 'gemini',
    preferredModel = null,
    precomputedDays = null,
    siteGuide = null
) {
    const today =
        weather?.current?.time?.slice(0, 10) ||
        weather?.hourly?.times?.[0]?.slice(0, 10) ||
        precomputedDays?.[0]?.date ||
        new Date().toISOString().slice(0, 10);
    const pKey = profileCacheKey(pilotProfile);
    const modelCachePart = preferredModel ? `_${preferredModel}` : '';
    const cacheKey = `week_${provider}${modelCachePart}_${Number(site?.lat || 0).toFixed(4)},${Number(site?.lng || 0).toFixed(4)},${today}_${pKey}`;

    const cached = verdictCache.get(cacheKey);
    if (cached) {
        const cachedVerdicts = { ...cached.verdicts };
        for (const date in cachedVerdicts) {
            cachedVerdicts[date] = { ...cachedVerdicts[date], _isCached: true, _cachedAt: cached.cachedAt };
        }
        return cachedVerdicts;
    }

    // Build compact per-day summaries from either precomputed `days` (POST /api/forecast/verdict)
    // or raw Open-Meteo `weather` (GET /api/forecast)
    let dates = [];
    let weekSummary = '';

    if (Array.isArray(precomputedDays) && precomputedDays.length > 0) {
        dates = precomputedDays.map((d) => d.date).filter(Boolean).sort();
        weekSummary = precomputedDays
            .map((d) => {
                const s = d.soaring || {};
                const extra = [
                    s.maxShearMph > 0 ? `shear +${s.maxShearMph}mph (${s.shearRisk})` : null,
                    s.avgCloudbaseAglFt != null ? `cloudbase ${s.avgCloudbaseAglFt}ft` : null,
                    s.maxBoundaryLayerFt != null ? `thermal top ~${s.maxBoundaryLayerFt}ft` : null,
                    s.maxCape != null ? `CAPE ${s.maxCape} J/kg` : null,
                ].filter(Boolean).join(', ');
                return `  ${d.date}: avg wind ${d.avgWindMph ?? 0} mph from ${d.dominantWindDirs || 'var'}, max gusts ${d.maxGustMph ?? 0} mph, cloud ${d.avgCloudPct ?? 0}%, precip ${d.maxPrecipMm ?? 0} mm/h, rule ${d.dayRating || 'MARGINAL'}${extra ? `, ${extra}` : ''}`;
            })
            .join('\n');
    } else {
        const hoursByDate = {};
        (weather?.hourly?.times || []).forEach((time, i) => {
            const date = time.slice(0, 10);
            if (!hoursByDate[date]) hoursByDate[date] = [];
            hoursByDate[date].push({
                time,
                windSpeed10m: weather.hourly.windSpeed10m?.[i],
                windSpeed180m: weather.hourly.windSpeed180m?.[i],
                windGusts: weather.hourly.windGusts?.[i],
                windDirection: weather.hourly.windDirection10m?.[i],
                cloudCover: weather.hourly.cloudCover?.[i],
                precipitation: weather.hourly.precipitation?.[i],
                weatherCode: weather.hourly.weatherCode?.[i],
                visibility: weather.hourly.visibility?.[i],
                boundaryLayerHeight: weather.hourly.boundaryLayerHeight?.[i],
                cape: weather.hourly.cape?.[i],
            });
        });

        dates = Object.keys(hoursByDate).sort();
        weekSummary = dates.map((d) => buildDaySummary(hoursByDate[d], d)).join('\n');
    }
    const windDirsKnown = site?.windDirectionsKnown !== false && Object.values(site?.windDirections || {}).some((v) => Number(v) >= 1);
    const windDirsSupported = windDirsKnown
        ? formatSupportedWindDirections(site.windDirections)
        : 'UNVERIFIED (launch aspect unknown — cap rating at MARGINAL and warn pilot to verify locally)';
    const resolvedGuide = siteGuide || getSiteGuide(site?.id || findCatalogSiteByIdOrCoords(site?.id, Number(site?.lat), Number(site?.lng))?.id);
    const localGuideBlock = formatSiteGuideForPrompt(site, resolvedGuide, 700);
    const pilotProfileBlock = buildPilotProfilePromptBlock(pilotProfile);

    const prompt = `You are an expert paragliding safety analyst. Produce concise, safety-first flyability verdicts for all ${dates.length} days.${pilotProfileBlock}

SITE: ${site.name || 'Unknown'} | Alt: ${site.altitude > 0 ? `${site.altitude}ft ASL` : 'Unknown'} | Types: ${JSON.stringify(site.siteTypes || {})} | Supported launch winds: ${windDirsSupported}
Notes: ${(site.description || 'None').slice(0, 220)}${localGuideBlock ? `\n${localGuideBlock}` : ''}

FORECAST (daylight 6am-8pm):
${weekSummary}

RULES:
- RAIN & STORMS FIRST: Whenever rain, showers, thunderstorms, or precip >= 0.3 mm/h appear in a day's forecast, IMMEDIATELY call out the rain/storm first in both the headline and reasoning and rate the day NO_GO (wet wings lose lift and risk collapse/parachutal stall).
- Days 1-2 (first two dates): concise 1-2 sentence reasoning (mention rain/storms first if present, wind speed, gusts/spread, direction alignment, shear/cloudbase, and any relevant local hazards/airspace/min-rating mismatch) + 0-2 short safetyNotes.
- Days 3-7: keep reasoning to ONE ultra-short sentence (<14 words) and empty safetyNotes [] to stay fast.
- If supported launch winds are UNVERIFIED, NEVER output rating "GO" (use "MARGINAL" or "NO_GO") and note unverified launch aspect.

Respond with ONLY valid JSON (no markdown):
{
  "days": [
    {
      "date": "YYYY-MM-DD",
      "siteMode": "thermaling" | "ridgeSoaring" | "sledRide" | "mixed" | "noFly",
      "siteModeLabel": "e.g. Ridge Soaring Day",
      "rating": "GO" | "MARGINAL" | "NO_GO",
      "confidence": "high" | "medium" | "low",
      "headline": "Short 6-10 word summary",
      "reasoning": "1-2 sentences (Days 1-2) or <14 words (Days 3-7)",
      "bestWindow": "e.g. 1pm-3pm or null",
      "safetyNotes": []
    }
  ]
}`;

    try {
        const { cleaned, usedModel, retries = 0, fallbackUsed = false, statusNote = null } = await callJsonLLM(prompt, provider, apiKey, {
            temperature: 0.2,
            maxTokens: 8192,
            preferredModel,
        });

        console.log(`[aiVerdict] Raw 7-day response (first 500):`, cleaned.slice(0, 500));

        if (!cleaned) {
            return buildFallbackWeekVerdicts(dates, 'Empty response from AI model', usedModel);
        }

        const validated = parseWeeklyVerdictsJson(cleaned);
        if (!validated.success) {
            console.error('[aiVerdict] Zod validation failed:', validated.error, '| raw:', cleaned.slice(0, 300));
            return buildFallbackWeekVerdicts(dates, validated.error, usedModel);
        }
        const parsed = validated.data;
        const aiStatus = {
            busy: false,
            retries,
            fallbackUsed,
            message: statusNote || null,
        };

        const verdicts = {};
        parsed.days.forEach(d => {
            if (d.date) {
                d.usedModel = usedModel;
                d._aiStatus = aiStatus;
                verdicts[d.date] = d;
            }
        });

        dates.forEach(date => {
            if (!verdicts[date]) {
                verdicts[date] = buildFallbackDayVerdict(date, 'No AI verdict returned for this date', usedModel, aiStatus);
            }
        });

        try {
            verdictCache.set(cacheKey, { verdicts, cachedAt: Date.now() });
        } catch {
            // ignore maxKeys eviction edge case
        }
        console.log(`[aiVerdict] Week verdicts for ${site.name} (${provider}/${usedModel}):`, Object.entries(verdicts).map(([d, v]) => `${d}:${v.rating}`).join(', '));
        return verdicts;
    } catch (err) {
        const busy = isProviderBusyError(err);
        const providerLabel = formatProviderDisplayName(provider);
        const cleanError = sanitizeProviderErrorMessage(err, provider);
        const aiStatus = {
            busy,
            retries: err?.retries ?? 0,
            fallbackUsed: Boolean(err?.fallbackUsed),
            message: busy
                ? `${providerLabel} API is busy — showing instant rule-based brief`
                : null,
        };

        console.error(`[aiVerdict] ${provider} 7-day call FAILED for`, site?.name, ':', cleanError);
        return buildFallbackWeekVerdicts(dates, cleanError, preferredModel || provider, aiStatus);
    }
}

// ─── Fallback builders ───────────────────────────────────────────────────────

function buildFallbackDayVerdict(date, errorMessage = null, usedModel = 'unknown', aiStatus = null) {
    const resolvedStatus = aiStatus || { busy: false, retries: 0, fallbackUsed: false, message: null };
    return {
        date,
        siteMode: 'unknown',
        siteModeLabel: 'Analysis Unavailable',
        rating: 'MARGINAL',
        confidence: 'low',
        headline: resolvedStatus.busy
            ? 'AI API is busy — showing instant flight rules.'
            : 'AI analysis unavailable — using basic rules.',
        reasoning: 'The AI analysis could not be completed. Refer to the hourly chart for rule-based conditions.',
        bestWindow: null,
        safetyNotes: ['Verify conditions with local pilots before flying.'],
        _fallback: true,
        _error: errorMessage || 'Unknown error',
        _aiStatus: resolvedStatus,
        usedModel,
    };
}

function buildFallbackWeekVerdicts(dates, errorMessage, usedModel = 'unknown', aiStatus = null) {
    console.error(`[aiVerdict] FALLBACK for entire week. Reason: ${errorMessage}`);
    const result = {};
    dates.forEach(date => { result[date] = buildFallbackDayVerdict(date, errorMessage, usedModel, aiStatus); });
    return result;
}

// ─── Regional comparative verdict ────────────────────────────────────────────

/**
 * Extract structured daylight summaries and deterministic rule ratings for each site.
 * Shared by Cloud LLM and Client WebAI.
 */
export function buildSiteBriefData(sitesData = []) {
    return sitesData.map(({ site, weather }) => {
        const today =
            weather.current?.time?.slice(0, 10) ||
            weather.hourly?.times?.[0]?.slice(0, 10) ||
            new Date().toISOString().slice(0, 10);

        const daylightIndices = [];
        (weather?.hourly?.times || []).forEach((t, idx) => {
            if (t.startsWith(today)) {
                const hr = parseInt(t.slice(11, 13), 10);
                if (hr >= 7 && hr <= 19) daylightIndices.push(idx);
            }
        });

        const avgWind = daylightIndices.length > 0
            ? daylightIndices.reduce((s, idx) => s + (weather.hourly.windSpeed10m?.[idx] || 0), 0) / daylightIndices.length
            : (weather.current?.windSpeed10m || 0);
        const maxGust = daylightIndices.length > 0
            ? Math.max(...daylightIndices.map(idx => weather.hourly.windGusts?.[idx] || 0))
            : (weather.current?.windGusts || 0);
        const dirs = daylightIndices.length > 0
            ? [...new Set(daylightIndices.map(idx => degreesToCardinal(weather.hourly.windDirection10m?.[idx] || 0)))].join('/')
            : (weather.current?.windDirection10m != null ? degreesToCardinal(weather.current.windDirection10m) : '');
        const windDirsSupported = formatSupportedWindDirections(site.windDirections);

        // Compute deterministic flyability across daylight hours (respecting wind direction, gusts, rain, visibility)
        let goCount = 0;
        let marginalCount = 0;
        let bestRunStart = null;
        let bestRunEnd = null;
        let maxRun = 0;
        let currentRun = 0;
        let runStart = null;
        let primaryIssue = null;

        let maxPrecipMm = 0;
        let worstWeatherCode = null;

        for (const idx of daylightIndices) {
            const windSpeed = weather.hourly.windSpeed10m?.[idx] ?? 0;
            const windGusts = weather.hourly.windGusts?.[idx] ?? 0;
            const windDir = weather.hourly.windDirection10m?.[idx] ?? 0;
            const cloudCover = weather.hourly.cloudCover?.[idx] ?? 0;
            const visibility = weather.hourly.visibility?.[idx] ?? 10000;
            const precipitation = weather.hourly.precipitation?.[idx] ?? 0;
            const weatherCode = weather.hourly.weatherCode?.[idx] ?? null;

            if (precipitation > maxPrecipMm) maxPrecipMm = precipitation;
            if (weatherCode != null && Number.isFinite(Number(weatherCode))) {
                const wc = Number(weatherCode);
                if (worstWeatherCode === null || wc > worstWeatherCode) worstWeatherCode = wc;
            }

            const windScore = getSiteWindScore(site.windDirections, windDir);
            const windCheck = isWindSpeedFlyable(windSpeed, windGusts, site.siteTypes);
            const cond = scoreFlyingConditions({ windScore, windCheck, cloudCover, visibility, precipitation, weatherCode });

            if (!primaryIssue && cond.issues.length > 0) {
                primaryIssue = cond.issues[0];
            }

            if (cond.rating === 'GO') {
                goCount++;
                if (currentRun === 0) runStart = weather.hourly.times[idx];
                currentRun++;
                if (currentRun > maxRun) {
                    maxRun = currentRun;
                    bestRunStart = runStart;
                    bestRunEnd = weather.hourly.times[idx];
                }
            } else {
                if (cond.rating === 'MARGINAL') marginalCount++;
                currentRun = 0;
            }
        }

        let ruleRating = 'NO_GO';
        if (daylightIndices.length === 0 && weather.current) {
            const windScore = getSiteWindScore(site.windDirections, weather.current.windDirection10m ?? 0);
            const windCheck = isWindSpeedFlyable(weather.current.windSpeed10m ?? 0, weather.current.windGusts ?? 0, site.siteTypes);
            const curPrecip = weather.current.precipitation ?? 0;
            const curCode = weather.current.weatherCode ?? null;
            maxPrecipMm = curPrecip;
            worstWeatherCode = curCode != null && Number.isFinite(Number(curCode)) ? Number(curCode) : null;
            const cond = scoreFlyingConditions({
                windScore,
                windCheck,
                cloudCover: weather.current.cloudCover ?? 0,
                visibility: weather.current.visibility ?? 10000,
                precipitation: curPrecip,
                weatherCode: curCode,
            });
            ruleRating = cond.rating;
            primaryIssue = cond.issues[0] || null;
        } else if (goCount >= daylightIndices.length * 0.5 && goCount > 0) {
            ruleRating = 'GO';
        } else if (goCount > 0 || marginalCount >= daylightIndices.length * 0.4) {
            ruleRating = 'MARGINAL';
        }

        const formatHr = (iso) => {
            if (!iso) return null;
            const hr = parseInt(iso.slice(11, 13), 10);
            if (hr === 0) return '12am';
            if (hr === 12) return '12pm';
            return hr < 12 ? `${hr}am` : `${hr - 12}pm`;
        };
        const bestWindow = bestRunStart && bestRunEnd
            ? `${formatHr(bestRunStart)} - ${formatHr(bestRunEnd)}`
            : (ruleRating === 'NO_GO' ? 'None' : 'Check hourly');

        return {
            name: site.name,
            lat: site.lat,
            lng: site.lng,
            altitude: site.altitude || 0,
            starred: !!site.starred,
            siteTypes: site.siteTypes || {},
            windDirections: site.windDirections || {},
            supportedDirectionsText: windDirsSupported,
            avgWindMph: Math.round(avgWind),
            maxGustMph: Math.round(maxGust),
            maxPrecipMm: Number(maxPrecipMm.toFixed(2)),
            weatherCondition: describeWeatherCode(worstWeatherCode),
            windDirsToday: dirs || degreesToCardinal(weather.current?.windDirection10m || 0),
            ruleRating,
            bestWindow,
            primaryIssue,
        };
    });
}

/**
 * Build deterministic baseline Regional Brief when no cloud API key is provided
 * (or to accompany raw data for client-side WebAI synthesis).
 */
export function buildRuleBasedRegionalBrief(sitesData = []) {
    const summaries = buildSiteBriefData(sitesData);
    if (summaries.length === 0) {
        return {
            regionHeadline: 'No paragliding sites found in your area.',
            siteOfDay: null,
            rankings: [],
            overallSafetyNote: 'Try broadening your search radius.',
            sitesSummary: [],
        };
    }

    const rankings = summaries.map((s, idx) => {
        const rating = s.ruleRating || 'NO_GO';
        const mode = rating === 'NO_GO'
            ? 'noFly'
            : (s.siteTypes?.ridgeSoaring && s.avgWindMph >= 10
                ? 'ridgeSoaring'
                : (s.siteTypes?.thermaling ? 'thermaling' : 'sledRide'));
        const issueNote = rating !== 'GO' && s.primaryIssue ? ` Caution: ${s.primaryIssue}.` : '';
        return {
            siteName: s.name,
            rank: idx + 1,
            rating,
            bestWindow: s.bestWindow || 'Check hourly',
            reasoning: `Daylight winds averaging ${s.avgWindMph} mph (gusts ${s.maxGustMph} mph) from ${s.windDirsToday}. Supported launch winds: ${s.supportedDirectionsText}.${issueNote}`,
            recommendedMode: mode,
            isStarred: s.starred,
        };
    });

    // Sort GO first, then MARGINAL, then NO_GO; tie-break by starred
    const ratingOrder = { GO: 0, MARGINAL: 1, NO_GO: 2 };
    rankings.sort((a, b) => {
        const rDiff = (ratingOrder[a.rating] ?? 2) - (ratingOrder[b.rating] ?? 2);
        if (rDiff !== 0) return rDiff;
        if (a.isStarred && !b.isStarred) return -1;
        if (!a.isStarred && b.isStarred) return 1;
        return 0;
    });
    rankings.forEach((r, i) => { r.rank = i + 1; });

    const top = rankings[0];
    const topSummary = summaries.find((s) => s.name === top.siteName) || summaries[0] || null;
    const topSiteObj = sitesData.find((d) => d.site?.name === top.siteName)?.site || sitesData[0]?.site || null;
    const regionalMaxPrecip = Math.max(...summaries.map((s) => Number(s.maxPrecipMm) || 0), 0);
    const hasRegionalRain = regionalMaxPrecip >= 0.5;
    return {
        regionHeadline: top.rating === 'GO'
            ? `Promising flying conditions today led by ${top.siteName}.`
            : top.rating === 'MARGINAL'
                ? `Marginal regional conditions today — monitor wind limits carefully at ${top.siteName}.`
                : hasRegionalRain
                    ? `No-Fly across nearby launches today — active rain up to ${Number(regionalMaxPrecip.toFixed(1))} mm/h.`
                    : `Unfavorable flying conditions across nearby launches today — wait for a cleaner window.`,
        siteOfDay: top.siteName,
        topPick: top ? {
            ...top,
            siteId: topSiteObj?.id || null,
            lat: topSummary?.lat ?? topSiteObj?.lat ?? null,
            lng: topSummary?.lng ?? topSiteObj?.lng ?? null,
            altitude: topSummary?.altitude ?? topSiteObj?.altitude ?? 0,
            avgWindMph: topSummary?.avgWindMph ?? null,
            maxGustMph: topSummary?.maxGustMph ?? null,
            maxPrecipMm: topSummary?.maxPrecipMm ?? 0,
            weatherCondition: topSummary?.weatherCondition ?? null,
            windDirsToday: topSummary?.windDirsToday || null,
        } : null,
        rankings,
        overallSafetyNote: hasRegionalRain
            ? 'Active rain / wet canopy hazard across the region — flying wet wings risks collapse and parachutal stall.'
            : 'Always verify live windsock and local pilot reports at launch before flying.',
        sitesSummary: summaries,
        usedModel: 'rule-based',
        aiGenerated: false,
        aiPowered: false,
        aiStatus: { busy: false, retries: 0, fallbackUsed: false, message: null },
    };
}

/**
 * Perform a comparative analysis across multiple sites to find the best options.
 */
export async function getRegionalComparativeVerdict(
    sitesData = [],
    apiKey = null,
    pilotProfile = null,
    provider = 'gemini',
    preferredModel = null
) {
    if (sitesData.length === 0) return { bestSite: null, rankings: [], sitesSummary: [] };

    const baseline = buildRuleBasedRegionalBrief(sitesData);

    // If no cloud API key or provider is client-side WebAI, return the baseline + sitesSummary
    // so the client can either display the baseline or run local WebAI synthesis.
    if (!apiKey || provider === 'webai') {
        return baseline;
    }

    const today =
        sitesData[0]?.weather?.current?.time?.slice(0, 10) ||
        sitesData[0]?.weather?.hourly?.times?.[0]?.slice(0, 10) ||
        new Date().toISOString().slice(0, 10);
    const sitesKey = baseline.sitesSummary.map((s) => `${s.name}:${s.starred ? 1 : 0}`).join('|');
    const bCacheKey = `brief_${provider}_${preferredModel || 'def'}_${today}_${profileCacheKey(pilotProfile)}_${sitesKey}`;
    const cachedBrief = briefCache.get(bCacheKey);
    if (cachedBrief) {
        return { ...cachedBrief, _isCached: true };
    }

    let pilotProfileBlock = '';
    if (pilotProfile && pilotProfile.certification) {
        const cert = CERT_LABELS[pilotProfile.certification] || pilotProfile.certification;
        const styleStr = normalizeFlyingStyle(pilotProfile.flyingStyle)
            .map(s => STYLE_LABELS[s] || s)
            .join(', ') || 'General';
        pilotProfileBlock = `\n\nPILOT PROFILE: This brief is for a ${cert} pilot focused on ${styleStr}. Weight site recommendations accordingly — prioritize calmer, more forgiving sites for beginners; technical, high-quality sites for advanced pilots.`;
    }

    const siteSummaries = baseline.sitesSummary.map(s => `SITE: ${s.name}
- Launch Altitude: ${s.altitude}ft ASL
- Supported Directions: ${s.supportedDirectionsText}
- Today's Summary: avg wind ${s.avgWindMph} mph from ${s.windDirsToday}, max gusts ${s.maxGustMph} mph, max precip ${s.maxPrecipMm ?? 0} mm/h${s.weatherCondition ? `, wx ${s.weatherCondition}` : ''} (Rule Rating: ${s.ruleRating})
- Site Types: ${JSON.stringify(s.siteTypes)}
${s.starred ? '- User Preference: This is a STARRED/FAVORITE site by the user.' : ''}`).join('\n---\n');

    const prompt = `You are an expert paragliding regional coordinator. Analyze the following paragliding sites and their conditions for TODAY to provide a ranked "Morning Brief" for pilots.${pilotProfileBlock}

Some sites are "STARRED/FAVORITE" by the user. While safety is the priority, give these sites extra consideration for "Site of the Day" if they are flyable (GO or MARGINAL).
RAIN & STORMS FIRST: Whenever active rain, showers, storms, or precip >= 0.3 mm/h affect the region, lead the Morning Headline and site explanations with the rain hazard and rate affected sites NO_GO (wet wings lose lift and risk collapse/parachutal stall).

SITES DATA:
${siteSummaries}

ANALYSIS TASK:
1. Identify the "Site of the Day" (the absolute best option).
2. Rank all sites from best to worst based on flight safety, quality (ridge soaring vs sled ride), and reliability of wind direction.
3. Provide a punchy "Morning Headline" for the whole region.
4. For EACH site, provide a 1-sentence "Why this rank?" explanation.

Respond with ONLY a valid JSON object:
{
  "regionHeadline": "e.g. 'Epic Ridge Soaring day at the coast; inland too gusty.'",
  "siteOfDay": "Site Name",
  "rankings": [
    {
      "siteName": "Site Name",
      "rank": 1,
      "rating": "GO" | "MARGINAL" | "NO_GO",
      "bestWindow": "e.g. 1pm-4pm",
      "reasoning": "1 sentence explanation",
      "recommendedMode": "ridgeSoaring" | "thermaling" | "sledRide" | "noFly"
    }
  ],
  "overallSafetyNote": "Important regional safety advisory"
}`;

    try {
        const { cleaned, usedModel, retries = 0, fallbackUsed = false, statusNote = null } = await callJsonLLM(prompt, provider, apiKey, {
            temperature: 0.1,
            maxTokens: 2000,
            preferredModel,
        });

        if (!cleaned) throw new Error('Empty AI response');

        const validated = parseRegionalBriefJson(cleaned);
        if (!validated.success) {
            throw new Error(validated.error);
        }
        const parsed = validated.data;
        parsed.usedModel = usedModel;
        parsed.aiGenerated = true;
        parsed.aiPowered = true;
        parsed.aiStatus = {
            busy: false,
            retries,
            fallbackUsed,
            message: statusNote || null,
        };
        parsed.sitesSummary = baseline.sitesSummary;
        parsed.topPick = baseline.topPick;

        if (parsed.rankings) {
            parsed.rankings = parsed.rankings.map(r => {
                const originalSite = sitesData.find(d => d.site?.name === r.siteName);
                if (originalSite?.site?.starred) {
                    return { ...r, isStarred: true };
                }
                return r;
            });
            const aiTop = parsed.rankings[0];
            if (aiTop) {
                const topSummary = baseline.sitesSummary.find((s) => s.name === aiTop.siteName) || baseline.sitesSummary[0] || null;
                const topSiteObj = sitesData.find((d) => d.site?.name === aiTop.siteName)?.site || sitesData[0]?.site || null;
                parsed.topPick = {
                    ...aiTop,
                    siteId: topSiteObj?.id || null,
                    lat: topSummary?.lat ?? topSiteObj?.lat ?? null,
                    lng: topSummary?.lng ?? topSiteObj?.lng ?? null,
                    altitude: topSummary?.altitude ?? topSiteObj?.altitude ?? 0,
                    avgWindMph: topSummary?.avgWindMph ?? null,
                    maxGustMph: topSummary?.maxGustMph ?? null,
                    windDirsToday: topSummary?.windDirsToday || null,
                };
            }
        }

        try {
            briefCache.set(bCacheKey, parsed);
        } catch {
            // Ignore maxKeys cache pressure
        }
        return parsed;
    } catch (err) {
        const busy = isProviderBusyError(err);
        const providerLabel = formatProviderDisplayName(provider);
        const cleanError = sanitizeProviderErrorMessage(err, provider);
        console.error(`[aiVerdict] Regional Brief FAILED (${provider}):`, cleanError);
        return {
            ...baseline,
            _error: cleanError,
            aiStatus: {
                busy,
                retries: err?.retries ?? 0,
                fallbackUsed: Boolean(err?.fallbackUsed),
                message: busy
                    ? `${providerLabel} API is busy — showing instant rule-based brief`
                    : null,
            },
        };
    }
}
