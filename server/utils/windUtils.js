/**
 * Wind, shear, cloudbase, and thermal utility functions for paragliding condition analysis.
 * All wind speeds are normalized to mph (Open-Meteo queried with wind_speed_unit=mph).
 */

export const WIND_THRESHOLDS = {
  general: { minSpeed: 3, maxSpeed: 25, maxGusts: 31, label: 'general paragliding' },
  thermaling: { minSpeed: 0, maxSpeed: 16, maxGusts: 24, label: 'thermaling' },
  ridgeSoaring: { minSpeed: 10, maxSpeed: 25, maxGusts: 30, label: 'ridge soaring' },
  gustSpread: { marginal: 8, dangerous: 12 },
  shear: { moderateSpeedDelta: 9, severeSpeedDelta: 14, moderateDirShift: 60, severeDirShift: 90 },
  cape: { strong: 400, overdevelopment: 1200 },
};

/**
 * Full WMO Weather Interpretation Code (WW, 0–99) lookup table used by Open-Meteo.
 */
const WMO_WEATHER_CODES = {
  0: 'Clear sky',
  1: 'Mainly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Freezing fog',
  51: 'Light drizzle',
  53: 'Moderate drizzle',
  55: 'Dense drizzle',
  56: 'Light freezing drizzle',
  57: 'Dense freezing drizzle',
  61: 'Light rain',
  63: 'Moderate rain',
  65: 'Heavy rain',
  66: 'Light freezing rain',
  67: 'Heavy freezing rain',
  71: 'Light snow',
  73: 'Moderate snow',
  75: 'Heavy snow',
  77: 'Snow grains',
  80: 'Light rain showers',
  81: 'Moderate rain showers',
  82: 'Violent rain showers',
  85: 'Light snow showers',
  86: 'Heavy snow showers',
  95: 'Thunderstorm',
  96: 'Thunderstorm with slight hail',
  99: 'Thunderstorm with heavy hail',
};

/**
 * Decode a WMO numeric weather code (0–99) from Open-Meteo into a human-readable condition.
 * Returns `null` when the code is missing or non-numeric.
 *
 * @param {number | string | null | undefined} code
 * @returns {string | null}
 */
export function describeWeatherCode(code) {
  if (code === null || code === undefined || code === '') return null;
  const n = Number(code);
  if (!Number.isFinite(n)) return null;
  const rounded = Math.round(n);
  if (WMO_WEATHER_CODES[rounded]) return WMO_WEATHER_CODES[rounded];
  if (rounded >= 95 && rounded <= 99) return 'Thunderstorm';
  if (rounded >= 80 && rounded <= 82) return 'Rain showers';
  if (rounded >= 85 && rounded <= 86) return 'Snow showers';
  if (rounded >= 71 && rounded <= 77) return 'Snow';
  if (rounded >= 61 && rounded <= 67) return 'Rain';
  if (rounded >= 51 && rounded <= 57) return 'Drizzle';
  if (rounded >= 45 && rounded <= 48) return 'Fog';
  if (rounded >= 1 && rounded <= 3) return 'Cloudy';
  return rounded === 0 ? 'Clear sky' : null;
}

/**
 * Returns `true` for any WMO precipitation / rain / drizzle / snow / storm code (51–99).
 *
 * @param {number | string | null | undefined} code
 * @returns {boolean}
 */
export function isRainOrStormWeatherCode(code) {
  if (code === null || code === undefined || code === '') return false;
  const n = Number(code);
  return Number.isFinite(n) && n >= 51 && n <= 99;
}

/**
 * Build a concise, safety-first rain/storm warning string whenever active precipitation,
 * rain/storm WMO weather codes, or significant next-6h rain/probability are present.
 * Returns `null` when conditions are dry.
 */
export function buildRainWarning({
  currentPrecipMm = 0,
  currentWeatherCode = null,
  maxPrecipNext6hMm = 0,
  maxPrecipProbNext6hPct = null,
  next6hWeatherCodes = [],
} = {}) {
  const curPrecip = Number(currentPrecipMm) || 0;
  const max6h = Number(maxPrecipNext6hMm) || 0;
  const maxProb =
    maxPrecipProbNext6hPct != null && Number.isFinite(Number(maxPrecipProbNext6hPct))
      ? Math.round(Number(maxPrecipProbNext6hPct))
      : null;

  const activeCode = isRainOrStormWeatherCode(currentWeatherCode) ? Number(currentWeatherCode) : null;
  const next6hRainCode = Array.isArray(next6hWeatherCodes)
    ? next6hWeatherCodes.find((c) => isRainOrStormWeatherCode(c)) ?? null
    : null;

  const isActiveNow = activeCode !== null || curPrecip > 0.1;
  const isIncoming6h = max6h > 0.3 || (maxProb !== null && maxProb >= 60) || next6hRainCode !== null;

  if (!isActiveNow && !isIncoming6h) return null;

  const condLabel = describeWeatherCode(activeCode ?? next6hRainCode) || 'Rain';
  const details = [];
  if (curPrecip > 0.1) details.push(`${curPrecip.toFixed(1)} mm/h now`);
  if (max6h > 0.1) details.push(`up to ${max6h.toFixed(1)} mm/h next 6h`);
  if (maxProb !== null && maxProb >= 30) details.push(`${maxProb}% precip probability`);
  const detailStr = details.length > 0 ? ` (${details.join(', ')})` : '';

  if (isActiveNow) {
    return `Active rain/storm: ${condLabel}${detailStr} — NO-GO, wet wings lose lift & risk collapse`;
  }
  return `Rain/storm forecast in next 6h: ${condLabel}${detailStr} — wet wings lose lift & risk collapse`;
}

/**
 * Convert wind degrees (0-360, handles negative or >360 safely) to 8-point cardinal direction.
 */
export function degreesToCardinal(degrees) {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const normalized = ((Number(degrees) % 360) + 360) % 360;
  const index = Math.round(normalized / 45) % 8;
  return dirs[index];
}

/**
 * Shortest angular difference (0–180 degrees) between two compass headings.
 */
export function angularDiffDeg(degA, degB) {
  if (!Number.isFinite(Number(degA)) || !Number.isFinite(Number(degB))) return 0;
  const diff = Math.abs((((Number(degA) - Number(degB)) % 360) + 360) % 360);
  return diff > 180 ? 360 - diff : diff;
}

/**
 * Get the site's wind rating for the current wind direction (0, 1, or 2).
 * 0 = not suitable (lee-side / cross-rotor), 1 = marginal, 2 = good/ideal.
 */
export function getSiteWindScore(siteProperties = {}, windDegrees) {
  const cardinal = degreesToCardinal(windDegrees);
  const score = parseInt(siteProperties?.[cardinal] || '0', 10);
  return Number.isFinite(score) ? score : 0;
}

/**
 * Compute vertical wind shear between surface (10m) and aloft (80m / 180m AGL).
 * High speed jumps or sharp directional shifts aloft signal mechanical turbulence / rotor / inversion.
 */
export function computeWindShear({
  speed10m = 0,
  dir10m = 0,
  speed80m = null,
  dir80m = null,
  speed180m = null,
  dir180m = null,
} = {}) {
  const s10 = Number(speed10m) || 0;
  const s80 = speed80m != null ? Number(speed80m) : s10;
  const s180 = speed180m != null ? Number(speed180m) : s80;

  const speedDeltaMph = Math.round(Math.max(Math.abs(s80 - s10), Math.abs(s180 - s10)));
  const maxAloftSpeed = Math.max(s80, s180);

  const shift80 = dir80m != null ? angularDiffDeg(dir10m, dir80m) : 0;
  const shift180 = dir180m != null ? angularDiffDeg(dir10m, dir180m) : 0;
  const dirShiftDeg = Math.round(Math.max(shift80, shift180));

  let level = 'LOW';
  let warning = null;

  if (
    speedDeltaMph > WIND_THRESHOLDS.shear.severeSpeedDelta ||
    (dirShiftDeg >= WIND_THRESHOLDS.shear.severeDirShift && maxAloftSpeed >= 12)
  ) {
    level = 'SEVERE';
    warning = `Severe wind shear aloft (+${speedDeltaMph} mph, ${dirShiftDeg}° shift) — high turbulence/rotor risk`;
  } else if (
    speedDeltaMph > WIND_THRESHOLDS.shear.moderateSpeedDelta ||
    (dirShiftDeg >= WIND_THRESHOLDS.shear.moderateDirShift && maxAloftSpeed >= 10)
  ) {
    level = 'MODERATE';
    warning = `Moderate wind shear aloft (+${speedDeltaMph} mph, ${dirShiftDeg}° shift) — expect bumpy air`;
  }

  return { speedDeltaMph, dirShiftDeg, level, warning };
}

/**
 * Estimate Lifted Condensation Level (LCL) cloudbase from surface temperature & dewpoint (°C).
 * Aviation rule: cloudbase AGL (ft) ≈ ((T - Td) / 2.5) * 1000.
 */
export function computeCloudbaseFt(tempC, dewPointC, launchAltFt = 0) {
  if (tempC == null || dewPointC == null || !Number.isFinite(Number(tempC)) || !Number.isFinite(Number(dewPointC))) {
    return { cloudbaseAglFt: null, cloudbaseAslFt: null, fogRisk: false };
  }
  const spreadC = Math.max(0, Number(tempC) - Number(dewPointC));
  const cloudbaseAglFt = Math.round((spreadC / 2.5) * 1000);
  const cloudbaseAslFt = Math.round((Number(launchAltFt) || 0) + cloudbaseAglFt);
  return {
    cloudbaseAglFt,
    cloudbaseAslFt,
    fogRisk: cloudbaseAglFt < 600,
  };
}

/**
 * Evaluate thermal ceiling and convective instability / overdevelopment risk.
 */
export function computeThermalQuality({
  cape = null,
  boundaryLayerHeightM = null,
  shortwaveRadiation = null,
  cloudCover = 0,
} = {}) {
  const capeVal = cape != null && Number.isFinite(Number(cape)) ? Math.round(Number(cape)) : null;
  const thermalTopAglFt =
    boundaryLayerHeightM != null && Number.isFinite(Number(boundaryLayerHeightM))
      ? Math.round(Number(boundaryLayerHeightM) * 3.28084)
      : null;
  const solar = shortwaveRadiation != null && Number.isFinite(Number(shortwaveRadiation)) ? Number(shortwaveRadiation) : null;

  const overdevelopmentRisk = capeVal != null && capeVal >= WIND_THRESHOLDS.cape.overdevelopment;

  let level = 'STABLE';
  let label = 'Stable / Smooth';

  if (overdevelopmentRisk) {
    level = 'OVERDEVELOPMENT';
    label = 'Overdevelopment Risk';
  } else if (
    (capeVal != null && capeVal >= WIND_THRESHOLDS.cape.strong) ||
    (thermalTopAglFt != null && thermalTopAglFt >= 4500 && (solar == null || solar >= 400) && cloudCover < 75)
  ) {
    level = 'STRONG';
    label = 'Strong Thermals';
  } else if (
    (thermalTopAglFt != null && thermalTopAglFt >= 2000 && (solar == null || solar >= 220) && cloudCover < 85) ||
    (capeVal != null && capeVal >= 150)
  ) {
    level = 'MODERATE';
    label = 'Moderate Thermals';
  }

  return {
    cape: capeVal,
    thermalTopAglFt,
    level,
    label,
    overdevelopmentRisk,
  };
}

/**
 * Determine if wind speed, gusts, and gust spread are flyable based on site type.
 * - Ridge Soaring only: 10–25 mph, gusts <= 30 mph
 * - Thermaling only:     0–16 mph, gusts <= 24 mph
 * - General / Mixed:     3–25 mph, gusts <= 31 mph
 * - Gust spread (gust - speed): > 12 mph = DANGEROUS_GUST_SPREAD (NO_GO), > 8 mph = GUSTY (MARGINAL)
 */
export function isWindSpeedFlyable(speedMph, gustsMph, siteTypes = {}) {
  let profile = WIND_THRESHOLDS.general;

  if (siteTypes?.thermaling && !siteTypes?.ridgeSoaring) {
    profile = WIND_THRESHOLDS.thermaling;
  } else if (siteTypes?.ridgeSoaring && !siteTypes?.thermaling) {
    profile = WIND_THRESHOLDS.ridgeSoaring;
  }

  const { minSpeed, maxSpeed, maxGusts, label: siteProfile } = profile;
  const speed = Number(speedMph) || 0;
  const gusts = Number(gustsMph) || 0;
  const gustSpread = Math.max(0, gusts - speed);

  if (gusts > maxGusts) {
    return {
      flyable: false,
      category: 'DANGEROUS_GUSTS',
      gustSpread,
      reason: `Gusts of ${gusts.toFixed(0)} mph are too strong for ${siteProfile} (limit: ${maxGusts} mph)`,
    };
  }
  if (gustSpread > WIND_THRESHOLDS.gustSpread.dangerous) {
    return {
      flyable: false,
      category: 'DANGEROUS_GUST_SPREAD',
      gustSpread,
      reason: `Severe gust spread (${gustSpread.toFixed(0)} mph: ${speed.toFixed(0)}G${gusts.toFixed(0)} mph) indicates mechanical turbulence/rotor`,
    };
  }
  if (speed > maxSpeed) {
    return {
      flyable: false,
      category: 'TOO_STRONG',
      gustSpread,
      reason: `Wind speed ${speed.toFixed(0)} mph is too strong for ${siteProfile} (limit: ${maxSpeed} mph)`,
    };
  }
  if (speed < minSpeed) {
    return {
      flyable: false,
      category: 'TOO_CALM',
      gustSpread,
      reason: `Wind speed ${speed.toFixed(0)} mph is too light for ${siteProfile} (minimum: ${minSpeed} mph)`,
    };
  }
  if (gustSpread > WIND_THRESHOLDS.gustSpread.marginal) {
    return {
      flyable: true,
      category: 'GUSTY',
      gustSpread,
      reason: `Gusty conditions (${speed.toFixed(0)}G${gusts.toFixed(0)} mph, spread ${gustSpread.toFixed(0)} mph) — exercise caution`,
    };
  }
  if (speed > maxSpeed * 0.75) {
    return {
      flyable: true,
      category: 'STRONG',
      gustSpread,
      reason: `Wind ${speed.toFixed(0)} mph — strong for ${siteProfile}, experienced pilots only`,
    };
  }
  if (speed > minSpeed + 2) {
    return {
      flyable: true,
      category: 'MODERATE',
      gustSpread,
      reason: `Wind ${speed.toFixed(0)} mph — good moderate conditions for ${siteProfile}`,
    };
  }
  return {
    flyable: true,
    category: 'LIGHT',
    gustSpread,
    reason: `Wind ${speed.toFixed(0)} mph — light conditions for ${siteProfile}`,
  };
}

/**
 * Score overall flying conditions: GO, MARGINAL, NO_GO
 */
export function scoreFlyingConditions({
  windScore,
  windCheck,
  cloudCover,
  visibility,
  precipitation,
  weatherCode = null,
  windShear = null,
  thermal = null,
  windDirectionsKnown = true,
}) {
  const issues = [];
  const positives = [];

  const precipNum = Number(precipitation) || 0;
  const rainOrStormCode = isRainOrStormWeatherCode(weatherCode);

  // Precipitation & active rain/storm WMO check — placed FIRST so rain always leads!
  if (rainOrStormCode) {
    const condName = describeWeatherCode(weatherCode) || 'Rain/storm';
    const rateNote = precipNum > 0 ? `, ${precipNum.toFixed(1)} mm/h` : '';
    issues.push(`Active rain/storm (${condName}${rateNote}) — wet wings lose lift & risk collapse`);
  } else if (precipNum > 0.2) {
    issues.push(`Active rain/storm (${precipNum.toFixed(1)} mm/h) — wet wings lose lift & risk collapse`);
  } else if (precipNum > 0) {
    issues.push(`Light precipitation detected (${precipNum.toFixed(2)} mm/h)`);
  } else {
    positives.push('No precipitation');
  }

  // Wind direction check (NEVER rate GO when launch wind aspect is unverified!)
  if (!windDirectionsKnown) {
    issues.push('Launch wind directions unverified — confirm launch aspect locally before flying');
  } else if (windScore === 0) {
    issues.push('Wind direction not suitable for this site');
  } else if (windScore === 1) {
    issues.push('Wind direction is marginal for this site');
  } else {
    positives.push('Wind direction is ideal for this site');
  }

  // Wind speed & gust spread check
  if (!windCheck.flyable) {
    issues.push(windCheck.reason);
  } else if (windCheck.category === 'GUSTY') {
    issues.push(windCheck.reason);
  } else {
    positives.push(windCheck.reason);
  }

  // Vertical wind shear check (when aloft data is provided)
  if (windShear?.level === 'SEVERE' && windShear.warning) {
    issues.push(windShear.warning);
  } else if (windShear?.level === 'MODERATE' && windShear.warning) {
    issues.push(windShear.warning);
  }

  // Convective overdevelopment check (high CAPE thunderstorm / cloud-suck hazard)
  if (thermal?.overdevelopmentRisk) {
    issues.push(`High instability (CAPE ${thermal.cape} J/kg) — thunderstorm / overdevelopment hazard`);
  }

  // Cloud cover
  if (cloudCover > 85) {
    issues.push(`Heavy cloud cover (${cloudCover}%) may indicate instability`);
  } else if (cloudCover > 60) {
    issues.push(`Moderate cloud cover (${cloudCover}%)`);
  } else {
    positives.push(`Good visibility with ${cloudCover}% cloud cover`);
  }

  // Visibility
  if (visibility < 3218) {
    issues.push(`Visibility too low (${(visibility / 1609.34).toFixed(1)} mi)`);
  } else if (visibility < 8046) {
    issues.push(`Reduced visibility (${(visibility / 1609.34).toFixed(1)} mi)`);
  } else {
    positives.push(`Excellent visibility (${(visibility / 1609.34).toFixed(1)} mi)`);
  }

  // Determine overall rating
  const criticalIssues = issues.filter(i =>
    i.includes('Active rain/storm') ||
    (i.includes('precipitation') && !i.includes('Light')) ||
    i.includes('DANGEROUS') ||
    i.includes('Severe gust spread') ||
    i.includes('Severe wind shear') ||
    i.includes('overdevelopment hazard') ||
    i.includes('Visibility too low') ||
    (i.includes('not suitable') && !windCheck.flyable)
  );

  const effectiveWindScore = windDirectionsKnown ? windScore : 1;

  let rating;
  if (criticalIssues.length > 0 || (!windCheck.flyable && effectiveWindScore === 0)) {
    rating = 'NO_GO';
  } else if (issues.length >= 2 || effectiveWindScore === 0 || !windCheck.flyable) {
    rating = 'NO_GO';
  } else if (issues.length === 1 || effectiveWindScore === 1 || !windDirectionsKnown) {
    rating = 'MARGINAL';
  } else {
    rating = 'GO';
  }

  return { rating, issues, positives };
}
