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
