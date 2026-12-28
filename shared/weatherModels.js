/**
 * Canonical Shared Weather Model Registry for SkyPilot (Single Source of Truth)
 *
 * Zero-dependency ESM module imported by both `server/` and `client/`.
 * Maps user-facing SkyPilot model IDs (`auto`, `hrrr`, `ecmwf`, `gfs`, `icon`)
 * and legacy Open-Meteo model strings (including retired `ecmwf_ifs04`) to
 * verified live Open-Meteo models, pressure-level soundings, and forecast horizons.
 */

export const PRESSURE_LEVELS_FULL = [1000, 975, 950, 925, 900, 850, 800, 750, 700];
export const PRESSURE_LEVELS_ECMWF = [1000, 925, 850, 700];

export const DEFAULT_WEATHER_MODEL = 'auto';

/** @type {Record<string, import('./types.d.ts').WeatherModelSpec>} */
export const WEATHER_MODELS = {
    auto: {
        id: 'auto',
        openMeteoModel: 'best_match',
        label: 'Auto',
        shortLabel: 'Auto',
        resolution: 'Best',
        horizon: '14 days',
        horizonDays: 7,
        maxForecastDays: 14,
        region: 'Global',
        sourceLabel: 'Open-Meteo Auto (HRRR 3km 0–48h + GFS/ECMWF Days 3–14)',
        description: 'Open-Meteo best-match blend automatically choosing the highest-resolution model for each launch.',
        pressureLevels: PRESSURE_LEVELS_FULL,
        supportsBoundaryLayerHeight: true,
        inConsensus: false,
    },
    hrrr: {
        id: 'hrrr',
        openMeteoModel: 'gfs_hrrr',
        label: 'HRRR',
        shortLabel: 'HRRR · 3km',
        resolution: '3 km',
        horizon: '48 hrs',
        horizonDays: 2,
        maxForecastDays: 2,
        region: 'North America',
        sourceLabel: 'Open-Meteo NOAA HRRR 3km',
        description: 'NOAA High-Resolution Rapid Refresh (3 km) — sharpest US ridge, convergence, and sea-breeze timing.',
        pressureLevels: PRESSURE_LEVELS_FULL,
        supportsBoundaryLayerHeight: true,
        inConsensus: true,
    },
    ecmwf: {
        id: 'ecmwf',
        openMeteoModel: 'ecmwf_ifs025',
        label: 'ECMWF',
        shortLabel: 'ECMWF · 9km',
        resolution: '9 km',
        horizon: '10 days',
        horizonDays: 7,
        maxForecastDays: 10,
        region: 'Global',
        sourceLabel: 'Open-Meteo ECMWF IFS 9km',
        description: 'European Centre IFS 0.25° global model — gold standard for synoptic wind patterns and multi-day planning.',
        pressureLevels: PRESSURE_LEVELS_ECMWF,
        supportsBoundaryLayerHeight: false,
        inConsensus: true,
    },
    gfs: {
        id: 'gfs',
        openMeteoModel: 'gfs_global',
        label: 'GFS',
        shortLabel: 'GFS · 13km',
        resolution: '13 km',
        horizon: '14 days',
        horizonDays: 7,
        maxForecastDays: 14,
        region: 'Global',
        sourceLabel: 'Open-Meteo NOAA GFS 13km',
        description: 'NOAA Global Forecast System — complete 9-level thermal sounding & 14-day extended trend worldwide.',
        pressureLevels: PRESSURE_LEVELS_FULL,
        supportsBoundaryLayerHeight: true,
        inConsensus: true,
    },
    icon: {
        id: 'icon',
        openMeteoModel: 'icon_seamless',
        label: 'ICON',
        shortLabel: 'ICON · 11km',
        resolution: '11 km',
        horizon: '7 days',
        horizonDays: 7,
        maxForecastDays: 7,
        region: 'Global / EU',
        sourceLabel: 'Open-Meteo DWD ICON 11km',
        description: 'DWD ICON Seamless — crisp boundary-layer thermals and Alpine/European mountain flow.',
        pressureLevels: PRESSURE_LEVELS_FULL,
        supportsBoundaryLayerHeight: true,
        inConsensus: true,
    },
};

/** Ordered array for UI model pills and pickers */
export const WEATHER_MODEL_LIST = [
    WEATHER_MODELS.auto,
    WEATHER_MODELS.hrrr,
    WEATHER_MODELS.ecmwf,
    WEATHER_MODELS.gfs,
    WEATHER_MODELS.icon,
];

/** Canonical models queried in parallel for multi-model consensus */
export const CONSENSUS_MODELS = WEATHER_MODEL_LIST.filter((m) => m.inConsensus);

/**
 * Map legacy or raw Open-Meteo model identifiers (including broken `ecmwf_ifs04`)
 * onto canonical SkyPilot weather model IDs.
 */
export const LEGACY_WEATHER_MODEL_ALIASES = {
    best_match: 'auto',
    auto: 'auto',
    gfs_hrrr: 'hrrr',
    hrrr: 'hrrr',
    ecmwf_ifs025: 'ecmwf',
    ecmwf_ifs04: 'ecmwf', // Retired / returns all nulls on Open-Meteo -> migrated to ecmwf_ifs025
    ecmwf_ifs: 'ecmwf',
    ecmwf: 'ecmwf',
    gfs_global: 'gfs',
    gfs_seamless: 'gfs',
    gfs: 'gfs',
    icon_seamless: 'icon',
    icon_global: 'icon',
    icon: 'icon',
};

/**
 * Resolve any canonical ID (`auto`, `hrrr`, `ecmwf`, `gfs`, `icon`) or Open-Meteo model
 * identifier (`best_match`, `gfs_hrrr`, `ecmwf_ifs04`, `ecmwf_ifs025`, `gfs_global`, `icon_seamless`)
 * into its verified `WeatherModelSpec`. Falls back to `auto` (`best_match`) safely.
 *
 * @param {string | null | undefined} input
 * @returns {import('./types.d.ts').WeatherModelSpec}
 */
export function resolveWeatherModel(input) {
    const raw = String(input || '').trim().toLowerCase();
    if (!raw) return WEATHER_MODELS[DEFAULT_WEATHER_MODEL];
    const canonicalId = LEGACY_WEATHER_MODEL_ALIASES[raw] || raw;
    return WEATHER_MODELS[canonicalId] || WEATHER_MODELS[DEFAULT_WEATHER_MODEL];
}

/**
 * Return the `WeatherModelSpec` for a known model ID or legacy alias, or `null` if unrecognized.
 * @param {string | null | undefined} input
 * @returns {import('./types.d.ts').WeatherModelSpec | null}
 */
export function getWeatherModelSpec(input) {
    const raw = String(input || '').trim().toLowerCase();
    if (!raw) return null;
    const canonicalId = LEGACY_WEATHER_MODEL_ALIASES[raw] || raw;
    return WEATHER_MODELS[canonicalId] || null;
}

/**
 * Check whether an input maps to a recognized weather model.
 * @param {string | null | undefined} input
 * @returns {boolean}
 */
export function isValidWeatherModel(input) {
    return getWeatherModelSpec(input) !== null;
}

/**
 * Return a concise meteorological confidence tier for a 0-indexed forecast day offset.
 * @param {number} dayIndex
 * @param {string} [modelId='auto']
 * @returns {string}
 */
export function getConfidenceTierForDayIndex(dayIndex, modelId = 'auto') {
    const idx = Math.max(0, Number(dayIndex) || 0);
    if (idx <= 1) {
        return modelId === 'hrrr' || modelId === 'auto'
            ? 'HRRR 3km High-Res (0–48h)'
            : 'Short-Range High-Confidence (0–48h)';
    }
    if (idx <= 6) {
        return 'Medium-Range (Days 3–7)';
    }
    return 'Extended Trend (Days 8–14)';
}

/**
 * Format an explicit source attribution string for a resolved weather model.
 * @param {import('./types.d.ts').WeatherModelSpec | string | null | undefined} modelOrSpec
 * @returns {string}
 */
export function formatModelSourceLabel(modelOrSpec) {
    const spec = typeof modelOrSpec === 'string' || !modelOrSpec
        ? resolveWeatherModel(typeof modelOrSpec === 'string' ? modelOrSpec : 'auto')
        : modelOrSpec;
    return spec.sourceLabel || `Open-Meteo ${spec.shortLabel || spec.label}`;
}
