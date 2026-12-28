/**
 * Live Ground-Truth Aviation Weather (NOAA METAR) Observation Service
 *
 * Queries the free, keyless NOAA Aviation Weather Center API
 * (`https://aviationweather.gov/api/data/metar?bbox=...&format=json`)
 * with a 5-minute NodeCache and strict 4-second AbortSignal timeout.
 *
 * All wind speeds are normalized to mph (kt * 1.15078) per SkyPilot invariants.
 * Never throws unhandled rejections — gracefully returns `{ available: false }`.
 */

import NodeCache from 'node-cache';
import { degreesToCardinal } from '../utils/windUtils.js';
import { haversineKm } from './siteCatalog.js';

export const KT_TO_MPH = 1.15078;
export const KM_TO_MI = 0.621371;
export const METERS_TO_FEET = 3.28084;
export const MAX_STATION_DISTANCE_MI = 60;
const METAR_TIMEOUT_MS = 4000;

const metarCache = new NodeCache({ stdTTL: 300, checkperiod: 60, maxKeys: 500 });

/**
 * Convert wind speed from knots to mph (1 decimal precision).
 * @param {number | null | undefined} knots
 * @returns {number | null}
 */
export function knotsToMph(knots) {
    if (knots === null || knots === undefined || knots === '') return null;
    const n = Number(knots);
    if (!Number.isFinite(n) || n < 0) return null;
    return Math.round(n * KT_TO_MPH * 10) / 10;
}

/**
 * Convert Celsius to Fahrenheit (rounded to 1 decimal).
 * @param {number | null | undefined} tempC
 * @returns {number | null}
 */
function celsiusToFahrenheit(tempC) {
    if (tempC === null || tempC === undefined || !Number.isFinite(Number(tempC))) return null;
    return Math.round((Number(tempC) * 9 / 5 + 32) * 10) / 10;
}

/**
 * Parse a raw NOAA Aviation Weather JSON METAR record into a normalized object.
 * @param {any} raw
 * @param {number} [nowMs]
 */
export function parseMetarStation(raw, nowMs = Date.now()) {
    if (!raw || typeof raw !== 'object') return null;

    const stationId = String(raw.icaoId || raw.stationId || '').trim().toUpperCase();
    const lat = Number(raw.lat);
    const lon = Number(raw.lon);
    if (!stationId || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;

    // Parse wind speed & gusts in knots -> mph
    const windSpeedKt = raw.wspd !== undefined && raw.wspd !== null && Number.isFinite(Number(raw.wspd))
        ? Number(raw.wspd)
        : null;
    const windGustKt = raw.wgst !== undefined && raw.wgst !== null && Number.isFinite(Number(raw.wgst))
        ? Number(raw.wgst)
        : null;

    const windSpeedMphExact = knotsToMph(windSpeedKt);
    const windGustMphExact = knotsToMph(windGustKt);
    const windSpeedMph = windSpeedMphExact !== null ? Math.round(windSpeedMphExact) : null;
    const windGustMph = windGustMphExact !== null ? Math.round(windGustMphExact) : null;

    // Handle numeric heading vs 'VRB' (variable) vs calm (0 kt)
    const rawDir = raw.wdir;
    const windVariable = typeof rawDir === 'string' && rawDir.trim().toUpperCase() === 'VRB';
    let windDirDeg = null;
    let windDirCardinal = null;
    if (windVariable) {
        windDirCardinal = 'VRB';
    } else if (rawDir !== undefined && rawDir !== null && rawDir !== '' && Number.isFinite(Number(rawDir))) {
        const deg = Number(rawDir);
        if (deg === 0 && (windSpeedKt === 0 || windSpeedKt === null)) {
            windDirDeg = 0;
            windDirCardinal = 'CALM';
        } else {
            windDirDeg = ((Math.round(deg) % 360) + 360) % 360;
            windDirCardinal = degreesToCardinal(windDirDeg);
        }
    }

    // Observation timestamp (`obsTime` is unix seconds in NOAA JSON, `reportTime` is ISO string)
    let obsMs = null;
    if (raw.obsTime !== undefined && raw.obsTime !== null && Number.isFinite(Number(raw.obsTime))) {
        const ts = Number(raw.obsTime);
        obsMs = ts > 1e12 ? ts : ts * 1000;
    } else if (typeof raw.reportTime === 'string' && raw.reportTime.trim()) {
        const parsed = Date.parse(raw.reportTime);
        if (Number.isFinite(parsed)) obsMs = parsed;
    }

    const observedAt = obsMs !== null ? new Date(obsMs).toISOString() : null;
    const ageMinutes = obsMs !== null ? Math.max(0, Math.round((nowMs - obsMs) / 60000)) : null;

    const stationElevFt = raw.elev !== undefined && raw.elev !== null && Number.isFinite(Number(raw.elev))
        ? Math.round(Number(raw.elev) * METERS_TO_FEET)
        : null;

    const tempC = raw.temp !== undefined && raw.temp !== null && Number.isFinite(Number(raw.temp))
        ? Math.round(Number(raw.temp) * 10) / 10
        : null;
    const dewpointC = raw.dewp !== undefined && raw.dewp !== null && Number.isFinite(Number(raw.dewp))
        ? Math.round(Number(raw.dewp) * 10) / 10
        : null;

    let visibilityMi = null;
    if (raw.visib !== undefined && raw.visib !== null) {
        const vStr = String(raw.visib).replace(/\+/g, '').trim();
        const vNum = Number(vStr);
        if (Number.isFinite(vNum)) visibilityMi = vNum;
    }

    const altimeterHpa = raw.altim !== undefined && raw.altim !== null && Number.isFinite(Number(raw.altim))
        ? Math.round(Number(raw.altim) * 10) / 10
        : null;

    return {
        stationId,
        stationName: String(raw.name || stationId).trim(),
        lat,
        lon,
        stationElevFt,
        observedAt,
        ageMinutes,
        windSpeedKt,
        windGustKt,
        windSpeedMph,
        windGustMph,
        windDirDeg,
        windDirCardinal,
        windVariable,
        tempC,
        tempF: celsiusToFahrenheit(tempC),
        dewpointC,
        dewpointF: celsiusToFahrenheit(dewpointC),
        visibilityMi,
        altimeterHpa,
        flightCategory: raw.fltCat ? String(raw.fltCat).trim().toUpperCase() : null,
        rawMetar: raw.rawOb ? String(raw.rawOb).trim() : null,
    };
}

/**
 * Select the closest valid METAR station within `maxDistanceMi` that has wind data
 * (preferring stations observed within the last 180 minutes).
 *
 * @param {any[]} rawStations
 * @param {number} lat
 * @param {number} lon
 * @param {{ maxDistanceMi?: number, nowMs?: number }} [opts]
 */
export function selectClosestMetar(rawStations, lat, lon, { maxDistanceMi = MAX_STATION_DISTANCE_MI, nowMs = Date.now() } = {}) {
    if (!Array.isArray(rawStations) || rawStations.length === 0) return null;

    const candidates = [];
    for (const raw of rawStations) {
        const parsed = parseMetarStation(raw, nowMs);
        if (!parsed) continue;
        // Require wind speed telemetry so observation pill is useful
        if (parsed.windSpeedMph === null) continue;

        const distKm = haversineKm(lat, lon, parsed.lat, parsed.lon);
        const distanceMi = Math.round(distKm * KM_TO_MI * 10) / 10;
        if (distanceMi > maxDistanceMi) continue;

        const isFresh = parsed.ageMinutes === null || parsed.ageMinutes <= 180;
        candidates.push({ ...parsed, distanceMi, isFresh });
    }

    if (candidates.length === 0) return null;

    // Prefer fresh observations first, then closest distance
    candidates.sort((a, b) => {
        if (a.isFresh !== b.isFresh) return a.isFresh ? -1 : 1;
        return a.distanceMi - b.distanceMi;
    });

    const { isFresh, ...winner } = candidates[0];
    return winner;
}

/**
 * Attach elevation delta, model comparison (`modelDeltaMph`, `agreement`), and concise summary
 * onto a selected METAR station record.
 */
export function buildObservationReport(station, { launchElevFt = null, modelWindMph = null } = {}) {
    if (!station) {
        return { available: false, reason: 'No nearby METAR station with recent wind observations within 60 miles' };
    }

    const parsedLaunchElev = launchElevFt !== null && launchElevFt !== undefined && launchElevFt !== '' && Number.isFinite(Number(launchElevFt))
        ? Math.round(Number(launchElevFt))
        : null;
    const elevationDeltaFt = parsedLaunchElev !== null && station.stationElevFt !== null
        ? Math.round(parsedLaunchElev - station.stationElevFt)
        : null;

    const parsedModelWind = modelWindMph !== null && modelWindMph !== undefined && modelWindMph !== '' && Number.isFinite(Number(modelWindMph))
        ? Math.round(Number(modelWindMph) * 10) / 10
        : null;

    let modelDeltaMph = null;
    let agreement = null;
    if (parsedModelWind !== null && station.windSpeedMph !== null) {
        modelDeltaMph = Math.round(station.windSpeedMph - parsedModelWind);
        if (Math.abs(modelDeltaMph) <= 3) agreement = 'matches';
        else if (modelDeltaMph > 3) agreement = 'stronger';
        else agreement = 'lighter';
    }

    const windStr = station.windGustMph !== null && station.windGustMph > (station.windSpeedMph ?? 0)
        ? `${station.windSpeedMph}G${station.windGustMph} mph`
        : `${station.windSpeedMph} mph`;
    const dirPart = station.windDirCardinal && station.windDirCardinal !== 'CALM' ? ` ${station.windDirCardinal}` : '';

    let comparisonPart = '';
    if (agreement === 'matches') {
        comparisonPart = ' · Matches model';
    } else if (agreement === 'stronger') {
        comparisonPart = ` · +${modelDeltaMph} mph stronger than model`;
    } else if (agreement === 'lighter') {
        comparisonPart = ` · ${Math.abs(modelDeltaMph)} mph lighter than model`;
    } else if (station.ageMinutes !== null) {
        comparisonPart = ` · ${station.ageMinutes}m ago`;
    }

    const summary = `${station.stationId} ${windStr}${dirPart}${comparisonPart}`;

    return {
        available: true,
        ...station,
        launchElevFt: parsedLaunchElev,
        elevationDeltaFt,
        modelWindMph: parsedModelWind,
        modelDeltaMph,
        agreement,
        summary,
    };
}

/**
 * Fetch live ground-truth METAR observation nearest to `(lat, lon)`.
 * Cached by rounded coordinates (~5 km grid) for 5 minutes.
 * Never throws — returns `{ available: false }` on any timeout/network/parse error.
 *
 * @param {{ lat: number, lon: number, launchElevFt?: number | null, modelWindMph?: number | null }} opts
 */
export async function getNearbyObservation({ lat, lon, launchElevFt = null, modelWindMph = null }) {
    try {
        const cacheKey = `metar:${Number(lat).toFixed(2)},${Number(lon).toFixed(2)}`;
        let station = metarCache.get(cacheKey);

        if (station === undefined) {
            // ~62-mile bounding box around target coordinates
            const latDelta = 0.92;
            const cosLat = Math.max(Math.cos((lat * Math.PI) / 180), 0.2);
            const lonDelta = Math.min(0.92 / cosLat, 10);

            const minLat = Math.max(-90, lat - latDelta).toFixed(3);
            const maxLat = Math.min(90, lat + latDelta).toFixed(3);
            const minLon = Math.max(-180, lon - lonDelta).toFixed(3);
            const maxLon = Math.min(180, lon + lonDelta).toFixed(3);

            const url = `https://aviationweather.gov/api/data/metar?bbox=${minLat},${minLon},${maxLat},${maxLon}&format=json`;
            const response = await fetch(url, {
                method: 'GET',
                headers: {
                    Accept: 'application/json',
                    'User-Agent': 'SkyPilot-Paragliding/12.0 (+https://canifly.me)',
                },
                signal: AbortSignal.timeout(METAR_TIMEOUT_MS),
            });

            if (!response.ok) {
                return { available: false, reason: `NOAA METAR API returned HTTP ${response.status}` };
            }

            const text = await response.text();
            if (!text || !text.trim()) {
                metarCache.set(cacheKey, null);
                return buildObservationReport(null);
            }

            let rawList;
            try {
                rawList = JSON.parse(text);
            } catch {
                return { available: false, reason: 'Invalid JSON from NOAA METAR API' };
            }

            station = selectClosestMetar(Array.isArray(rawList) ? rawList : [], lat, lon);
            metarCache.set(cacheKey, station);
        }

        return buildObservationReport(station, { launchElevFt, modelWindMph });
    } catch (err) {
        const reason = err?.name === 'TimeoutError' || err?.name === 'AbortError'
            ? 'NOAA METAR request timed out'
            : (err?.message || 'NOAA METAR fetch failed');
        return { available: false, reason };
    }
}

export function clearObservationsCacheForTests() {
    metarCache.flushAll();
}
