/**
 * Runtime Zod Contract Schemas for SkyPilot Server
 *
 * Eliminates brittle `JSON.parse()` assumptions on LLM outputs and HTTP payloads.
 * Every AI JSON verdict (7-day forecast + regional brief) and chat request is
 * validated & safely normalized through these schemas.
 */

import { z } from 'zod';

const RatingEnum = z
    .string()
    .transform((v) => {
        const up = v.trim().toUpperCase().replace(/[\s-]+/g, '_');
        if (up === 'GO' || up === 'MARGINAL' || up === 'NO_GO') return up;
        if (up.includes('NO')) return 'NO_GO';
        if (up.includes('MARG')) return 'MARGINAL';
        return 'MARGINAL';
    });

export const AiDayVerdictSchema = z.object({
    date: z.string().min(8),
    siteMode: z.string().catch('unknown').default('unknown'),
    siteModeLabel: z.string().catch('Conditions Summary').default('Conditions Summary'),
    rating: RatingEnum.catch('MARGINAL'),
    confidence: z.enum(['high', 'medium', 'low']).catch('medium').default('medium'),
    headline: z.string().min(1).catch('Review hourly wind details before launching.'),
    reasoning: z.string().min(1).catch('See hourly wind and soaring metrics below.'),
    bestWindow: z.union([z.string(), z.null()]).catch(null).default(null),
    safetyNotes: z.array(z.string()).catch([]).default([]),
}).passthrough();

export const WeeklyVerdictsResponseSchema = z.object({
    days: z.array(AiDayVerdictSchema).min(1),
});

export const RegionalSiteRankingSchema = z.object({
    siteName: z.string().min(1),
    rank: z.coerce.number().int().positive().catch(1),
    rating: RatingEnum.catch('MARGINAL'),
    bestWindow: z.string().catch('Check hourly').default('Check hourly'),
    reasoning: z.string().catch('').default(''),
    recommendedMode: z.string().catch('sledRide').default('sledRide'),
    isStarred: z.boolean().optional(),
}).passthrough();

export const RegionalBriefResponseSchema = z.object({
    regionHeadline: z.string().min(1),
    siteOfDay: z.union([z.string(), z.null()]).catch(null).default(null),
    rankings: z.array(RegionalSiteRankingSchema).default([]),
    overallSafetyNote: z.string().catch('Always verify live windsock and local pilot reports at launch.').default('Always verify live windsock and local pilot reports at launch.'),
}).passthrough();

export const ChatHistoryItemSchema = z.object({
    role: z.string().default('user'),
    content: z.any().transform((v) => String(v ?? '').slice(0, 4000)),
});

export const ChatRequestBodySchema = z.object({
    message: z.string().trim().min(1, 'message is required').max(2000),
    history: z.array(ChatHistoryItemSchema).catch([]).default([]).transform((arr) => arr.slice(-20)),
    location: z.any().nullable().optional().default(null),
});

export const LIVE_MODELS = ['gemini-live-1', 'gemini-live-duplex-1'];

export const LIVE_VOICES = [
    { id: 'Fola', label: 'Fola', style: 'Warm & Crisp (Default)' },
    { id: 'Kore', label: 'Kore', style: 'Calm & Technical' },
    { id: 'Puck', label: 'Puck', style: 'Upbeat Soaring Coach' },
    { id: 'Aoede', label: 'Aoede', style: 'Smooth & Articulate' },
    { id: 'Charon', label: 'Charon', style: 'Deep Flight Dispatch' },
    { id: 'Fenrir', label: 'Fenrir', style: 'Concise & Direct' },
];

export const LiveSessionRequestSchema = z.object({
    model: z.enum(['gemini-live-1', 'gemini-live-duplex-1']).catch('gemini-live-1').default('gemini-live-1'),
    voice: z.string().trim().min(1).max(40).catch('Fola').default('Fola'),
    location: z.any().nullable().optional().default(null),
    history: z.array(ChatHistoryItemSchema).catch([]).default([]).transform((arr) => arr.slice(-6)),
});

export const LiveToolRequestSchema = z.object({
    name: z.enum(['get_paragliding_sites', 'get_weather_forecast', 'analyze_flying_conditions']),
    args: z.record(z.string(), z.any()).catch({}).default({}),
});

const SkillRatingEnum = z
    .string()
    .nullable()
    .optional()
    .transform((v) => {
        if (!v) return null;
        const up = String(v).trim().toUpperCase();
        if (/^P[1-5]$/.test(up)) return up;
        const match = up.match(/\bP([1-5])\b/);
        return match ? `P${match[1]}` : null;
    });

const SeasonEnum = z.enum(['spring', 'summer', 'fall', 'winter']);

export const SiteGuideEnrichmentSchema = z.object({
    minRating: SkillRatingEnum.catch(null).default(null),
    idealWindMph: z.object({
        min: z.coerce.number().min(0).max(40),
        max: z.coerce.number().min(1).max(50),
    }).nullable().catch(null).default(null),
    launchSurface: z.string().trim().max(80).nullable().catch(null).default(null),
    bestSeasons: z.array(
        z.string().transform((s) => s.trim().toLowerCase().replace('autumn', 'fall'))
    ).transform((arr) => [...new Set(arr.filter((s) => SeasonEnum.safeParse(s).success))]).catch([]).default([]),
    xcPotential: z.enum(['none', 'local', 'regional', 'classic']).nullable().catch(null).default(null),
    hazards: z.array(z.string().trim().min(3).max(220)).max(6).catch([]).default([]),
    airspace: z.array(z.string().trim().min(3).max(220)).max(5).catch([]).default([]),
    windNuances: z.string().trim().max(320).nullable().catch(null).default(null),
    launchSummary: z.string().trim().max(320).nullable().catch(null).default(null),
    lzSummary: z.string().trim().max(260).nullable().catch(null).default(null),
});

/**
 * Safely parse and validate a Phase 2 AI-enriched Site Guide JSON payload using Zod.
 */
export function parseSiteGuideEnrichmentJson(rawJson) {
    let parsed;
    try {
        parsed = JSON.parse(rawJson);
    } catch (err) {
        return { success: false, error: `JSON parse failed: ${err.message}` };
    }
    const result = SiteGuideEnrichmentSchema.safeParse(parsed);
    if (!result.success) {
        const msg = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
        return { success: false, error: `Schema validation failed: ${msg}` };
    }
    return { success: true, data: result.data };
}

/**
 * Safely parse and validate a 7-day AI verdicts JSON string using Zod.
 * Returns `{ success: true, data }` or `{ success: false, error }`.
 */
export function parseWeeklyVerdictsJson(rawJson) {
    let parsed;
    try {
        parsed = JSON.parse(rawJson);
    } catch (err) {
        return { success: false, error: `JSON parse failed: ${err.message}` };
    }
    const result = WeeklyVerdictsResponseSchema.safeParse(parsed);
    if (!result.success) {
        const msg = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
        return { success: false, error: `Schema validation failed: ${msg}` };
    }
    return { success: true, data: result.data };
}

/**
 * Safely parse and validate a Regional Morning Brief JSON string using Zod.
 */
export function parseRegionalBriefJson(rawJson) {
    let parsed;
    try {
        parsed = JSON.parse(rawJson);
    } catch (err) {
        return { success: false, error: `JSON parse failed: ${err.message}` };
    }
    const result = RegionalBriefResponseSchema.safeParse(parsed);
    if (!result.success) {
        const msg = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
        return { success: false, error: `Schema validation failed: ${msg}` };
    }
    return { success: true, data: result.data };
}
