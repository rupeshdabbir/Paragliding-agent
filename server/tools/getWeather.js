import axios from 'axios';
import { cache } from '../services/cache.js';

export const getWeatherDeclaration = {
    name: 'get_weather_forecast',
    description: 'Get current weather conditions and hourly forecast for a specific location. Returns wind speeds & directions at multiple altitudes (10m, 80m, 120m, 180m), gusts, dewpoint, boundary layer thermal height, CAPE instability, cloud cover, visibility, precipitation, humidity, and pressure. Essential for evaluating paragliding conditions.',
    parameters: {
        type: 'object',
        properties: {
            lat: { type: 'number', description: 'Latitude of the location' },
            lng: { type: 'number', description: 'Longitude of the location' },
            timezone: { type: 'string', description: 'Timezone string e.g. America/Los_Angeles (default: auto)' },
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

// Lean 5-variable subset for fast home-map pin coloring (~9x smaller Open-Meteo payload than full 22-var soaring query)
const LEAN_MAP_HOURLY_VARS = [
    'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m', 'cloud_cover', 'precipitation',
];
const LEAN_MAP_CURRENT_VARS = [
    'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m', 'cloud_cover', 'precipitation',
];

export function normalizeOpenMeteoPayload(data, forecastDays = 2) {
    const current = data?.current || {};
    const hourlyTimes = data?.hourly?.time || [];
    const startIdx = current.time ? hourlyTimes.findIndex((t) => t >= current.time) : 0;

    const slice = (arr) => {
        if (!arr) return [];
        if (forecastDays > 2) return arr;
        const idx = startIdx >= 0 ? startIdx : 0;
        return arr.slice(idx, idx + 12);
    };

    return {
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
}

export async function getWeather({ lat, lng, timezone = 'auto', models = 'best_match', forecastDays = 2 }) {
    const cacheKey = `${lat},${lng},${models},${forecastDays}`;
    const cached = cache.getWeather(cacheKey);
    if (cached) {
        console.log(`[getWeather] Cache hit for ${cacheKey}`);
        return cached;
    }

    const params = {
        latitude: lat,
        longitude: lng,
        hourly: HOURLY_VARS.join(','),
        current: CURRENT_VARS.join(','),
        forecast_days: forecastDays,
        timezone,
        wind_speed_unit: 'mph',
    };
    if (models) params.models = models;

    const response = await axios.get('https://api.open-meteo.com/v1/forecast', {
        params,
        timeout: 10000,
    });

    const result = normalizeOpenMeteoPayload(response.data, forecastDays);
    cache.setWeather(cacheKey, result);
    return result;
}

/**
 * Multi-site batched weather lookup using Open-Meteo's native comma-separated
 * coordinate endpoint (`latitude=a,b,c&longitude=x,y,z`) in a single HTTP request.
 *
 * Checks per-site cache first, batches only uncached sites, caches each site
 * individually, and returns results aligned 1-to-1 with `coordsList`.
 */
export async function getBatchWeather(
    coordsList = [],
    { timezone = 'auto', models = 'best_match', forecastDays = 2 } = {}
) {
    if (!Array.isArray(coordsList) || coordsList.length === 0) return [];

    const results = new Array(coordsList.length).fill(null);
    const uncached = [];

    coordsList.forEach((coord, idx) => {
        const key = `${coord.lat},${coord.lng},${models},${forecastDays}`;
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

    // Batch in chunks of 25 coordinates and fetch chunks concurrently (~300ms for 60 sites!)
    const CHUNK_SIZE = 25;
    const chunks = [];
    for (let start = 0; start < uncached.length; start += CHUNK_SIZE) {
        chunks.push(uncached.slice(start, start + CHUNK_SIZE));
    }

    await Promise.all(chunks.map(async (chunk) => {
        const params = {
            latitude: chunk.map((c) => c.lat).join(','),
            longitude: chunk.map((c) => c.lng).join(','),
            hourly: HOURLY_VARS.join(','),
            current: CURRENT_VARS.join(','),
            forecast_days: forecastDays,
            timezone,
            wind_speed_unit: 'mph',
        };
        if (models) params.models = models;

        const response = await axios.get('https://api.open-meteo.com/v1/forecast', {
            params,
            timeout: 12000,
        });

        // Open-Meteo returns an object for 1 coord and an array for 2+ coords
        const payloads = Array.isArray(response.data) ? response.data : [response.data];
        chunk.forEach((entry, i) => {
            const raw = payloads[i];
            if (!raw) return;
            const normalized = normalizeOpenMeteoPayload(raw, forecastDays);
            cache.setWeather(entry.key, normalized);
            results[entry.idx] = normalized;
        });
    }));

    return results;
}

/**
 * Fast lean batch weather specifically for home-page map pin evaluation (`GET /api/sites`).
 * Requests only the 5 surface wind/cloud/precip variables for today (`forecast_days=1`)
 * in parallel 30-coord chunks (~9x smaller Open-Meteo payload, ~300-600ms for 60 sites).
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
                },
                hourly: {
                    times: hourly.time || [],
                    windSpeed10m: hourly.wind_speed_10m || [],
                    windDirection10m: hourly.wind_direction_10m || [],
                    windGusts: hourly.wind_gusts_10m || [],
                    cloudCover: hourly.cloud_cover || [],
                    visibility: [],
                    precipitation: hourly.precipitation || [],
                },
            };
            cache.setWeather(entry.key, normalized);
            results[entry.idx] = normalized;
        });
    }));

    return results;
}

/**
 * Extended weather fetch — 7 full days of hourly data.
 */
export async function getExtendedWeather(lat, lng, models = 'best_match') {
    return await getWeather({ lat, lng, models, forecastDays: 7 });
}
