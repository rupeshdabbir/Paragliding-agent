import express from 'express';
import { getSites } from '../tools/getSites.js';
import { getExtendedWeather, getVerticalProfile, getModelConsensus } from '../tools/getWeather.js';
import { resolveWeatherModel } from '../../shared/weatherModels.js';
import {
    degreesToCardinal,
    getSiteWindScore,
    isWindSpeedFlyable,
    computeWindShear,
    computeCloudbaseFt,
    computeThermalQuality,
    scoreFlyingConditions,
} from '../utils/windUtils.js';
import { getAiWeeklyVerdicts } from '../services/aiVerdict.js';
import { findCatalogSiteByIdOrCoords, getSiteGuide } from '../services/siteCatalog.js';
import { resolveRequestAiCredentials, consumeFreeTierQuota } from '../services/freeTier.js';
import { parseCoordinates, parseAIRequestHeaders, parsePilotProfileHeader } from '../utils/validation.js';

const router = express.Router();

/**
 * GET /api/forecast?lat=&lng=
 * Returns 7-day hourly forecast with per-hour and per-day flyability analysis for a site.
 */
router.get('/', async (req, res) => {
    const {
        lat,
        lng,
        siteLat,
        siteLng,
        siteName,
        siteAlt,
        siteDesc,
        windDirs,
        siteTypes,
        model,
        models,
        skipAi = '0',
        includeConsensus = '1',
        includeProfile = '1',
    } = req.query;
    const coords = parseCoordinates(lat, lng);
    if (coords.error) return res.status(400).json({ error: coords.error });

    const modelSpec = resolveWeatherModel(model || models || 'auto');

    const fLat = coords.lat;
    const fLng = coords.lng;

    const weatherCoords = (siteLat && siteLng) ? parseCoordinates(siteLat, siteLng) : coords;
    const weatherLat = weatherCoords.error ? fLat : weatherCoords.lat;
    const weatherLng = weatherCoords.error ? fLng : weatherCoords.lng;

    try {
        const t0 = Date.now();
        // Parse optional client-supplied site metadata so forecast works even if site lookup degrades
        let clientSite = null;
        if (siteName) {
            let parsedDirs = {};
            let parsedTypes = { paragliding: true, ridgeSoaring: true };
            if (windDirs) {
                try { parsedDirs = JSON.parse(windDirs); } catch { /* ignore */ }
            }
            if (siteTypes) {
                try { parsedTypes = JSON.parse(siteTypes); } catch { /* ignore */ }
            }
            const knownDirs = Object.values(parsedDirs || {}).some((v) => Number(v) >= 1);
            clientSite = {
                name: siteName,
                lat: fLat,
                lng: fLng,
                altitude: siteAlt ? parseInt(siteAlt, 10) : 0,
                description: siteDesc || '',
                windDirections: parsedDirs,
                windDirectionsKnown: knownDirs,
                siteTypes: parsedTypes,
            };
        }

        const shouldFetchProfile = includeProfile !== '0' && includeProfile !== 'false';
        const shouldFetchConsensus = includeConsensus !== '0' && includeConsensus !== 'false';

        // Pre-resolve catalog site synchronously (<1ms) so vertical profile & consensus know launch elevation/aspect immediately
        const preCatalogSite = findCatalogSiteByIdOrCoords(req.query.siteId, fLat, fLng);
        const launchElevHint = clientSite?.altitude || preCatalogSite?.altitude || 0;

        const [sites, rawWeather, verticalProfile, consensus] = await Promise.all([
            clientSite
                ? Promise.resolve([clientSite])
                : preCatalogSite
                    ? Promise.resolve([preCatalogSite])
                    : getSites({ lat: fLat, lng: fLng, distance: 10, limit: 3 }).catch(err => {
                        console.warn('[forecast] getSites fallback triggered:', err.message);
                        return [];
                    }),
            getExtendedWeather(weatherLat, weatherLng, modelSpec.id),
            shouldFetchProfile
                ? getVerticalProfile(weatherLat, weatherLng, modelSpec.id, {
                    forecastDays: Math.min(5, modelSpec.horizonDays || 7),
                    launchElevFt: launchElevHint,
                }).catch((err) => {
                    console.warn('[forecast] getVerticalProfile fallback triggered:', err.message);
                    return null;
                })
                : Promise.resolve(null),
            shouldFetchConsensus
                ? getModelConsensus(weatherLat, weatherLng, null, {
                    site: clientSite || preCatalogSite || null,
                }).catch((err) => {
                    console.warn('[forecast] getModelConsensus fallback triggered:', err.message);
                    return null;
                })
                : Promise.resolve(null),
        ]);
        const weatherMs = Date.now() - t0;

        const baseSite = sites[0] || clientSite || {
            name: `Site (${fLat.toFixed(2)}, ${fLng.toFixed(2)})`,
            lat: fLat,
            lng: fLng,
            altitude: 250,
            description: '',
            windDirections: {},
            windDirectionsKnown: false,
            siteTypes: { paragliding: true, ridgeSoaring: true, thermaling: true },
        };
        // Enrich with canonical local catalog metadata + lazy-loaded site guide dossier when matched
        const catalogMatch = findCatalogSiteByIdOrCoords(req.query.siteId || baseSite.id, baseSite.lat, baseSite.lng);
        const site = catalogMatch ? { ...catalogMatch, ...baseSite, id: catalogMatch.id, windDirections: baseSite.windDirectionsKnown ? baseSite.windDirections : catalogMatch.windDirections } : baseSite;
        const siteGuide = getSiteGuide(site.id);
        const windDirections = site?.windDirections || {};
        const windDirectionsKnown = site?.windDirectionsKnown !== false && Object.values(windDirections).some((v) => Number(v) >= 1);

        const hourlyAnalysis = [];
        const rawTimes = rawWeather.hourly.times || [];
        for (let i = 0; i < rawTimes.length; i++) {
            const time = rawTimes[i];
            const rawSpeed = rawWeather.hourly.windSpeed10m?.[i];
            const rawDir = rawWeather.hourly.windDirection10m?.[i];
            // Skip trailing hours beyond model horizon where Open-Meteo returns null wind
            if (rawSpeed == null && rawDir == null) continue;

            const windDir = rawDir ?? 0;
            const windSpeed = rawSpeed ?? 0;
            const windGusts = rawWeather.hourly.windGusts?.[i] ?? windSpeed;
            const cloudCover = rawWeather.hourly.cloudCover?.[i] ?? 0;
            const visibility = rawWeather.hourly.visibility?.[i] ?? 10000;
            const precipitation = rawWeather.hourly.precipitation?.[i] ?? 0;
            const tempC = rawWeather.hourly.temperature?.[i] ?? null;
            const dewPointC = rawWeather.hourly.dewPoint?.[i] ?? null;
            const tempF = tempC != null && Number.isFinite(Number(tempC))
                ? Math.round((Number(tempC) * 9 / 5 + 32) * 10) / 10
                : null;
            const dewpointF = dewPointC != null && Number.isFinite(Number(dewPointC))
                ? Math.round((Number(dewPointC) * 9 / 5 + 32) * 10) / 10
                : null;

            const windScore = getSiteWindScore(windDirections, windDir);
            const windCheck = isWindSpeedFlyable(windSpeed, windGusts, site?.siteTypes);
            const windShear = computeWindShear({
                speed10m: windSpeed,
                dir10m: windDir,
                speed80m: rawWeather.hourly.windSpeed80m?.[i],
                dir80m: rawWeather.hourly.windDirection80m?.[i],
                speed180m: rawWeather.hourly.windSpeed180m?.[i],
                dir180m: rawWeather.hourly.windDirection180m?.[i],
            });
            const cloudbase = computeCloudbaseFt(
                tempC,
                dewPointC,
                site?.altitude || 0
            );
            const thermal = computeThermalQuality({
                cape: rawWeather.hourly.cape?.[i],
                boundaryLayerHeightM: rawWeather.hourly.boundaryLayerHeight?.[i],
                shortwaveRadiation: rawWeather.hourly.shortwaveRadiation?.[i],
                cloudCover,
            });
            const conditions = scoreFlyingConditions({
                windScore,
                windCheck,
                cloudCover,
                visibility,
                precipitation,
                weatherCode: rawWeather.hourly.weatherCode?.[i] ?? null,
                windShear,
                thermal,
                windDirectionsKnown,
            });

            const cardinal = degreesToCardinal(windDir);
            const precipMm = Number((precipitation || 0).toFixed(2));

            hourlyAnalysis.push({
                time,
                hour: parseInt(time.slice(11, 13), 10),
                // Canonical Windy-style meteogram telemetry fields (mph / °F / ft)
                wind: Math.round(windSpeed * 10) / 10,
                gust: Math.round(windGusts * 10) / 10,
                dir: windDir,
                dirCardinal: cardinal,
                tempC,
                tempF,
                dewpointC: dewPointC,
                dewpointF,
                precipMm,
                flyability: conditions.rating,
                lclFt: cloudbase.cloudbaseAglFt,
                lclAslFt: cloudbase.cloudbaseAslFt,
                blhFt: thermal.thermalTopAglFt,
                // Full existing forecast fields preserved for backward compatibility
                windSpeed10m: windSpeed,
                windSpeed80m: rawWeather.hourly.windSpeed80m?.[i],
                windSpeed120m: rawWeather.hourly.windSpeed120m?.[i],
                windSpeed180m: rawWeather.hourly.windSpeed180m?.[i],
                windDirection: windDir,
                windDirection80m: rawWeather.hourly.windDirection80m?.[i],
                windDirection180m: rawWeather.hourly.windDirection180m?.[i],
                windDirectionCardinal: cardinal,
                windGusts,
                cloudCover,
                visibility,
                precipitation,
                temperature: tempC,
                dewPoint: dewPointC,
                humidity: rawWeather.hourly.humidity?.[i],
                pressure: rawWeather.hourly.pressure?.[i],
                weatherCode: rawWeather.hourly.weatherCode?.[i],
                windScore,
                windShear,
                cloudbaseAglFt: cloudbase.cloudbaseAglFt,
                cloudbaseAslFt: cloudbase.cloudbaseAslFt,
                fogRisk: cloudbase.fogRisk,
                boundaryLayerFt: thermal.thermalTopAglFt,
                cape: thermal.cape,
                liftedIndex: rawWeather.hourly.liftedIndex?.[i],
                thermalLevel: thermal.level,
                thermalLabel: thermal.label,
                overdevelopmentRisk: thermal.overdevelopmentRisk,
                rating: conditions.rating,
                issues: conditions.issues,
                positives: conditions.positives,
            });
        }

        const dayGroups = {};
        hourlyAnalysis.forEach(h => {
            const date = h.time.slice(0, 10);
            if (!dayGroups[date]) dayGroups[date] = [];
            dayGroups[date].push(h);
        });

        const days = Object.entries(dayGroups).map(([date, hours]) => {
            const flyableHours = hours.filter(h => h.rating === 'GO');
            const marginalHours = hours.filter(h => h.rating === 'MARGINAL');
            const dayLightHours = hours.filter(h => h.hour >= 7 && h.hour <= 19);
            const flyableDaylight = dayLightHours.filter(h => h.rating === 'GO');

            let bestWindowStart = null, bestWindowEnd = null;
            let maxRun = 0, currentRun = 0, runStart = null;
            dayLightHours.forEach(h => {
                if (h.rating === 'GO') {
                    if (currentRun === 0) runStart = h.time;
                    currentRun++;
                    if (currentRun > maxRun) {
                        maxRun = currentRun;
                        bestWindowStart = runStart;
                        bestWindowEnd = h.time;
                    }
                } else {
                    currentRun = 0;
                }
            });

            const goCount = flyableDaylight.length;
            const totalCount = dayLightHours.length;
            let dayRating;
            if (goCount === 0) dayRating = 'NO_GO';
            else if (goCount >= totalCount * 0.5) dayRating = 'GO';
            else dayRating = 'MARGINAL';

            const windSpeeds = dayLightHours.map(h => h.windSpeed10m);
            const maxWind = windSpeeds.length > 0 ? Math.max(...windSpeeds) : 0;
            const avgWind = windSpeeds.length > 0 ? windSpeeds.reduce((a, b) => a + b, 0) / windSpeeds.length : 0;
            const maxGust = dayLightHours.length > 0 ? Math.max(...dayLightHours.map(h => h.windGusts || 0)) : 0;
            const avgCloud = dayLightHours.length > 0
                ? Math.round(dayLightHours.reduce((a, h) => a + (h.cloudCover || 0), 0) / dayLightHours.length)
                : 0;
            const maxPrecip = dayLightHours.length > 0
                ? Math.max(...dayLightHours.map(h => h.precipitation || 0))
                : 0;
            const dominantDirs = [...new Set(dayLightHours.map(h => h.windDirectionCardinal).filter(Boolean))].join('/');

            // Soaring & shear daylight summaries
            const maxShearMph = dayLightHours.length > 0
                ? Math.max(...dayLightHours.map(h => h.windShear?.speedDeltaMph || 0))
                : 0;
            const maxDirShiftDeg = dayLightHours.length > 0
                ? Math.max(...dayLightHours.map(h => h.windShear?.dirShiftDeg || 0))
                : 0;
            const shearRisk = dayLightHours.some(h => h.windShear?.level === 'SEVERE')
                ? 'SEVERE'
                : dayLightHours.some(h => h.windShear?.level === 'MODERATE')
                    ? 'MODERATE'
                    : 'LOW';

            const cloudbases = dayLightHours.map(h => h.cloudbaseAglFt).filter(v => v != null);
            const avgCloudbaseAglFt = cloudbases.length > 0
                ? Math.round(cloudbases.reduce((a, b) => a + b, 0) / cloudbases.length)
                : null;
            const minCloudbaseAglFt = cloudbases.length > 0 ? Math.min(...cloudbases) : null;

            const blhs = dayLightHours.map(h => h.boundaryLayerFt).filter(v => v != null);
            const maxBoundaryLayerFt = blhs.length > 0 ? Math.max(...blhs) : null;

            const capes = dayLightHours.map(h => h.cape).filter(v => v != null);
            const maxCape = capes.length > 0 ? Math.max(...capes) : null;
            const overdevelopmentRisk = dayLightHours.some(h => h.overdevelopmentRisk);
            const thermalLevel = overdevelopmentRisk
                ? 'OVERDEVELOPMENT'
                : dayLightHours.some(h => h.thermalLevel === 'STRONG')
                    ? 'STRONG'
                    : dayLightHours.some(h => h.thermalLevel === 'MODERATE')
                        ? 'MODERATE'
                        : 'STABLE';

            return {
                date,
                dayRating,
                goHours: flyableHours.length,
                marginalHours: marginalHours.length,
                flyableDaylightHours: flyableDaylight.length,
                totalDaylightHours: dayLightHours.length,
                bestWindowStart,
                bestWindowEnd,
                bestWindowHours: maxRun,
                maxWindMph: Math.round(maxWind),
                avgWindMph: Math.round(avgWind),
                maxGustMph: Math.round(maxGust),
                avgCloudPct: avgCloud,
                maxPrecipMm: Number(maxPrecip.toFixed(2)),
                dominantWindDirs: dominantDirs,
                soaring: {
                    maxShearMph,
                    maxDirShiftDeg,
                    shearRisk,
                    avgCloudbaseAglFt,
                    minCloudbaseAglFt,
                    maxBoundaryLayerFt,
                    maxCape,
                    thermalLevel,
                    overdevelopmentRisk,
                },
                hours,
            };
        });

        const headerAuth = parseAIRequestHeaders(req);
        const auth = resolveRequestAiCredentials(req, headerAuth);
        const pilotProfile = parsePilotProfileHeader(req);
        const shouldSkipAi = skipAi === '1' || skipAi === 'true';

        const tLlm = Date.now();
        // Fast path (`?skipAi=1`): return weather, charts, and soaring metrics in ~250ms while
        // the client fetches the AI verdict asynchronously via `POST /api/forecast/verdict`.
        const aiVerdicts = (!shouldSkipAi && site && auth.apiKey && auth.provider !== 'webai')
            ? await getAiWeeklyVerdicts(site, rawWeather, auth.apiKey, pilotProfile, auth.provider, auth.preferredModel, null, siteGuide)
            : null;
        const llmMs = aiVerdicts ? (Date.now() - tLlm) : 0;

        // Derive today's date from Open-Meteo's site-local timestamp (not server UTC)
        const today =
            rawWeather.current?.time?.slice(0, 10) ||
            days[0]?.date ||
            new Date().toISOString().slice(0, 10);
        const aiVerdict = aiVerdicts?.[today] || null;
        const aiStatus = aiVerdict?._aiStatus || { busy: false, retries: 0, fallbackUsed: false, message: null };

        res.setHeader('Server-Timing', `weather;dur=${weatherMs}${llmMs ? `, llm;dur=${llmMs}` : ''}`);
        res.json({
            site: site ? {
                id: site.id,
                name: site.name,
                siteGroup: site.siteGroup,
                launchName: site.launchName,
                description: site.description,
                windArc: site.windArc,
                favorableDirections: site.favorableDirections,
                marginalDirections: site.marginalDirections,
                windDirections: site.windDirections,
                windDirectionsKnown,
                lat: site.lat,
                lng: site.lng,
                altitude: site.altitude,
                verticalDropFt: site.verticalDropFt,
                nearestLz: site.nearestLz,
                region: site.region,
                country: site.country,
                siteRating: site.siteRating,
                flightCount: site.flightCount,
                siteRecordKm: site.siteRecordKm,
                usage: site.usage,
                accessType: site.accessType,
                topLanding: site.topLanding,
                radioFreqs: site.radioFreqs,
                clubUrl: site.clubUrl,
                lastUpdated: site.lastUpdated,
                siteTypes: site.siteTypes,
            } : null,
            siteGuide: siteGuide || null,
            modelId: modelSpec.id,
            openMeteoModel: modelSpec.openMeteoModel,
            modelMeta: modelSpec,
            current: rawWeather.current,
            today,
            hourly: hourlyAnalysis,
            days,
            verticalProfile: verticalProfile || null,
            consensus: consensus || null,
            units: rawWeather.units,
            aiVerdict,
            aiVerdicts,
            aiStatus,
        });
    } catch (err) {
        console.error('[forecast]', err.message);
        res.status(500).json({ error: err.message });
    }
});

/**
 * POST /api/forecast/verdict
 * Decoupled async AI verdict endpoint — computes 7-day AI verdicts directly from
 * already-loaded forecast `days` (zero duplicate Open-Meteo fetch) so the forecast
 * UI renders charts & soaring telemetry immediately in ~250ms.
 */
router.post('/verdict', async (req, res) => {
    const { site, days, today } = req.body || {};
    if (!site || !Array.isArray(days) || days.length === 0) {
        return res.status(400).json({ error: 'site and days array are required' });
    }

    const headerAuth = parseAIRequestHeaders(req);
    const auth = resolveRequestAiCredentials(req, headerAuth);

    if (auth.quotaExceeded) {
        return res.status(429).json({
            error: `Daily free AI limit (${auth.limit}/day) reached. Add your own free Google AI Studio API key in AI Model Studio for unlimited forecasts.`,
            quotaExceeded: true,
            limit: auth.limit,
        });
    }

    if (!auth.apiKey || auth.provider === 'webai') {
        return res.json({ aiVerdict: null, aiVerdicts: null });
    }

    const pilotProfile = parsePilotProfileHeader(req);

    try {
        const t0 = Date.now();
        const catalogMatch = findCatalogSiteByIdOrCoords(site.id, Number(site.lat), Number(site.lng));
        const enrichedSite = catalogMatch ? { ...catalogMatch, ...site, id: catalogMatch.id } : site;
        const siteGuide = getSiteGuide(enrichedSite.id);
        const aiVerdicts = await getAiWeeklyVerdicts(
            enrichedSite,
            null,
            auth.apiKey,
            pilotProfile,
            auth.provider,
            auth.preferredModel,
            days,
            siteGuide
        );
        const targetToday = today || days[0]?.date || new Date().toISOString().slice(0, 10);
        const aiVerdict = aiVerdicts?.[targetToday] || Object.values(aiVerdicts || {})[0] || null;

        // Only consume free-tier quota on fresh LLM generation (shared cache hits are free!)
        let freeTierMeta = null;
        if (auth.sponsored && aiVerdict && !aiVerdict._fallback) {
            const quota = aiVerdict._isCached
                ? { remaining: auth.remaining, limit: auth.limit }
                : consumeFreeTierQuota(req);
            freeTierMeta = { sponsored: true, remaining: quota.remaining, limit: quota.limit };
            aiVerdict._freeTier = true;
        }

        const aiStatus = aiVerdict?._aiStatus || { busy: false, retries: 0, fallbackUsed: false, message: null };
        res.setHeader('Server-Timing', `llm;dur=${Date.now() - t0}`);
        res.json({ aiVerdict, aiVerdicts, aiStatus, freeTier: freeTierMeta });
    } catch (err) {
        console.error('[forecast/verdict]', err.message);
        res.status(500).json({ error: err.message });
    }
});

export default router;
