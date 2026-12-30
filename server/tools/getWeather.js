import axios from 'axios';
import NodeCache from 'node-cache';
import { cache } from '../services/cache.js';
import {
    resolveWeatherModel,
    PRESSURE_LEVELS_FULL,
    CONSENSUS_MODELS,
    getConfidenceTierForDayIndex,
    formatModelSourceLabel,
} from '../../shared/weatherModels.js';
import {
    degreesToCardinal,
    angularDiffDeg,
    computeCloudbaseFt,
    getSiteWindScore,
    isWindSpeedFlyable,
    scoreFlyingConditions,
    describeWeatherCode,
    buildRainWarning,
} from '../utils/windUtils.js';

const METERS_TO_FEET = 3.28084;

// Dedicated 15-minute bounded caches for vertical sounding profiles and multi-model consensus
const verticalProfileCache = new NodeCache({ stdTTL: 900, checkperiod: 120, maxKeys: 400 });
const consensusCache = new NodeCache({ stdTTL: 900, checkperiod: 120, maxKeys: 400 });

export const getWeatherDeclaration = {
    name: 'get_weather_forecast',
    description: 'Get current weather conditions, next-18h hourly trends, and up to a 14-day site-local daily weather outlook (Auto/GFS up to 14 days, ECMWF 10 days, ICON 7 days, HRRR 3km 48h) for any coordinates. Supports explicit weather model switching (`auto`, `hrrr`, `ecmwf`, `gfs`, `icon`). Returns wind speeds in mph, gusts, directions, multi-altitude winds, temperature, cloud cover, precipitation, per-day confidence tiers, and explicit data sources.',
    parameters: {
        type: 'object',
        properties: {
            lat: { type: 'number', description: 'Latitude of the location' },
            lng: { type: 'number', description: 'Longitude of the location' },
            timezone: { type: 'string', description: 'Timezone string e.g. America/Los_Angeles (default: auto)' },
            model: {
                type: 'string',
                enum: ['auto', 'hrrr', 'ecmwf', 'gfs', 'icon'],
                description: 'Weather model to query: auto (best-match up to 14d), hrrr (NOAA 3km US, 48h/2d), ecmwf (IFS 9km, 10d), gfs (NOAA 13km, 14d), or icon (DWD 11km, 7d). Default: auto.',
            },
            forecastDays: { type: 'number', description: 'Number of forecast days to include (1-14, default 14; automatically capped to the selected model max horizon).' },
        },
        required: ['lat', 'lng'],
    },
};

const HOURLY_VARS = [
    'wind_speed_10m', 'wind_speed_80m', 'wind_speed_120m', 'wind_speed_180m',
    'wind_direction_10m', 'wind_direction_80m', 'wind_direction_120m', 'wind_direction_180m',
    'wind_gusts_10m',
    'temperature_2m',
    'dew_point_2m',
    'cloud_cover',
    'visibility',
    'precipitation',
    'precipitation_probability',
    'relative_humidity_2m',
    'surface_pressure',
    'weather_code',
    'boundary_layer_height',
    'cape',
    'lifted_index',
    'freezing_level_height',
    'shortwave_radiation',
];

const CURRENT_VARS = [
    'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m',
    'temperature_2m', 'dew_point_2m', 'cloud_cover', 'visibility', 'precipitation',
    'relative_humidity_2m', 'surface_pressure', 'weather_code',
];

// Lean variable subset for fast home-map pin coloring & consensus checks (includes WMO weather_code & precip probability)
const LEAN_MAP_HOURLY_VARS = [
    'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m', 'cloud_cover', 'precipitation', 'precipitation_probability', 'weather_code',
];
const LEAN_MAP_CURRENT_VARS = [
    'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m', 'cloud_cover', 'precipitation', 'weather_code',
];

function cToF(c) {
    if (c === null || c === undefined || !Number.isFinite(Number(c))) return null;
    return Math.round((Number(c) * 9 / 5 + 32) * 10) / 10;
}

/**
 * Magnus-Tetens dewpoint approximation (°C) from ambient temperature (°C) and relative humidity (%).
 */
export function computeDewpointFromRh(tempC, rhPct) {
    if (tempC === null || tempC === undefined || rhPct === null || rhPct === undefined) return null;
    const t = Number(tempC);
    const rh = Number(rhPct);
    if (!Number.isFinite(t) || !Number.isFinite(rh) || rh <= 0) return null;
    const clampedRh = Math.max(1, Math.min(100, rh));
    const a = 17.625;
    const b = 243.04;
    const gamma = Math.log(clampedRh / 100) + (a * t) / (b + t);
    return Math.round(((b * gamma) / (a - gamma)) * 10) / 10;
}

export function normalizeOpenMeteoPayload(data, forecastDays = 2, modelSpec = null) {
    const current = data?.current || {};
    const hourlyTimes = data?.hourly?.time || [];
    const startIdx = current.time ? hourlyTimes.findIndex((t) => t >= current.time) : 0;

    const slice = (arr) => {
        if (!arr) return [];
        if (forecastDays > 2) return arr;
        const idx = startIdx >= 0 ? startIdx : 0;
        return arr.slice(idx, idx + 12);
    };

    const result = {
        current: {
            time: current.time,
            windSpeed10m: current.wind_speed_10m,
            windDirection10m: current.wind_direction_10m,
            windGusts: current.wind_gusts_10m,
            temperature: current.temperature_2m,
            dewPoint: current.dew_point_2m,
            cloudCover: current.cloud_cover,
            visibility: current.visibility,
            precipitation: current.precipitation,
            humidity: current.relative_humidity_2m,
            pressure: current.surface_pressure,
            weatherCode: current.weather_code,
            weatherCondition: describeWeatherCode(current.weather_code),
        },
        hourly: {
            times: slice(hourlyTimes),
            windSpeed10m: slice(data?.hourly?.wind_speed_10m),
            windSpeed80m: slice(data?.hourly?.wind_speed_80m),
            windSpeed120m: slice(data?.hourly?.wind_speed_120m),
            windSpeed180m: slice(data?.hourly?.wind_speed_180m),
            windDirection10m: slice(data?.hourly?.wind_direction_10m),
            windDirection80m: slice(data?.hourly?.wind_direction_80m),
            windDirection120m: slice(data?.hourly?.wind_direction_120m),
            windDirection180m: slice(data?.hourly?.wind_direction_180m),
            windGusts: slice(data?.hourly?.wind_gusts_10m),
            temperature: slice(data?.hourly?.temperature_2m),
            dewPoint: slice(data?.hourly?.dew_point_2m),
            cloudCover: slice(data?.hourly?.cloud_cover),
            visibility: slice(data?.hourly?.visibility),
            precipitation: slice(data?.hourly?.precipitation),
            precipProb: slice(data?.hourly?.precipitation_probability),
            humidity: slice(data?.hourly?.relative_humidity_2m),
            pressure: slice(data?.hourly?.surface_pressure),
            weatherCode: slice(data?.hourly?.weather_code),
            boundaryLayerHeight: slice(data?.hourly?.boundary_layer_height),
            cape: slice(data?.hourly?.cape),
            liftedIndex: slice(data?.hourly?.lifted_index),
            freezingLevelHeight: slice(data?.hourly?.freezing_level_height),
            shortwaveRadiation: slice(data?.hourly?.shortwave_radiation),
        },
        units: {
            windSpeed: 'mph',
            temperature: '°C',
            visibility: 'm',
            precipitation: 'mm/h',
            pressure: 'hPa',
            boundaryLayerHeight: 'm',
            cape: 'J/kg',
        },
    };

    if (modelSpec) {
        result.modelId = modelSpec.id;
        result.openMeteoModel = modelSpec.openMeteoModel;
    }

    return result;
}

/**
 * Full hourly + current weather fetch for a launch.
 * Resolves canonical and legacy model aliases through `shared/weatherModels.js`
 * and clamps `forecastDays` to the selected model's maximum supported horizon.
 */
export async function getWeather({ lat, lng, timezone = 'auto', model = null, models = 'best_match', forecastDays = 2 }) {
    const modelSpec = resolveWeatherModel(model || models);
    const resolvedModel = modelSpec.openMeteoModel;
    const maxDays = modelSpec.maxForecastDays || modelSpec.horizonDays || 14;
    const parsedDays = Number.isFinite(Number(forecastDays)) ? Math.round(Number(forecastDays)) : 2;
    const clampedDays = Math.max(1, Math.min(maxDays, parsedDays));
    const cacheKey = `${lat},${lng},${resolvedModel},${clampedDays}`;
    const cached = cache.getWeather(cacheKey);
    if (cached) {
        console.log(`[getWeather] Cache hit for ${cacheKey}`);
        return cached;
    }

    const hourlyVars = modelSpec.supportsBoundaryLayerHeight
        ? HOURLY_VARS
        : HOURLY_VARS.filter((v) => v !== 'boundary_layer_height');

    const params = {
        latitude: lat,
        longitude: lng,
        hourly: hourlyVars.join(','),
        current: CURRENT_VARS.join(','),
        forecast_days: clampedDays,
        timezone,
        wind_speed_unit: 'mph',
        models: resolvedModel,
    };

    const response = await axios.get('https://api.open-meteo.com/v1/forecast', {
        params,
        timeout: 10000,
    });

    // For extended multi-day fetches with HRRR (2-day horizon), preserve full 48h array instead of 12h slice
    const keepFullHourly = clampedDays > 2 || modelSpec.id === 'hrrr';
    const result = normalizeOpenMeteoPayload(response.data, keepFullHourly ? Math.max(clampedDays, 3) : clampedDays, modelSpec);
    cache.setWeather(cacheKey, result);
    return result;
}

/**
 * Multi-site batched weather lookup using Open-Meteo's native comma-separated
 * coordinate endpoint (`latitude=a,b,c&longitude=x,y,z`) in a single HTTP request.
 */
export async function getBatchWeather(
    coordsList = [],
    { timezone = 'auto', model = null, models = 'best_match', forecastDays = 2 } = {}
) {
    if (!Array.isArray(coordsList) || coordsList.length === 0) return [];

    const modelSpec = resolveWeatherModel(model || models);
    const resolvedModel = modelSpec.openMeteoModel;
    const maxDays = modelSpec.maxForecastDays || modelSpec.horizonDays || 14;
    const parsedDays = Number.isFinite(Number(forecastDays)) ? Math.round(Number(forecastDays)) : 2;
    const clampedDays = Math.max(1, Math.min(maxDays, parsedDays));
    const keepFullHourly = clampedDays > 2 || modelSpec.id === 'hrrr';
    const results = new Array(coordsList.length).fill(null);
    const uncached = [];

    coordsList.forEach((coord, idx) => {
        const key = `${coord.lat},${coord.lng},${resolvedModel},${clampedDays}`;
        const hit = cache.getWeather(key);
        if (hit) {
            results[idx] = hit;
        } else {
            uncached.push({ idx, lat: coord.lat, lng: coord.lng, key });
        }
    });

    if (uncached.length === 0) {
        return results;
    }

    const hourlyVars = modelSpec.supportsBoundaryLayerHeight
        ? HOURLY_VARS
        : HOURLY_VARS.filter((v) => v !== 'boundary_layer_height');

    const CHUNK_SIZE = 25;
    const chunks = [];
    for (let start = 0; start < uncached.length; start += CHUNK_SIZE) {
        chunks.push(uncached.slice(start, start + CHUNK_SIZE));
    }

    await Promise.all(chunks.map(async (chunk) => {
        const params = {
            latitude: chunk.map((c) => c.lat).join(','),
            longitude: chunk.map((c) => c.lng).join(','),
            hourly: hourlyVars.join(','),
            current: CURRENT_VARS.join(','),
            forecast_days: clampedDays,
            timezone,
            wind_speed_unit: 'mph',
            models: resolvedModel,
        };

        const response = await axios.get('https://api.open-meteo.com/v1/forecast', {
            params,
            timeout: 12000,
        });

        const payloads = Array.isArray(response.data) ? response.data : [response.data];
        chunk.forEach((entry, i) => {
            const raw = payloads[i];
            if (!raw) return;
            const normalized = normalizeOpenMeteoPayload(raw, keepFullHourly ? Math.max(clampedDays, 3) : clampedDays, modelSpec);
            cache.setWeather(entry.key, normalized);
            results[entry.idx] = normalized;
        });
    }));

    return results;
}

/**
 * Fast lean batch weather specifically for home-page map pin evaluation (`GET /api/sites`).
 */
export async function getLeanMapWeatherBatch(coordsList = [], { timezone = 'auto' } = {}) {
    if (!Array.isArray(coordsList) || coordsList.length === 0) return [];

    const results = new Array(coordsList.length).fill(null);
    const uncached = [];

    coordsList.forEach((coord, idx) => {
        const key = `lean:${Number(coord.lat).toFixed(3)},${Number(coord.lng).toFixed(3)}`;
        const hit = cache.getWeather(key);
        if (hit) {
            results[idx] = hit;
        } else {
            uncached.push({ idx, lat: coord.lat, lng: coord.lng, key });
        }
    });

    if (uncached.length === 0) return results;

    const CHUNK_SIZE = 30;
    const chunks = [];
    for (let start = 0; start < uncached.length; start += CHUNK_SIZE) {
        chunks.push(uncached.slice(start, start + CHUNK_SIZE));
    }

    await Promise.all(chunks.map(async (chunk) => {
        const params = {
            latitude: chunk.map((c) => c.lat).join(','),
            longitude: chunk.map((c) => c.lng).join(','),
            hourly: LEAN_MAP_HOURLY_VARS.join(','),
            current: LEAN_MAP_CURRENT_VARS.join(','),
            forecast_days: 1,
            timezone,
            wind_speed_unit: 'mph',
        };

        const response = await axios.get('https://api.open-meteo.com/v1/forecast', {
            params,
            timeout: 8000,
        });

        const payloads = Array.isArray(response.data) ? response.data : [response.data];
        chunk.forEach((entry, i) => {
            const raw = payloads[i];
            if (!raw) return;
            const current = raw.current || {};
            const hourly = raw.hourly || {};
            const normalized = {
                current: {
                    time: current.time,
                    windSpeed10m: current.wind_speed_10m,
                    windDirection10m: current.wind_direction_10m,
                    windGusts: current.wind_gusts_10m,
                    cloudCover: current.cloud_cover,
                    visibility: 10000,
                    precipitation: current.precipitation,
                    weatherCode: current.weather_code,
                    weatherCondition: describeWeatherCode(current.weather_code),
                },
                hourly: {
                    times: hourly.time || [],
                    windSpeed10m: hourly.wind_speed_10m || [],
                    windDirection10m: hourly.wind_direction_10m || [],
                    windGusts: hourly.wind_gusts_10m || [],
                    cloudCover: hourly.cloud_cover || [],
                    visibility: [],
                    precipitation: hourly.precipitation || [],
                    precipProb: hourly.precipitation_probability || [],
                    weatherCode: hourly.weather_code || [],
                },
            };
            cache.setWeather(entry.key, normalized);
            results[entry.idx] = normalized;
        });
    }));

    return results;
}

/**
 * Extended weather fetch — up to 7 full days of hourly data (automatically capped to model horizon, e.g. 2 days for HRRR).
 */
export async function getExtendedWeather(lat, lng, models = 'best_match') {
    const spec = resolveWeatherModel(models);
    const forecastDays = Math.min(7, spec.horizonDays || 7);
    return await getWeather({ lat, lng, models: spec.id, forecastDays });
}

/**
 * Format a site-local `YYYY-MM-DD` date string into `'Today'`, `'Tomorrow'`, or the weekday name
 * (e.g. `'Saturday'`) without any server-UTC timezone drift.
 */
export function formatSiteLocalDayName(dateStr, todayStr) {
    if (!dateStr || typeof dateStr !== 'string') return '';
    if (todayStr && dateStr === todayStr) return 'Today';
    const parts = dateStr.split('-').map(Number);
    if (parts.length !== 3 || !parts.every(Number.isFinite)) return dateStr;
    const dtMs = Date.UTC(parts[0], parts[1] - 1, parts[2], 12);
    if (todayStr) {
        const tParts = todayStr.split('-').map(Number);
        if (tParts.length === 3 && tParts.every(Number.isFinite)) {
            const todayMs = Date.UTC(tParts[0], tParts[1] - 1, tParts[2], 12);
            const diffDays = Math.round((dtMs - todayMs) / 86_400_000);
            if (diffDays === 1) return 'Tomorrow';
        }
    }
    return new Date(dtMs).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
}

/**
 * Summarize an up-to-14-day `getWeather()` payload into a token-lean & WebRTC-friendly
 * structure for LLM chat and Gemini Live Voice:
 * - `current` snapshot (mph & °F)
 * - `next18Hours` starting from site-local `current.time`
 * - `dailySummary[]` covering up to 14 site-local days with per-day `confidenceTier`
 * - Explicit model metadata (`model`, `modelLabel`, `modelResolution`, `modelMaxDays`,
 *   `maxForecastDate`, `horizonNote`) and `sources[]` for mandatory pilot attribution
 */
export function summarizeWeatherForLlm(weather, { modelSpec = null, requestedDays = 14 } = {}) {
    const spec = modelSpec || resolveWeatherModel(weather?.modelId || weather?.openMeteoModel || 'auto');
    const maxDays = spec.maxForecastDays || spec.horizonDays || 14;
    const reqDays = Number.isFinite(Number(requestedDays)) ? Math.round(Number(requestedDays)) : maxDays;
    const targetDays = Math.max(1, Math.min(maxDays, reqDays));

    const current = weather?.current || {};
    const hourly = weather?.hourly || {};
    const times = Array.isArray(hourly.times) ? hourly.times : [];

    const today =
        current.time?.slice(0, 10) ||
        times[0]?.slice(0, 10) ||
        new Date().toISOString().slice(0, 10);

    let startIdx = 0;
    if (current.time && times.length > 0) {
        const found = times.findIndex((t) => t >= current.time);
        if (found >= 0) startIdx = found;
    }

    const next18Hours = times.slice(startIdx, startIdx + 18).map((time, offset) => {
        const i = startIdx + offset;
        const dirDeg = hourly.windDirection10m?.[i];
        const wCode = hourly.weatherCode?.[i] ?? null;
        return {
            time,
            windMph: hourly.windSpeed10m?.[i] != null ? Math.round(hourly.windSpeed10m[i]) : null,
            gustMph: hourly.windGusts?.[i] != null ? Math.round(hourly.windGusts[i]) : null,
            dir: dirDeg != null ? degreesToCardinal(dirDeg) : null,
            aloft591ftMph: hourly.windSpeed180m?.[i] != null ? Math.round(hourly.windSpeed180m[i]) : null,
            cloudCover: hourly.cloudCover?.[i] != null ? Math.round(hourly.cloudCover[i]) : null,
            precipMm: hourly.precipitation?.[i] != null ? Number(Number(hourly.precipitation[i]).toFixed(2)) : 0,
            precipProbPct: hourly.precipProb?.[i] != null && Number.isFinite(Number(hourly.precipProb[i]))
                ? Math.round(Number(hourly.precipProb[i]))
                : null,
            weatherCondition: describeWeatherCode(wCode),
            tempF: cToF(hourly.temperature?.[i]),
        };
    });

    const next6Slice = times.slice(startIdx, startIdx + 6);
    const next6Precips = next6Slice.map((_, offset) => Number(hourly.precipitation?.[startIdx + offset]) || 0);
    const next6Probs = next6Slice
        .map((_, offset) => hourly.precipProb?.[startIdx + offset])
        .filter((v) => v != null && Number.isFinite(Number(v)))
        .map(Number);
    const next6Codes = next6Slice.map((_, offset) => hourly.weatherCode?.[startIdx + offset]);
    const maxPrecipNext6hMm = next6Precips.length > 0 ? Number(Math.max(...next6Precips).toFixed(2)) : 0;
    const maxPrecipProbNext6hPct = next6Probs.length > 0 ? Math.round(Math.max(...next6Probs)) : null;
    const currentWeatherCondition = describeWeatherCode(current.weatherCode ?? next6Codes[0] ?? null);
    const rainWarning = buildRainWarning({
        currentPrecipMm: current.precipitation ?? 0,
        currentWeatherCode: current.weatherCode ?? null,
        maxPrecipNext6hMm,
        maxPrecipProbNext6hPct,
        next6hWeatherCodes: next6Codes,
    });

    // Group hourly indices by site-local date (up to 14 days, capped to model horizon)
    const dayBuckets = new Map();
    times.forEach((time, i) => {
        const date = time.slice(0, 10);
        if (!dayBuckets.has(date)) dayBuckets.set(date, []);
        dayBuckets.get(date).push(i);
    });

    const dailySummary = [];
    for (const [date, indices] of dayBuckets.entries()) {
        if (dailySummary.length >= targetDays) break;
        const daylight = indices.filter((i) => {
            const hr = parseInt(times[i].slice(11, 13), 10);
            return hr >= 7 && hr <= 19;
        });
        const sampleIndices = daylight.length > 0 ? daylight : indices;

        const winds = sampleIndices.map((i) => hourly.windSpeed10m?.[i]).filter((v) => v != null && Number.isFinite(Number(v)));
        const gusts = sampleIndices.map((i) => hourly.windGusts?.[i]).filter((v) => v != null && Number.isFinite(Number(v)));
        const clouds = sampleIndices.map((i) => hourly.cloudCover?.[i]).filter((v) => v != null && Number.isFinite(Number(v)));
        const tempsF = indices.map((i) => cToF(hourly.temperature?.[i])).filter((v) => v !== null);
        const precips = indices.map((i) => Number(hourly.precipitation?.[i]) || 0);
        const probs = sampleIndices
            .map((i) => hourly.precipProb?.[i])
            .filter((v) => v != null && Number.isFinite(Number(v)))
            .map(Number);
        const dayCodes = sampleIndices
            .map((i) => hourly.weatherCode?.[i])
            .filter((v) => v != null && Number.isFinite(Number(v)))
            .map(Number);
        // Pick the worst (highest-severity) WMO weather code during daylight so storms/rain are never masked by earlier clear hours
        const worstDayCode = dayCodes.length > 0 ? Math.max(...dayCodes) : null;

        // Skip trailing all-null days beyond the model's real data horizon
        if (winds.length === 0 && tempsF.length === 0) continue;

        const dirCounts = {};
        for (const i of sampleIndices) {
            const deg = hourly.windDirection10m?.[i];
            if (deg == null) continue;
            const card = degreesToCardinal(deg);
            dirCounts[card] = (dirCounts[card] || 0) + 1;
        }
        const dominantDir = Object.entries(dirCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || null;

        const dayIndex = dailySummary.length;
        dailySummary.push({
            date,
            dayName: formatSiteLocalDayName(date, today),
            confidenceTier: getConfidenceTierForDayIndex(dayIndex, spec.id),
            weatherCondition: describeWeatherCode(worstDayCode),
            avgWindMph: winds.length > 0 ? Math.round(winds.reduce((a, b) => a + Number(b), 0) / winds.length) : null,
            maxGustMph: gusts.length > 0 ? Math.round(Math.max(...gusts.map(Number))) : null,
            dominantDir,
            maxTempF: tempsF.length > 0 ? Math.round(Math.max(...tempsF)) : null,
            minTempF: tempsF.length > 0 ? Math.round(Math.min(...tempsF)) : null,
            avgCloudCover: clouds.length > 0 ? Math.round(clouds.reduce((a, b) => a + Number(b), 0) / clouds.length) : null,
            totalPrecipMm: Number(precips.reduce((a, b) => a + b, 0).toFixed(2)),
            maxPrecipProbPct: probs.length > 0 ? Math.round(Math.max(...probs)) : null,
        });
    }

    const maxForecastDate = dailySummary[dailySummary.length - 1]?.date || today;
    const horizonNote = reqDays > maxDays
        ? `${spec.label} (${spec.resolution}) covers up to ${maxDays} day${maxDays === 1 ? '' : 's'} (through ${maxForecastDate}); switch to ECMWF (10d) or GFS/Auto (14d) for further out.`
        : dailySummary.length >= 8
            ? `Days 1–2 are high-resolution (${spec.id === 'auto' ? 'HRRR 3km' : spec.shortLabel}), Days 3–7 are medium-range, and Days 8–${dailySummary.length} are extended trends (through ${maxForecastDate}).`
            : null;

    return {
        today,
        model: spec.id,
        modelLabel: spec.shortLabel,
        modelResolution: spec.resolution,
        modelMaxDays: maxDays,
        maxForecastDate,
        horizonNote,
        forecastHorizon: `${dailySummary.length} days via ${spec.shortLabel} (through ${maxForecastDate})`,
        sources: [formatModelSourceLabel(spec)],
        maxPrecipNext6hMm,
        maxPrecipProbNext6hPct,
        rainWarning,
        current: {
            ...current,
            weatherCondition: currentWeatherCondition,
            windDirectionCardinal: current.windDirection10m != null ? degreesToCardinal(current.windDirection10m) : null,
            tempF: cToF(current.temperature),
        },
        next18Hours,
        dailySummary,
        units: weather?.units || { windSpeed: 'mph', temperature: '°C', precipitation: 'mm/h' },
    };
}

/**
 * LLM & Live Voice tool handler for `get_weather_forecast`:
 * Fetches up to 14 days of Open-Meteo telemetry on the requested model (`auto`, `hrrr`, `ecmwf`, `gfs`, `icon`)
 * and returns the compact `summarizeWeatherForLlm()` payload with explicit `sources[]`.
 */
export async function getWeatherForLlm({ lat, lng, timezone = 'auto', model = 'auto', forecastDays = 14 }) {
    const spec = resolveWeatherModel(model);
    const requestedDays = Number.isFinite(Number(forecastDays)) ? Math.round(Number(forecastDays)) : (spec.maxForecastDays || 14);
    const clampedDays = Math.max(1, Math.min(spec.maxForecastDays || 14, requestedDays));
    const fullWeather = await getWeather({ lat, lng, timezone, model: spec.id, forecastDays: clampedDays });
    return summarizeWeatherForLlm(fullWeather, { modelSpec: spec, requestedDays });
}

/**
 * Normalize a raw Open-Meteo pressure-level response into a clean, sparse-safe
 * VerticalProfile structure for Windgram (`Thermals | Wind`) and Live Emagram Soundings.
 *
 * Only pressure levels that contain non-null data are returned so both 9-level models
 * (`auto`, `hrrr`, `gfs`, `icon`) and 4-level `ecmwf_ifs025` render cleanly.
 *
 * @param {any} rawData
 * @param {import('../../shared/types.d.ts').WeatherModelSpec} modelSpec
 * @param {number} [launchElevFt=0]
 */
export function normalizeVerticalProfilePayload(rawData, modelSpec, launchElevFt = 0) {
    const spec = modelSpec || resolveWeatherModel('auto');
    const hourly = rawData?.hourly || {};
    const times = Array.isArray(hourly.time) ? hourly.time : [];

    // Check which pressure levels have at least one non-null speed or temperature sample
    const candidateLevels = Array.isArray(spec.pressureLevels) && spec.pressureLevels.length > 0
        ? spec.pressureLevels
        : PRESSURE_LEVELS_FULL;

    const availableLevels = candidateLevels.filter((p) => {
        const wsArr = hourly[`wind_speed_${p}hPa`];
        const tArr = hourly[`temperature_${p}hPa`];
        const hasWs = Array.isArray(wsArr) && wsArr.some((v) => v !== null && v !== undefined && Number.isFinite(Number(v)));
        const hasT = Array.isArray(tArr) && tArr.some((v) => v !== null && v !== undefined && Number.isFinite(Number(v)));
        return hasWs || hasT;
    });

    const hours = [];
    for (let i = 0; i < times.length; i++) {
        const surfaceTempC = hourly.temperature_2m?.[i] != null && Number.isFinite(Number(hourly.temperature_2m[i]))
            ? Math.round(Number(hourly.temperature_2m[i]) * 10) / 10
            : null;
        const surfaceDewpointC = hourly.dew_point_2m?.[i] != null && Number.isFinite(Number(hourly.dew_point_2m[i]))
            ? Math.round(Number(hourly.dew_point_2m[i]) * 10) / 10
            : null;

        const blhRaw = hourly.boundary_layer_height?.[i];
        const boundaryLayerHeightM = blhRaw != null && Number.isFinite(Number(blhRaw)) ? Math.round(Number(blhRaw)) : null;
        const boundaryLayerHeightFt = boundaryLayerHeightM != null ? Math.round(boundaryLayerHeightM * METERS_TO_FEET) : null;

        const cloudbase = computeCloudbaseFt(surfaceTempC, surfaceDewpointC, launchElevFt);

        const rawLevels = [];
        for (const p of availableLevels) {
            const ws = hourly[`wind_speed_${p}hPa`]?.[i];
            const wd = hourly[`wind_direction_${p}hPa`]?.[i];
            const tc = hourly[`temperature_${p}hPa`]?.[i];
            const rh = hourly[`relative_humidity_${p}hPa`]?.[i];
            const geo = hourly[`geopotential_height_${p}hPa`]?.[i];

            const windSpeedMph = ws != null && Number.isFinite(Number(ws)) ? Math.round(Number(ws) * 10) / 10 : null;
            const windDirDeg = wd != null && Number.isFinite(Number(wd)) ? ((Math.round(Number(wd)) % 360) + 360) % 360 : null;
            const tempC = tc != null && Number.isFinite(Number(tc)) ? Math.round(Number(tc) * 10) / 10 : null;
            const relativeHumidity = rh != null && Number.isFinite(Number(rh)) ? Math.round(Number(rh)) : null;
            const altitudeM = geo != null && Number.isFinite(Number(geo)) ? Math.round(Number(geo)) : null;
            const altitudeFt = altitudeM != null ? Math.round(altitudeM * METERS_TO_FEET) : null;

            // Skip completely null level samples for this hour
            if (windSpeedMph === null && tempC === null && altitudeM === null) continue;

            const dewpointC = computeDewpointFromRh(tempC, relativeHumidity);
            rawLevels.push({
                pressureHpa: p,
                altitudeM,
                altitudeFt,
                windSpeedMph,
                windDirDeg,
                windDirCardinal: windDirDeg !== null ? degreesToCardinal(windDirDeg) : null,
                tempC,
                tempF: cToF(tempC),
                dewpointC,
                dewpointF: cToF(dewpointC),
                relativeHumidity,
                thermalPotential: null,
            });
        }

        // Skip trailing hours beyond model horizon where both surface and pressure levels are empty
        if (rawLevels.length === 0 && surfaceTempC === null) continue;

        // Compute lapse-rate thermal potential (0..100) between adjacent pressure levels
        for (let k = 0; k < rawLevels.length; k++) {
            const lower = rawLevels[k];
            const upper = rawLevels[k + 1] || rawLevels[k - 1];
            if (
                lower.tempC !== null &&
                upper &&
                upper.tempC !== null &&
                lower.altitudeM !== null &&
                upper.altitudeM !== null
            ) {
                const isUpward = rawLevels[k + 1] !== undefined;
                const dzM = isUpward ? (upper.altitudeM - lower.altitudeM) : (lower.altitudeM - upper.altitudeM);
                const dT = isUpward ? (lower.tempC - upper.tempC) : (upper.tempC - lower.tempC);
                if (dzM > 50) {
                    const lapseCPerKm = (dT / dzM) * 1000;
                    // 2.0 °C/km (inversion/stable) -> 0; 9.8 °C/km (dry adiabatic) -> 100
                    lower.thermalPotential = Math.round(Math.max(0, Math.min(100, ((lapseCPerKm - 2.0) / 7.8) * 100)));
                }
            }
        }

        hours.push({
            time: times[i],
            surfaceTempC,
            surfaceTempF: cToF(surfaceTempC),
            surfaceDewpointC,
            surfaceDewpointF: cToF(surfaceDewpointC),
            cloudCover: hourly.cloud_cover?.[i] != null && Number.isFinite(Number(hourly.cloud_cover[i]))
                ? Math.round(Number(hourly.cloud_cover[i]))
                : null,
            precipitation: hourly.precipitation?.[i] != null && Number.isFinite(Number(hourly.precipitation[i]))
                ? Number(Number(hourly.precipitation[i]).toFixed(2))
                : null,
            boundaryLayerHeightM,
            boundaryLayerHeightFt,
            lclAglFt: cloudbase.cloudbaseAglFt,
            lclAslFt: cloudbase.cloudbaseAslFt,
            levels: rawLevels,
        });
    }

    return {
        available: availableLevels.length > 0 && hours.length > 0,
        modelId: spec.id,
        openMeteoModel: spec.openMeteoModel,
        supportsBoundaryLayerHeight: spec.supportsBoundaryLayerHeight,
        pressureLevels: availableLevels,
        levelCount: availableLevels.length,
        hours,
        units: {
            windSpeed: 'mph',
            altitude: 'ft',
            temp: '°C',
            pressure: 'hPa',
        },
    };
}

/**
 * Fetch 9-level (or 4-level for ECMWF) vertical pressure-level sounding & Windgram profile
 * from Open-Meteo in `mph`, cached for 15 minutes.
 * Gracefully degrades to `{ available: false, ... }` on network/API failure.
 */
export async function getVerticalProfile(
    lat,
    lon,
    model = 'auto',
    { forecastDays = 5, launchElevFt = 0, timezone = 'auto' } = {}
) {
    const spec = resolveWeatherModel(model);
    const clampedDays = Math.max(1, Math.min(forecastDays, spec.horizonDays || 7));
    const elevKey = Math.round((Number(launchElevFt) || 0) / 50) * 50;
    const cacheKey = `vp:${Number(lat).toFixed(3)},${Number(lon).toFixed(3)},${spec.openMeteoModel},${clampedDays},${elevKey}`;

    const cached = verticalProfileCache.get(cacheKey);
    if (cached) return cached;

    const hourlyVars = [];
    for (const p of spec.pressureLevels) {
        hourlyVars.push(
            `wind_speed_${p}hPa`,
            `wind_direction_${p}hPa`,
            `temperature_${p}hPa`,
            `relative_humidity_${p}hPa`,
            `geopotential_height_${p}hPa`
        );
    }
    hourlyVars.push('temperature_2m', 'dew_point_2m', 'cloud_cover', 'precipitation');
    if (spec.supportsBoundaryLayerHeight) {
        hourlyVars.push('boundary_layer_height');
    }

    try {
        const response = await axios.get('https://api.open-meteo.com/v1/forecast', {
            params: {
                latitude: lat,
                longitude: lon,
                hourly: hourlyVars.join(','),
                forecast_days: clampedDays,
                timezone,
                wind_speed_unit: 'mph',
                models: spec.openMeteoModel,
            },
            timeout: 9000,
        });

        const profile = normalizeVerticalProfilePayload(response.data, spec, launchElevFt);
        verticalProfileCache.set(cacheKey, profile);
        return profile;
    } catch (err) {
        console.warn(`[getVerticalProfile] Failed for ${spec.openMeteoModel}:`, err.message);
        return {
            available: false,
            modelId: spec.id,
            openMeteoModel: spec.openMeteoModel,
            supportsBoundaryLayerHeight: spec.supportsBoundaryLayerHeight,
            pressureLevels: [],
            levelCount: 0,
            hours: [],
            units: { windSpeed: 'mph', altitude: 'ft', temp: '°C', pressure: 'hPa' },
        };
    }
}

/**
 * Pure multi-model consensus aggregator across lean surface wind/gust/direction samples.
 * Exported directly for deterministic unit tests and route post-processing with site rules.
 *
 * @param {Array<{ spec: any, time: string | null, windSpeedMph: number | null, windGustMph: number | null, windDirDeg: number | null, cloudCover: number | null, precipitation: number | null }>} samples
 * @param {any} [site=null]
 */
export function computeModelConsensus(samples = [], site = null) {
    const hasSiteDirs = site && site.windDirectionsKnown !== false && Object.values(site.windDirections || {}).some((v) => Number(v) >= 1);

    const rows = samples.map((s) => {
        const available = s.windSpeedMph !== null && s.windSpeedMph !== undefined && Number.isFinite(Number(s.windSpeedMph));
        if (!available) {
            return {
                id: s.spec.id,
                label: s.spec.label,
                resolution: s.spec.resolution,
                openMeteoModel: s.spec.openMeteoModel,
                available: false,
                windSpeedMph: null,
                windGustMph: null,
                windDirDeg: null,
                windDirCardinal: null,
                cloudCover: null,
                precipitation: null,
                rating: null,
                agrees: false,
            };
        }

        const windSpeedMph = Math.round(Number(s.windSpeedMph));
        const windGustMph = s.windGustMph != null && Number.isFinite(Number(s.windGustMph))
            ? Math.round(Number(s.windGustMph))
            : windSpeedMph;
        const windDirDeg = s.windDirDeg != null && Number.isFinite(Number(s.windDirDeg))
            ? ((Math.round(Number(s.windDirDeg)) % 360) + 360) % 360
            : null;
        const cloudCover = s.cloudCover != null && Number.isFinite(Number(s.cloudCover))
            ? Math.round(Number(s.cloudCover))
            : 0;
        const precipitation = s.precipitation != null && Number.isFinite(Number(s.precipitation))
            ? Number(Number(s.precipitation).toFixed(2))
            : 0;

        let rating = null;
        if (site) {
            const windCheck = isWindSpeedFlyable(windSpeedMph, windGustMph, site.siteTypes);
            const windScore = windDirDeg !== null ? getSiteWindScore(site.windDirections, windDirDeg) : 0;
            const scored = scoreFlyingConditions({
                windScore,
                windCheck,
                cloudCover,
                visibility: 16000,
                precipitation,
                windDirectionsKnown: hasSiteDirs,
            });
            rating = scored.rating;
        }

        return {
            id: s.spec.id,
            label: s.spec.label,
            resolution: s.spec.resolution,
            openMeteoModel: s.spec.openMeteoModel,
            available: true,
            windSpeedMph,
            windGustMph,
            windDirDeg,
            windDirCardinal: windDirDeg !== null ? degreesToCardinal(windDirDeg) : null,
            cloudCover,
            precipitation,
            rating,
            agrees: false,
        };
    });

    const valid = rows.filter((r) => r.available);
    const targetHour = samples.find((s) => s.time)?.time || null;

    if (valid.length === 0) {
        return {
            available: false,
            targetHour,
            totalModels: 0,
            agreeCount: 0,
            agreementLabel: 'Consensus unavailable',
            confidence: 'low',
            avgWindMph: null,
            avgGustMph: null,
            windSpreadMph: null,
            gustSpreadMph: null,
            dirSpreadDeg: null,
            dominantDirCardinal: null,
            modalRating: null,
            warning: null,
            summary: 'Multi-model comparison temporarily unavailable.',
            models: rows,
        };
    }

    const winds = valid.map((r) => r.windSpeedMph).sort((a, b) => a - b);
    const gusts = valid.map((r) => r.windGustMph).sort((a, b) => a - b);
    const medianWind = winds[Math.floor(winds.length / 2)];
    const avgWindMph = Math.round(winds.reduce((a, b) => a + b, 0) / winds.length);
    const avgGustMph = Math.round(gusts.reduce((a, b) => a + b, 0) / gusts.length);
    const windSpreadMph = winds[winds.length - 1] - winds[0];
    const gustSpreadMph = gusts[gusts.length - 1] - gusts[0];

    // Circular mean wind direction & max pairwise directional spread
    const dirs = valid.map((r) => r.windDirDeg).filter((d) => d !== null);
    let meanDirDeg = null;
    let dirSpreadDeg = 0;
    if (dirs.length > 0) {
        let sinSum = 0;
        let cosSum = 0;
        for (const d of dirs) {
            const rad = (d * Math.PI) / 180;
            sinSum += Math.sin(rad);
            cosSum += Math.cos(rad);
        }
        meanDirDeg = ((Math.round((Math.atan2(sinSum, cosSum) * 180) / Math.PI) % 360) + 360) % 360;
        for (let i = 0; i < dirs.length; i++) {
            for (let j = i + 1; j < dirs.length; j++) {
                const diff = angularDiffDeg(dirs[i], dirs[j]);
                if (diff > dirSpreadDeg) dirSpreadDeg = Math.round(diff);
            }
        }
    }
    const dominantDirCardinal = meanDirDeg !== null ? degreesToCardinal(meanDirDeg) : null;

    // Modal rating if site rules were applied
    let modalRating = null;
    if (site) {
        const counts = { GO: 0, MARGINAL: 0, NO_GO: 0 };
        for (const r of valid) {
            if (r.rating && counts[r.rating] !== undefined) counts[r.rating]++;
        }
        modalRating = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
    }

    // Score per-model agreement with consensus
    let agreeCount = 0;
    for (const r of valid) {
        const speedClose = Math.abs(r.windSpeedMph - medianWind) <= 5;
        const dirClose = meanDirDeg === null || r.windDirDeg === null || r.windSpeedMph < 3 || angularDiffDeg(r.windDirDeg, meanDirDeg) <= 45;
        const ratingClose = !modalRating || r.rating === modalRating;
        r.agrees = speedClose && dirClose && ratingClose;
        if (r.agrees) agreeCount++;
    }

    const totalModels = valid.length;
    const confidence = agreeCount === totalModels && windSpreadMph <= 4 && dirSpreadDeg <= 35
        ? 'high'
        : agreeCount >= Math.ceil(totalModels * 0.6)
            ? 'medium'
            : 'low';

    const agreementLabel = agreeCount >= Math.ceil(totalModels * 0.6)
        ? `${agreeCount}/${totalModels} Models Agree`
        : `Split Forecast (${agreeCount}/${totalModels})`;

    let warning = null;
    if (gustSpreadMph >= 8) {
        warning = `Gust spread ${gustSpreadMph} mph across models`;
    } else if (windSpreadMph >= 6) {
        warning = `Wind speed spread ${windSpreadMph} mph across models`;
    } else if (dirSpreadDeg >= 60) {
        warning = `Wind direction differs by ${dirSpreadDeg}° across models`;
    } else if (agreeCount < totalModels) {
        const dissenters = valid.filter((r) => !r.agrees).map((r) => r.label).join(', ');
        warning = `${dissenters} diverges from consensus`;
    }

    const summary = warning
        ? `${agreementLabel} · ${warning}`
        : `${agreementLabel} · ${avgWindMph}G${avgGustMph} mph ${dominantDirCardinal || ''}`.trim();

    return {
        available: true,
        targetHour,
        totalModels,
        agreeCount,
        agreementLabel,
        confidence,
        avgWindMph,
        avgGustMph,
        windSpreadMph,
        gustSpreadMph,
        dirSpreadDeg,
        dominantDirCardinal,
        modalRating,
        warning,
        summary,
        models: rows,
    };
}

/**
 * Pick the target hour index from an Open-Meteo hourly time array.
 * Prefers `targetHourIso`, else site-local current daylight hour, else nearest 13:00 peak.
 */
function pickConsensusHourIndex(times = [], currentTime = null, targetHourIso = null) {
    if (!Array.isArray(times) || times.length === 0) return -1;

    if (targetHourIso) {
        const exact = times.indexOf(targetHourIso);
        if (exact >= 0) return exact;
        const prefix = String(targetHourIso).slice(0, 13);
        const byPrefix = times.findIndex((t) => t.startsWith(prefix));
        if (byPrefix >= 0) return byPrefix;
    }

    if (currentTime) {
        const curPrefix = String(currentTime).slice(0, 13);
        const curHr = parseInt(String(currentTime).slice(11, 13), 10);
        const today = String(currentTime).slice(0, 10);

        if (Number.isFinite(curHr) && curHr >= 9 && curHr <= 17) {
            const idx = times.findIndex((t) => t.startsWith(curPrefix));
            if (idx >= 0) return idx;
        }
        // Outside daytime (early morning / night): compare today's 13:00 peak (or tomorrow's if after 17:00)
        const peakToday = times.indexOf(`${today}T13:00`);
        if (peakToday >= 0 && (!Number.isFinite(curHr) || curHr < 17)) return peakToday;

        const nextPeak = times.findIndex((t) => t > currentTime && t.endsWith('T13:00'));
        if (nextPeak >= 0) return nextPeak;

        const curIdx = times.findIndex((t) => t >= currentTime);
        if (curIdx >= 0) return curIdx;
    }

    return Math.min(13, times.length - 1);
}

const CONSENSUS_HOURLY_VARS = [
    'wind_speed_10m',
    'wind_direction_10m',
    'wind_gusts_10m',
    'cloud_cover',
    'precipitation',
];

function sleepMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableUpstreamError(err) {
    if (!err) return false;
    const status = Number(err.response?.status || err.status || 0);
    if (status === 429 || status >= 500) return true;
    const code = String(err.code || '').toUpperCase();
    return code === 'ECONNABORTED' || code === 'ETIMEDOUT' || code === 'ECONNRESET' || code === 'ENOTFOUND';
}

/**
 * Split a single combined Open-Meteo multi-model response (`models=gfs_hrrr,ecmwf_ifs025,gfs_global,icon_seamless`)
 * into per-model `{ spec, data }` payloads compatible with `computeModelConsensus()`.
 *
 * Open-Meteo suffixes hourly keys with `_${openMeteoModel}` (e.g. `wind_speed_10m_gfs_hrrr`).
 * When a model is out-of-domain (e.g. HRRR in Europe) its suffixed arrays are missing or all-null,
 * which yields `{ spec, data: null }` without leaking other models' data.
 *
 * @param {any} rawData
 * @param {Array<import('../../shared/types.d.ts').WeatherModelSpec>} [models=CONSENSUS_MODELS]
 */
export function splitCombinedConsensusPayload(rawData, models = CONSENSUS_MODELS) {
    const hourly = rawData?.hourly || {};
    const times = Array.isArray(hourly.time) ? hourly.time : [];
    const currentTime = rawData?.current?.time || null;

    if (times.length === 0) {
        return models.map((spec) => ({ spec, data: null }));
    }

    const hasAnySuffixedKey = models.some(
        (spec) => Array.isArray(hourly[`wind_speed_10m_${spec.openMeteoModel}`])
    );

    return models.map((spec) => {
        const suffix = `_${spec.openMeteoModel}`;
        const ws = hasAnySuffixedKey ? hourly[`wind_speed_10m${suffix}`] : hourly.wind_speed_10m;
        const wg = hasAnySuffixedKey ? hourly[`wind_gusts_10m${suffix}`] : hourly.wind_gusts_10m;
        const wd = hasAnySuffixedKey ? hourly[`wind_direction_10m${suffix}`] : hourly.wind_direction_10m;
        const cc = hasAnySuffixedKey ? hourly[`cloud_cover${suffix}`] : hourly.cloud_cover;
        const pr = hasAnySuffixedKey ? hourly[`precipitation${suffix}`] : hourly.precipitation;

        const hasValidWind = Array.isArray(ws) && ws.some((v) => v !== null && v !== undefined && Number.isFinite(Number(v)));
        if (!hasValidWind) {
            return { spec, data: null };
        }

        return {
            spec,
            data: {
                current: { time: currentTime },
                hourly: {
                    time: times,
                    wind_speed_10m: ws,
                    wind_gusts_10m: Array.isArray(wg) ? wg : [],
                    wind_direction_10m: Array.isArray(wd) ? wd : [],
                    cloud_cover: Array.isArray(cc) ? cc : [],
                    precipitation: Array.isArray(pr) ? pr : [],
                },
            },
        };
    });
}

/**
 * 15-minute cached multi-model consensus across HRRR, ECMWF, GFS, and ICON.
 * Fetches ALL 4 models in ONE SINGLE Open-Meteo request (`models=gfs_hrrr,ecmwf_ifs025,gfs_global,icon_seamless`)
 * to prevent burst 429 rate-limits on shared serverless IPs, with 1 clean retry (650ms backoff, 7s timeout)
 * and a per-model `Promise.allSettled` fallback only if the combined request fails completely.
 */
export async function getModelConsensus(
    lat,
    lon,
    targetHourIso = null,
    { site = null, timezone = 'auto' } = {}
) {
    const cacheKey = `cons:${Number(lat).toFixed(2)},${Number(lon).toFixed(2)}`;
    let rawPayloads = consensusCache.get(cacheKey);

    if (!rawPayloads) {
        const combinedModelsParam = CONSENSUS_MODELS.map((m) => m.openMeteoModel).join(',');
        let combinedData = null;

        // Single batched HTTP call with 1 clean retry on transient 429 / 5xx / timeout
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                const response = await axios.get('https://api.open-meteo.com/v1/forecast', {
                    params: {
                        latitude: lat,
                        longitude: lon,
                        hourly: CONSENSUS_HOURLY_VARS.join(','),
                        current: 'wind_speed_10m',
                        forecast_days: 2,
                        timezone,
                        wind_speed_unit: 'mph',
                        models: combinedModelsParam,
                    },
                    timeout: 7000,
                });
                combinedData = response.data;
                break;
            } catch (err) {
                if (attempt === 0 && isRetryableUpstreamError(err)) {
                    await sleepMs(650);
                    continue;
                }
                console.warn('[getModelConsensus] Combined 4-model fetch failed, falling back to per-model calls:', err.message);
                break;
            }
        }

        if (combinedData) {
            rawPayloads = splitCombinedConsensusPayload(combinedData, CONSENSUS_MODELS);
        }

        // Fallback to per-model Promise.allSettled ONLY if the combined call failed completely
        if (!rawPayloads || !rawPayloads.some((p) => p.data !== null)) {
            const settled = await Promise.allSettled(
                CONSENSUS_MODELS.map(async (spec) => {
                    const response = await axios.get('https://api.open-meteo.com/v1/forecast', {
                        params: {
                            latitude: lat,
                            longitude: lon,
                            hourly: CONSENSUS_HOURLY_VARS.join(','),
                            current: 'wind_speed_10m',
                            forecast_days: 2,
                            timezone,
                            wind_speed_unit: 'mph',
                            models: spec.openMeteoModel,
                        },
                        timeout: 6000,
                    });
                    return { spec, data: response.data };
                })
            );

            rawPayloads = CONSENSUS_MODELS.map((spec, idx) => {
                const item = settled[idx];
                return item.status === 'fulfilled'
                    ? { spec, data: item.value.data }
                    : { spec, data: null };
            });
        }

        // Cache only if at least one model succeeded
        if (rawPayloads.some((p) => p.data !== null)) {
            consensusCache.set(cacheKey, rawPayloads);
        }
    }

    const samples = rawPayloads.map(({ spec, data }) => {
        if (!data?.hourly?.time) {
            return {
                spec,
                time: null,
                windSpeedMph: null,
                windGustMph: null,
                windDirDeg: null,
                cloudCover: null,
                precipitation: null,
            };
        }
        const idx = pickConsensusHourIndex(data.hourly.time, data.current?.time, targetHourIso);
        if (idx < 0) {
            return {
                spec,
                time: null,
                windSpeedMph: null,
                windGustMph: null,
                windDirDeg: null,
                cloudCover: null,
                precipitation: null,
            };
        }
        return {
            spec,
            time: data.hourly.time[idx] || null,
            windSpeedMph: data.hourly.wind_speed_10m?.[idx] ?? null,
            windGustMph: data.hourly.wind_gusts_10m?.[idx] ?? null,
            windDirDeg: data.hourly.wind_direction_10m?.[idx] ?? null,
            cloudCover: data.hourly.cloud_cover?.[idx] ?? null,
            precipitation: data.hourly.precipitation?.[idx] ?? null,
        };
    });

    return computeModelConsensus(samples, site);
}

export function clearVerticalAndConsensusCachesForTests() {
    verticalProfileCache.flushAll();
    consensusCache.flushAll();
}
