/**
 * Server-Side Live Sensor Fetchers for Site Live Feeds (`GET /api/sites/:id/feeds`)
 *
 * Fetches real-time local wind benchmarks (NOAA NDBC Offshore Buoy 46026,
 * Sharp Park Beach Belchertown sensor) with 5-minute NodeCache and strict 4s timeouts.
 * All wind speeds are normalized to mph per SkyPilot invariants.
 * Never throws unhandled rejections — gracefully returns `{ live: null }`.
 */

import NodeCache from 'node-cache';
import { getSiteLiveFeedConfig } from '../../shared/siteFeeds.js';
import { degreesToCardinal } from '../utils/windUtils.js';
import { getPilotFeedForSite } from './pilotFeed.js';

export const MS_TO_MPH = 2.23694;
const METERS_TO_FEET = 3.28084;
const LIVE_FEED_TIMEOUT_MS = 4000;

const NDBC_46026_URL = 'https://www.ndbc.noaa.gov/data/realtime2/46026.txt';
const NDBC_46254_URL = 'https://www.ndbc.noaa.gov/data/realtime2/46254.txt';
const SHARP_PARK_JSON_URL = 'https://www.mixdivr.org/wx/weewx/belchertown/json/homepage.json';

const liveSourceCache = new NodeCache({ stdTTL: 300, checkperiod: 60, maxKeys: 100 });

function formatWindSummary(windSpeedMph, windGustMph, windDirCardinal) {
    if (windSpeedMph === null || windSpeedMph === undefined) return null;
    const speedPart = windGustMph !== null && windGustMph !== undefined && windGustMph > windSpeedMph
        ? `${windSpeedMph} G ${windGustMph} mph`
        : `${windSpeedMph} mph`;
    return windDirCardinal ? `${speedPart} ${windDirCardinal}` : speedPart;
}

function parseNonMissingNumber(token) {
    if (token === undefined || token === null) return null;
    const str = String(token).trim();
    if (!str || str === 'MM' || str === 'N/A' || str === 'null') return null;
    const n = Number(str);
    return Number.isFinite(n) ? n : null;
}

/**
 * Parse NOAA NDBC realtime2 text (`46026.txt`).
 * Scans the first 10 data rows for the newest valid non-`MM` `WSPD` row,
 * converts `m/s * 2.23694` -> `mph`, extracts `GST`, `WDIR`, `WVHT`, and computes `ageMinutes`.
 *
 * @param {string} rawText
 * @param {number} [nowMs]
 */
export function parseNdbcRealtimeText(rawText, nowMs = Date.now()) {
    if (!rawText || typeof rawText !== 'string') return null;

    const lines = rawText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
    if (lines.length < 3) return null;

    // Header line starts with `#YY` or `#YYYY`
    const headerLine = lines[0].replace(/^#/, '').trim();
    const cols = headerLine.split(/\s+/);
    const idxOf = (name) => cols.indexOf(name);

    const yyIdx = idxOf('YY') >= 0 ? idxOf('YY') : idxOf('YYYY');
    const mmIdx = idxOf('MM');
    const ddIdx = idxOf('DD');
    const hhIdx = idxOf('hh');
    const minIdx = idxOf('mm');
    const wdirIdx = idxOf('WDIR');
    const wspdIdx = idxOf('WSPD');
    const gstIdx = idxOf('GST');
    const wvhtIdx = idxOf('WVHT');

    if (wspdIdx < 0) return null;

    const dataLines = lines.filter((l) => !l.startsWith('#')).slice(0, 10);

    for (const line of dataLines) {
        const parts = line.split(/\s+/);
        const wspdMs = parseNonMissingNumber(parts[wspdIdx]);
        if (wspdMs === null) continue;

        const gstMs = gstIdx >= 0 ? parseNonMissingNumber(parts[gstIdx]) : null;
        const wdirRaw = wdirIdx >= 0 ? parseNonMissingNumber(parts[wdirIdx]) : null;
        const wvhtM = wvhtIdx >= 0 ? parseNonMissingNumber(parts[wvhtIdx]) : null;

        const windSpeedMph = Math.round(wspdMs * MS_TO_MPH);
        const windGustMph = gstMs !== null ? Math.round(gstMs * MS_TO_MPH) : null;
        const windDirDeg = wdirRaw !== null ? ((Math.round(wdirRaw) % 360) + 360) % 360 : null;
        const windDirCardinal = windDirDeg !== null ? degreesToCardinal(windDirDeg) : null;
        const waveHeightFt = wvhtM !== null ? Math.round(wvhtM * METERS_TO_FEET * 10) / 10 : null;

        let observedAt = null;
        let ageMinutes = null;
        if (yyIdx >= 0 && mmIdx >= 0 && ddIdx >= 0 && hhIdx >= 0 && minIdx >= 0) {
            const yr = parseInt(parts[yyIdx], 10);
            const mo = parseInt(parts[mmIdx], 10);
            const dy = parseInt(parts[ddIdx], 10);
            const hr = parseInt(parts[hhIdx], 10);
            const mn = parseInt(parts[minIdx], 10);
            if ([yr, mo, dy, hr, mn].every(Number.isFinite)) {
                const fullYr = yr < 100 ? 2000 + yr : yr;
                const obsMs = Date.UTC(fullYr, mo - 1, dy, hr, mn, 0);
                observedAt = new Date(obsMs).toISOString();
                ageMinutes = Math.max(0, Math.round((nowMs - obsMs) / 60000));
            }
        }

        return {
            windSpeedMph,
            windGustMph,
            windDirDeg,
            windDirCardinal,
            waveHeightFt,
            observedAt,
            ageMinutes,
            summary: formatWindSummary(windSpeedMph, windGustMph, windDirCardinal),
        };
    }

    return null;
}

/**
 * Extract the newest non-null `[timestamp, value]` tuple from a Belchertown Highcharts data array.
 */
function findLatestSeriesPoint(dataArr) {
    if (!Array.isArray(dataArr) || dataArr.length === 0) return null;
    for (let i = dataArr.length - 1; i >= 0; i--) {
        const pt = dataArr[i];
        if (Array.isArray(pt) && pt.length >= 2) {
            const val = Number(pt[1]);
            const ts = Number(pt[0]);
            if (pt[1] !== null && pt[1] !== undefined && Number.isFinite(val)) {
                return { ts: Number.isFinite(ts) ? ts : null, val };
            }
        } else if (pt && typeof pt === 'object' && pt.y !== null && pt.y !== undefined && Number.isFinite(Number(pt.y))) {
            const ts = Number(pt.x);
            return { ts: Number.isFinite(ts) ? ts : null, val: Number(pt.y) };
        }
    }
    return null;
}

/**
 * Dynamically inspect a Belchertown `homepage.json` payload across all `chart*` objects
 * to extract the latest non-null `windSpeed`, `windGust`, and `windDir` readings (in `mph`)
 * along with `generated_timestamp`.
 *
 * @param {any} json
 * @param {number} [nowMs]
 */
export function parseBelchertownHomepageJson(json, nowMs = Date.now()) {
    if (!json || typeof json !== 'object') return null;

    let speedPoint = null;
    let gustPoint = null;
    let dirPoint = null;

    const inspectSeriesEntry = (keyHint, seriesObj) => {
        if (!seriesObj || typeof seriesObj !== 'object') return;
        const descriptor = `${keyHint || ''} ${seriesObj.obsType || ''} ${seriesObj.name || ''} ${seriesObj.id || ''}`.toLowerCase();
        const data = seriesObj.data;
        if (!Array.isArray(data) || data.length === 0) return;

        const latest = findLatestSeriesPoint(data);
        if (!latest) return;

        if (!gustPoint && /windgust|wind\s*gust|gust/.test(descriptor)) {
            gustPoint = latest;
        } else if (!dirPoint && /winddir|wind\s*dir|direction/.test(descriptor)) {
            dirPoint = latest;
        } else if (!speedPoint && /windspeed|wind\s*speed|wind_speed/.test(descriptor)) {
            speedPoint = latest;
        }
    };

    for (const [topKey, topVal] of Object.entries(json)) {
        if (!/^chart/i.test(topKey) || !topVal || typeof topVal !== 'object') continue;
        const series = topVal.series;
        if (Array.isArray(series)) {
            for (const s of series) inspectSeriesEntry('', s);
        } else if (series && typeof series === 'object') {
            for (const [sKey, sObj] of Object.entries(series)) {
                inspectSeriesEntry(sKey, sObj);
            }
        }
    }

    if (!speedPoint && !gustPoint) return null;

    const windSpeedMph = speedPoint ? Math.round(speedPoint.val) : (gustPoint ? Math.round(gustPoint.val) : null);
    const windGustMph = gustPoint ? Math.round(gustPoint.val) : null;
    const windDirDeg = dirPoint ? ((Math.round(dirPoint.val) % 360) + 360) % 360 : null;
    const windDirCardinal = windDirDeg !== null ? degreesToCardinal(windDirDeg) : null;

    // Resolve observation timestamp from generated_timestamp or latest point timestamp
    let obsMs = null;
    const rawGen = json.generated_timestamp ?? json.generatedTimestamp ?? null;
    if (rawGen !== null && rawGen !== undefined) {
        const asNum = Number(rawGen);
        if (Number.isFinite(asNum) && asNum > 0) {
            obsMs = asNum > 1e12 ? asNum : asNum * 1000;
        } else if (typeof rawGen === 'string') {
            const parsed = Date.parse(rawGen);
            if (Number.isFinite(parsed)) obsMs = parsed;
        }
    }
    if (obsMs === null) {
        const ptTs = speedPoint?.ts || gustPoint?.ts || dirPoint?.ts || null;
        if (ptTs) obsMs = ptTs > 1e12 ? ptTs : ptTs * 1000;
    }

    const observedAt = obsMs !== null ? new Date(obsMs).toISOString() : null;
    const ageMinutes = obsMs !== null ? Math.max(0, Math.round((nowMs - obsMs) / 60000)) : null;

    return {
        windSpeedMph,
        windGustMph,
        windDirDeg,
        windDirCardinal,
        observedAt,
        ageMinutes,
        summary: formatWindSummary(windSpeedMph, windGustMph, windDirCardinal),
    };
}

async function fetchNdbcStation(url) {
    try {
        const res = await fetch(url, {
            method: 'GET',
            headers: {
                Accept: 'text/plain',
                'User-Agent': 'SkyPilot-Paragliding/12.2 (+https://canifly.me)',
            },
            signal: AbortSignal.timeout(LIVE_FEED_TIMEOUT_MS),
        });
        if (!res.ok) return null;
        const text = await res.text();
        return parseNdbcRealtimeText(text);
    } catch {
        return null;
    }
}

async function fetchNdbc46026() {
    return fetchNdbcStation(NDBC_46026_URL);
}

async function fetchNdbc46254() {
    return fetchNdbcStation(NDBC_46254_URL);
}

async function fetchSharpPark() {
    try {
        const res = await fetch(SHARP_PARK_JSON_URL, {
            method: 'GET',
            headers: {
                Accept: 'application/json',
                'User-Agent': 'SkyPilot-Paragliding/12.2 (+https://canifly.me)',
            },
            signal: AbortSignal.timeout(LIVE_FEED_TIMEOUT_MS),
        });
        if (!res.ok) return null;
        const json = await res.json();
        return parseBelchertownHomepageJson(json);
    } catch {
        return null;
    }
}

const LIVE_SOURCE_FETCHERS = {
    'ndbc-46026': fetchNdbc46026,
    'ndbc-46254': fetchNdbc46254,
    'sharp-park': fetchSharpPark,
};

/**
 * Fetch a single live sensor source with 5-min caching and safe `{ null }` fallback.
 * @param {string} sourceId
 */
export async function fetchLiveSourceReading(sourceId) {
    if (!sourceId || !LIVE_SOURCE_FETCHERS[sourceId]) return null;
    const cacheKey = `feed:${sourceId}`;
    const cached = liveSourceCache.get(cacheKey);
    if (cached !== undefined) return cached;

    try {
        const reading = await LIVE_SOURCE_FETCHERS[sourceId]();
        // Only cache non-null readings for full 5 min; brief 45s negative cache on failure avoids hammering down hosts
        if (reading) {
            liveSourceCache.set(cacheKey, reading, 300);
        } else {
            liveSourceCache.set(cacheKey, null, 45);
        }
        return reading;
    } catch {
        return null;
    }
}

/**
 * Build the full `GET /api/sites/:id/feeds` payload for ANY catalog site:
 * - Always returns `{ available: true, hasCamsOrSensors, pilotFeed, ... }` so EVERY
 *   launch across all 2,366+ sites has live Pilot Check-Ins (and optional Telegram bridge).
 * - For sites matched to a registered hub in `shared/siteFeeds.js`, hydrates any
 *   `liveSource` sensors in parallel with graceful degradation.
 *
 * @param {any} site
 */
export async function getLiveSiteFeedForSite(site) {
    const config = getSiteLiveFeedConfig(site);
    const siteId = site?.id || config?.id || 'unknown';
    const siteName = site?.name || config?.hubName || siteId;

    const pilotFeedPromise = getPilotFeedForSite({
        siteId,
        siteName,
        hubId: config?.id || null,
        telegramChannel: config?.telegramChannel || null,
    }).catch(() => ({
        enabled: true,
        siteId,
        siteName,
        consensusStatus: null,
        latestReport: null,
        groundPulse: null,
        totalReports24h: 0,
        sources: ['Launch Check-In'],
        telegramChannel: null,
        reports: [],
    }));

    if (!config) {
        const pilotFeed = await pilotFeedPromise;
        return {
            available: true,
            hasCamsOrSensors: false,
            id: null,
            hubName: `${siteName} Pilot Feed`,
            hubUrl: null,
            hubCredit: null,
            cams: [],
            sensors: [],
            pilotFeed,
            fetchedAt: new Date().toISOString(),
        };
    }

    const uniqueSources = [...new Set(config.sensors.map((s) => s.liveSource).filter(Boolean))];
    const readingsBySource = new Map();

    const [pilotFeed] = await Promise.all([
        pilotFeedPromise,
        uniqueSources.length > 0
            ? Promise.allSettled(
                uniqueSources.map(async (src) => [src, await fetchLiveSourceReading(src)])
            ).then((settled) => {
                for (const item of settled) {
                    if (item.status === 'fulfilled' && Array.isArray(item.value)) {
                        readingsBySource.set(item.value[0], item.value[1]);
                    }
                }
            })
            : Promise.resolve(),
    ]);

    const sensors = config.sensors.map((sensor) => ({
        ...sensor,
        live: sensor.liveSource ? (readingsBySource.get(sensor.liveSource) ?? null) : null,
    }));

    const hasCamsOrSensors = (config.cams?.length || 0) > 0 || sensors.length > 0;

    return {
        available: true,
        hasCamsOrSensors,
        ...config,
        sensors,
        pilotFeed: {
            ...(config.pilotFeed || {}),
            ...pilotFeed,
        },
        fetchedAt: new Date().toISOString(),
    };
}

export function clearSiteFeedsCacheForTests() {
    liveSourceCache.flushAll();
}
