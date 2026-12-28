/**
 * Fast, Deterministic Paragliding Site & Conditions Analysis Tool
 *
 * Returns per-site wind alignment, gust spread, vertical wind shear, LCL cloudbase,
 * thermal ceiling / CAPE, immediate next-6h trends, AND an up-to-14-day site-local
 * flyability outlook (`sevenDayOutlook` / `outlook`) with on-demand weather model
 * switching (`auto`, `hrrr`, `ecmwf`, `gfs`, `icon`) and explicit `sources[]`.
 *
 * IMPORTANT: Never spawn nested LLM calls inside this tool! The calling chat LLM
 * already performs synthesis — keeping tools purely deterministic eliminates 5-10x
 * latency cascades and protects users' Free Tier API quotas.
 */

import { getSites } from '../tools/getSites.js';
import {
    getWeather,
    getBatchWeather,
    summarizeWeatherForLlm,
    formatSiteLocalDayName,
} from '../tools/getWeather.js';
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
    getConfidenceTierForDayIndex,
    formatModelSourceLabel,
} from '../../shared/weatherModels.js';

export const analyzeFlyingConditionsDeclaration = {
    name: 'analyze_flying_conditions',
    description: 'Analyze whether flying or kiting conditions are safe at one or more nearby paragliding sites for today, tomorrow, and up to 14 days ahead (including this weekend and next week). Supports on-demand weather model switching: auto (14d, HRRR 3km 0-48h + GFS/ECMWF days 3-14), hrrr (2d/48h 3km), ecmwf (10d 9km), gfs (14d 13km), icon (7d 11km). Returns current conditions, immediate next-6h trends, multi-day flyability outlook (sevenDayOutlook/outlook) with confidenceTier, and explicit sources[] for citation.',
    parameters: {
        type: 'object',
        properties: {
            lat: { type: 'number', description: 'Latitude to search for sites' },
            lng: { type: 'number', description: 'Longitude to search for sites' },
            distance: { type: 'number', description: 'Search radius in km (default 30)' },
            siteName: { type: 'string', description: 'Optional: filter to a specific site name' },
            model: { type: 'string', enum: ['auto', 'hrrr', 'ecmwf', 'gfs', 'icon'], description: 'Weather forecast model (default: auto)' },
            forecastDays: { type: 'number', description: 'Number of outlook days to include (1-14, clamped to selected model maxForecastDays; default 14)' },
            day: { type: 'string', description: 'Optional target day hint (e.g. "today", "tomorrow", "weekend", "saturday", or "YYYY-MM-DD")' },
            days: { type: 'number', description: 'Alias for forecastDays (1-14)' },
        },
        required: ['lat', 'lng'],
    },
};

function formatCompactHour(isoTime) {
    if (!isoTime || typeof isoTime !== 'string') return '';
    const hr = parseInt(isoTime.slice(11, 13), 10);
    if (!Number.isFinite(hr)) return '';
    if (hr === 0) return '12am';
    if (hr === 12) return '12pm';
    return hr < 12 ? `${hr}am` : `${hr - 12}pm`;
}

/**
 * Evaluate all daylight hours (07:00-19:00) across up to 14 site-local days for a single site.
 * Mirrors `forecast.js` & `sites.js` flyability scoring so Voice, Chat, Dashboard, and Spot stay 100% aligned.
 */
export function buildSevenDaySiteOutlook(site, weather, maxDays = 14, modelId = 'auto') {
    const hourly = weather?.hourly || {};
    const times = Array.isArray(hourly.times) ? hourly.times : [];
    if (times.length === 0) return [];

    const today =
        weather?.current?.time?.slice(0, 10) ||
        times[0].slice(0, 10);

    const windDirections = site?.windDirections || {};
    const windDirectionsKnown =
        site?.windDirectionsKnown !== false &&
        Object.values(windDirections).some((v) => Number(v) >= 1);

    const dayGroups = new Map();
    times.forEach((time, i) => {
        const date = time.slice(0, 10);
        if (!dayGroups.has(date)) dayGroups.set(date, []);
        dayGroups.get(date).push(i);
    });

    const outlook = [];
    const clampedDays = Math.max(1, Math.min(14, Number(maxDays) || 14));

    for (const [date, indices] of dayGroups.entries()) {
        if (outlook.length >= clampedDays) break;

        const daylight = indices.filter((i) => {
            const hr = parseInt(times[i].slice(11, 13), 10);
            return hr >= 7 && hr <= 19;
        });
        const evalIndices = daylight.length > 0 ? daylight : indices;

        let goCount = 0;
        let maxRun = 0;
        let currentRun = 0;
        let runStart = null;
        let bestStart = null;
        let bestEnd = null;
        const dirCounts = {};
        const speeds = [];
        const gusts = [];
        const precips = [];
        const precipProbs = [];
        const weatherCodes = [];
        let primaryIssue = null;

        for (const i of evalIndices) {
            const rawSpd = hourly.windSpeed10m?.[i];
            const rawDir = hourly.windDirection10m?.[i];
            if (rawSpd == null && rawDir == null) continue;

            const speed = Number(rawSpd ?? 0);
            const gust = Number(hourly.windGusts?.[i] ?? speed);
            const dir = Number(rawDir ?? 0);
            const cloudCover = Number(hourly.cloudCover?.[i] ?? 0);
            const visibility = Number(hourly.visibility?.[i] ?? 10000);
            const precipitation = Number(hourly.precipitation?.[i] ?? 0);
            const precipProb = hourly.precipProb?.[i];
            const weatherCode = hourly.weatherCode?.[i] ?? null;

            speeds.push(speed);
            gusts.push(gust);
            precips.push(precipitation);
            if (precipProb != null && Number.isFinite(Number(precipProb))) precipProbs.push(Number(precipProb));
            if (weatherCode != null && Number.isFinite(Number(weatherCode))) weatherCodes.push(Number(weatherCode));

            const cardinal = degreesToCardinal(dir);
            dirCounts[cardinal] = (dirCounts[cardinal] || 0) + 1;

            const windScore = getSiteWindScore(windDirections, dir);
            const windCheck = isWindSpeedFlyable(speed, gust, site?.siteTypes);
            const windShear = computeWindShear({
                speed10m: speed,
                dir10m: dir,
                speed80m: hourly.windSpeed80m?.[i],
                dir80m: hourly.windDirection80m?.[i],
                speed180m: hourly.windSpeed180m?.[i],
                dir180m: hourly.windDirection180m?.[i],
            });
            const thermal = computeThermalQuality({
                cape: hourly.cape?.[i],
                boundaryLayerHeightM: hourly.boundaryLayerHeight?.[i],
                shortwaveRadiation: hourly.shortwaveRadiation?.[i],
                cloudCover,
            });
            const cond = scoreFlyingConditions({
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

            if (cond.rating === 'GO') {
                goCount++;
                if (currentRun === 0) runStart = times[i];
                currentRun++;
                if (currentRun > maxRun) {
                    maxRun = currentRun;
                    bestStart = runStart;
                    bestEnd = times[i];
                }
            } else {
                if (!primaryIssue && cond.issues.length > 0) primaryIssue = cond.issues[0];
                currentRun = 0;
            }
        }

        const totalDaylightHours = speeds.length;
        if (totalDaylightHours === 0) continue;

        let rating = 'NO_GO';
        if (goCount === 0) {
            rating = windDirectionsKnown ? 'NO_GO' : 'MARGINAL';
        } else if (goCount >= totalDaylightHours * 0.5) {
            rating = 'GO';
        } else {
            rating = 'MARGINAL';
        }

        const avgWindMph = Math.round(speeds.reduce((a, b) => a + b, 0) / totalDaylightHours);
        const maxGustMph = gusts.length > 0 ? Math.round(Math.max(...gusts)) : 0;
        const maxPrecipMm = precips.length > 0 ? Number(Math.max(...precips).toFixed(2)) : 0;
        const maxPrecipProbPct = precipProbs.length > 0 ? Math.round(Math.max(...precipProbs)) : null;
        const worstWeatherCode = weatherCodes.length > 0 ? Math.max(...weatherCodes) : null;
        const weatherCondition = describeWeatherCode(worstWeatherCode);
        const dominantDir = Object.entries(dirCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || 'VAR';
        const bestWindow = bestStart && bestEnd && maxRun > 0
            ? (bestStart === bestEnd ? formatCompactHour(bestStart) : `${formatCompactHour(bestStart)}-${formatCompactHour(bestEnd)}`)
            : null;

        const dayIdx = outlook.length;
        const dayName = formatSiteLocalDayName(date, today);
        const confidenceTier = getConfidenceTierForDayIndex(dayIdx, modelId);
        const windText = maxGustMph > avgWindMph
            ? `${avgWindMph} G ${maxGustMph} mph ${dominantDir}`
            : `${avgWindMph} mph ${dominantDir}`;
        const summary = rating === 'GO'
            ? `GO: ${windText}${bestWindow ? `, best ${bestWindow}` : ''} (${goCount}/${totalDaylightHours} flyable hrs)`
            : rating === 'MARGINAL'
                ? `MARGINAL: ${windText}${bestWindow ? `, selective window ${bestWindow}` : ''} (${goCount}/${totalDaylightHours} flyable hrs)`
                : `NO-GO: ${windText}${primaryIssue ? ` — ${primaryIssue}` : ''} (0/${totalDaylightHours} flyable hrs)`;

        outlook.push({
            date,
            dayName,
            rating,
            weatherCondition,
            avgWindMph,
            maxGustMph,
            dominantDir,
            flyableHours: goCount,
            totalDaylightHours,
            bestWindow,
            maxPrecipMm,
            maxPrecipProbPct,
            confidenceTier,
            summary,
        });
    }

    return outlook;
}

export const buildMultiDaySiteOutlook = buildSevenDaySiteOutlook;

export async function analyzeFlyingConditions({
    lat,
    lng,
    distance = 30,
    siteName,
    model = 'auto',
    forecastDays,
    days,
}) {
    const spec = resolveWeatherModel(model);
    const rawDays = forecastDays !== undefined ? forecastDays : (days !== undefined ? days : 14);
    const requestedDays = Math.max(1, Math.min(14, Number.isFinite(Number(rawDays)) ? Math.round(Number(rawDays)) : 14));
    const clampedDays = Math.min(requestedDays, spec.maxForecastDays || 7);
    const horizonNote = requestedDays > spec.maxForecastDays
        ? `${spec.shortLabel} covers up to ${spec.maxForecastDays} days (${spec.horizon}). Switch model to 'auto' (14d), 'ecmwf' (10d), or 'gfs' (14d) for extended days.`
        : null;
    const sources = [formatModelSourceLabel(spec)];

    const sites = await getSites({ lat, lng, distance, limit: 8 });

    let targetSites = sites;
    if (siteName) {
        const filtered = sites.filter((s) =>
            s.name.toLowerCase().includes(siteName.toLowerCase())
        );
        if (filtered.length > 0) targetSites = filtered;
    }
    targetSites = targetSites.slice(0, 5);

    if (targetSites.length === 0) {
        const centerWeather = await getWeather({ lat, lng, model: spec.id, forecastDays: clampedDays });
        const summary = summarizeWeatherForLlm(centerWeather, { modelSpec: spec, requestedDays });
        return {
            timestamp: new Date().toISOString(),
            today: summary.today,
            location: { lat, lng },
            model: spec.id,
            modelLabel: spec.shortLabel,
            modelResolution: spec.resolution,
            modelMaxDays: spec.maxForecastDays,
            maxForecastDate: summary.maxForecastDate,
            horizonNote,
            forecastHorizon: summary.forecastHorizon,
            sources,
            analysisType: `Deterministic ${clampedDays}-day meteorological analysis`,
            sites: [],
            currentConditions: summary.current,
            sevenDaySummary: summary.dailySummary,
        };
    }

    // Fetch per-site weather on requested model in ONE batched Open-Meteo call
    let perSiteWeather = [];
    try {
        perSiteWeather = await getBatchWeather(
            targetSites.map((s) => ({ lat: s.lat, lng: s.lng })),
            { model: spec.id, forecastDays: clampedDays }
        );
    } catch {
        const fallback = await getWeather({ lat, lng, model: spec.id, forecastDays: clampedDays });
        perSiteWeather = targetSites.map(() => fallback);
    }

    const analyses = targetSites.map((site, idx) => {
        const weather = perSiteWeather[idx] || perSiteWeather[0];
        const current = weather.current || {};
        const hourly = weather.hourly || {};
        const times = Array.isArray(hourly.times) ? hourly.times : [];

        let currentIdx = 0;
        if (current.time && times.length > 0) {
            const found = times.findIndex((t) => t >= current.time);
            if (found >= 0) currentIdx = found;
        }

        const windDir = current.windDirection10m ?? 0;
        const windSpeed = current.windSpeed10m ?? 0;
        const windGusts = current.windGusts ?? 0;
        const cloudCover = current.cloudCover ?? 0;
        const visibility = current.visibility ?? 10000;
        const precipitation = current.precipitation ?? 0;
        const weatherCode = current.weatherCode ?? hourly.weatherCode?.[currentIdx] ?? null;
        const weatherCondition = describeWeatherCode(weatherCode);
        const windCardinal = degreesToCardinal(windDir);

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

        const outlook = buildSevenDaySiteOutlook(site, weather, clampedDays, spec.id);

        return {
            site: {
                id: site.id,
                name: site.name,
                lat: site.lat,
                lng: site.lng,
                altitude: site.altitude,
                siteTypes: site.siteTypes,
                supportedDirections: formatSupportedWindDirections(site.windDirections),
                distanceFromSearch: site.distanceFromSearch,
            },
            analysis: {
                rating: conditions.rating,
                weatherCondition,
                rainWarning,
                windDirection: windCardinal,
                windDegrees: windDir,
                windScore,
                windSpeedMph: Math.round(windSpeed),
                gustsMph: Math.round(windGusts),
                gustSpreadMph: Math.round(windCheck.gustSpread || 0),
                windCategory: windCheck.category,
                windShear,
                cloudbaseAglFt: cloudbase.cloudbaseAglFt,
                fogRisk: cloudbase.fogRisk,
                thermalTopAglFt: thermal.thermalTopAglFt,
                cape: thermal.cape,
                thermalLevel: thermal.level,
                cloudCover,
                visibilityMi: Number((visibility / 1609.34).toFixed(1)),
                precipitationMmH: precipitation,
                maxPrecipNext6hMm,
                maxPrecipProbNext6hPct,
                positives: conditions.positives,
                issues,
            },
            next6Hours,
            sevenDayOutlook: outlook,
            outlook,
        };
    });

    const leadCurrent = perSiteWeather[0]?.current || {};
    const leadAnalysis = analyses[0]?.analysis || {};
    const today = leadCurrent.time?.slice(0, 10) || perSiteWeather[0]?.hourly?.times?.[0]?.slice(0, 10) || null;
    const leadOutlook = analyses[0]?.outlook || [];
    const maxForecastDate = leadOutlook[leadOutlook.length - 1]?.date || null;

    return {
        timestamp: new Date().toISOString(),
        today,
        model: spec.id,
        modelLabel: spec.shortLabel,
        modelResolution: spec.resolution,
        modelMaxDays: spec.maxForecastDays,
        maxForecastDate,
        horizonNote,
        forecastHorizon: `${leadOutlook.length} days (${spec.shortLabel}, max ${spec.maxForecastDays}d)`,
        sources,
        location: { lat, lng },
        analysisType: `Deterministic ${leadOutlook.length}-day per-site soaring & shear analysis`,
        rainWarning: leadAnalysis.rainWarning || null,
        currentConditions: {
            weatherCondition: leadAnalysis.weatherCondition || describeWeatherCode(leadCurrent.weatherCode ?? null),
            rainWarning: leadAnalysis.rainWarning || null,
            windDirection: degreesToCardinal(leadCurrent.windDirection10m ?? 0),
            windDegrees: leadCurrent.windDirection10m ?? 0,
            windSpeedMph: Math.round(leadCurrent.windSpeed10m ?? 0),
            gustsMph: Math.round(leadCurrent.windGusts ?? 0),
            cloudCover: leadCurrent.cloudCover ?? 0,
            precipitation: leadCurrent.precipitation ?? 0,
            precipitationMmH: leadCurrent.precipitation ?? 0,
            maxPrecipNext6hMm: leadAnalysis.maxPrecipNext6hMm ?? 0,
            maxPrecipProbNext6hPct: leadAnalysis.maxPrecipProbNext6hPct ?? null,
            temperature: leadCurrent.temperature,
        },
        sites: analyses,
    };
}
