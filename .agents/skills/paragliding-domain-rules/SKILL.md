---
name: paragliding-domain-rules
description: Domain reference for SkyPilot's paragliding meteorology, wind speed/gust/spread limits, launch direction scoring, site-local date rules, 3-tier site discovery, and caching conventions.
---

# Paragliding Domain Rules & Weather Conventions

Use this skill whenever working on `server/utils/windUtils.js`, `shared/pilotProfile.js`, `server/tools/`, `server/services/aiVerdict.js`, or `client/src/services/aiOrchestrator.js`.

## 1. Wind Speed, Gust & Gust Spread Thresholds (`server/utils/windUtils.js`)

All wind speeds in SkyPilot are normalized to **mph** (Open-Meteo is queried with `wind_speed_unit: 'mph'`, and `getWeather.js` reports `units.windSpeed = 'mph'`). Exact constants live in `WIND_THRESHOLDS`:

- **Thermaling Only (`thermaling: true, ridgeSoaring: false`)**:
  - Min/Max sustained speed: `0–16 mph`
  - Max gusts: `24 mph`
- **Ridge Soaring Only (`ridgeSoaring: true, thermaling: false`)**:
  - Min/Max sustained speed: `10–25 mph`
  - Max gusts: `30 mph`
- **General / Mixed Launch (default, including sites with both flags)**:
  - Min/Max sustained speed: `3–25 mph`
  - Max gusts: `31 mph`
- **Gust Spread (`gustsMph - speedMph`) — Mechanical Turbulence / Rotor Guard**:
  - `> 12 mph`: `flyable: false`, category `DANGEROUS_GUST_SPREAD` -> `NO_GO`
  - `> 8 mph`: `flyable: true`, category `GUSTY` -> flagged as an issue (`MARGINAL` or `NO_GO`)
- **Vertical Wind Shear (`computeWindShear`: 10m vs 80m/180m AGL)**:
  - **SEVERE** -> `NO_GO`: speed delta `> 14 mph` OR directional shift `>= 90°` (with aloft wind `>= 12 mph`)
  - **MODERATE** -> issue (`MARGINAL` or `NO_GO`): speed delta `> 9 mph` OR directional shift `>= 60°` (with aloft wind `>= 10 mph`)
- **LCL Cloudbase (`computeCloudbaseFt`)**:
  - Aviation approximation: `cloudbaseAglFt = round(((T - Td) / 2.5) * 1000)`
  - `cloudbaseAglFt < 600 ft` sets `fogRisk: true`
- **Thermal Quality & Overdevelopment (`computeThermalQuality`)**:
  - **OVERDEVELOPMENT** (`CAPE >= 1200 J/kg`): sets `overdevelopmentRisk: true` -> `NO_GO` (thunderstorm / cloud-suck hazard)
  - **STRONG**: `CAPE >= 400 J/kg` OR (`thermalTopAglFt >= 4500 ft` with solar `>= 400 W/m²` and cloud cover `< 75%`)
  - **MODERATE**: `CAPE >= 150 J/kg` OR (`thermalTopAglFt >= 2000 ft` with solar `>= 220 W/m²` and cloud cover `< 85%`)

## 2. Launch Wind Direction Scoring (`windDirections`)

Sites specify cardinal directions (`N`, `NE`, `E`, `SE`, `S`, `SW`, `W`, `NW`) with integer scores:
- `2`: Good / primary launch direction (`getSiteWindScore` returns `2`)
- `1`: Acceptable / cross-launch direction (`getSiteWindScore` returns `1` -> at best `MARGINAL`)
- `0` or omitted: Unworkable / lee-side rotor hazard (`getSiteWindScore` returns `0` -> `NO_GO`)

> **CRITICAL SAFETY RULE**: NEVER pass `Object.keys(site.windDirections)` to an LLM! That includes `0` (lee-side rotor) directions. Always call `formatSupportedWindDirections(site.windDirections)` from `shared/pilotProfile.js`.

## 3. Site-Local Date Convention (No UTC Drift)

Open-Meteo is queried with `timezone: 'auto'`, returning site-local ISO timestamps (`YYYY-MM-DDTHH:MM`). Always derive `today` from `weather.current?.time?.slice(0, 10)` (or `days[0].date`), NEVER `new Date().toISOString().slice(0, 10)` (which flips to tomorrow after 4pm Pacific Time!).

## 4. Pilot Profile Calibration (`shared/pilotProfile.js`)

Pilot profiles use `{ certification, flyingStyle, wingType, experience }`:
- `student` / `p2`: Conservative limits (MARGINAL > 10 mph, NO_GO > 13 mph or gusts > 15 mph).
- `p3`: Standard limits.
- `p4` / `comp`: Experienced thresholds + XC/thermal cycle analysis.
Both Cloud BYOK (`server/services/aiVerdict.js`, `server/services/gemini.js`) and Client WebAI (`client/src/services/aiOrchestrator.js`) MUST use `shared/pilotProfile.js`.

## 5. 3-Tier Site Discovery (`server/tools/getSites.js`)

1. **Tier 1**: ParaglidingEarth GeoJSON API (browser `User-Agent`, 3.5s timeout, 5-min circuit breaker on 403/503).
2. **Tier 2**: OpenStreetMap Overpass API (`sport=free_flying`, 6.5s timeout, 2-min circuit breaker) merged with nearby curated sites.
3. **Tier 3**: Curated fallback database (`server/data/fallbackSites.json`) filtered by Haversine distance (in **km**).

## 6. Weather & Verdict Cache Conventions

- **Weather (`server/services/cache.js`)**: Composite key `${lat},${lng},${models},${forecastDays}` (10-min TTL) so 2-day chat lookups and 7-day forecast lookups never collide.
- **Sites (`server/services/cache.js`)**: 1-hour TTL.
- **AI Verdicts (`server/services/aiVerdict.js`)**: Bounded `NodeCache` (6-hour TTL, `maxKeys: 500`) keyed by provider, model, coords, site-local date, and `profileCacheKey()`.
