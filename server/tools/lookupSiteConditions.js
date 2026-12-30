/**
 * Unified Launch-By-Name Conditions Lookup Tool (`lookup_site_conditions`)
 *
 * Powers BOTH Live Voice and Text Chat so pilots can ask about ANY of SkyPilot's
 * 2,366+ paragliding launches by name (e.g. "How's Torrey Pines next Saturday on ECMWF?",
 * "What's live at Mussel Rock right now?") with up-to-14-day outlook, on-demand weather
 * model switching, live NOAA METAR, multi-model consensus, local live sensors/cams,
 * site safety dossier, and explicit `sources[]` for mandatory citation.
 */

import {
    getSiteById,
    searchCatalogSites,
    getSiteGuide,
} from '../services/siteCatalog.js';
import { getWeather, getModelConsensus } from './getWeather.js';
import { buildMultiDaySiteOutlook } from './analyzeFlyingConditions.js';
import { getNearbyObservation } from '../services/observations.js';
import { getLiveSiteFeedForSite } from '../services/siteFeeds.js';
import {
    degreesToCardinal,
    getSiteWindScore,
    isWindSpeedFlyable,
    computeWindShear,
    computeCloudbaseFt,
    computeThermalQuality,
    scoreFlyingConditions,
    describeWeatherCode,
    buildRainWarning,
} from '../utils/windUtils.js';
import { formatSupportedWindDirections } from '../../shared/pilotProfile.js';
import {
    resolveWeatherModel,
    formatModelSourceLabel,
} from '../../shared/weatherModels.js';

export const lookupSiteConditionsDeclaration = {
    name: 'lookup_site_conditions',
    description: 'Look up live conditions, up-to-14-day flyability outlook, live NOAA METAR, multi-model consensus, local bluff sensors/cams, and site safety dossier for ANY paragliding launch by name (2,366+ sites, e.g. "Torrey Pines", "Mussel Rock", "Ed Levin 600", "Fort Funston"). Supports on-demand weather model switching (auto 14d, hrrr 2d/48h, ecmwf 10d, gfs 14d, icon 7d) and returns explicit sources[] to cite.',
    parameters: {
        type: 'object',
        properties: {
            siteName: { type: 'string', description: 'Paragliding launch site name or ID (e.g. "Torrey Pines", "Mussel Rock", "Ed Levin 600")' },
            model: { type: 'string', enum: ['auto', 'hrrr', 'ecmwf', 'gfs', 'icon'], description: 'Weather model to query (default: auto)' },
            forecastDays: { type: 'number', description: 'Number of forecast days (1-14, clamped to model maxForecastDays; default 14)' },
            includeConsensus: { type: 'boolean', description: 'Include HRRR/ECMWF/GFS/ICON multi-model consensus (default: true)' },
            includeMetar: { type: 'boolean', description: 'Include nearest live NOAA METAR observation (default: true)' },
            targetDate: { type: 'string', description: 'Optional target date (YYYY-MM-DD, "today", "tomorrow", or weekday name) to highlight' },
        },
        required: ['siteName'],
    },
};

function cToF(c) {
    if (c === null || c === undefined || !Number.isFinite(Number(c))) return null;
    return Math.round((Number(c) * 9 / 5 + 32) * 10) / 10;
}

function matchTargetDateInOutlook(outlook = [], targetDate = null, maxForecastDate = null) {
    if (!targetDate || !Array.isArray(outlook) || outlook.length === 0) return null;
    const raw = String(targetDate).trim().toLowerCase();
    if (!raw) return null;

    // Direct YYYY-MM-DD check
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
        const hit = outlook.find((d) => d.date === raw);
        if (hit) return { requested: raw, matched: hit, beyondHorizon: false };
        if (maxForecastDate && raw > maxForecastDate) {
            return {
                requested: raw,
                matched: null,
                beyondHorizon: true,
                note: `Requested date ${raw} is beyond the current model forecast horizon (${maxForecastDate}).`,
            };
        }
        return { requested: raw, matched: null, beyondHorizon: false };
    }

    const byName = outlook.find((d) => d.dayName.toLowerCase() === raw || d.dayName.toLowerCase().startsWith(raw));
    if (byName) return { requested: targetDate, matched: byName, beyondHorizon: false };
    return null;
}

export async function lookupSiteConditions({
    siteName,
    model = 'auto',
    forecastDays = 14,
    includeConsensus = true,
    includeMetar = true,
    targetDate = null,
} = {}) {
    const query = String(siteName || '').trim();
    if (!query) {
        return {
            found: false,
            error: 'siteName is required',
            sources: ['SkyPilot Site Catalog'],
        };
    }

    // Resolve site via O(1) exact ID/slug first, then tokenized multi-launch catalog search
    let site = getSiteById(query);
    let alternateMatches = [];

    if (!site) {
        const search = searchCatalogSites(query, { limit: 6 });
        if (search.results.length > 0) {
            site = search.results[0];
            alternateMatches = search.results.slice(1, 5).map((s) => ({
                id: s.id,
                name: s.name,
                altitudeFt: s.altitude || 0,
                region: s.region || s.country || '',
            }));
        }
    } else {
        // Also surface sibling launches in the same siteGroup (e.g. Ed Levin / Mussel Rock)
        const groupQuery = site.siteGroup || site.name;
        const siblings = searchCatalogSites(groupQuery, { limit: 5 }).results.filter((s) => s.id !== site.id);
        alternateMatches = siblings.slice(0, 4).map((s) => ({
            id: s.id,
            name: s.name,
            altitudeFt: s.altitude || 0,
            region: s.region || s.country || '',
        }));
    }

    if (!site) {
        return {
            found: false,
            siteName: query,
            error: `No launch matching "${query}" was found in SkyPilot's 2,366-site catalog.`,
            sources: ['SkyPilot Site Catalog'],
        };
    }

    const spec = resolveWeatherModel(model);
    const requestedDays = Math.max(1, Math.min(14, Number.isFinite(Number(forecastDays)) ? Math.round(Number(forecastDays)) : 14));
    const clampedDays = Math.min(requestedDays, spec.maxForecastDays || 7);
    const horizonNote = requestedDays > spec.maxForecastDays
        ? `${spec.shortLabel} covers up to ${spec.maxForecastDays} days (${spec.horizon}). Switch model to 'auto' (14d), 'ecmwf' (10d), or 'gfs' (14d) for extended days.`
        : null;

    const siteGuide = getSiteGuide(site.id);

    // Fetch weather, live METAR, local live feeds, and multi-model consensus in parallel
    const [weather, metarRaw, liveFeeds, consensus] = await Promise.all([
        getWeather({ lat: site.lat, lng: site.lng, model: spec.id, forecastDays: clampedDays }),
        includeMetar !== false
            ? getNearbyObservation({
                lat: site.lat,
                lon: site.lng,
                launchElevFt: site.altitude || null,
            }).catch(() => ({ available: false }))
            : Promise.resolve({ available: false }),
        getLiveSiteFeedForSite(site).catch(() => ({ available: false })),
        includeConsensus !== false
            ? getModelConsensus(site.lat, site.lng, null, { site }).catch(() => null)
            : Promise.resolve(null),
    ]);

    const current = weather?.current || {};
    const hourly = weather?.hourly || {};
    const times = Array.isArray(hourly.times) ? hourly.times : [];

    let currentIdx = 0;
    if (current.time && times.length > 0) {
        const found = times.findIndex((t) => t >= current.time);
        if (found >= 0) currentIdx = found;
    }

    const windDir = current.windDirection10m ?? 0;
    const windSpeed = current.windSpeed10m ?? 0;
    const windGusts = current.windGusts ?? windSpeed;
    const cloudCover = current.cloudCover ?? 0;
    const visibility = current.visibility ?? 10000;
    const precipitation = current.precipitation ?? 0;
    const weatherCode = current.weatherCode ?? hourly.weatherCode?.[currentIdx] ?? null;
    const weatherCondition = describeWeatherCode(weatherCode);
    const windDirectionsKnown =
        site.windDirectionsKnown !== false &&
        Object.values(site.windDirections || {}).some((v) => Number(v) >= 1);

    const windCheck = isWindSpeedFlyable(windSpeed, windGusts, site.siteTypes);
    const windScore = getSiteWindScore(site.windDirections, windDir);
    const windShear = computeWindShear({
        speed10m: windSpeed,
        dir10m: windDir,
        speed80m: hourly.windSpeed80m?.[currentIdx],
        dir80m: hourly.windDirection80m?.[currentIdx],
        speed180m: hourly.windSpeed180m?.[currentIdx],
        dir180m: hourly.windDirection180m?.[currentIdx],
    });
    const cloudbase = computeCloudbaseFt(current.temperature, current.dewPoint, site.altitude || 0);
    const thermal = computeThermalQuality({
        cape: hourly.cape?.[currentIdx],
        boundaryLayerHeightM: hourly.boundaryLayerHeight?.[currentIdx],
        shortwaveRadiation: hourly.shortwaveRadiation?.[currentIdx],
        cloudCover,
    });
    const conditions = scoreFlyingConditions({
        windScore,
        windCheck,
        cloudCover,
        visibility,
        precipitation,
        weatherCode,
        windShear,
        thermal,
        windDirectionsKnown,
    });

    const next6Hours = times.slice(currentIdx, currentIdx + 6).map((time, offset) => {
        const i = currentIdx + offset;
        return {
            time: time.slice(11, 16),
            windMph: Math.round(hourly.windSpeed10m?.[i] ?? 0),
            gustMph: Math.round(hourly.windGusts?.[i] ?? 0),
            dir: degreesToCardinal(hourly.windDirection10m?.[i] ?? 0),
            aloft591ftMph: hourly.windSpeed180m?.[i] != null ? Math.round(hourly.windSpeed180m[i]) : null,
            precipMm: hourly.precipitation?.[i] ?? 0,
            precipProbPct: hourly.precipProb?.[i] != null && Number.isFinite(Number(hourly.precipProb[i]))
                ? Math.round(Number(hourly.precipProb[i]))
                : null,
            weatherCondition: describeWeatherCode(hourly.weatherCode?.[i] ?? null),
        };
    });

    const maxPrecipNext6hMm = next6Hours.length > 0
        ? Number(Math.max(...next6Hours.map((h) => Number(h.precipMm) || 0)).toFixed(2))
        : 0;
    const next6Probs = next6Hours.map((h) => h.precipProbPct).filter((v) => v != null);
    const maxPrecipProbNext6hPct = next6Probs.length > 0 ? Math.max(...next6Probs) : null;
    const next6Codes = times.slice(currentIdx, currentIdx + 6).map((_, offset) => hourly.weatherCode?.[currentIdx + offset]);
    const rainWarning = buildRainWarning({
        currentPrecipMm: precipitation,
        currentWeatherCode: weatherCode,
        maxPrecipNext6hMm,
        maxPrecipProbNext6hPct,
        next6hWeatherCodes: next6Codes,
    });
    const issues = [...conditions.issues];
    if (rainWarning && !issues.some((i) => i.includes('Active rain/storm') || i.includes('Rain/storm forecast'))) {
        issues.unshift(rainWarning);
    }

    const outlook = buildMultiDaySiteOutlook(site, weather, clampedDays, spec.id);
    const today = current.time?.slice(0, 10) || outlook[0]?.date || null;
    const maxForecastDate = outlook[outlook.length - 1]?.date || null;
    const targetDateMatch = matchTargetDateInOutlook(outlook, targetDate, maxForecastDate);

    // Enrich METAR with model-vs-actual wind delta using current forecast speed
    let metar = { available: false };
    if (metarRaw?.available) {
        const modelWindMph = Number.isFinite(Number(windSpeed)) ? Math.round(Number(windSpeed)) : null;
        const delta = modelWindMph !== null && metarRaw.windSpeedMph !== null
            ? Math.round(metarRaw.windSpeedMph - modelWindMph)
            : metarRaw.modelDeltaMph ?? null;
        const agreement = delta === null
            ? null
            : Math.abs(delta) <= 3
                ? 'matches'
                : delta > 3
                    ? 'stronger'
                    : 'lighter';
        metar = {
            available: true,
            stationId: metarRaw.stationId,
            stationName: metarRaw.stationName,
            distanceMi: metarRaw.distanceMi,
            elevationDeltaFt: metarRaw.elevationDeltaFt ?? null,
            ageMinutes: metarRaw.ageMinutes,
            windSpeedMph: metarRaw.windSpeedMph,
            windGustMph: metarRaw.windGustMph,
            windDirCardinal: metarRaw.windDirCardinal,
            modelWindMph,
            modelDeltaMph: delta,
            agreement,
            summary: metarRaw.summary,
        };
    }

    // Build compact local live feeds summary (cams/sensors hub + community Pilot Feed)
    const hasHubCamsOrSensors = Boolean(liveFeeds?.hasCamsOrSensors);
    const liveSensorsWithReadings = hasHubCamsOrSensors
        ? (liveFeeds.sensors || [])
            .filter((s) => s.live?.summary)
            .map((s) => ({
                name: s.name,
                role: s.role,
                summary: s.live.summary,
                ageMinutes: s.live.ageMinutes,
                note: s.note || null,
            }))
        : [];
    const compactLiveFeeds = hasHubCamsOrSensors
        ? {
            available: true,
            hasCamsOrSensors: true,
            hubName: liveFeeds.hubName,
            hubCredit: liveFeeds.hubCredit,
            camCount: liveFeeds.cams?.length || 0,
            liveSensors: liveSensorsWithReadings,
            sensorNames: (liveFeeds.sensors || []).map((s) => s.name),
        }
        : { available: false, hasCamsOrSensors: false };

    const rawPilotFeed = liveFeeds?.pilotFeed || null;
    const compactPilotFeed = rawPilotFeed
        ? {
            totalReports24h: rawPilotFeed.totalReports24h || 0,
            consensusStatus: rawPilotFeed.consensusStatus || null,
            groundPulse: rawPilotFeed.groundPulse || null,
            latestReport: rawPilotFeed.latestReport
                ? {
                    status: rawPilotFeed.latestReport.status,
                    pilotName: rawPilotFeed.latestReport.pilotName,
                    windMph: rawPilotFeed.latestReport.windMph,
                    windDir: rawPilotFeed.latestReport.windDir,
                    wingsInAir: rawPilotFeed.latestReport.wingsInAir,
                    note: rawPilotFeed.latestReport.note,
                    ageMinutes: rawPilotFeed.latestReport.ageMinutes,
                    source: rawPilotFeed.latestReport.source,
                }
                : null,
        }
        : null;

    // Build compact Site Dossier summary (zero raw Object.keys!)
    const siteDossier = siteGuide
        ? {
            minRating: siteGuide.minRating || null,
            idealWindMph: siteGuide.idealWindMph || null,
            hazards: Array.isArray(siteGuide.hazards) ? siteGuide.hazards.slice(0, 4) : [],
            airspace: Array.isArray(siteGuide.airspace) ? siteGuide.airspace.slice(0, 3) : [],
            windNuances: siteGuide.windNuances || null,
            lzSummary: siteGuide.lzSummary || null,
            notesExcerpt: !siteGuide.hazards?.length && !siteGuide.windNuances && siteGuide.rawNotes
                ? String(siteGuide.rawNotes).replace(/\s+/g, ' ').trim().slice(0, 360)
                : null,
        }
        : null;

    // Compact multi-model consensus summary
    const compactConsensus = consensus?.available
        ? {
            available: true,
            targetHour: consensus.targetHour,
            agreementLabel: consensus.agreementLabel,
            confidence: consensus.confidence,
            avgWindMph: consensus.avgWindMph,
            avgGustMph: consensus.avgGustMph,
            windSpreadMph: consensus.windSpreadMph,
            gustSpreadMph: consensus.gustSpreadMph,
            dirSpreadDeg: consensus.dirSpreadDeg,
            warning: consensus.warning,
            summary: consensus.summary,
            models: (consensus.models || [])
                .filter((m) => m.available)
                .map((m) => ({
                    id: m.id,
                    label: m.label,
                    resolution: m.resolution,
                    windSpeedMph: m.windSpeedMph,
                    windGustMph: m.windGustMph,
                    windDirCardinal: m.windDirCardinal,
                    rating: m.rating,
                })),
        }
        : null;

    // Build explicit mandatory sources[] list of EVERY source actually consulted
    const sources = [formatModelSourceLabel(spec)];
    if (metar.available && metar.stationId) {
        sources.push(`NOAA METAR (${metar.stationId}, ${metar.distanceMi} mi)`);
    }
    if (compactConsensus?.available) {
        const modelNames = compactConsensus.models.map((m) => m.label).join('/');
        sources.push(`Multi-Model Consensus (${modelNames})`);
    }
    if (siteDossier) {
        sources.push('SkyPilot Site Dossier');
    }
    if (compactLiveFeeds.available) {
        const sensorList = liveSensorsWithReadings.length > 0
            ? liveSensorsWithReadings.map((s) => s.name).join(', ')
            : compactLiveFeeds.hubName;
        sources.push(`Local Live Feeds (${sensorList} via ${compactLiveFeeds.hubCredit})`);
    }
    if (compactPilotFeed && compactPilotFeed.totalReports24h > 0) {
        sources.push(`Pilot Ground Reports (${compactPilotFeed.totalReports24h} in 24h)`);
    }

    return {
        found: true,
        today,
        model: spec.id,
        modelLabel: spec.shortLabel,
        modelResolution: spec.resolution,
        modelMaxDays: spec.maxForecastDays,
        maxForecastDate,
        horizonNote,
        rainWarning,
        sources,
        site: {
            id: site.id,
            name: site.name,
            siteGroup: site.siteGroup || null,
            region: site.region || null,
            country: site.country || null,
            lat: site.lat,
            lng: site.lng,
            altitudeFt: site.altitude || 0,
            verticalDropFt: site.verticalDropFt || null,
            supportedWindDirections: windDirectionsKnown
                ? formatSupportedWindDirections(site.windDirections)
                : 'Unverified — confirm launch aspect locally',
            windDirectionsKnown,
            siteTypes: site.siteTypes || {},
            accessType: site.accessType || null,
            topLanding: site.topLanding ?? null,
            radioFreqs: site.radioFreqs || [],
            siteRecordKm: site.siteRecordKm ?? null,
        },
        alternateMatches,
        currentConditions: {
            time: current.time || null,
            rating: conditions.rating,
            weatherCondition,
            rainWarning,
            windSpeedMph: Math.round(windSpeed),
            windGustMph: Math.round(windGusts),
            gustSpreadMph: Math.round(windCheck.gustSpread || 0),
            windDirDeg: windDir,
            windDirCardinal: degreesToCardinal(windDir),
            windScore,
            windShear,
            cloudbaseAglFt: cloudbase.cloudbaseAglFt,
            fogRisk: cloudbase.fogRisk,
            thermalTopAglFt: thermal.thermalTopAglFt,
            thermalLevel: thermal.level,
            tempF: cToF(current.temperature),
            cloudCover,
            precipMm: precipitation,
            precipitationMmH: precipitation,
            maxPrecipNext6hMm,
            maxPrecipProbNext6hPct,
            positives: conditions.positives,
            issues,
        },
        next6Hours,
        outlook,
        ...(targetDateMatch ? { targetDateMatch } : {}),
        metar,
        consensus: compactConsensus,
        siteDossier,
        liveFeeds: compactLiveFeeds,
        pilotFeed: compactPilotFeed,
    };
}
