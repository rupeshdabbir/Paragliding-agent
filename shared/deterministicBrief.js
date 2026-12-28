/**
 * Plan C — Instant Deterministic Pilot Brief (Zero-Dependency ESM, shared by Client & Server)
 *
 * Generates a clear, safety-first, pilot-calibrated flight summary directly from
 * deterministic `windUtils.js` hourly analysis + `siteGuides.json` metadata in 0 ms
 * with zero LLM tokens, zero latency, and 100% offline/mobile reliability.
 */

import { formatSupportedWindDirections } from './pilotProfile.js';

const CERT_RANK = { p1: 1, p2: 2, p3: 3, p4: 4, p5: 5 };

function formatShortHour(isoStr) {
    if (!isoStr || typeof isoStr !== 'string') return '';
    const hr = parseInt(isoStr.slice(11, 13), 10);
    if (Number.isNaN(hr)) return '';
    if (hr === 0) return '12am';
    if (hr === 12) return '12pm';
    return hr > 12 ? `${hr - 12}pm` : `${hr}am`;
}

function formatShortDate(dateStr) {
    if (!dateStr) return '';
    try {
        const d = new Date(`${dateStr}T12:00:00`);
        return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    } catch {
        return dateStr;
    }
}

/**
 * Build a structured deterministic verdict for a single day (compatible with AiVerdictCard schema).
 * @param {{ site?: any, day?: any, days?: any[], siteGuide?: any, pilotProfile?: any }} params
 */
export function buildDeterministicDayBrief({ site = {}, day = null, days = [], siteGuide = null, pilotProfile = null } = {}) {
    if (!day) return null;

    const dirs = site?.windDirections || {};
    const dirsKnown = site?.windDirectionsKnown !== false && Object.values(dirs).some((v) => Number(v) >= 1);
    const supportedDirsText = dirsKnown ? formatSupportedWindDirections(dirs) : 'unverified';
    const soaring = day.soaring || {};

    let rating = day.dayRating || 'MARGINAL';
    if (!dirsKnown && rating === 'GO') rating = 'MARGINAL';

    // Check pilot skill mismatch against Phase 2 minRating
    const pilotCert = String(pilotProfile?.certification || pilotProfile?.certLevel || '').toLowerCase();
    const pilotRank = CERT_RANK[pilotCert] || null;
    const minRating = siteGuide?.minRating || null;
    const minRank = minRating ? CERT_RANK[String(minRating).toLowerCase()] : null;
    const ratingMismatch = Boolean(pilotRank && minRank && pilotRank < minRank);

    // Derive flying mode label deterministically
    let siteMode = 'mixed';
    let siteModeLabel = 'Mixed Conditions';
    if (rating === 'NO_GO') {
        siteMode = 'noFly';
        siteModeLabel = 'Non-Flyable';
    } else if (site?.siteTypes?.ridgeSoaring && (day.avgWindMph || 0) >= 10 && soaring.thermalLevel === 'STABLE') {
        siteMode = 'ridgeSoaring';
        siteModeLabel = 'Ridge Soaring';
    } else if (soaring.thermalLevel === 'STRONG' || soaring.thermalLevel === 'MODERATE') {
        siteMode = 'thermaling';
        siteModeLabel = 'Thermaling Conditions';
    } else if ((day.avgWindMph || 0) < 8) {
        siteMode = 'sledRide';
        siteModeLabel = 'Light / Sled Ride';
    }

    const bestWindow = day.bestWindowStart && day.bestWindowHours > 0
        ? `${formatShortHour(day.bestWindowStart)}–${formatShortHour(day.bestWindowEnd)}`
        : null;

    const spread = Math.max(0, (day.maxGustMph || 0) - (day.avgWindMph || 0));
    const maxPrecipMm = Number(day.maxPrecipMm || 0);
    const hasRainHazard = maxPrecipMm >= 0.5;

    // Collect concise factual reasons — lead with active rain whenever present!
    const reasons = [];
    if (hasRainHazard) {
        reasons.push(`Active rain up to ${Number(maxPrecipMm.toFixed(1))} mm/h — wet canopy hazard`);
    }
    if (!dirsKnown) {
        reasons.push('Launch wind aspect is unverified — rating capped at Marginal until confirmed locally');
    } else if (rating === 'NO_GO' && (day.flyableDaylightHours || 0) === 0) {
        reasons.push(`Wind (${day.dominantWindDirs || 'variable'}, avg ${day.avgWindMph ?? 0} G ${day.maxGustMph ?? 0} mph) misses supported ${supportedDirsText} launch flow or exceeds safe limits (0/${day.totalDaylightHours ?? 13} flyable hrs)`);
    } else {
        reasons.push(`Daylight wind averages ${day.avgWindMph ?? 0} mph (gusts to ${day.maxGustMph ?? 0} mph, ${spread} mph spread) from ${day.dominantWindDirs || 'variable'} vs supported ${supportedDirsText}`);
    }

    if (soaring.shearRisk === 'SEVERE' || soaring.shearRisk === 'MODERATE') {
        reasons.push(`${soaring.shearRisk.toLowerCase()} vertical shear (+${soaring.maxShearMph || 0} mph, Δ${soaring.maxDirShiftDeg || 0}°)`);
    }
    if (soaring.minCloudbaseAglFt != null && soaring.minCloudbaseAglFt < 600) {
        reasons.push(`low cloudbase (~${soaring.minCloudbaseAglFt} ft AGL fog risk)`);
    } else if (soaring.avgCloudbaseAglFt != null && rating !== 'NO_GO') {
        reasons.push(`cloudbase ~${soaring.avgCloudbaseAglFt.toLocaleString()} ft AGL`);
    }
    if (soaring.overdevelopmentRisk) {
        reasons.push(`high CAPE (${soaring.maxCape} J/kg) overdevelopment risk`);
    }

    // Find next workable day in 7-day forecast if this day is NO_GO
    let nextWindowNote = '';
    if (rating === 'NO_GO' && Array.isArray(days) && days.length > 1) {
        const nextGood = days.find((d) => d.date > day.date && (d.dayRating === 'GO' || d.dayRating === 'MARGINAL'));
        if (nextGood) {
            const nw = nextGood.bestWindowStart && nextGood.bestWindowHours > 0
                ? ` (${formatShortHour(nextGood.bestWindowStart)}–${formatShortHour(nextGood.bestWindowEnd)})`
                : '';
            nextWindowNote = ` Next workable window: ${formatShortDate(nextGood.date)}${nw} — ${nextGood.dayRating === 'GO' ? 'GO' : 'Marginal'}, avg ${nextGood.avgWindMph} mph ${nextGood.dominantWindDirs || ''}.`;
        }
    }

    const headline = rating === 'GO'
        ? `${bestWindow ? `Flyable ${bestWindow}` : 'Workable launch window'} — ${day.avgWindMph} G ${day.maxGustMph} mph ${day.dominantWindDirs || ''}`.trim()
        : rating === 'MARGINAL'
            ? `Marginal ${day.avgWindMph} G ${day.maxGustMph} mph — ${hasRainHazard ? `rain risk up to ${Number(maxPrecipMm.toFixed(1))} mm/h` : spread >= 8 ? 'watch gust spread' : !dirsKnown ? 'verify wind sector locally' : 'selective window'}`
            : hasRainHazard
                ? `No-Fly today — Rain up to ${Number(maxPrecipMm.toFixed(1))} mm/h (${day.flyableDaylightHours || 0}/${day.totalDaylightHours || 13} workable hrs)`
                : `No-Fly today (${day.flyableDaylightHours || 0}/${day.totalDaylightHours || 13} workable hrs)`;

    const safetyNotes = [];
    if (hasRainHazard) {
        safetyNotes.push('Active rain / wet canopy hazard — flying wet wings risks parachutal stall.');
    }
    if (ratingMismatch) {
        safetyNotes.push(`Site notes recommend minimum ${minRating} rating (above your ${pilotCert.toUpperCase()} profile).`);
    }
    if (spread >= 9) {
        safetyNotes.push(`Wide ${spread} mph gust spread (${day.avgWindMph} to ${day.maxGustMph} mph) — expect mechanical turbulence.`);
    }
    if (soaring.shearRisk === 'SEVERE') {
        safetyNotes.push(`Severe vertical wind shear (+${soaring.maxShearMph} mph / Δ${soaring.maxDirShiftDeg}°) aloft.`);
    }
    if (siteGuide?.hazards?.[0]) {
        safetyNotes.push(siteGuide.hazards[0]);
    }
    if (site?.radioFreqs?.length) {
        safetyNotes.push(`Local radio: ${site.radioFreqs.join(', ')}.`);
    }

    const reasoning = `${reasons.join('; ')}.${nextWindowNote}`;

    return {
        date: day.date,
        rating,
        siteMode,
        siteModeLabel,
        confidence: dirsKnown ? 'medium' : 'low',
        headline,
        reasoning,
        bestWindow,
        safetyNotes: safetyNotes.slice(0, 3),
        usedModel: 'Instant Weather Brief',
        _deterministic: true,
        _fallback: false,
    };
}
