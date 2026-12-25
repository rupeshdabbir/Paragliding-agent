/**
 * Fast, Deterministic Paragliding Site & Conditions Analysis Tool
 *
 * Returns per-site wind alignment, gust spread, vertical wind shear, LCL cloudbase,
 * thermal ceiling / CAPE, and compact next-6h trends in ONE batched Open-Meteo request (~250ms).
 *
 * IMPORTANT: Never spawn nested LLM calls inside this tool! The calling chat LLM
 * already performs synthesis — keeping tools purely deterministic eliminates 5-10x
 * latency cascades and protects users' Free Tier API quotas.
 */

import { getSites } from '../tools/getSites.js';
import { getWeather, getBatchWeather } from '../tools/getWeather.js';
import {
    degreesToCardinal,
    getSiteWindScore,
    isWindSpeedFlyable,
    computeWindShear,
    computeCloudbaseFt,
    computeThermalQuality,
    scoreFlyingConditions,
} from '../utils/windUtils.js';
import { formatSupportedWindDirections } from '../../shared/pilotProfile.js';

export const analyzeFlyingConditionsDeclaration = {
    name: 'analyze_flying_conditions',
    description: 'Analyze whether flying or kiting conditions are safe at one or more paragliding sites. Returns per-site wind direction alignment, gusts, gust spread, vertical wind shear, LCL cloudbase, thermal top, CAPE, GO/MARGINAL/NO-GO rating, and a compact 6-hour forecast window.',
    parameters: {
        type: 'object',
        properties: {
            lat: { type: 'number', description: 'Latitude to search for sites' },
            lng: { type: 'number', description: 'Longitude to search for sites' },
            distance: { type: 'number', description: 'Search radius in km (default 30)' },
            siteName: { type: 'string', description: 'Optional: filter to a specific site name' },
        },
        required: ['lat', 'lng'],
    },
};

export async function analyzeFlyingConditions({
    lat,
    lng,
    distance = 30,
    siteName,
}) {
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
        const centerWeather = await getWeather({ lat, lng });
        return {
            timestamp: new Date().toISOString(),
            location: { lat, lng },
            analysisType: 'Deterministic meteorological analysis',
            sites: [],
            currentConditions: centerWeather.current,
        };
    }

    // Fetch per-site weather in ONE batched Open-Meteo request (~250ms)
    let perSiteWeather = [];
    try {
        perSiteWeather = await getBatchWeather(
            targetSites.map((s) => ({ lat: s.lat, lng: s.lng })),
            { forecastDays: 2 }
        );
    } catch {
        const fallback = await getWeather({ lat, lng });
        perSiteWeather = targetSites.map(() => fallback);
    }

    const analyses = targetSites.map((site, idx) => {
        const weather = perSiteWeather[idx] || perSiteWeather[0];
        const current = weather.current || {};
        const hourly = weather.hourly || {};

        const windDir = current.windDirection10m ?? 0;
        const windSpeed = current.windSpeed10m ?? 0;
        const windGusts = current.windGusts ?? 0;
        const cloudCover = current.cloudCover ?? 0;
        const visibility = current.visibility ?? 10000;
        const precipitation = current.precipitation ?? 0;
        const windCardinal = degreesToCardinal(windDir);

        const windCheck = isWindSpeedFlyable(windSpeed, windGusts, site.siteTypes);
        const windScore = getSiteWindScore(site.windDirections, windDir);
        const windShear = computeWindShear({
            speed10m: windSpeed,
            dir10m: windDir,
            speed80m: hourly.windSpeed80m?.[0],
            dir80m: hourly.windDirection80m?.[0],
            speed180m: hourly.windSpeed180m?.[0],
            dir180m: hourly.windDirection180m?.[0],
        });
        const cloudbase = computeCloudbaseFt(current.temperature, current.dewPoint, site.altitude || 0);
        const thermal = computeThermalQuality({
            cape: hourly.cape?.[0],
            boundaryLayerHeightM: hourly.boundaryLayerHeight?.[0],
            shortwaveRadiation: hourly.shortwaveRadiation?.[0],
            cloudCover,
        });

        const conditions = scoreFlyingConditions({
            windScore,
            windCheck,
            cloudCover,
            visibility,
            precipitation,
            windShear,
            thermal,
        });

        // Compact 6-hour lookahead (keeps LLM context small & fast)
        const next6Hours = (hourly.times || []).slice(0, 6).map((time, i) => ({
            time: time.slice(11, 16),
            windMph: Math.round(hourly.windSpeed10m?.[i] ?? 0),
            gustMph: Math.round(hourly.windGusts?.[i] ?? 0),
            dir: degreesToCardinal(hourly.windDirection10m?.[i] ?? 0),
            aloft591ftMph: hourly.windSpeed180m?.[i] != null ? Math.round(hourly.windSpeed180m[i]) : null,
            precipMm: hourly.precipitation?.[i] ?? 0,
        }));

        return {
            site: {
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
                positives: conditions.positives,
                issues: conditions.issues,
            },
            next6Hours,
        };
    });

    const leadCurrent = perSiteWeather[0]?.current || {};
    return {
        timestamp: new Date().toISOString(),
        location: { lat, lng },
        analysisType: 'Deterministic per-site soaring & shear analysis',
        currentConditions: {
            windDirection: degreesToCardinal(leadCurrent.windDirection10m ?? 0),
            windDegrees: leadCurrent.windDirection10m ?? 0,
            windSpeedMph: Math.round(leadCurrent.windSpeed10m ?? 0),
            gustsMph: Math.round(leadCurrent.windGusts ?? 0),
            cloudCover: leadCurrent.cloudCover ?? 0,
            precipitation: leadCurrent.precipitation ?? 0,
            temperature: leadCurrent.temperature,
        },
        sites: analyses,
    };
}
