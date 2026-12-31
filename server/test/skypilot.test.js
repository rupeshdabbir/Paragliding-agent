import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import axios from 'axios';

import {
  degreesToCardinal,
  angularDiffDeg,
  getSiteWindScore,
  computeWindShear,
  computeCloudbaseFt,
  computeThermalQuality,
  isWindSpeedFlyable,
  scoreFlyingConditions,
  describeWeatherCode,
  isRainOrStormWeatherCode,
  buildRainWarning,
} from '../utils/windUtils.js';
import {
  normalizeOpenMeteoPayload,
  normalizeVerticalProfilePayload,
  computeModelConsensus,
  splitCombinedConsensusPayload,
  summarizeWeatherForLlm,
  getWeatherForLlm,
  clearVerticalAndConsensusCachesForTests,
} from '../tools/getWeather.js';
import { analyzeFlyingConditions } from '../tools/analyzeFlyingConditions.js';
import { lookupSiteConditions } from '../tools/lookupSiteConditions.js';
import {
  WEATHER_MODELS,
  WEATHER_MODEL_LIST,
  CONSENSUS_MODELS,
  PRESSURE_LEVELS_FULL,
  PRESSURE_LEVELS_ECMWF,
  resolveWeatherModel,
  isValidWeatherModel,
  getConfidenceTierForDayIndex,
  formatModelSourceLabel,
} from '../../shared/weatherModels.js';
import {
  CURRENT_VERSION,
  CHANGELOG,
  getLatestRelease,
  getReleaseByVersion,
  compareSemver,
  isPublicRelease,
  getPublicChangelog,
  getLatestPublicRelease,
  hasUnseenRelease,
  formatShortVersion,
} from '../../shared/changelog.js';
import {
  knotsToMph,
  parseMetarStation,
  selectClosestMetar,
  buildObservationReport,
  clearObservationsCacheForTests,
} from '../services/observations.js';
import { cache } from '../services/cache.js';
import {
  AI_PROVIDERS,
  AI_MODELS,
  getProviderFallbackChain,
  resolveProviderModel,
  classifyFallbackError,
  isFallbackEligibleError,
  isModelFreeTierFriendly,
} from '../config/aiCatalog.js';
import {
  getSmartFallbackChain,
  recordModelFailure,
  recordModelSuccess,
  clearModelHealth,
} from '../utils/modelHealth.js';
import { runWithSmartFallback, isProviderBusyError } from '../utils/aiClient.js';
import { wrapPcm16AsWav, extractInteractionAudio } from '../routes/live.js';
import { SITE_LIVE_FEEDS, getSiteLiveFeedConfig, getSiteFeedConfig } from '../../shared/siteFeeds.js';
import {
  parseNdbcRealtimeText,
  parseBelchertownHomepageJson,
  clearSiteFeedsCacheForTests,
} from '../services/siteFeeds.js';
import {
  parseTelegramPreviewHtml,
  clearPilotFeedForTests,
} from '../services/pilotFeed.js';
import {
  parseCoordinates,
  parseBoundedNumber,
  parsePilotProfileHeader,
} from '../utils/validation.js';
import {
  formatSupportedWindDirections,
  formatCompactPilotLabel,
  getPilotThresholdGuidance,
  profileCacheKey,
} from '../../shared/pilotProfile.js';
import { getSites } from '../tools/getSites.js';
import { buildRuleBasedRegionalBrief } from '../services/aiVerdict.js';
import { buildContextStr } from '../services/gemini.js';
import {
  parseGeminiModels,
  parseAnthropicModels,
  parseOpenAIModels,
  parseGrokModels,
  extractVersionRank,
} from '../services/modelDiscovery.js';
import {
  parseWeeklyVerdictsJson,
  parseRegionalBriefJson,
  parseSiteGuideEnrichmentJson,
  ChatRequestBodySchema,
  LiveTtsBriefRequestSchema,
  PilotReportCreateSchema,
  ObservationReportSchema,
  VerticalProfileSchema,
  ModelConsensusSchema,
} from '../schemas/contracts.js';
import {
  getCatalogStats,
  getSiteById,
  slugifySiteId,
  findCatalogSitesNearby,
  findCatalogSiteByIdOrCoords,
  getSiteGuide,
  formatSiteGuideForPrompt,
  searchCatalogSites,
  tokenizeQuery,
} from '../services/siteCatalog.js';
import {
  parseWindArcToDirections,
  extractRichDescriptionMetadata,
} from '../../scripts/import-kmz.mjs';
import { buildDeterministicDayBrief } from '../../shared/deterministicBrief.js';
import {
  resolveRequestAiCredentials,
  consumeFreeTierQuota,
  resolveLiveCredentials,
  consumeLiveDemoQuota,
  clearFreeTierQuotaForTests,
} from '../services/freeTier.js';

describe('windUtils domain rules', () => {
  it('converts degrees (including negative & >360) to 8-point cardinal directions accurately', () => {
    assert.equal(degreesToCardinal(0), 'N');
    assert.equal(degreesToCardinal(45), 'NE');
    assert.equal(degreesToCardinal(90), 'E');
    assert.equal(degreesToCardinal(180), 'S');
    assert.equal(degreesToCardinal(270), 'W');
    assert.equal(degreesToCardinal(315), 'NW');
    assert.equal(degreesToCardinal(359), 'N');
    assert.equal(degreesToCardinal(-10), 'N');
    assert.equal(degreesToCardinal(-90), 'W');
    assert.equal(degreesToCardinal(405), 'NE');
  });

  it('scores site wind direction alignment (2 = good, 1 = marginal, 0 = off)', () => {
    const dirs = { W: 2, NW: 2, SW: 1 };
    assert.equal(getSiteWindScore(dirs, 270), 2);
    assert.equal(getSiteWindScore(dirs, 225), 1);
    assert.equal(getSiteWindScore(dirs, 90), 0);
  });

  it('evaluates wind speed, gusts, and gust spread for standard and ridge soaring sites', () => {
    const goodThermal = isWindSpeedFlyable(10, 14, { thermaling: true });
    assert.equal(goodThermal.flyable, true);
    assert.equal(goodThermal.category, 'MODERATE');

    const strongGusts = isWindSpeedFlyable(12, 26, { thermaling: true });
    assert.equal(strongGusts.flyable, false);
    assert.equal(strongGusts.category, 'DANGEROUS_GUSTS');

    const dangerousSpread = isWindSpeedFlyable(8, 22, { thermaling: true });
    assert.equal(dangerousSpread.flyable, false);
    assert.equal(dangerousSpread.category, 'DANGEROUS_GUST_SPREAD');

    const gustySpread = isWindSpeedFlyable(10, 19, { thermaling: true });
    assert.equal(gustySpread.flyable, true);
    assert.equal(gustySpread.category, 'GUSTY');

    const ridgeSoar = isWindSpeedFlyable(17, 21, { ridgeSoaring: true });
    assert.equal(ridgeSoar.flyable, true);
    assert.equal(ridgeSoar.category, 'MODERATE');
  });

  it('combines wind direction, speed, gust spread, cloud cover, visibility, and rain into overall rating', () => {
    const windScore = 2;
    const windCheck = { flyable: true, category: 'MODERATE', reason: 'Ideal wind' };

    const goCond = scoreFlyingConditions({
      windScore,
      windCheck,
      cloudCover: 30,
      visibility: 10000,
      precipitation: 0,
    });
    assert.equal(goCond.rating, 'GO');

    const gustyCond = scoreFlyingConditions({
      windScore,
      windCheck: { flyable: true, category: 'GUSTY', reason: 'Gusty spread' },
      cloudCover: 20,
      visibility: 10000,
      precipitation: 0,
    });
    assert.equal(gustyCond.rating, 'MARGINAL');

    const rainCond = scoreFlyingConditions({
      windScore,
      windCheck,
      cloudCover: 80,
      visibility: 10000,
      precipitation: 2.5,
    });
    assert.equal(rainCond.rating, 'NO_GO');

    const severeShear = computeWindShear({
      speed10m: 8,
      dir10m: 270,
      speed80m: 15,
      dir80m: 290,
      speed180m: 24,
      dir180m: 10,
    });
    assert.equal(severeShear.level, 'SEVERE');
    const shearNoGo = scoreFlyingConditions({
      windScore,
      windCheck,
      cloudCover: 20,
      visibility: 10000,
      precipitation: 0,
      windShear: severeShear,
    });
    assert.equal(shearNoGo.rating, 'NO_GO');

    const overdev = computeThermalQuality({ cape: 1450, boundaryLayerHeightM: 2200, shortwaveRadiation: 650, cloudCover: 40 });
    assert.equal(overdev.level, 'OVERDEVELOPMENT');
    assert.equal(overdev.overdevelopmentRisk, true);
    const capeNoGo = scoreFlyingConditions({
      windScore,
      windCheck,
      cloudCover: 40,
      visibility: 10000,
      precipitation: 0,
      thermal: overdev,
    });
    assert.equal(capeNoGo.rating, 'NO_GO');

    // SAFETY: Unverified launch wind directions must NEVER produce GO (cap at MARGINAL + explicit warning)
    const unverifiedDir = scoreFlyingConditions({
      windScore: 0,
      windCheck,
      cloudCover: 15,
      visibility: 16000,
      precipitation: 0,
      windDirectionsKnown: false,
    });
    assert.equal(unverifiedDir.rating, 'MARGINAL');
    assert.ok(unverifiedDir.issues.some((i) => i.toLowerCase().includes('unverified')));
  });

  it('computes angular diff, vertical wind shear, LCL cloudbase, and thermal quality accurately', () => {
    assert.equal(angularDiffDeg(350, 10), 20);
    assert.equal(angularDiffDeg(10, 190), 180);
    assert.equal(angularDiffDeg(270, 270), 0);

    const lowShear = computeWindShear({ speed10m: 10, dir10m: 270, speed80m: 13, dir80m: 280, speed180m: 15, dir180m: 285 });
    assert.equal(lowShear.level, 'LOW');
    assert.equal(lowShear.speedDeltaMph, 5);

    const modShear = computeWindShear({ speed10m: 10, dir10m: 270, speed80m: 14, dir80m: 335, speed180m: 20, dir180m: 340 });
    assert.equal(modShear.level, 'MODERATE');

    const dirSevere = computeWindShear({ speed10m: 8, dir10m: 270, speed80m: 12, dir80m: 20, speed180m: 14, dir180m: 40 });
    assert.equal(dirSevere.level, 'SEVERE');
    assert.ok(dirSevere.dirShiftDeg >= 90);

    const highBase = computeCloudbaseFt(22, 12, 1000);
    assert.equal(highBase.cloudbaseAglFt, 4000);
    assert.equal(highBase.cloudbaseAslFt, 5000);
    assert.equal(highBase.fogRisk, false);

    const fogBase = computeCloudbaseFt(13, 12, 500);
    assert.equal(fogBase.cloudbaseAglFt, 400);
    assert.equal(fogBase.fogRisk, true);

    const stable = computeThermalQuality({ cape: 30, boundaryLayerHeightM: 400, shortwaveRadiation: 100, cloudCover: 70 });
    assert.equal(stable.level, 'STABLE');

    const modThermal = computeThermalQuality({ cape: 180, boundaryLayerHeightM: 800, shortwaveRadiation: 350, cloudCover: 30 });
    assert.equal(modThermal.level, 'MODERATE');

    const strongThermal = computeThermalQuality({ cape: 500, boundaryLayerHeightM: 1800, shortwaveRadiation: 700, cloudCover: 25 });
    assert.equal(strongThermal.level, 'STRONG');
  });

  it('normalizes Open-Meteo soaring telemetry fields cleanly', () => {
    const normalized = normalizeOpenMeteoPayload(
      {
        current: {
          time: '2026-10-31T12:00',
          wind_speed_10m: 12,
          wind_direction_10m: 275,
          wind_gusts_10m: 16,
          temperature_2m: 20,
          dew_point_2m: 10,
          cloud_cover: 20,
          visibility: 16000,
          precipitation: 0,
          relative_humidity_2m: 50,
          surface_pressure: 1015,
          weather_code: 1,
        },
        hourly: {
          time: ['2026-10-31T12:00', '2026-10-31T13:00'],
          wind_speed_10m: [12, 14],
          wind_speed_80m: [15, 17],
          wind_speed_120m: [16, 18],
          wind_speed_180m: [18, 20],
          wind_direction_10m: [275, 280],
          wind_direction_80m: [280, 285],
          wind_direction_120m: [285, 290],
          wind_direction_180m: [290, 295],
          wind_gusts_10m: [16, 18],
          temperature_2m: [20, 21],
          dew_point_2m: [10, 10],
          cloud_cover: [20, 25],
          visibility: [16000, 16000],
          precipitation: [0, 0],
          relative_humidity_2m: [50, 48],
          surface_pressure: [1015, 1014],
          weather_code: [1, 1],
          boundary_layer_height: [1400, 1650],
          cape: [320, 450],
          lifted_index: [-1.2, -2.0],
          freezing_level_height: [3400, 3500],
          shortwave_radiation: [620, 680],
        },
      },
      7
    );
    assert.equal(normalized.current.dewPoint, 10);
    assert.deepEqual(normalized.hourly.dewPoint, [10, 10]);
    assert.deepEqual(normalized.hourly.boundaryLayerHeight, [1400, 1650]);
    assert.deepEqual(normalized.hourly.cape, [320, 450]);
    assert.deepEqual(normalized.hourly.liftedIndex, [-1.2, -2.0]);
    assert.deepEqual(normalized.hourly.shortwaveRadiation, [620, 680]);
    assert.equal(normalized.units.windSpeed, 'mph');
    assert.equal(normalized.units.cape, 'J/kg');
  });
});

describe('shared pilotProfile & safety formatters', () => {
  it('formats ONLY workable wind directions (score >= 1) and excludes score-0 rotor directions', () => {
    const formatted = formatSupportedWindDirections({
      N: 0, NE: 0, E: 0, SE: 0, S: 0, SW: 1, W: 2, NW: 2,
    });
    assert.equal(formatted, 'SW (marginal), W (ideal), NW (ideal)');
    assert.equal(formatted.includes('E'), false);
    assert.equal(formatted.includes('N,'), false);
  });

  it('personalizes compact labels, cache keys, and conservative guidance for beginners', () => {
    const beginner = {
      certification: 'p2',
      flyingStyle: ['ridge', 'thermal'],
      wingType: 'a',
      experience: 'lt50',
    };
    assert.ok(formatCompactPilotLabel(beginner).includes('P2 (Novice)'));
    assert.ok(getPilotThresholdGuidance('p2').includes('CONSERVATIVE'));
    assert.equal(profileCacheKey(beginner), 'p2_ridge-thermal_a_lt50');
  });

  it('injects live site telemetry into chat context while filtering out score-0 rotor directions', () => {
    const ctx = buildContextStr({
      name: 'Mussel Rock',
      lat: 37.6669,
      lng: -122.4939,
      altitude: 180,
      windDirections: { W: 2, NW: 2, E: 0 },
      liveForecast: {
        current: { time: '2026-12-25T13:00', windSpeed10m: 14, windGusts: 17, windDirection10m: 280, cloudCover: 15, precipitation: 0 },
        soaring: { maxShearMph: 4, maxDirShiftDeg: 10, shearRisk: 'LOW', avgCloudbaseAglFt: 3200, maxBoundaryLayerFt: 3600, maxCape: 100 },
        hourly: [{ hour: 13, windSpeed10m: 14, windGusts: 17, windDirectionCardinal: 'W', rating: 'GO' }],
      },
    });
    assert.ok(ctx.includes('CURRENT SITE LIVE TELEMETRY'));
    assert.ok(ctx.includes('W (ideal), NW (ideal)'));
    assert.equal(ctx.includes('E ('), false);
  });
});

describe('HTTP input validation helpers (validation.js)', () => {
  it('validates coordinate ranges and rejects NaN/missing inputs', () => {
    assert.deepEqual(parseCoordinates('37.66', '-122.49'), { lat: 37.66, lng: -122.49 });
    assert.ok(parseCoordinates('', '-122.49').error);
    assert.ok(parseCoordinates('abc', '-122.49').error);
    assert.ok(parseCoordinates('95', '10').error);
    assert.ok(parseCoordinates('37', '-185').error);
  });

  it('clamps bounded numbers and safely parses malformed pilot profile headers', () => {
    assert.equal(parseBoundedNumber('999', 50, { min: 1, max: 100 }), 100);
    assert.equal(parseBoundedNumber('bad', 50, { min: 1, max: 100 }), 50);
    assert.equal(parsePilotProfileHeader({ headers: { 'x-pilot-profile': '{bad-json' } }), null);
    assert.deepEqual(
      parsePilotProfileHeader({ headers: { 'x-pilot-profile': '{"certification":"p3"}' } }),
      { certification: 'p3' }
    );
  });
});

describe('weather & site cache service', () => {
  it('supports composite string cache keys without NaN collision between 2-day and 7-day forecasts', () => {
    const key2d = '37.67,-122.49,best_match,2';
    const key7d = '37.67,-122.49,best_match,7';

    cache.setWeather(key2d, { days: 2 });
    cache.setWeather(key7d, { days: 7 });

    assert.deepEqual(cache.getWeather(key2d), { days: 2 });
    assert.deepEqual(cache.getWeather(key7d), { days: 7 });
  });

  it('maintains backward compatibility for numeric (lat, lng) arguments', () => {
    cache.setWeather(37.5, -122.1, { temp: 65 });
    assert.deepEqual(cache.getWeather(37.5, -122.1), { temp: 65 });
  });
});

describe('Declarative AI Model Catalog (shared/aiCatalog.js)', () => {
  it('registers Gemini 3.5 Flash-Lite as recommended default with Flash/Helium/Neon smart fallback chain', () => {
    assert.ok(AI_MODELS['gemini-3.5-flash-lite']);
    assert.equal(AI_MODELS['gemini-3.5-flash-lite'].recommended, true);
    assert.equal(AI_MODELS['gemini-3.5-flash-lite'].freeTier, true);
    assert.equal(AI_PROVIDERS.gemini.defaultModel, 'gemini-3.5-flash-lite');

    assert.ok(AI_MODELS['gemini-3.8-flash']);
    assert.ok(AI_MODELS['gemini-helium']);
    assert.ok(AI_MODELS['gemini-4-neon']);
    assert.ok(AI_MODELS['gemini-3.1-flash-lite']);
    assert.ok(AI_MODELS['gemini-2.5-flash']);

    const defaultChain = getProviderFallbackChain('gemini', null);
    assert.equal(defaultChain[0], 'gemini-3.5-flash-lite');
    assert.ok(defaultChain.includes('gemini-3.8-flash'));
    assert.ok(defaultChain.includes('gemini-helium'));
    assert.ok(defaultChain.includes('gemini-3.1-flash-lite'));
    assert.ok(defaultChain.includes('gemini-2.5-flash'));

    // Deprecated aliases auto-migrate to `gemini-3.5-flash-lite`
    assert.equal(resolveProviderModel('gemini', 'gemini-4-helium'), 'gemini-3.5-flash-lite');
    assert.equal(resolveProviderModel('gemini', 'gemini-3.7-flash'), 'gemini-3.5-flash-lite');

    const preferredChain = getProviderFallbackChain('gemini', 'gemini-3.8-flash');
    assert.equal(preferredChain[0], 'gemini-3.8-flash');
    assert.ok(preferredChain.includes('gemini-3.5-flash-lite'));
  });

  it('registers Chrome Built-in Gemini Nano as the sole zero-download local AI model and auto-migrates legacy Qwen3 IDs', () => {
    const webAiModels = Object.values(AI_MODELS)
      .filter((m) => m.providerId === 'webai' && !m.hiddenInPicker)
      .map((m) => m.id);
    assert.deepEqual(webAiModels, ['gemini-nano']);
    assert.equal(AI_MODELS['gemini-nano'].executionTarget, 'client-builtin');
    assert.equal(resolveProviderModel('webai', 'Qwen3-4B-q4f16_1-MLC'), 'gemini-nano');
    assert.equal(resolveProviderModel('webai', 'Qwen3-8B-q4f16_1-MLC'), 'gemini-nano');
  });

  it('honors newly discovered / future cloud model IDs first while preserving curated fallbacks', () => {
    const geminiFuture = getProviderFallbackChain('gemini', 'gemini-5-flash');
    assert.equal(geminiFuture[0], 'gemini-5-flash');
    assert.ok(geminiFuture.includes('gemini-3.5-flash-lite'));
    assert.ok(geminiFuture.includes('gemini-helium'));

    const claudeFuture = getProviderFallbackChain('anthropic', 'claude-sonnet-6-0');
    assert.equal(claudeFuture[0], 'claude-sonnet-6-0');
    assert.ok(claudeFuture.includes('claude-sonnet-5-6'));

    const openaiFuture = getProviderFallbackChain('openai', 'gpt-7.0-nova');
    assert.equal(openaiFuture[0], 'gpt-7.0-nova');
    assert.ok(openaiFuture.includes('gpt-6.2-sol'));

    // Cross-provider model IDs should not hijack another provider
    const crossProvider = resolveProviderModel('gemini', 'claude-sonnet-5-6');
    assert.equal(crossProvider, 'gemini-3.5-flash-lite');
  });

  it('resolves preferred model or defaults cleanly across all providers', () => {
    assert.equal(resolveProviderModel('gemini', 'gemini-3.8-flash'), 'gemini-3.8-flash');
    assert.equal(resolveProviderModel('gemini', null), 'gemini-3.5-flash-lite');
    assert.equal(resolveProviderModel('openai', 'gpt-6.3-astra'), 'gpt-6.3-astra');
    assert.ok(AI_PROVIDERS.anthropic.fallbackChain.length >= 2);
  });

  it('classifies auth vs tier/quota/overload errors accurately for smart fallback', () => {
    assert.equal(isFallbackEligibleError(new Error('404 Model not found')), true);
    assert.equal(classifyFallbackError(new Error('403 Permission denied: paid tier billing required')).reason, 'tier_or_unavailable');
    assert.equal(classifyFallbackError(new Error('429 RESOURCE_EXHAUSTED quota exceeded retry in 45s')).cooldownSeconds, 45);
    assert.equal(classifyFallbackError(new Error('503 Service Unavailable')).reason, 'overloaded');

    // Invalid API keys must NEVER trigger model fallback
    assert.equal(isFallbackEligibleError(new Error('401 Invalid API key')), false);
    assert.equal(classifyFallbackError(new Error('API_KEY_INVALID: API key not valid')).reason, 'auth');

    assert.equal(isModelFreeTierFriendly('gemini-helium'), true);
    assert.equal(isModelFreeTierFriendly('gemini-3.5-flash-lite'), true);
    assert.equal(isModelFreeTierFriendly('gemini-4-neon'), false);
  });

  it('adapts fallback order per API key via modelHealth circuit breaker (free-tier vs paid isolation)', () => {
    clearModelHealth();
    const freeKey = 'AIzaSy_FREE_TEST_KEY';
    const paidKey = 'AIzaSy_PAID_TEST_KEY';

    // Simulate 3.5-flash-lite hitting 429 and Neon hitting a free-tier billing gate on freeKey
    recordModelFailure('gemini', freeKey, 'gemini-3.5-flash-lite', new Error('429 Quota exceeded'));
    recordModelFailure('gemini', freeKey, 'gemini-4-neon', new Error('403 Free tier limit: 0 — billing required'));

    // Next call on freeKey jumps straight to gemini-3.8-flash (skipping cooling 3.5-flash-lite & paid Neon)
    const freeChain = getSmartFallbackChain('gemini', 'gemini-3.5-flash-lite', freeKey);
    assert.equal(freeChain[0], 'gemini-3.8-flash');
    assert.ok(freeChain.indexOf('gemini-3.8-flash') < freeChain.indexOf('gemini-4-neon'));

    // Separate paidKey is unaffected and still tries 3.5-flash-lite first
    const paidChain = getSmartFallbackChain('gemini', 'gemini-3.5-flash-lite', paidKey);
    assert.equal(paidChain[0], 'gemini-3.5-flash-lite');

    // When 3.5-flash-lite recovers on freeKey, it returns to #1 while paid Neon stays deprioritized
    recordModelSuccess('gemini', freeKey, 'gemini-3.5-flash-lite');
    const recoveredFreeChain = getSmartFallbackChain('gemini', 'gemini-3.5-flash-lite', freeKey);
    assert.equal(recoveredFreeChain[0], 'gemini-3.5-flash-lite');
    assert.ok(recoveredFreeChain.indexOf('gemini-3.8-flash') < recoveredFreeChain.indexOf('gemini-4-neon'));

    clearModelHealth();
  });

  it('runWithSmartFallback retries transient 503 up to 2 times with onStatus events before succeeding', async () => {
    clearModelHealth();
    const key = 'AIzaSy_RETRY_503_SUCCESS';
    const statuses = [];
    let calls = 0;

    const res = await runWithSmartFallback({
      provider: 'gemini',
      preferredModel: 'gemini-3.5-flash-lite',
      apiKey: key,
      maxRetries: 2,
      retryDelaysMs: [0, 0],
      onStatus: (ev) => statuses.push(ev),
      attempt: async (model) => {
        calls++;
        if (calls <= 2) {
          throw Object.assign(new Error('503 UNAVAILABLE: high demand'), { status: 503 });
        }
        return { text: `ok from ${model}` };
      },
    });

    assert.equal(calls, 3);
    assert.equal(res.usedModel, 'gemini-3.5-flash-lite');
    assert.equal(res.retries, 2);
    assert.equal(res.fallbackUsed, false);
    assert.deepEqual(res.output, { text: 'ok from gemini-3.5-flash-lite' });
    assert.equal(statuses.length, 2);
    assert.equal(statuses[0].phase, 'retrying');
    assert.equal(statuses[0].attempt, 1);
    assert.equal(statuses[0].maxAttempts, 2);
    assert.ok(statuses[0].message.includes('Gemini API is busy (503)'));
    assert.equal(statuses[1].attempt, 2);
    clearModelHealth();
  });

  it('runWithSmartFallback exhausts 2 retries on persistent 503 then falls back to next model and annotates total exhaustion', async () => {
    clearModelHealth();
    const key = 'AIzaSy_RETRY_503_FALLBACK';
    const statuses = [];
    const tried = [];

    const res = await runWithSmartFallback({
      provider: 'gemini',
      preferredModel: 'gemini-3.5-flash-lite',
      apiKey: key,
      maxAttempts: 2,
      maxRetries: 2,
      retryDelaysMs: [0, 0],
      onStatus: (ev) => statuses.push(ev),
      attempt: async (model) => {
        tried.push(model);
        if (model === 'gemini-3.5-flash-lite') {
          throw Object.assign(new Error('503 Service Unavailable: overloaded'), { status: 503 });
        }
        return { text: `recovered on ${model}` };
      },
    });

    // Primary tried 3 times (initial + 2 retries), then fell back cleanly to 2nd model
    assert.deepEqual(tried, [
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash-lite',
      'gemini-3.8-flash',
    ]);
    assert.equal(res.usedModel, 'gemini-3.8-flash');
    assert.equal(res.retries, 2);
    assert.equal(res.fallbackUsed, true);
    assert.ok(statuses.some((s) => s.phase === 'fallback' && s.toModel === 'gemini-3.8-flash'));

    // Total exhaustion across all models annotates providerBusy & statusCode 503
    clearModelHealth();
    let caught = null;
    try {
      await runWithSmartFallback({
        provider: 'gemini',
        preferredModel: 'gemini-3.5-flash-lite',
        apiKey: 'AIzaSy_ALL_503',
        maxAttempts: 2,
        maxRetries: 1,
        retryDelaysMs: [0],
        attempt: async () => {
          throw Object.assign(new Error('503 UNAVAILABLE'), { status: 503 });
        },
      });
    } catch (err) {
      caught = err;
    }
    assert.ok(caught);
    assert.equal(caught.providerBusy, true);
    assert.equal(caught.statusCode, 503);
    assert.equal(isProviderBusyError(caught), true);
    assert.ok(caught.userMessage.includes('high demand'));
    clearModelHealth();
  });
});

describe('Live Provider Model Discovery Parsers (modelDiscovery.js)', () => {
  it('filters non-chat models and ranks Gemini 3.5 Flash-Lite #1 + newest versions first across providers', () => {
    assert.ok(extractVersionRank('gemini-helium') > extractVersionRank('gemini-4-neon'));
    assert.ok(extractVersionRank('gemini-4-neon') > extractVersionRank('gemini-3.8-flash'));

    const gemini = parseGeminiModels({
      models: [
        { name: 'models/embedding-001', supportedGenerationMethods: ['embedContent'] },
        { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-3.5-flash-lite', displayName: 'Gemini 3.5 Flash-Lite', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-4-neon', displayName: 'Gemini 4 Neon', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-helium', displayName: 'Gemini Helium', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/imagen-4.0', supportedGenerationMethods: ['predict'] },
      ],
    });
    assert.deepEqual(
      gemini.map((m) => m.id),
      ['gemini-3.5-flash-lite', 'gemini-helium', 'gemini-4-neon', 'gemini-2.5-flash']
    );
    assert.equal(gemini[0].recommended, true);

    const anthropic = parseAnthropicModels({
      data: [
        { id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5', created_at: '2026-06-01T00:00:00Z' },
        { id: 'claude-opus-6-0', display_name: 'Claude Opus 6.0', created_at: '2026-12-01T00:00:00Z' },
      ],
    });
    assert.equal(anthropic[0].id, 'claude-opus-6-0');

    const openai = parseOpenAIModels({
      data: [
        { id: 'whisper-1', created: 1700000000 },
        { id: 'gpt-6.3-astra', created: 1790000000 },
        { id: 'gpt-6.3-astra-2026-10-01', created: 1790000000 },
        { id: 'text-embedding-3-large', created: 1710000000 },
      ],
    });
    assert.deepEqual(openai.map((m) => m.id), ['gpt-6.3-astra']);

    const grok = parseGrokModels({
      data: [
        { id: 'grok-imagine-image-2.0', created: 1790000000 },
        { id: 'grok-4.7', created: 1790000000 },
        { id: 'grok-5.0', created: 1800000000 },
      ],
    });
    assert.deepEqual(grok.map((m) => m.id), ['grok-4.7', 'grok-5.0']);
  });
});

describe('Zod Runtime Contract Schemas (server/schemas/contracts.js)', () => {
  it('validates & normalizes 7-day AI verdicts, regional briefs, and chat request bodies safely', () => {
    const weekly = parseWeeklyVerdictsJson(JSON.stringify({
      days: [
        {
          date: '2026-12-25',
          rating: 'no-go',
          headline: 'Gusty off-direction winds.',
          reasoning: 'East rotor across launch.',
          bestWindow: null,
          safetyNotes: 'not-an-array-fallback',
        },
      ],
    }));
    assert.equal(weekly.success, true);
    assert.equal(weekly.data.days[0].rating, 'NO_GO');
    assert.deepEqual(weekly.data.days[0].safetyNotes, []);

    const badWeekly = parseWeeklyVerdictsJson('{"days": []}');
    assert.equal(badWeekly.success, false);

    const brief = parseRegionalBriefJson(JSON.stringify({
      regionHeadline: 'Clean coastal ridge day',
      siteOfDay: 'Mussel Rock',
      rankings: [{ siteName: 'Mussel Rock', rank: '1', rating: 'go', reasoning: 'Ideal 14 mph W.' }],
    }));
    assert.equal(brief.success, true);
    assert.equal(brief.data.rankings[0].rating, 'GO');
    assert.equal(brief.data.rankings[0].rank, 1);

    assert.equal(ChatRequestBodySchema.safeParse({ message: '   ' }).success, false);
    const validChat = ChatRequestBodySchema.safeParse({ message: 'Can I fly?', history: [{ role: 'user', content: 'Hi' }] });
    assert.equal(validChat.success, true);
  });
});

describe('3-Tier Resilient Site Discovery (getSites.js)', () => {
  it('returns valid paragliding sites even when ParaglidingEarth is 503/403', async () => {
    const sites = await getSites({ lat: 37.6669, lng: -122.4939, distance: 60, limit: 10 });
    assert.ok(Array.isArray(sites));
    assert.ok(sites.length > 0, 'Expected at least 1 site from Overpass or curated fallback');

    const first = sites[0];
    assert.ok(typeof first.name === 'string' && first.name.length > 0);
    assert.ok(typeof first.lat === 'number' && !Number.isNaN(first.lat));
    assert.ok(typeof first.lng === 'number' && !Number.isNaN(first.lng));
    assert.ok(typeof first.windDirections === 'object');
  });
});

describe('Rule-based Regional Brief fallback (aiVerdict.js)', () => {
  it('builds a structured morning brief and respects wind direction safety (rejects lee-side rotor)', () => {
    const sampleSitesWithWeather = [
      {
        site: {
          name: 'Mussel Rock (Daly City)',
          altitude: 180,
          siteTypes: { ridgeSoaring: true },
          windDirections: { W: 2, NW: 2, E: 0 },
        },
        weather: {
          current: { time: '2026-10-31T10:00' },
          hourly: {
            times: ['2026-10-31T10:00', '2026-10-31T12:00', '2026-10-31T14:00'],
            windSpeed10m: [13, 14, 13],
            windDirection10m: [280, 290, 285], // Ideal W/NW
            windGusts: [16, 17, 16],
            precipitation: [0, 0, 0],
            visibility: [10000, 10000, 10000],
            cloudCover: [20, 25, 20],
          },
        },
      },
      {
        site: {
          name: 'Rotor Cliff (Off-Direction)',
          altitude: 300,
          siteTypes: { ridgeSoaring: true },
          windDirections: { W: 2, NW: 2, E: 0 },
        },
        weather: {
          current: { time: '2026-10-31T10:00' },
          hourly: {
            times: ['2026-10-31T10:00', '2026-10-31T12:00', '2026-10-31T14:00'],
            windSpeed10m: [13, 14, 13],
            windDirection10m: [90, 90, 90], // Direct East tailwind -> NO_GO!
            windGusts: [16, 17, 16],
            precipitation: [0, 0, 0],
            visibility: [10000, 10000, 10000],
            cloudCover: [20, 25, 20],
          },
        },
      },
    ];

    const brief = buildRuleBasedRegionalBrief(sampleSitesWithWeather);
    assert.ok(typeof brief.regionHeadline === 'string' && brief.regionHeadline.length > 0);
    assert.equal(brief.siteOfDay, 'Mussel Rock (Daly City)');
    assert.equal(brief.rankings.length, 2);
    assert.equal(brief.rankings[0].siteName, 'Mussel Rock (Daly City)');
    assert.equal(brief.rankings[0].rating, 'GO');
    assert.equal(brief.rankings[1].siteName, 'Rotor Cliff (Off-Direction)');
    assert.equal(brief.rankings[1].rating, 'NO_GO');

    // Regression: when daylightIndices is empty (evening/current-only slice), avgWind & dirs must fall back to current wind (never 0 mph)
    const eveningBrief = buildRuleBasedRegionalBrief([
      {
        site: {
          name: 'Fort Funston',
          altitude: 165,
          siteTypes: { ridgeSoaring: true },
          windDirections: { W: 2, SW: 2, NW: 1, E: 0 },
        },
        weather: {
          current: {
            time: '2026-12-27T21:00',
            windSpeed10m: 13,
            windGusts: 16,
            windDirection10m: 270,
            cloudCover: 20,
            visibility: 16000,
            precipitation: 0,
          },
          hourly: {
            times: ['2026-12-27T21:00', '2026-12-27T22:00'],
            windSpeed10m: [13, 12],
            windDirection10m: [270, 275],
            windGusts: [16, 15],
            precipitation: [0, 0],
            visibility: [16000, 16000],
            cloudCover: [20, 20],
          },
        },
      },
    ]);
    assert.equal(eveningBrief.rankings[0].rating, 'GO');
    assert.ok(eveningBrief.rankings[0].reasoning.includes('13 mph'), `Expected current 13 mph fallback, got: ${eveningBrief.rankings[0].reasoning}`);
    assert.equal(eveningBrief.rankings[0].reasoning.includes('averaging 0 mph'), false);
  });
});

describe('Express API Route Contracts (live ephemeral server)', () => {
  let server;
  let baseUrl;

  before(async () => {
    process.env.NODE_ENV = 'test';
    const { default: app } = await import('../index.js');
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('GET /api/health returns 200 ok with security headers, catalog stats, and x-request-id telemetry header', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.ok(res.headers.get('x-request-id')?.length >= 8, 'Expected x-request-id header');
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.ok(body.catalogCount >= 2000, `Expected catalogCount >= 2000, got ${body.catalogCount}`);
    assert.ok(body.catalogWindVerified >= 2000, `Expected catalogWindVerified >= 2000, got ${body.catalogWindVerified}`);
    assert.ok(body.guideCount >= 2000, `Expected guideCount >= 2000, got ${body.guideCount}`);
  });

  it('GET /api/search resolves multi-launch sites (Ed Levin 300/600/1750) instantly from local catalog', async () => {
    const resAll = await fetch(`${baseUrl}/api/search?q=Ed+Levin&limit=8`);
    assert.equal(resAll.status, 200);
    const bodyAll = await resAll.json();
    assert.equal(bodyAll.source, 'catalog');
    assert.ok(bodyAll.results.length >= 3, 'Expected multiple Ed Levin launches');
    const names = bodyAll.results.map((s) => s.name);
    assert.ok(names.some((n) => n.includes('1750')), 'Expected 1750 launch');
    assert.ok(names.some((n) => n.includes('600')), 'Expected 600 launch');
    assert.ok(names.some((n) => n.includes('300')), 'Expected 300 launch');
    assert.ok(names.every((n) => /ed levin/i.test(n)), 'Should not dilute Ed Levin results with unrelated sites');

    const res600 = await fetch(`${baseUrl}/api/search?q=Ed+Levin+600ft&limit=5`);
    assert.equal(res600.status, 200);
    const body600 = await res600.json();
    assert.equal(body600.source, 'catalog');
    assert.ok(body600.results[0]?.name.includes('600'), `Expected 600 launch #1, got ${body600.results[0]?.name}`);
  });

  it('GET /api/sites?skipWeather=1 returns Stage 1 pins instantly without Open-Meteo wait', async () => {
    const t0 = performance.now();
    const res = await fetch(`${baseUrl}/api/sites?lat=37.765&lng=-122.24&distance=65&limit=60&skipWeather=1`);
    const elapsedMs = performance.now() - t0;
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.weatherPending, true);
    assert.ok(body.sites.length >= 25, `Expected >= 25 Bay Area launches, got ${body.sites.length}`);
    assert.ok(body.sites.every((s) => s.rating === 'LOADING' && s.weatherPending === true));
    assert.ok(body.sites.some((s) => /ed levin/i.test(s.name)), 'Expected Ed Levin in Stage 1 pins');
    assert.ok(elapsedMs < 150, `Expected instant Stage 1 response (<150ms), took ${elapsedMs.toFixed(1)}ms`);

    // Verify SF default center + `radius` alias returns Bay Area sites reliably in <20ms without IP geo headers
    const tSf = performance.now();
    const sfRes = await fetch(`${baseUrl}/api/sites?lat=37.7749&lng=-122.4194&radius=35&skipWeather=1`);
    const sfMs = performance.now() - tSf;
    assert.equal(sfRes.status, 200);
    const sfBody = await sfRes.json();
    assert.ok(sfBody.sites.length >= 5, `Expected >= 5 Bay Area sites within 35km of SF, got ${sfBody.sites.length}`);
    assert.ok(sfBody.sites.some((s) => /fort funston|mussel rock/i.test(s.name)), 'Expected Fort Funston or Mussel Rock near SF');
    assert.ok(sfMs < 50, `Expected fast localhost SF Stage 1 response (<50ms), took ${sfMs.toFixed(1)}ms`);
  });

  it('GET /api/location reads Vercel Edge Geo headers cleanly and returns detected:false without them', async () => {
    const noneRes = await fetch(`${baseUrl}/api/location`);
    assert.equal(noneRes.status, 200);
    const noneBody = await noneRes.json();
    assert.equal(noneBody.detected, false);

    const geoRes = await fetch(`${baseUrl}/api/location`, {
      headers: {
        'x-vercel-ip-latitude': '37.7749',
        'x-vercel-ip-longitude': '-122.4194',
        'x-vercel-ip-city': 'San%20Francisco',
        'x-vercel-ip-country-region': 'CA',
      },
    });
    assert.equal(geoRes.status, 200);
    const geoBody = await geoRes.json();
    assert.equal(geoBody.detected, true);
    assert.equal(geoBody.city, 'San Francisco');
    assert.equal(geoBody.source, 'edge-geo');
  });

  it('rejects invalid or missing coordinates across weather/sites/forecast/brief with 400', async () => {
    for (const url of [
      '/api/weather?lat=abc&lng=-122',
      '/api/sites?lat=999&lng=-122',
      '/api/forecast?lat=37.66',
      '/api/brief',
      '/api/search?q=a',
    ]) {
      const res = await fetch(`${baseUrl}${url}`);
      assert.equal(res.status, 400, `Expected 400 for ${url}, got ${res.status}`);
    }
  });

  it('POST /api/validate accepts webai without an API key', async () => {
    const res = await fetch(`${baseUrl}/api/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'webai' }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.valid, true);
  });

  it('POST /api/chat and POST /api/chat/stream reject webai and missing message cleanly with 400', async () => {
    for (const endpoint of ['/api/chat', '/api/chat/stream']) {
      const resWebAi = await fetch(`${baseUrl}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-ai-provider': 'webai' },
        body: JSON.stringify({ message: 'Can I fly today?' }),
      });
      assert.equal(resWebAi.status, 400, `Expected 400 for webai on ${endpoint}`);

      const resMissing = await fetch(`${baseUrl}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(resMissing.status, 400, `Expected 400 for missing message on ${endpoint}`);
    }
  });

  it('POST /api/models returns curated defaults without a key and 400 on unknown provider', async () => {
    const res = await fetch(`${baseUrl}/api/models`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'gemini' }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.source, 'catalog');
    assert.ok(Array.isArray(body.models) && body.models.length >= 2);

    const bad = await fetch(`${baseUrl}/api/models`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'nonexistent' }),
    });
    assert.equal(bad.status, 400);
  });

  it('POST /api/forecast/verdict validates payload and returns null cleanly without cloud key', async () => {
    const bad = await fetch(`${baseUrl}/api/forecast/verdict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(bad.status, 400);

    const noKey = await fetch(`${baseUrl}/api/forecast/verdict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        site: { name: 'Mussel Rock', lat: 37.66, lng: -122.49 },
        days: [{ date: '2026-12-25', avgWindMph: 14, maxGustMph: 17 }],
      }),
    });
    assert.equal(noKey.status, 200);
    const body = await noKey.json();
    assert.equal(body.aiVerdict, null);
  });

  it('GET /api/live/voices, POST /api/live/session, and POST /api/live/tool enforce contracts cleanly', async () => {
    const voicesRes = await fetch(`${baseUrl}/api/live/voices`);
    assert.equal(voicesRes.status, 200);
    const voicesBody = await voicesRes.json();
    assert.equal(voicesBody.defaultVoice, 'Fola');
    assert.ok(voicesBody.voices.length >= 6);
    assert.ok(voicesBody.models.some((m) => m.id === 'gemini-live-1'));
    assert.ok(voicesBody.models.some((m) => m.id === 'gemini-live-duplex-1'));

    // Without Gemini key or server free tier, session creation returns 401 with needsGeminiKey: true
    const noKeySession = await fetch(`${baseUrl}/api/live/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'gemini-live-1', voice: 'Fola' }),
    });
    assert.equal(noKeySession.status, 401);
    const noKeyBody = await noKeySession.json();
    assert.equal(noKeyBody.needsGeminiKey, true);

    // Unknown tool is rejected with 400
    const badTool = await fetch(`${baseUrl}/api/live/tool`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'drop_database', args: {} }),
    });
    assert.equal(badTool.status, 400);

    // Whitelisted get_paragliding_sites executes cleanly over local verified catalog
    const sitesTool = await fetch(`${baseUrl}/api/live/tool`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'get_paragliding_sites',
        args: { lat: 37.6669, lng: -122.4939, distance: 35, limit: 5 },
      }),
    });
    assert.equal(sitesTool.status, 200);
    const sitesBody = await sitesTool.json();
    assert.equal(sitesBody.ok, true);
    assert.ok(Array.isArray(sitesBody.result?.items) && sitesBody.result.items.length >= 1);

    // Whitelisted lookup_site_conditions works over POST /api/live/tool with model switching & sources[]
    cache.flushAll();
    clearSiteFeedsCacheForTests();
    const originalAxiosGetLive = axios.get;
    try {
      axios.get = async (url, config = {}) => {
        if (String(url).includes('api.open-meteo.com')) {
          const daysCount = Number(config?.params?.forecast_days) || 10;
          const times = [];
          const ws = [];
          const wd = [];
          const wg = [];
          const zeros = [];
          const temps = [];
          const startUtc = Date.UTC(2026, 11, 28, 0, 0, 0);
          for (let d = 0; d < daysCount; d++) {
            const dateStr = new Date(startUtc + d * 86_400_000).toISOString().slice(0, 10);
            for (let hr = 0; hr < 24; hr++) {
              times.push(`${dateStr}T${String(hr).padStart(2, '0')}:00`);
              ws.push(14);
              wd.push(280);
              wg.push(17);
              zeros.push(0);
              temps.push(18);
            }
          }
          return {
            data: {
              current: {
                time: '2026-12-28T12:00',
                wind_speed_10m: 14,
                wind_direction_10m: 280,
                wind_gusts_10m: 17,
                temperature_2m: 18,
                dew_point_2m: 10,
                cloud_cover: 20,
                visibility: 16000,
                precipitation: 0,
              },
              hourly: {
                time: times,
                wind_speed_10m: ws,
                wind_direction_10m: wd,
                wind_gusts_10m: wg,
                wind_speed_80m: ws,
                wind_direction_80m: wd,
                wind_speed_180m: ws,
                wind_direction_180m: wd,
                temperature_2m: temps,
                dew_point_2m: temps.map((t) => t - 7),
                cloud_cover: zeros,
                visibility: zeros.map(() => 16000),
                precipitation: zeros,
                cape: zeros,
                shortwave_radiation: zeros,
              },
            },
          };
        }
        return originalAxiosGetLive(url, config);
      };

      const lookupRes = await fetch(`${baseUrl}/api/live/tool`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'lookup_site_conditions',
          args: {
            siteName: 'Fort Funston',
            model: 'ecmwf',
            forecastDays: 14,
            includeConsensus: false,
            includeMetar: false,
          },
        }),
      });
      assert.equal(lookupRes.status, 200);
      const lookupBody = await lookupRes.json();
      assert.equal(lookupBody.ok, true);
      assert.equal(lookupBody.result?.found, true);
      assert.equal(lookupBody.result?.model, 'ecmwf');
      assert.equal(lookupBody.result?.modelMaxDays, 10);
      assert.equal(lookupBody.result?.outlook?.length, 10);
      assert.ok(lookupBody.result?.horizonNote?.includes('10 days'));
      assert.ok(lookupBody.result?.sources?.some((s) => s.includes('ECMWF')));
    } finally {
      axios.get = originalAxiosGetLive;
      cache.flushAll();
      clearSiteFeedsCacheForTests();
    }

    // POST /api/live/voice-preview: invalid voice returns 400; valid voice gracefully returns 200 fallback without key
    const badVoiceRes = await fetch(`${baseUrl}/api/live/voice-preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ voice: 'NotARealVoice' }),
    });
    assert.equal(badVoiceRes.status, 400);
    const badVoiceBody = await badVoiceRes.json();
    assert.equal(badVoiceBody.ok, false);

    const prevKey = process.env.GEMINI_API_KEY;
    try {
      delete process.env.GEMINI_API_KEY;
      const validVoiceRes = await fetch(`${baseUrl}/api/live/voice-preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voice: 'Kore' }),
      });
      assert.equal(validVoiceRes.status, 200);
      const validVoiceBody = await validVoiceRes.json();
      assert.equal(validVoiceBody.ok, false);
      assert.equal(validVoiceBody.fallback, true);
      assert.equal(validVoiceBody.voice, 'Kore');
      assert.ok(validVoiceBody.sampleText.includes("I'm Kore"));

      // Default voice when omitted resolves cleanly to Fola
      const defaultVoiceRes = await fetch(`${baseUrl}/api/live/voice-preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(defaultVoiceRes.status, 200);
      const defaultVoiceBody = await defaultVoiceRes.json();
      assert.equal(defaultVoiceBody.voice, 'Fola');
      assert.equal(defaultVoiceBody.fallback, true);

      // POST /api/live/tts-brief: schema validation + 400 on empty/too-short/too-long + 401 needsGeminiKey without key
      assert.equal(LiveTtsBriefRequestSchema.safeParse({ text: 'Mussel Rock is GO at 12 miles per hour.' }).success, true);
      assert.equal(LiveTtsBriefRequestSchema.safeParse({ text: 'hi' }).success, false);
      assert.equal(LiveTtsBriefRequestSchema.safeParse({ text: 'x'.repeat(701) }).success, false);

      const ttsEmptyRes = await fetch(`${baseUrl}/api/live/tts-brief`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: '' }),
      });
      assert.equal(ttsEmptyRes.status, 400);

      const ttsTooLongRes = await fetch(`${baseUrl}/api/live/tts-brief`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'A'.repeat(705) }),
      });
      assert.equal(ttsTooLongRes.status, 400);

      const ttsNoKeyRes = await fetch(`${baseUrl}/api/live/tts-brief`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: 'Good morning pilot. Mussel Rock is GO today with west winds at 12 miles per hour.',
          voice: 'Fola',
        }),
      });
      assert.equal(ttsNoKeyRes.status, 401);
      const ttsNoKeyBody = await ttsNoKeyRes.json();
      assert.equal(ttsNoKeyBody.needsGeminiKey, true);
    } finally {
      if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
    }

    // Verify PCM16 -> WAV header helper builds a valid 44-byte RIFF/WAVE header
    const pcm = Buffer.alloc(16);
    const wav = wrapPcm16AsWav(pcm, 24000);
    assert.equal(wav.length, 60);
    assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
    assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
    assert.equal(wav.readUInt32LE(24), 24000);
    assert.equal(wav.readUInt32LE(40), 16);

    // Verify extractInteractionAudio handles output_audio and steps[].content[] model_output shapes
    const directAudio = extractInteractionAudio({
      output_audio: { data: 'QUFB', mime_type: 'audio/wav' },
    });
    assert.deepEqual(directAudio, { data: 'QUFB', mimeType: 'audio/wav' });

    const steppedAudio = extractInteractionAudio({
      steps: [
        { type: 'user_input', content: [{ type: 'text', text: 'hi' }] },
        { type: 'model_output', content: [{ type: 'audio', data: 'QkJC', mime_type: 'audio/L16;rate=24000' }] },
      ],
    });
    assert.deepEqual(steppedAudio, { data: 'QkJC', mimeType: 'audio/L16;rate=24000' });
  });

  it('GET /api/sites/:id resolves sites in O(1) by exact ID and slug, and returns 404 JSON when not found', async () => {
    const edLevin = searchCatalogSites('Ed Levin 600', { limit: 1 }).results[0];
    assert.ok(edLevin?.id);

    const exactRes = await fetch(`${baseUrl}/api/sites/${encodeURIComponent(edLevin.id)}`);
    assert.equal(exactRes.status, 200);
    const exactBody = await exactRes.json();
    assert.equal(exactBody.site.id, edLevin.id);
    assert.ok(exactBody.site.name.includes('600'));
    assert.ok(exactBody.siteGuide !== undefined);

    // Curated site lookup by normalized slug
    const slugRes = await fetch(`${baseUrl}/api/sites/fort-funston`);
    assert.equal(slugRes.status, 200);
    const slugBody = await slugRes.json();
    assert.equal(slugBody.site.name, 'Fort Funston');
    assert.equal(slugBody.site.id, 'fort-funston');
    assert.ok(Array.isArray(slugBody.siblingSites));

    // Mussel Rock · Dumps returns siblingSites[] with fellow Mussel Rock launches (e.g. Jungle / Lemmings) and excludes self
    const dumpsRes = await fetch(`${baseUrl}/api/sites/pgs_37.6727_-122.4937`);
    assert.equal(dumpsRes.status, 200);
    const dumpsBody = await dumpsRes.json();
    assert.equal(dumpsBody.site.id, 'pgs_37.6727_-122.4937');
    assert.ok(Array.isArray(dumpsBody.siblingSites) && dumpsBody.siblingSites.length >= 2, 'Expected Mussel Rock siblingSites[]');
    assert.ok(dumpsBody.siblingSites.every((s) => s.id !== 'pgs_37.6727_-122.4937'), 'siblingSites must exclude self');
    assert.ok(
      dumpsBody.siblingSites.some((s) => /jungle|lemmings|tomcat|perch/i.test(`${s.name} ${s.launchName || ''}`)),
      'Expected Mussel Rock sibling launch in siblingSites[]'
    );

    // Missing site returns clean 404 JSON
    const missingRes = await fetch(`${baseUrl}/api/sites/does-not-exist-999999`);
    assert.equal(missingRes.status, 404);
    const missingBody = await missingRes.json();
    assert.equal(missingBody.error, 'Site not found');
  });

  it('GET /api/sites/:id/feeds hydrates Mussel Rock & Ed Levin hubs, always enables pilotFeed for uncovered sites, and returns 404 for unknown IDs', async () => {
    clearSiteFeedsCacheForTests();
    clearPilotFeedForTests();
    const musselTomcat = searchCatalogSites('Mussel Rock Tomcat', { limit: 1 }).results[0];
    const edLevin600 = searchCatalogSites('Ed Levin 600', { limit: 1 }).results[0];
    const uncoveredSite = searchCatalogSites('Interlaken', { limit: 1 }).results[0]
      || searchCatalogSites('Marshall', { limit: 1 }).results[0];
    assert.ok(musselTomcat?.id);
    assert.ok(edLevin600?.id);
    assert.ok(uncoveredSite?.id);

    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = async (url, init) => {
        const u = String(url);
        if (u.includes('ndbc.noaa.gov/data/realtime2/46026.txt')) {
          return new Response(
            [
              '#YY  MM DD hh mm WDIR WSPD GST  WVHT   DPD   APD MWD   PRES  ATMP  WTMP  DEWP  VIS PTDY  TIDE',
              '#yr  mo dy hr mn degT m/s  m/s     m   sec   sec degT   hPa  degC  degC  degC  nmi  hPa    ft',
              '2026 12 28 07 50 MM   MM   MM   1.8    12   7.1 290 1018.0  12.1  11.8  10.2   MM   MM    MM',
              '2026 12 28 07 40 160  9.0 11.2  1.9    12   7.2 295 1018.2  12.0  11.8  10.1   MM   MM    MM',
            ].join('\n'),
            { status: 200, headers: { 'Content-Type': 'text/plain' } }
          );
        }
        if (u.includes('mixdivr.org/wx/weewx/belchertown/json/homepage.json')) {
          return new Response(
            JSON.stringify({
              generated_timestamp: Math.floor(Date.now() / 1000) - 180,
              chart1: {
                series: {
                  windSpeed: { name: 'Wind Speed', data: [[Date.now() - 300000, 8.2], [Date.now() - 180000, 9.4], [Date.now() - 60000, null]] },
                  windGust: { name: 'Wind Gust', data: [[Date.now() - 180000, 13.1]] },
                  windDir: { name: 'Wind Direction', data: [[Date.now() - 180000, 295]] },
                },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return originalFetch(url, init);
      };

      const mrRes = await fetch(`${baseUrl}/api/sites/${encodeURIComponent(musselTomcat.id)}/feeds`);
      assert.equal(mrRes.status, 200);
      const mrBody = await mrRes.json();
      assert.equal(mrBody.available, true);
      assert.equal(mrBody.hasCamsOrSensors, true);
      assert.equal(mrBody.id, 'mussel-rock');
      assert.equal(mrBody.hubCredit, 'musselrock.app');
      assert.equal(mrBody.cams.length, 4);
      assert.equal(mrBody.sensors.length, 6);
      assert.equal(mrBody.pilotFeed?.enabled, true);
      assert.equal(mrBody.pilotFeed?.provider, 'telegram');
      assert.equal(mrBody.pilotFeed?.status, 'live');

      const buoy = mrBody.sensors.find((s) => s.id === 'ndbc-46026');
      assert.equal(buoy?.live?.windSpeedMph, 20); // round(9.0 * 2.23694)
      assert.equal(buoy?.live?.windGustMph, 25);  // round(11.2 * 2.23694)
      assert.equal(buoy?.live?.windDirCardinal, 'S');
      assert.ok(buoy?.live?.summary?.includes('20 G 25 mph'));

      const sharp = mrBody.sensors.find((s) => s.id === 'sharp-park');
      assert.equal(sharp?.live?.windSpeedMph, 9);
      assert.equal(sharp?.live?.windGustMph, 13);
      assert.equal(sharp?.live?.windDirCardinal, 'NW');

      // Ed Levin 600 resolves to the new v12.2 Ed Levin & Mission Peak Hub
      const edRes = await fetch(`${baseUrl}/api/sites/${encodeURIComponent(edLevin600.id)}/feeds`);
      assert.equal(edRes.status, 200);
      const edBody = await edRes.json();
      assert.equal(edBody.available, true);
      assert.equal(edBody.hasCamsOrSensors, true);
      assert.equal(edBody.id, 'ed-levin');

      // Uncovered launch still gets available:true + pilotFeed (with hasCamsOrSensors:false)
      const uncovRes = await fetch(`${baseUrl}/api/sites/${encodeURIComponent(uncoveredSite.id)}/feeds`);
      assert.equal(uncovRes.status, 200);
      const uncovBody = await uncovRes.json();
      assert.equal(uncovBody.available, true);
      assert.equal(uncovBody.hasCamsOrSensors, false);
      assert.equal(uncovBody.pilotFeed?.enabled, true);

      // Unknown site ID returns 404
      const missingRes = await fetch(`${baseUrl}/api/sites/does-not-exist-999999/feeds`);
      assert.equal(missingRes.status, 404);
    } finally {
      globalThis.fetch = originalFetch;
      clearSiteFeedsCacheForTests();
      clearPilotFeedForTests();
    }
  });

  it('POST/GET /api/pilot-feed/:siteId and GET /api/pilot-feed?siteIds=... validate, sanitize, and aggregate community check-ins', async () => {
    clearPilotFeedForTests();
    try {
      // Schema unit assertions
      assert.equal(PilotReportCreateSchema.safeParse({
        siteId: 'fort-funston',
        status: 'FLYABLE',
        windMph: 14,
        windDir: 'W',
        wingsInAir: 5,
        note: 'Smooth laminar ridge lift on main ramp',
      }).success, true);
      assert.equal(PilotReportCreateSchema.safeParse({
        siteId: 'fort-funston',
        status: 'INVALID_STATUS',
        note: 'Bad status',
      }).success, false);
      assert.equal(PilotReportCreateSchema.safeParse({
        siteId: 'fort-funston',
        status: 'INFO',
        note: 'x',
      }).success, false);

      // Reject malformed check-in with 400
      const badPost = await fetch(`${baseUrl}/api/pilot-feed/fort-funston`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'FLYABLE', note: 'a' }),
      });
      assert.equal(badPost.status, 400);

      // Reject GET /api/pilot-feed without siteIds or lat/lng
      const badRegional = await fetch(`${baseUrl}/api/pilot-feed`);
      assert.equal(badRegional.status, 400);

      // Post valid check-in (with HTML tags to verify plain-text sanitization)
      const postRes = await fetch(`${baseUrl}/api/pilot-feed/fort-funston`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'FLYABLE',
          pilotName: '<b>Alex P3</b>',
          windMph: 14,
          windDir: 'w',
          wingsInAir: 5,
          note: '<script>alert(1)</script>Smooth west cycles on main ramp!',
        }),
      });
      assert.equal(postRes.status, 201);
      const postBody = await postRes.json();
      assert.equal(postBody.ok, true);
      assert.equal(postBody.report.status, 'FLYABLE');
      assert.equal(postBody.report.pilotName, 'Alex P3');
      assert.equal(postBody.report.windDir, 'W');
      assert.equal(postBody.report.wingsInAir, 5);
      assert.ok(!postBody.report.note.includes('<script>'));
      assert.equal(postBody.pilotFeed.consensusStatus, 'FLYABLE');
      assert.equal(postBody.pilotFeed.totalReports24h, 1);
      assert.ok(postBody.pilotFeed.groundPulse?.includes('Flyable · 14 mph W · 5 wings up'));

      // GET /api/pilot-feed/:siteId reflects the live check-in
      const siteGet = await fetch(`${baseUrl}/api/pilot-feed/fort-funston`);
      assert.equal(siteGet.status, 200);
      const siteBody = await siteGet.json();
      assert.equal(siteBody.totalReports24h, 1);
      assert.equal(siteBody.latestReport?.pilotName, 'Alex P3');

      // GET /api/pilot-feed?siteIds=... batches regional reports for Dashboard
      const regRes = await fetch(`${baseUrl}/api/pilot-feed?siteIds=fort-funston,nonexistent-id`);
      assert.equal(regRes.status, 200);
      const regBody = await regRes.json();
      assert.equal(regBody.totalReports24h, 1);
      assert.equal(regBody.latestReport?.siteId, 'fort-funston');
      assert.equal(regBody.bySiteId['fort-funston']?.consensusStatus, 'FLYABLE');
      assert.equal(regBody.bySiteId['nonexistent-id']?.totalReports24h, 0);

      // Clustered sub-launch check-in (Mussel Rock · Jungle) is surfaced by BOTH lat/lng radius AND sibling-hub siteIds
      const jungle = searchCatalogSites('Mussel Rock Jungle', { limit: 1 }).results[0];
      const dumps = searchCatalogSites('Mussel Rock Dumps', { limit: 1 }).results[0];
      assert.ok(jungle?.id && dumps?.id);
      const junglePost = await fetch(`${baseUrl}/api/pilot-feed/${encodeURIComponent(jungle.id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'FLYABLE',
          pilotName: 'Bluff Pilot',
          windMph: 13,
          windDir: 'WNW',
          wingsInAir: 4,
          note: 'Laminar ridge lift at Jungle!',
        }),
      });
      assert.equal(junglePost.status, 201);

      const radiusRes = await fetch(`${baseUrl}/api/pilot-feed?lat=37.7749&lng=-122.4194&distance=50`);
      assert.equal(radiusRes.status, 200);
      const radiusBody = await radiusRes.json();
      assert.ok(radiusBody.reports.some((r) => r.siteId === jungle.id), 'Expected Jungle check-in in lat/lng regional feed');

      const siblingRes = await fetch(`${baseUrl}/api/pilot-feed?siteIds=${encodeURIComponent(dumps.id)}`);
      assert.equal(siblingRes.status, 200);
      const siblingBody = await siblingRes.json();
      assert.ok(siblingBody.reports.some((r) => r.siteId === jungle.id), 'Expected Jungle check-in via sibling mussel-rock hub');
    } finally {
      clearPilotFeedForTests();
    }
  });

  it('GET /api/observations validates coordinates and gracefully handles upstream METAR outages', async () => {
    const badRes = await fetch(`${baseUrl}/api/observations?lat=bad&lon=-122.4`);
    assert.equal(badRes.status, 400);

    const missingRes = await fetch(`${baseUrl}/api/observations?lat=37.66`);
    assert.equal(missingRes.status, 400);

    clearObservationsCacheForTests();
    const originalFetch = globalThis.fetch;
    try {
      // Intercept only external NOAA calls while letting local ephemeral server fetches pass through
      globalThis.fetch = async (url, init) => {
        if (String(url).startsWith('https://aviationweather.gov/')) {
          return new Response(
            JSON.stringify([
              {
                icaoId: 'KSFO',
                name: 'San Francisco Intl',
                lat: 37.619,
                lon: -122.375,
                elev: 4,
                wspd: 10,
                wgst: 14,
                wdir: 280,
                temp: 16,
                dewp: 10,
                visib: '10+',
                altim: 1016.2,
                fltCat: 'VFR',
                obsTime: Math.floor(Date.now() / 1000) - 600,
                rawOb: 'KSFO 280556Z 28010G14KT 10SM FEW020 16/10 A3001',
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return originalFetch(url, init);
      };

      const okRes = await fetch(`${baseUrl}/api/observations?lat=37.6669&lon=-122.4939&elev=200&modelWind=11`);
      assert.equal(okRes.status, 200);
      const okBody = await okRes.json();
      assert.equal(ObservationReportSchema.safeParse(okBody).success, true);
      assert.equal(okBody.available, true);
      assert.equal(okBody.stationId, 'KSFO');
      assert.equal(okBody.windSpeedMph, 12); // round(10 * 1.15078) = 12
      assert.equal(okBody.windGustMph, 16);  // round(14 * 1.15078) = 16
      assert.equal(okBody.windDirCardinal, 'W');
      assert.equal(okBody.agreement, 'matches');
      assert.equal(okBody.modelDeltaMph, 1);
      assert.ok(okBody.summary.includes('KSFO'));

      // Verify graceful degradation on upstream network failure (never 500 or unhandled rejection)
      clearObservationsCacheForTests();
      globalThis.fetch = async (url, init) => {
        if (String(url).startsWith('https://aviationweather.gov/')) {
          throw new Error('ECONNRESET simulated timeout');
        }
        return originalFetch(url, init);
      };

      const failRes = await fetch(`${baseUrl}/api/observations?lat=37.70&lon=-122.50`);
      assert.equal(failRes.status, 200);
      const failBody = await failRes.json();
      assert.equal(failBody.available, false);
      assert.ok(typeof failBody.reason === 'string' && failBody.reason.length > 0);
    } finally {
      globalThis.fetch = originalFetch;
      clearObservationsCacheForTests();
    }
  });

  it('GET /api/forecast?model=ecmwf uses ecmwf_ifs025 (never ecmwf_ifs04) and returns meteogram, verticalProfile, and consensus', async () => {
    cache.flushAll();
    clearVerticalAndConsensusCachesForTests();

    const requestedOpenMeteoModels = [];
    const originalAxiosGet = axios.get;

    try {
      axios.get = async (url, config = {}) => {
        if (String(url).includes('api.open-meteo.com')) {
          const m = config?.params?.models;
          requestedOpenMeteoModels.push(m);
          const hourlyStr = String(config?.params?.hourly || '');

          // Vertical profile pressure-level request
          if (hourlyStr.includes('hPa')) {
            return {
              data: {
                hourly: {
                  time: ['2026-12-28T12:00', '2026-12-28T13:00'],
                  temperature_2m: [18, 19],
                  dew_point_2m: [9, 9],
                  cloud_cover: [20, 25],
                  precipitation: [0, 0],
                  wind_speed_1000hPa: [11, 12],
                  wind_direction_1000hPa: [280, 285],
                  temperature_1000hPa: [17, 18],
                  relative_humidity_1000hPa: [55, 52],
                  geopotential_height_1000hPa: [120, 120],
                  wind_speed_925hPa: [14, 15],
                  wind_direction_925hPa: [285, 290],
                  temperature_925hPa: [12, 13],
                  relative_humidity_925hPa: [50, 48],
                  geopotential_height_925hPa: [780, 780],
                  wind_speed_850hPa: [18, 19],
                  wind_direction_850hPa: [290, 295],
                  temperature_850hPa: [7, 8],
                  relative_humidity_850hPa: [42, 40],
                  geopotential_height_850hPa: [1480, 1480],
                  wind_speed_700hPa: [24, 25],
                  wind_direction_700hPa: [300, 305],
                  temperature_700hPa: [-2, -1],
                  relative_humidity_700hPa: [30, 28],
                  geopotential_height_700hPa: [3050, 3050],
                },
              },
            };
          }

          // Standard forecast or consensus lean surface request
          return {
            data: {
              current: {
                time: '2026-12-28T12:00',
                wind_speed_10m: 12,
                wind_direction_10m: 280,
                wind_gusts_10m: 15,
                temperature_2m: 18,
                dew_point_2m: 9,
                cloud_cover: 20,
                visibility: 16000,
                precipitation: 0,
                relative_humidity_2m: 55,
                surface_pressure: 1016,
                weather_code: 1,
              },
              hourly: {
                time: ['2026-12-28T12:00', '2026-12-28T13:00'],
                wind_speed_10m: [12, 13],
                wind_speed_80m: [14, 15],
                wind_speed_120m: [15, 16],
                wind_speed_180m: [16, 17],
                wind_direction_10m: [280, 285],
                wind_direction_80m: [285, 290],
                wind_direction_120m: [285, 290],
                wind_direction_180m: [290, 295],
                wind_gusts_10m: [15, 16],
                temperature_2m: [18, 19],
                dew_point_2m: [9, 9],
                cloud_cover: [20, 25],
                visibility: [16000, 16000],
                precipitation: [0, 0],
                relative_humidity_2m: [55, 52],
                surface_pressure: [1016, 1015],
                weather_code: [1, 1],
                cape: [200, 240],
                lifted_index: [-1, -1.5],
                freezing_level_height: [3200, 3300],
                shortwave_radiation: [550, 600],
              },
            },
          };
        }
        return originalAxiosGet(url, config);
      };

      const res = await fetch(`${baseUrl}/api/forecast?lat=37.7138&lng=-122.5029&model=ecmwf&skipAi=1`);
      assert.equal(res.status, 200);
      const body = await res.json();

      assert.equal(body.modelId, 'ecmwf');
      assert.equal(body.openMeteoModel, 'ecmwf_ifs025');
      assert.equal(body.modelMeta.openMeteoModel, 'ecmwf_ifs025');
      assert.ok(requestedOpenMeteoModels.includes('ecmwf_ifs025'), 'Expected Open-Meteo call with ecmwf_ifs025');
      assert.equal(requestedOpenMeteoModels.includes('ecmwf_ifs04'), false, 'Broken ecmwf_ifs04 must NEVER be requested');

      // Verify meteogram hourly fields
      assert.ok(Array.isArray(body.hourly) && body.hourly.length === 2);
      const h0 = body.hourly[0];
      assert.equal(h0.time, '2026-12-28T12:00');
      assert.equal(h0.wind, 12);
      assert.equal(h0.gust, 15);
      assert.equal(h0.dir, 280);
      assert.equal(h0.tempF, 64.4);
      assert.equal(h0.dewpointF, 48.2);
      assert.equal(h0.cloudCover, 20);
      assert.equal(h0.precipMm, 0);
      assert.equal(h0.flyability, 'GO');
      assert.equal(h0.lclFt, 3600);
      assert.equal(h0.blhFt, null);

      // Verify vertical profile contract (sparse 4-level ECMWF)
      assert.equal(VerticalProfileSchema.safeParse(body.verticalProfile).success, true);
      assert.equal(body.verticalProfile.available, true);
      assert.deepEqual(body.verticalProfile.pressureLevels, [1000, 925, 850, 700]);
      assert.equal(body.verticalProfile.hours[0].levels.length, 4);

      // Verify multi-model consensus contract
      assert.equal(ModelConsensusSchema.safeParse(body.consensus).success, true);
      assert.equal(body.consensus.available, true);
      assert.equal(body.consensus.totalModels, 4);
      assert.equal(body.consensus.agreeCount, 4);
      assert.equal(body.consensus.agreementLabel, '4/4 Models Agree');
    } finally {
      axios.get = originalAxiosGet;
      cache.flushAll();
      clearVerticalAndConsensusCachesForTests();
    }
  });

  it('GET /api/brief?skipAi=1 skips LLM completely and returns deterministic regional brief + topPick fast', async () => {
    cache.flushAll();
    const originalAxiosGet = axios.get;
    try {
      axios.get = async (url, config = {}) => {
        if (String(url).includes('api.open-meteo.com')) {
          const latCount = String(config?.params?.latitude || '').split(',').filter(Boolean).length || 1;
          const makePayload = () => ({
            current: {
              time: '2026-12-28T12:00',
              wind_speed_10m: 13,
              wind_direction_10m: 275,
              wind_gusts_10m: 16,
              cloud_cover: 20,
              visibility: 16000,
              precipitation: 0,
            },
            hourly: {
              time: ['2026-12-28T12:00', '2026-12-28T13:00', '2026-12-28T14:00'],
              wind_speed_10m: [13, 14, 13],
              wind_direction_10m: [275, 280, 275],
              wind_gusts_10m: [16, 17, 16],
              cloud_cover: [20, 20, 25],
              visibility: [16000, 16000, 16000],
              precipitation: [0, 0, 0],
            },
          });
          return { data: latCount > 1 ? Array.from({ length: latCount }, makePayload) : makePayload() };
        }
        return originalAxiosGet(url, config);
      };

      const t0 = performance.now();
      const res = await fetch(`${baseUrl}/api/brief?lat=37.7749&lng=-122.4194&distance=35&skipAi=1`, {
        headers: {
          'x-ai-provider': 'gemini',
          'x-ai-api-key': 'AIzaSy_SHOULD_NOT_BE_CALLED',
          'x-ai-model': 'gemini-3.7-flash',
        },
      });
      const elapsedMs = performance.now() - t0;

      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.aiGenerated, false);
      assert.equal(body.usedModel, 'rule-based');
      assert.ok(body.siteOfDay && typeof body.siteOfDay === 'string');
      assert.ok(body.topPick && body.topPick.siteName === body.siteOfDay);
      assert.ok(Array.isArray(body.rankings) && body.rankings.length >= 1);
      assert.ok(Array.isArray(body.sitesSummary) && body.sitesSummary.length >= 1);
      assert.ok(elapsedMs < 200, `Expected instant skipAi=1 brief (<200ms), took ${elapsedMs.toFixed(1)}ms`);
    } finally {
      axios.get = originalAxiosGet;
      cache.flushAll();
    }
  });
});

describe('KMZ wind arc parser & local verified siteCatalog', () => {
  it('parses 16-point compass wind arcs and multi-sector arcs into 8-point cardinal maps', () => {
    const wSw = parseWindArcToDirections('W-SW');
    assert.equal(wSw.windDirectionsKnown, true);
    assert.equal(wSw.windDirections.W, 2);
    assert.equal(wSw.windDirections.SW, 2);
    assert.equal(wSw.windDirections.E, 0);

    const wswS = parseWindArcToDirections('WSW-S');
    assert.equal(wswS.windDirectionsKnown, true);
    assert.equal(wswS.windDirections.S, 2);
    assert.equal(wswS.windDirections.SW, 2);
    assert.ok(wswS.windDirections.W >= 1);
    assert.equal(wswS.windDirections.N, 0);

    const nwNe = parseWindArcToDirections('NW-NE');
    assert.equal(nwNe.windDirectionsKnown, true);
    assert.equal(nwNe.windDirections.NW, 2);
    assert.equal(nwNe.windDirections.N, 2);
    assert.equal(nwNe.windDirections.NE, 2);
    assert.equal(nwNe.windDirections.S, 0);

    const multi = parseWindArcToDirections('NW-W, E-SE');
    assert.equal(multi.windDirectionsKnown, true);
    assert.equal(multi.windDirections.NW, 2);
    assert.equal(multi.windDirections.W, 2);
    assert.equal(multi.windDirections.E, 2);
    assert.equal(multi.windDirections.SE, 2);
    assert.equal(multi.windDirections.N, 0);

    const allDirs = parseWindArcToDirections('ALL');
    assert.equal(allDirs.windDirectionsKnown, true);
    assert.equal(allDirs.windDirections.N, 2);
    assert.equal(allDirs.windDirections.S, 2);

    // Variable/unknown arc stays conservatively unverified
    const variable = parseWindArcToDirections('var');
    assert.equal(variable.windDirectionsKnown, false);
  });

  it('indexes 2,000+ local launches and ranks multi-launch queries cleanly (< 25ms)', () => {
    const stats = getCatalogStats();
    assert.ok(stats.count >= 2000, `Expected >= 2000 launches, got ${stats.count}`);
    assert.ok(stats.windVerifiedCount / stats.count > 0.98, 'Expected >98% wind-verified launches');

    assert.deepEqual(tokenizeQuery('Ed Levin 600ft'), ['ed', 'levin', '600']);

    const { results: edLevin } = searchCatalogSites('Ed Levin', { limit: 8 });
    assert.ok(edLevin.some((s) => s.name.includes('1750') && s.verticalDropFt > 1000));
    assert.ok(edLevin.some((s) => s.name.includes('600')));
    assert.ok(edLevin.some((s) => s.name.includes('300')));

    const { results: edLevin300 } = searchCatalogSites('Ed Levin 300', { limit: 5 });
    assert.ok(edLevin300[0].name.includes('300'));

    const { results: musselRock } = searchCatalogSites('Mussel Rock Tomcat', { limit: 5 });
    assert.ok(musselRock[0].name.includes('Tomcat'));

    const t0 = performance.now();
    const sfBay = findCatalogSitesNearby({ lat: 37.6669, lng: -122.4939, distanceKm: 50, limit: 15 });
    const elapsedMs = performance.now() - t0;
    assert.ok(sfBay.length >= 8, 'Expected >= 8 SF Bay launches from local catalog');
    assert.ok(sfBay.every((s) => s.siteTypes?.paragliding !== false), 'HG-only sites should be filtered by default');
    assert.ok(sfBay.some((s) => s.name === 'Fort Funston'), 'Curated Fort Funston PG override must remain available');
    assert.ok(elapsedMs < 50, `Expected fast local spatial lookup (<50ms), took ${elapsedMs.toFixed(2)}ms`);

    // Regression: 40mi (65km) around Oakland/Alameda MUST include Ed Levin & Mission Peak (not truncated by Mussel Rock sub-launches!)
    const bay40mi = findCatalogSitesNearby({ lat: 37.765, lng: -122.24, distanceKm: 65, limit: 60 });
    assert.ok(bay40mi.some((s) => /ed levin/i.test(s.name)), 'Expected Ed Levin inside 40mi Bay Area radius');
    assert.ok(bay40mi.some((s) => /mission/i.test(s.name)), 'Expected Mission Peak inside 40mi Bay Area radius');

    // Two-pass siteGroup diversity: even under a tight limit=20 inside 65km, distinct hills shouldn't be crowded out by 6 Mussel Rock sub-launches
    const bayDiverse = findCatalogSitesNearby({ lat: 37.765, lng: -122.24, distanceKm: 65, limit: 20 });
    const musselCount = bayDiverse.filter((s) => s.siteGroup === 'Mussel Rock').length;
    assert.equal(musselCount, 1, `Expected 1 primary Mussel Rock launch under tight limit=20, got ${musselCount}`);
    assert.ok(bayDiverse.some((s) => /mission/i.test(s.name)), 'Site-group diversity should surface Mission Peak even at limit=20');
  });

  it('extracts deterministic KMZ site metadata (favorableDirections, radio, access, record, clubUrl) and loads siteGuides lazily', () => {
    const wswS = parseWindArcToDirections('WSW-S');
    assert.deepEqual(wswS.favorableDirections, ['S', 'SW']);
    assert.deepEqual(wswS.marginalDirections, ['W']);

    const meta = extractRichDescriptionMetadata(
      'H 343<br>rating 4/6<br>HD 185 m frequently used, road access, toplanding possible. Emergency frequency: 147.495 MHz. club: https://wingsofrogallo.org/ed-levin/<br><table><tr><td>Site record : <a>18.5&nbsp;km</a></td></tr></table><a href="http://www.paraglidingearth.com/index.php?site=6946">PGE</a><hr><p>last update 1/2023</p>'
    );
    assert.equal(meta.usage, 'frequent');
    assert.equal(meta.accessType, 'road');
    assert.equal(meta.topLanding, true);
    assert.deepEqual(meta.radioFreqs, ['147.495 MHz']);
    assert.equal(meta.siteRecordKm, 18.5);
    assert.equal(meta.pgeSiteId, 6946);
    assert.equal(meta.clubUrl, 'https://wingsofrogallo.org/ed-levin/');
    assert.equal(meta.lastUpdated, '1/2023');

    const edLevin600 = searchCatalogSites('Ed Levin 600', { limit: 1 }).results[0];
    assert.ok(edLevin600?.id);
    assert.ok(Array.isArray(edLevin600.favorableDirections) && edLevin600.favorableDirections.includes('SW'));
    const byCoords = findCatalogSiteByIdOrCoords(null, edLevin600.lat, edLevin600.lng);
    assert.equal(byCoords?.id, edLevin600.id);
    const guide = getSiteGuide(edLevin600.id);
    assert.ok(guide?.rawNotes?.length > 50);

    const promptBlock = formatSiteGuideForPrompt(edLevin600, {
      ...guide,
      minRating: 'P3',
      hazards: ['North bowl venturi rotor in W-SW'],
      airspace: ['Class E ceiling 3000ft'],
    });
    assert.ok(promptBlock.includes('Min rating: P3'));
    assert.ok(promptBlock.includes('North bowl venturi rotor'));
    assert.ok(promptBlock.includes('Class E ceiling 3000ft'));
  });

  it('validates Phase 2 SiteGuideEnrichmentSchema strictly with Zod', () => {
    const ok = parseSiteGuideEnrichmentJson(JSON.stringify({
      minRating: 'p3',
      idealWindMph: { min: 8, max: 16 },
      launchSurface: 'dirt slope',
      bestSeasons: ['Spring', 'Autumn', 'invalidSeason'],
      xcPotential: 'regional',
      hazards: ['Blow-back hazard behind spine'],
      airspace: ['Class E surface'],
      windNuances: 'Thermal cycles shift flow SW in afternoon.',
      launchSummary: 'Walk-up dirt launch.',
      lzSummary: 'Large open valley field.',
    }));
    assert.equal(ok.success, true);
    assert.equal(ok.data.minRating, 'P3');
    assert.deepEqual(ok.data.bestSeasons, ['spring', 'fall']);
    assert.equal(ok.data.idealWindMph.max, 16);

    const badJson = parseSiteGuideEnrichmentJson('{broken');
    assert.equal(badJson.success, false);
  });
});

describe('Plan C Instant Deterministic Pilot Brief & Plan B Server Free Tier', () => {
  it('builds an instant zero-LLM deterministic brief with next workable window, hazards & rating mismatch', () => {
    const brief = buildDeterministicDayBrief({
      site: {
        name: 'Mori Point',
        windDirections: { N: 2, NW: 2, NE: 1, E: 0, SE: 0, S: 0, SW: 0, W: 0 },
        windDirectionsKnown: true,
        radioFreqs: ['147.495 MHz'],
        siteTypes: { ridgeSoaring: true },
      },
      day: {
        date: '2026-12-27',
        dayRating: 'NO_GO',
        avgWindMph: 9,
        maxGustMph: 20,
        dominantWindDirs: 'ESE',
        flyableDaylightHours: 0,
        totalDaylightHours: 13,
        maxPrecipMm: 0,
        soaring: { shearRisk: 'MODERATE', maxShearMph: 7, maxDirShiftDeg: 83, minCloudbaseAglFt: 378 },
      },
      days: [
        { date: '2026-12-27', dayRating: 'NO_GO' },
        {
          date: '2026-12-29',
          dayRating: 'GO',
          avgWindMph: 11,
          dominantWindDirs: 'NW',
          bestWindowStart: '2026-12-29T11:00',
          bestWindowEnd: '2026-12-29T15:00',
          bestWindowHours: 4,
        },
      ],
      siteGuide: {
        minRating: 'P3',
        hazards: ['Strong afternoon venturi near north cliff'],
      },
      pilotProfile: { certification: 'P2' },
    });

    assert.equal(brief.rating, 'NO_GO');
    assert.equal(brief._deterministic, true);
    assert.ok(brief.reasoning.includes('9 G 20 mph'), `Expected spaced "9 G 20 mph" format, got: ${brief.reasoning}`);
    assert.ok(brief.reasoning.includes('378 ft AGL fog risk'));
    assert.ok(brief.reasoning.includes('Next workable window'));
    assert.ok(brief.reasoning.includes('11am–3pm'));
    assert.ok(brief.safetyNotes.some((n) => n.includes('minimum P3')));
    assert.ok(brief.safetyNotes.some((n) => n.includes('11 mph gust spread')));

    const goBrief = buildDeterministicDayBrief({
      site: {
        name: 'Fort Funston',
        windDirections: { W: 2, SW: 2, NW: 1, E: 0 },
        windDirectionsKnown: true,
        siteTypes: { ridgeSoaring: true },
      },
      day: {
        date: '2026-12-28',
        dayRating: 'GO',
        avgWindMph: 12,
        maxGustMph: 16,
        dominantWindDirs: 'W',
        flyableDaylightHours: 6,
        totalDaylightHours: 13,
        bestWindowStart: '2026-12-28T11:00',
        bestWindowEnd: '2026-12-28T16:00',
        bestWindowHours: 5,
      },
    });
    assert.ok(goBrief.headline.includes('12 G 16 mph'), `Expected spaced "12 G 16 mph" in GO headline, got: ${goBrief.headline}`);
  });

  it('enforces server-sponsored free tier daily quota and locks model to gemini-3.5-flash-lite', () => {
    const prevKey = process.env.GEMINI_API_KEY;
    const prevFlag = process.env.SKYPILOT_ENABLE_TEST_FREE_TIER;
    try {
      clearFreeTierQuotaForTests();
      process.env.GEMINI_API_KEY = 'AIzaSy_SERVER_SPONSORED_TEST_KEY';
      process.env.SKYPILOT_ENABLE_TEST_FREE_TIER = '1';

      const mockReq = { headers: { 'x-forwarded-for': '203.0.113.42' } };

      // BYOK always bypasses free tier
      const byok = resolveRequestAiCredentials(mockReq, { apiKey: 'sk-user-key', provider: 'openai', preferredModel: 'gpt-6.2-sol' });
      assert.equal(byok.sponsored, false);
      assert.equal(byok.provider, 'openai');

      // Zero-key request gets server-sponsored gemini-3.5-flash-lite
      const freeAuth = resolveRequestAiCredentials(mockReq, { apiKey: null, provider: 'anthropic', preferredModel: 'claude-opus-5-6' });
      assert.equal(freeAuth.sponsored, true);
      assert.equal(freeAuth.provider, 'gemini');
      assert.equal(freeAuth.preferredModel, 'gemini-3.5-flash-lite');

      // Exhaust daily quota
      for (let i = 0; i < freeAuth.limit; i++) {
        consumeFreeTierQuota(mockReq);
      }
      const blocked = resolveRequestAiCredentials(mockReq, { apiKey: null, provider: 'gemini', preferredModel: null });
      assert.equal(blocked.quotaExceeded, true);
      assert.equal(blocked.apiKey, null);

      // Gemini Live credentials: BYOK gets unlimited duration + Duplex; free demo caps at 120s & locks to gemini-live-1
      const liveByok = resolveLiveCredentials(mockReq, { geminiKey: 'AIzaSy_USER_KEY', requestedModel: 'gemini-live-duplex-1' });
      assert.equal(liveByok.sponsored, false);
      assert.equal(liveByok.model, 'gemini-live-duplex-1');
      assert.equal(liveByok.maxDurationSec, null);

      const liveDemo = resolveLiveCredentials(mockReq, { geminiKey: null, requestedModel: 'gemini-live-duplex-1' });
      assert.equal(liveDemo.sponsored, true);
      assert.equal(liveDemo.model, 'gemini-live-1');
      assert.ok(liveDemo.maxDurationSec > 0);

      for (let i = 0; i < liveDemo.limit; i++) {
        consumeLiveDemoQuota(mockReq);
      }
      const liveBlocked = resolveLiveCredentials(mockReq, { geminiKey: null, requestedModel: 'gemini-live-1' });
      assert.equal(liveBlocked.quotaExceeded, true);
      assert.equal(liveBlocked.needsGeminiKey, true);
    } finally {
      clearFreeTierQuotaForTests();
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
      if (prevFlag === undefined) delete process.env.SKYPILOT_ENABLE_TEST_FREE_TIER;
      else process.env.SKYPILOT_ENABLE_TEST_FREE_TIER = prevFlag;
    }
  });
});

describe('SkyPilot v12 Shared Weather Models, METAR Observations, Vertical Profile & Consensus', () => {
  it('resolves all canonical weather models and auto-migrates retired ecmwf_ifs04 to ecmwf_ifs025', () => {
    assert.equal(WEATHER_MODEL_LIST.length, 5);
    assert.equal(CONSENSUS_MODELS.length, 4);
    assert.equal(resolveWeatherModel('auto').openMeteoModel, 'best_match');
    assert.equal(resolveWeatherModel('hrrr').openMeteoModel, 'gfs_hrrr');
    assert.equal(resolveWeatherModel('ecmwf').openMeteoModel, 'ecmwf_ifs025');
    assert.equal(resolveWeatherModel('gfs').openMeteoModel, 'gfs_global');
    assert.equal(resolveWeatherModel('icon').openMeteoModel, 'icon_seamless');

    // Legacy / raw Open-Meteo aliases including broken ecmwf_ifs04
    assert.equal(resolveWeatherModel('ecmwf_ifs04').id, 'ecmwf');
    assert.equal(resolveWeatherModel('ecmwf_ifs04').openMeteoModel, 'ecmwf_ifs025');
    assert.equal(resolveWeatherModel('gfs_hrrr').id, 'hrrr');
    assert.equal(resolveWeatherModel('best_match').id, 'auto');
    assert.equal(resolveWeatherModel('unknown_model').id, 'auto');

    assert.equal(isValidWeatherModel('ecmwf_ifs04'), true);
    assert.equal(isValidWeatherModel('bogus'), false);
    assert.deepEqual(WEATHER_MODELS.hrrr.pressureLevels, PRESSURE_LEVELS_FULL);
    assert.deepEqual(WEATHER_MODELS.ecmwf.pressureLevels, PRESSURE_LEVELS_ECMWF);
    assert.equal(WEATHER_MODELS.ecmwf.supportsBoundaryLayerHeight, false);
  });

  it('converts METAR knots to mph cleanly, parses VRB/gusts, filters by 60mi radius, and computes model delta', () => {
    assert.equal(knotsToMph(10), 11.5);
    assert.equal(knotsToMph(20), 23);
    assert.equal(knotsToMph(0), 0);
    assert.equal(knotsToMph(null), null);

    const nowMs = Date.parse('2026-12-28T20:00:00Z');
    const vrb = parseMetarStation({
      icaoId: 'KPAO',
      name: 'Palo Alto',
      lat: 37.461,
      lon: -122.115,
      elev: 2,
      wspd: 5,
      wdir: 'VRB',
      obsTime: Math.floor(nowMs / 1000) - 900,
    }, nowMs);
    assert.equal(vrb.windVariable, true);
    assert.equal(vrb.windDirCardinal, 'VRB');
    assert.equal(vrb.windSpeedMph, 6);
    assert.equal(vrb.ageMinutes, 15);
    assert.equal(vrb.stationElevFt, 7);

    // Closest station within 60 miles wins; stations > 60 miles are rejected
    const closest = selectClosestMetar([
      { icaoId: 'KFAR', lat: 39.5, lon: -122.0, elev: 100, wspd: 8, wdir: 270, obsTime: Math.floor(nowMs / 1000) - 300 },
      { icaoId: 'KSJC', lat: 37.363, lon: -121.929, elev: 19, wspd: 14, wgst: 18, wdir: 310, obsTime: Math.floor(nowMs / 1000) - 600 },
      { icaoId: 'KHWD', lat: 37.659, lon: -122.122, elev: 16, wspd: 10, wdir: 290, obsTime: Math.floor(nowMs / 1000) - 600 },
    ], 37.4567, -121.8567, { nowMs });

    assert.equal(closest.stationId, 'KSJC');
    assert.ok(closest.distanceMi < 10);

    const report = buildObservationReport(closest, { launchElevFt: 1750, modelWindMph: 10 });
    assert.equal(report.available, true);
    assert.equal(report.windSpeedMph, 16); // round(14 * 1.15078)
    assert.equal(report.windGustMph, 21);  // round(18 * 1.15078)
    assert.equal(report.elevationDeltaFt, 1750 - closest.stationElevFt);
    assert.equal(report.modelDeltaMph, 6);
    assert.equal(report.agreement, 'stronger');
    assert.ok(report.summary.includes('KSJC 16G21 mph NW'));

    const noneInRange = selectClosestMetar([
      { icaoId: 'KFAR', lat: 42.0, lon: -122.0, wspd: 8, wdir: 270 },
    ], 37.4567, -121.8567, { nowMs });
    assert.equal(noneInRange, null);
    assert.equal(buildObservationReport(noneInRange).available, false);
  });

  it('normalizes 9-level full and 4-level sparse vertical profiles cleanly with dewpoint & thermal potential', () => {
    const fullRaw = {
      hourly: {
        time: ['2026-12-28T13:00'],
        temperature_2m: [22],
        dew_point_2m: [10],
        cloud_cover: [15],
        precipitation: [0],
        boundary_layer_height: [1500],
      },
    };
    const temps = [21, 19, 17, 15, 13, 9, 5, 1, -3];
    const alts = [110, 330, 560, 800, 1040, 1520, 2020, 2550, 3100];
    PRESSURE_LEVELS_FULL.forEach((p, i) => {
      fullRaw.hourly[`wind_speed_${p}hPa`] = [10 + i * 2];
      fullRaw.hourly[`wind_direction_${p}hPa`] = [270 + i * 5];
      fullRaw.hourly[`temperature_${p}hPa`] = [temps[i]];
      fullRaw.hourly[`relative_humidity_${p}hPa`] = [55 - i * 3];
      fullRaw.hourly[`geopotential_height_${p}hPa`] = [alts[i]];
    });

    const fullProfile = normalizeVerticalProfilePayload(fullRaw, WEATHER_MODELS.hrrr, 600);
    assert.equal(VerticalProfileSchema.safeParse(fullProfile).success, true);
    assert.equal(fullProfile.available, true);
    assert.equal(fullProfile.levelCount, 9);
    assert.equal(fullProfile.hours[0].boundaryLayerHeightFt, 4921);
    assert.equal(fullProfile.hours[0].lclAglFt, 4800);
    assert.equal(fullProfile.hours[0].lclAslFt, 5400);
    assert.equal(fullProfile.hours[0].levels.length, 9);
    assert.ok(fullProfile.hours[0].levels[0].dewpointC !== null);
    assert.ok(fullProfile.hours[0].levels[0].thermalPotential >= 50);

    // Sparse ECMWF (only 4 levels populated, no boundary_layer_height)
    const sparseRaw = {
      hourly: {
        time: ['2026-12-28T13:00'],
        temperature_2m: [18],
        dew_point_2m: [11],
        cloud_cover: [30],
        precipitation: [0],
        wind_speed_1000hPa: [12],
        wind_direction_1000hPa: [280],
        temperature_1000hPa: [17],
        relative_humidity_1000hPa: [60],
        geopotential_height_1000hPa: [110],
        wind_speed_925hPa: [15],
        wind_direction_925hPa: [285],
        temperature_925hPa: [12],
        relative_humidity_925hPa: [55],
        geopotential_height_925hPa: [780],
        wind_speed_850hPa: [null],
        temperature_850hPa: [null],
        wind_speed_700hPa: [22],
        wind_direction_700hPa: [300],
        temperature_700hPa: [-1],
        relative_humidity_700hPa: [35],
        geopotential_height_700hPa: [3020],
      },
    };
    const sparseProfile = normalizeVerticalProfilePayload(sparseRaw, WEATHER_MODELS.ecmwf, 200);
    assert.equal(VerticalProfileSchema.safeParse(sparseProfile).success, true);
    assert.deepEqual(sparseProfile.pressureLevels, [1000, 925, 700]);
    assert.equal(sparseProfile.levelCount, 3);
    assert.equal(sparseProfile.hours[0].boundaryLayerHeightFt, null);
  });

  it('computes multi-model consensus agreement, spread, and out-of-domain null handling cleanly', () => {
    const site = {
      windDirections: { W: 2, NW: 2, SW: 1, E: 0 },
      windDirectionsKnown: true,
      siteTypes: { ridgeSoaring: true },
    };

    // 3/3 agreement in Europe where HRRR returns null
    const euConsensus = computeModelConsensus([
      { spec: WEATHER_MODELS.hrrr, time: null, windSpeedMph: null, windGustMph: null, windDirDeg: null, cloudCover: null, precipitation: null },
      { spec: WEATHER_MODELS.ecmwf, time: '2026-12-28T13:00', windSpeedMph: 13, windGustMph: 16, windDirDeg: 275, cloudCover: 20, precipitation: 0 },
      { spec: WEATHER_MODELS.gfs, time: '2026-12-28T13:00', windSpeedMph: 14, windGustMph: 17, windDirDeg: 280, cloudCover: 25, precipitation: 0 },
      { spec: WEATHER_MODELS.icon, time: '2026-12-28T13:00', windSpeedMph: 12, windGustMph: 15, windDirDeg: 270, cloudCover: 15, precipitation: 0 },
    ], site);
    assert.equal(ModelConsensusSchema.safeParse(euConsensus).success, true);
    assert.equal(euConsensus.totalModels, 3);
    assert.equal(euConsensus.agreeCount, 3);
    assert.equal(euConsensus.agreementLabel, '3/3 Models Agree');
    assert.equal(euConsensus.confidence, 'high');
    assert.equal(euConsensus.modalRating, 'GO');

    // Divergent forecast with gust spread warning
    const splitConsensus = computeModelConsensus([
      { spec: WEATHER_MODELS.hrrr, time: '2026-12-28T13:00', windSpeedMph: 12, windGustMph: 15, windDirDeg: 275, cloudCover: 20, precipitation: 0 },
      { spec: WEATHER_MODELS.ecmwf, time: '2026-12-28T13:00', windSpeedMph: 14, windGustMph: 18, windDirDeg: 280, cloudCover: 20, precipitation: 0 },
      { spec: WEATHER_MODELS.gfs, time: '2026-12-28T13:00', windSpeedMph: 22, windGustMph: 32, windDirDeg: 95, cloudCover: 40, precipitation: 0 },
      { spec: WEATHER_MODELS.icon, time: '2026-12-28T13:00', windSpeedMph: 13, windGustMph: 17, windDirDeg: 285, cloudCover: 25, precipitation: 0 },
    ], site);
    assert.equal(splitConsensus.totalModels, 4);
    assert.equal(splitConsensus.agreeCount, 3);
    assert.equal(splitConsensus.agreementLabel, '3/4 Models Agree');
    assert.ok(splitConsensus.gustSpreadMph >= 14);
    assert.ok(splitConsensus.warning?.includes('Gust spread'));

    // Single-request combined Open-Meteo multi-model payload parser (all 4 models in US + partial null HRRR in Europe)
    const combinedUs = {
      current: { time: '2026-12-30T13:00' },
      hourly: {
        time: ['2026-12-30T12:00', '2026-12-30T13:00'],
        wind_speed_10m_gfs_hrrr: [12, 14],
        wind_gusts_10m_gfs_hrrr: [15, 18],
        wind_direction_10m_gfs_hrrr: [270, 275],
        cloud_cover_gfs_hrrr: [10, 15],
        precipitation_gfs_hrrr: [0, 0],
        wind_speed_10m_ecmwf_ifs025: [11, 13],
        wind_gusts_10m_ecmwf_ifs025: [14, 17],
        wind_direction_10m_ecmwf_ifs025: [275, 280],
        cloud_cover_ecmwf_ifs025: [20, 20],
        precipitation_ecmwf_ifs025: [0, 0],
        wind_speed_10m_gfs_global: [13, 15],
        wind_gusts_10m_gfs_global: [16, 19],
        wind_direction_10m_gfs_global: [268, 272],
        cloud_cover_gfs_global: [25, 25],
        precipitation_gfs_global: [0, 0],
        wind_speed_10m_icon_seamless: [12, 13],
        wind_gusts_10m_icon_seamless: [15, 16],
        wind_direction_10m_icon_seamless: [272, 276],
        cloud_cover_icon_seamless: [15, 18],
        precipitation_icon_seamless: [0, 0],
      },
    };
    const splitUs = splitCombinedConsensusPayload(combinedUs, CONSENSUS_MODELS);
    assert.equal(splitUs.length, 4);
    assert.ok(splitUs.every((entry) => entry.data !== null));
    assert.equal(splitUs.find((e) => e.spec.id === 'hrrr')?.data?.hourly.wind_speed_10m[1], 14);
    assert.equal(splitUs.find((e) => e.spec.id === 'ecmwf')?.data?.hourly.wind_gusts_10m[1], 17);
    assert.equal(splitUs.find((e) => e.spec.id === 'gfs')?.data?.hourly.wind_direction_10m[1], 272);
    assert.equal(splitUs.find((e) => e.spec.id === 'icon')?.data?.hourly.cloud_cover[1], 18);

    // Europe: HRRR returns all-nulls while ECMWF/GFS/ICON return real values (must NOT leak other models into HRRR)
    const combinedEu = {
      current: { time: '2026-12-30T13:00' },
      hourly: {
        ...combinedUs.hourly,
        wind_speed_10m_gfs_hrrr: [null, null],
        wind_gusts_10m_gfs_hrrr: [null, null],
        wind_direction_10m_gfs_hrrr: [null, null],
      },
    };
    const splitEu = splitCombinedConsensusPayload(combinedEu, CONSENSUS_MODELS);
    assert.equal(splitEu.find((e) => e.spec.id === 'hrrr')?.data, null);
    assert.equal(splitEu.filter((e) => e.data !== null).length, 3);

    // Slugify and getSiteById unit assertions
    assert.equal(slugifySiteId('Interlaken - Beatenberg (Amisbühl)'), 'interlaken-beatenberg-amisbuhl');
    assert.equal(getSiteById('fort-funston')?.name, 'Fort Funston');
    assert.equal(getSiteById('nonexistent-site-id'), null);
  });

  it('matches all 8 US Live Launch Hubs in shared/siteFeeds.js and parses NDBC/Belchertown/Telegram telemetry', () => {
    for (const hubId of [
      'mussel-rock',
      'fort-funston',
      'ed-levin',
      'torrey-pines',
      'point-of-the-mountain',
      'tiger-mountain',
      'santa-barbara',
      'dunlap',
    ]) {
      assert.ok(SITE_LIVE_FEEDS[hubId], `Expected hub ${hubId} in SITE_LIVE_FEEDS`);
    }

    // All 6 Mussel Rock sub-launches in the local catalog must resolve to mussel-rock
    const mrSites = searchCatalogSites('Mussel Rock', { limit: 12 }).results.filter(
      (s) => s.siteGroup === 'Mussel Rock'
    );
    assert.ok(mrSites.length >= 6, `Expected >= 6 Mussel Rock launches, got ${mrSites.length}`);
    for (const s of mrSites) {
      const cfg = getSiteLiveFeedConfig(s);
      assert.equal(cfg?.id, 'mussel-rock', `Expected mussel-rock feed for ${s.name}`);
      assert.equal(cfg?.cams.length, 4);
      assert.equal(cfg?.sensors.length, 6);
    }

    // The Stables -> mussel-rock, Fort Funston -> fort-funston, Ed Levin -> ed-levin, Torrey Pines -> torrey-pines
    const stables = searchCatalogSites('The Stables', { limit: 3 }).results.find((s) => /stables/i.test(s.name));
    assert.equal(getSiteLiveFeedConfig(stables)?.id, 'mussel-rock');

    const ff = getSiteById('fort-funston');
    assert.equal(getSiteLiveFeedConfig(ff)?.id, 'fort-funston');
    assert.equal(getSiteLiveFeedConfig(ff)?.cams.length, 3);

    const edLevin = searchCatalogSites('Ed Levin 600', { limit: 1 }).results[0];
    assert.equal(getSiteFeedConfig(edLevin)?.id, 'ed-levin');
    assert.equal(getSiteFeedConfig({ name: 'Torrey Pines Gliderport' })?.id, 'torrey-pines');
    assert.equal(getSiteFeedConfig({ name: 'Point of the Mountain South Side' })?.id, 'point-of-the-mountain');
    assert.equal(getSiteFeedConfig({ name: 'Poo Poo Point (Tiger Mountain)' })?.id, 'tiger-mountain');
    assert.equal(getSiteFeedConfig({ name: 'Elings Park' })?.id, 'santa-barbara');
    assert.equal(getSiteFeedConfig({ name: 'Dunlap Launch' })?.id, 'dunlap');
    assert.equal(getSiteLiveFeedConfig({ name: 'Unmapped Remote Alps Launch', lat: 46.5, lng: 8.1 }), null);

    // Telegram public /s/ HTML preview parser: strips HTML, infers status + wind + wings, drops >24h old posts
    const tgNowMs = Date.UTC(2026, 11, 30, 18, 0, 0);
    const tgHtml = `
      <div class="tgme_widget_message_wrap js-widget_message_wrap">
        <div class="tgme_widget_message" data-post="musselrock_flying/101">
          <a class="tgme_widget_message_owner_name"><span dir="auto">Mussel Rock Pilots</span></a>
          <div class="tgme_widget_message_text">Smooth <b>13 mph W</b> right now, 6 wings up soaring the bluff!</div>
          <time datetime="2026-12-30T17:42:00+00:00"></time>
        </div>
      </div>
      <div class="tgme_widget_message_wrap js-widget_message_wrap">
        <div class="tgme_widget_message" data-post="musselrock_flying/100">
          <a class="tgme_widget_message_owner_name"><span dir="auto">Mussel Rock Pilots</span></a>
          <div class="tgme_widget_message_text">Blown out at 28 mph NW, stay grounded.</div>
          <time datetime="2026-12-30T16:00:00+00:00"></time>
        </div>
      </div>
      <div class="tgme_widget_message_wrap js-widget_message_wrap">
        <div class="tgme_widget_message" data-post="musselrock_flying/90">
          <div class="tgme_widget_message_text">Old post from 3 days ago</div>
          <time datetime="2026-12-27T10:00:00+00:00"></time>
        </div>
      </div>
    `;
    const tgReports = parseTelegramPreviewHtml(tgHtml, {
      channelUsername: 'musselrock_flying',
      siteId: 'pgs_37.6718_-122.4932',
      siteName: 'Mussel Rock',
      nowMs: tgNowMs,
    });
    assert.equal(tgReports.length, 2);
    assert.equal(tgReports[0].status, 'FLYABLE');
    assert.equal(tgReports[0].windMph, 13);
    assert.equal(tgReports[0].windDir, 'W');
    assert.equal(tgReports[0].wingsInAir, 6);
    assert.equal(tgReports[0].ageMinutes, 18);
    assert.equal(tgReports[0].source, 'telegram');
    assert.equal(tgReports[1].status, 'BLOWN_OUT');
    assert.equal(tgReports[1].windMph, 28);

    // NDBC realtime2 parser: skips MM rows, converts m/s * 2.23694 -> mph, computes ageMinutes
    const nowMs = Date.UTC(2026, 11, 28, 8, 0, 0);
    const ndbcParsed = parseNdbcRealtimeText(
      [
        '#YY  MM DD hh mm WDIR WSPD GST  WVHT',
        '#yr  mo dy hr mn degT m/s  m/s     m',
        '2026 12 28 07 50  MM   MM   MM   1.5',
        '2026 12 28 07 40 270  6.0  8.5  2.0',
      ].join('\n'),
      nowMs
    );
    assert.equal(ndbcParsed?.windSpeedMph, 13); // round(6.0 * 2.23694)
    assert.equal(ndbcParsed?.windGustMph, 19);  // round(8.5 * 2.23694)
    assert.equal(ndbcParsed?.windDirCardinal, 'W');
    assert.equal(ndbcParsed?.waveHeightFt, 6.6);
    assert.equal(ndbcParsed?.ageMinutes, 20);
    assert.equal(ndbcParsed?.summary, '13 G 19 mph W');

    // Belchertown homepage.json dynamic series parser
    const belch = parseBelchertownHomepageJson(
      {
        generated_timestamp: Math.floor(nowMs / 1000) - 600,
        chart2: {
          series: [
            { name: 'Wind Speed', obsType: 'windSpeed', data: [[nowMs - 900000, 10], [nowMs - 600000, 11.6], [nowMs - 300000, null]] },
            { name: 'Wind Gust', obsType: 'windGust', data: [[nowMs - 600000, 15.2]] },
            { name: 'Wind Direction', obsType: 'windDir', data: [[nowMs - 600000, 280]] },
          ],
        },
      },
      nowMs
    );
    assert.equal(belch?.windSpeedMph, 12);
    assert.equal(belch?.windGustMph, 15);
    assert.equal(belch?.windDirCardinal, 'W');
    assert.equal(belch?.ageMinutes, 10);
    assert.equal(belch?.summary, '12 G 15 mph W');
  });

  it('produces compact 7-day site-local dailySummary and sevenDayOutlook for Live Voice & Chat tools', async () => {
    const dates = [
      '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31',
      '2027-01-01', '2027-01-02', '2027-01-03',
    ];
    const times = [];
    const windSpeed10m = [];
    const windDirection10m = [];
    const windGusts = [];
    const windSpeed80m = [];
    const windDirection80m = [];
    const windSpeed180m = [];
    const windDirection180m = [];
    const temperature = [];
    const dewPoint = [];
    const cloudCover = [];
    const visibility = [];
    const precipitation = [];
    const boundaryLayerHeight = [];
    const cape = [];
    const shortwaveRadiation = [];

    dates.forEach((d, dayIdx) => {
      for (let hr = 0; hr < 24; hr++) {
        times.push(`${d}T${String(hr).padStart(2, '0')}:00`);
        // Day 0 (Today) & Day 1 (Tomorrow): clean 14G17 mph W (GO for Fort Funston)
        // Day 2+: off-direction 18G32 mph E (NO_GO)
        const isGoodDay = dayIdx <= 1;
        windSpeed10m.push(isGoodDay ? 14 : 18);
        windGusts.push(isGoodDay ? 17 : 32);
        windDirection10m.push(isGoodDay ? 275 : 90);
        windSpeed80m.push(isGoodDay ? 15 : 22);
        windDirection80m.push(isGoodDay ? 280 : 95);
        windSpeed180m.push(isGoodDay ? 16 : 26);
        windDirection180m.push(isGoodDay ? 280 : 100);
        temperature.push(16 + (hr >= 10 && hr <= 16 ? 4 : 0));
        dewPoint.push(9);
        cloudCover.push(20);
        visibility.push(16000);
        precipitation.push(0);
        boundaryLayerHeight.push(1100);
        cape.push(120);
        shortwaveRadiation.push(450);
      }
    });

    const sample7DayWeather = {
      current: {
        time: '2026-12-28T12:00',
        windSpeed10m: 14,
        windDirection10m: 275,
        windGusts: 17,
        temperature: 20,
        dewPoint: 9,
        cloudCover: 20,
        visibility: 16000,
        precipitation: 0,
      },
      hourly: {
        times,
        windSpeed10m,
        windDirection10m,
        windGusts,
        windSpeed80m,
        windDirection80m,
        windSpeed180m,
        windDirection180m,
        temperature,
        dewPoint,
        cloudCover,
        visibility,
        precipitation,
        boundaryLayerHeight,
        cape,
        shortwaveRadiation,
      },
      units: { windSpeed: 'mph', temperature: '°C', precipitation: 'mm/h' },
    };

    const llmSummary = summarizeWeatherForLlm(sample7DayWeather);
    assert.equal(llmSummary.today, '2026-12-28');
    assert.equal(llmSummary.next18Hours.length, 18);
    assert.equal(llmSummary.next18Hours[0].time, '2026-12-28T12:00');
    assert.equal(llmSummary.dailySummary.length, 7);
    assert.equal(llmSummary.dailySummary[0].dayName, 'Today');
    assert.equal(llmSummary.dailySummary[1].dayName, 'Tomorrow');
    assert.equal(llmSummary.dailySummary[0].avgWindMph, 14);
    assert.equal(llmSummary.dailySummary[0].maxGustMph, 17);
    assert.equal(llmSummary.dailySummary[0].dominantDir, 'W');

    // Verify analyzeFlyingConditions returns 7-day sevenDayOutlook & current-hour next6Hours
    cache.flushAll();
    const originalAxiosGet = axios.get;
    try {
      axios.get = async (url, config = {}) => {
        if (String(url).includes('api.open-meteo.com')) {
          const latCount = String(config?.params?.latitude || '').split(',').filter(Boolean).length || 1;
          const rawOne = {
            current: {
              time: '2026-12-28T12:00',
              wind_speed_10m: 14,
              wind_direction_10m: 275,
              wind_gusts_10m: 17,
              temperature_2m: 20,
              dew_point_2m: 9,
              cloud_cover: 20,
              visibility: 16000,
              precipitation: 0,
            },
            hourly: {
              time: times,
              wind_speed_10m: windSpeed10m,
              wind_direction_10m: windDirection10m,
              wind_gusts_10m: windGusts,
              wind_speed_80m: windSpeed80m,
              wind_direction_80m: windDirection80m,
              wind_speed_180m: windSpeed180m,
              wind_direction_180m: windDirection180m,
              temperature_2m: temperature,
              dew_point_2m: dewPoint,
              cloud_cover: cloudCover,
              visibility,
              precipitation,
              boundary_layer_height: boundaryLayerHeight,
              cape,
              shortwave_radiation: shortwaveRadiation,
            },
          };
          return { data: latCount > 1 ? Array.from({ length: latCount }, () => rawOne) : rawOne };
        }
        return originalAxiosGet(url, config);
      };

      const analysis = await analyzeFlyingConditions({
        lat: 37.7138,
        lng: -122.5029,
        distance: 15,
        siteName: 'Fort Funston',
      });
      assert.ok(analysis.sites.length >= 1);
      const ff = analysis.sites[0];
      assert.equal(ff.site.name, 'Fort Funston');
      assert.equal(ff.next6Hours[0].time, '12:00');
      assert.equal(ff.sevenDayOutlook.length, 7);
      assert.equal(ff.sevenDayOutlook[0].date, '2026-12-28');
      assert.equal(ff.sevenDayOutlook[0].dayName, 'Today');
      assert.equal(ff.sevenDayOutlook[0].rating, 'GO');
      assert.equal(ff.sevenDayOutlook[0].bestWindow, '7am-7pm');
      assert.equal(ff.sevenDayOutlook[1].dayName, 'Tomorrow');
      assert.equal(ff.sevenDayOutlook[1].rating, 'GO');
      assert.equal(ff.sevenDayOutlook[2].rating, 'NO_GO');
    } finally {
      axios.get = originalAxiosGet;
      cache.flushAll();
    }
  });

  it('supports up-to-14-day horizons, weather model switching, confidence tiers, and unified lookup_site_conditions with mandatory sources[]', async () => {
    // Verify canonical maxForecastDays & confidence tiers
    assert.equal(WEATHER_MODELS.auto.maxForecastDays, 14);
    assert.equal(WEATHER_MODELS.hrrr.maxForecastDays, 2);
    assert.equal(WEATHER_MODELS.ecmwf.maxForecastDays, 10);
    assert.equal(WEATHER_MODELS.gfs.maxForecastDays, 14);
    assert.equal(WEATHER_MODELS.icon.maxForecastDays, 7);
    assert.equal(getConfidenceTierForDayIndex(0, 'auto'), 'HRRR 3km High-Res (0–48h)');
    assert.equal(getConfidenceTierForDayIndex(4, 'auto'), 'Medium-Range (Days 3–7)');
    assert.equal(getConfidenceTierForDayIndex(10, 'gfs'), 'Extended Trend (Days 8–14)');
    assert.ok(formatModelSourceLabel('ecmwf').includes('ECMWF'));

    // Unknown site returns clean not-found contract with catalog source
    const unknown = await lookupSiteConditions({ siteName: 'Nonexistent Quantum Ridge Launch XYZ' });
    assert.equal(unknown.found, false);
    assert.deepEqual(unknown.sources, ['SkyPilot Site Catalog']);

    // Build deterministic 14-day Open-Meteo generator
    const buildOpenMeteoResponse = (daysCount) => {
      const times = [];
      const ws = [];
      const wd = [];
      const wg = [];
      const cc = [];
      const prec = [];
      const temps = [];
      const startUtc = Date.UTC(2026, 11, 28, 0, 0, 0);
      for (let d = 0; d < daysCount; d++) {
        const dateStr = new Date(startUtc + d * 86_400_000).toISOString().slice(0, 10);
        for (let hr = 0; hr < 24; hr++) {
          times.push(`${dateStr}T${String(hr).padStart(2, '0')}:00`);
          ws.push(13);
          wd.push(280);
          wg.push(16);
          cc.push(15);
          prec.push(0);
          temps.push(17);
        }
      }
      return {
        current: {
          time: '2026-12-28T12:00',
          wind_speed_10m: 13,
          wind_direction_10m: 280,
          wind_gusts_10m: 16,
          temperature_2m: 17,
          dew_point_2m: 10,
          cloud_cover: 15,
          visibility: 16000,
          precipitation: 0,
        },
        hourly: {
          time: times,
          wind_speed_10m: ws,
          wind_direction_10m: wd,
          wind_gusts_10m: wg,
          wind_speed_80m: ws.map((v) => v + 2),
          wind_direction_80m: wd,
          wind_speed_180m: ws.map((v) => v + 3),
          wind_direction_180m: wd,
          temperature_2m: temps,
          dew_point_2m: temps.map((t) => t - 7),
          cloud_cover: cc,
          visibility: cc.map(() => 16000),
          precipitation: prec,
          boundary_layer_height: cc.map(() => 1000),
          cape: cc.map(() => 100),
          shortwave_radiation: cc.map(() => 400),
        },
      };
    };

    cache.flushAll();
    clearVerticalAndConsensusCachesForTests();
    clearObservationsCacheForTests();
    clearSiteFeedsCacheForTests();

    const originalAxiosGet = axios.get;
    const originalFetch = globalThis.fetch;
    const requestedModels = [];

    try {
      axios.get = async (url, config = {}) => {
        if (String(url).includes('api.open-meteo.com')) {
          const requestedModel = config?.params?.models || 'best_match';
          const daysCount = Number(config?.params?.forecast_days) || 2;
          requestedModels.push({ model: requestedModel, forecastDays: daysCount });
          const raw = buildOpenMeteoResponse(daysCount);
          const latCount = String(config?.params?.latitude || '').split(',').filter(Boolean).length || 1;
          return { data: latCount > 1 ? Array.from({ length: latCount }, () => raw) : raw };
        }
        return originalAxiosGet(url, config);
      };

      globalThis.fetch = async (url, init) => {
        const strUrl = String(url);
        if (strUrl.includes('aviationweather.gov/api/data/metar')) {
          return new Response(JSON.stringify([
            {
              icaoId: 'KSFO',
              name: 'San Francisco Intl',
              lat: 37.619,
              lon: -122.375,
              elev: 4,
              wdir: 280,
              wspd: 12,
              wgst: 16,
              reportTime: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
            },
          ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (strUrl.includes('ndbc.noaa.gov/data/realtime2/46026.txt')) {
          return new Response(
            '#YY  MM DD hh mm WDIR WSPD GST  WVHT\n#yr  mo dy hr mn degT m/s  m/s     m\n2026 12 28 11 50 280  6.2  8.0  1.8\n',
            { status: 200, headers: { 'Content-Type': 'text/plain' } }
          );
        }
        if (strUrl.includes('pws.pacificasharppark.com')) {
          return new Response(JSON.stringify({
            generated_timestamp: Math.floor(Date.now() / 1000) - 300,
            chart2: {
              series: [
                { obsType: 'windSpeed', data: [[Date.now() - 300000, 12.1]] },
                { obsType: 'windGust', data: [[Date.now() - 300000, 15.4]] },
                { obsType: 'windDir', data: [[Date.now() - 300000, 280]] },
              ],
            },
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return originalFetch(url, init);
      };

      // 1. Named lookup ("Mussel Rock") on GFS for 14 days with METAR + consensus + dossier + live feeds
      const gfsResult = await lookupSiteConditions({
        siteName: 'Mussel Rock',
        model: 'gfs',
        forecastDays: 14,
        includeConsensus: true,
        includeMetar: true,
        targetDate: '2027-01-20', // beyond 14-day horizon
      });
      assert.equal(gfsResult.found, true);
      assert.match(gfsResult.site.name, /Mussel Rock/i);
      assert.ok(Array.isArray(gfsResult.alternateMatches) && gfsResult.alternateMatches.length >= 1);
      assert.equal(gfsResult.model, 'gfs');
      assert.equal(gfsResult.modelMaxDays, 14);
      assert.equal(gfsResult.outlook.length, 14);
      assert.equal(gfsResult.outlook[0].confidenceTier, 'Short-Range High-Confidence (0–48h)');
      assert.equal(gfsResult.outlook[4].confidenceTier, 'Medium-Range (Days 3–7)');
      assert.equal(gfsResult.outlook[13].confidenceTier, 'Extended Trend (Days 8–14)');
      assert.equal(gfsResult.targetDateMatch?.beyondHorizon, true);
      assert.equal(gfsResult.metar?.available, true);
      assert.equal(gfsResult.metar?.stationId, 'KSFO');
      assert.equal(gfsResult.consensus?.available, true);
      assert.equal(gfsResult.liveFeeds?.available, true);
      assert.ok(gfsResult.sources.some((s) => s.includes('GFS')));
      assert.ok(gfsResult.sources.some((s) => s.includes('NOAA METAR (KSFO')));
      assert.ok(gfsResult.sources.some((s) => s.includes('Multi-Model Consensus')));
      assert.ok(gfsResult.sources.some((s) => s.includes('SkyPilot Site Dossier')));
      assert.ok(gfsResult.sources.some((s) => s.includes('Local Live Feeds')));
      assert.ok(requestedModels.some((r) => r.model === 'gfs_global' && r.forecastDays === 14));

      // 2. HRRR 2-day cap honesty when requesting 14 days
      const hrrrResult = await lookupSiteConditions({
        siteName: 'Mussel Rock',
        model: 'hrrr',
        forecastDays: 14,
        includeConsensus: false,
        includeMetar: false,
      });
      assert.equal(hrrrResult.found, true);
      assert.equal(hrrrResult.model, 'hrrr');
      assert.equal(hrrrResult.modelMaxDays, 2);
      assert.equal(hrrrResult.outlook.length, 2);
      assert.ok(hrrrResult.horizonNote?.includes('2 days'));
      assert.ok(requestedModels.some((r) => r.model === 'gfs_hrrr' && r.forecastDays === 2));

      // 3. ECMWF 10-day model switch via getWeatherForLlm
      const llmEcmwf = await getWeatherForLlm({
        lat: 37.6669,
        lng: -122.4939,
        model: 'ecmwf',
        forecastDays: 14,
      });
      assert.equal(llmEcmwf.model, 'ecmwf');
      assert.equal(llmEcmwf.modelMaxDays, 10);
      assert.equal(llmEcmwf.dailySummary.length, 10);
      assert.ok(llmEcmwf.horizonNote?.includes('10 days'));
      assert.ok(llmEcmwf.sources[0].includes('ECMWF'));
      assert.ok(requestedModels.some((r) => r.model === 'ecmwf_ifs025' && r.forecastDays === 10));
    } finally {
      axios.get = originalAxiosGet;
      globalThis.fetch = originalFetch;
      cache.flushAll();
      clearVerticalAndConsensusCachesForTests();
      clearObservationsCacheForTests();
      clearSiteFeedsCacheForTests();
    }
  });

  it('maintains canonical shared/changelog.js version parity, formatShortVersion, and semver unseen-release logic', () => {
    const rootPkg = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf-8'));
    assert.equal(CURRENT_VERSION, rootPkg.version);
    assert.ok(Array.isArray(CHANGELOG) && CHANGELOG.length >= 4);
    assert.equal(CHANGELOG[0].version, CURRENT_VERSION);
    assert.ok(CHANGELOG[0].codename.length > 0);
    assert.ok(Array.isArray(CHANGELOG[0].changes));
    const latestPublic = getLatestPublicRelease();
    assert.ok(latestPublic && Array.isArray(latestPublic.changes) && latestPublic.changes.length >= 3);
    assert.equal(getLatestRelease().version, CURRENT_VERSION);
    assert.equal(getReleaseByVersion('12.0.0')?.codename, 'Stratosphere Cockpit');
    assert.equal(getReleaseByVersion('11.0.0')?.codename, 'Key-Only Smart AI');
    assert.equal(getReleaseByVersion('v10.0.0')?.codename, 'Local-First 2,366 Launches');
    assert.equal(getReleaseByVersion('99.0.0'), null);

    assert.equal(formatShortVersion('12.1.0'), 'v12.1');
    assert.equal(formatShortVersion('12.1.2'), 'v12.1.2');
    assert.equal(formatShortVersion('13.0.0'), 'v13.0');
    assert.equal(formatShortVersion(), formatShortVersion(CURRENT_VERSION));

    assert.equal(compareSemver('12.1.0', '12.0.0'), 1);
    assert.equal(compareSemver('12.1.0', '12.1.0'), 0);
    assert.equal(compareSemver('12.1.0', '12.2.0'), -1);

    // Minor bumps within the same major (e.g. 12.0.0 / 12.1.0 -> 12.2.0) do NOT trigger popup/pill
    assert.equal(hasUnseenRelease('12.1.0'), false);
    assert.equal(hasUnseenRelease('12.0.0'), false);
    assert.equal(hasUnseenRelease(CURRENT_VERSION), false);
    assert.equal(hasUnseenRelease('99.0.0'), false);

    // Major bump from v11 -> v12.x and null/empty lastSeenVersion DO trigger
    assert.equal(hasUnseenRelease('11.0.0'), true);
    assert.equal(hasUnseenRelease(null), true);
    assert.equal(hasUnseenRelease(''), true);

    // Public-only filtering & silent (`public: false`) release override
    assert.equal(getPublicChangelog().length, CHANGELOG.filter((r) => r.public !== false).length);
    assert.equal(isPublicRelease({ version: '12.1.0' }), true);
    assert.equal(isPublicRelease({ version: '12.1.1', public: false }), false);

    const mockWithSilentMajor = [
      { version: '13.0.0', codename: 'Internal Security', date: 'January 2027', badge: 'Internal', public: false, headline: 'Internal', changes: [] },
      { version: '12.2.0', codename: 'Ground-Truth Cockpit', date: 'December 2026', badge: 'New Release', public: true, headline: 'Public', changes: [] },
      { version: '12.0.0', codename: 'Stratosphere Cockpit', date: 'December 2026', badge: 'Major Release', headline: 'Major', changes: [] },
    ];
    const pubList = getPublicChangelog(mockWithSilentMajor);
    assert.deepEqual(pubList.map((r) => r.version), ['12.2.0', '12.0.0']);
    assert.equal(getLatestPublicRelease(mockWithSilentMajor)?.version, '12.2.0');
    assert.equal(hasUnseenRelease('12.2.0', mockWithSilentMajor), false);
    assert.equal(hasUnseenRelease('12.0.0', mockWithSilentMajor), false);
    assert.equal(hasUnseenRelease('11.0.0', mockWithSilentMajor), true);

    const mockPublicMajor = [
      { version: '13.0.0', codename: 'Next Generation', date: 'January 2027', badge: 'Major Release', headline: 'Major', changes: [] },
      ...mockWithSilentMajor.slice(1),
    ];
    assert.equal(getLatestPublicRelease(mockPublicMajor)?.version, '13.0.0');
    assert.equal(hasUnseenRelease('12.2.0', mockPublicMajor), true);
    assert.equal(hasUnseenRelease('13.0.0', mockPublicMajor), false);
  });

  it('decodes WMO weather codes, flags rain/storm NO-GO immediately, and surfaces rainWarning across tools and deterministic briefs', async () => {
    // 1. WMO decoder & rain/storm guard
    assert.equal(describeWeatherCode(0), 'Clear sky');
    assert.equal(describeWeatherCode(2), 'Partly cloudy');
    assert.equal(describeWeatherCode(61), 'Light rain');
    assert.equal(describeWeatherCode(63), 'Moderate rain');
    assert.equal(describeWeatherCode(80), 'Light rain showers');
    assert.equal(describeWeatherCode(95), 'Thunderstorm');
    assert.equal(describeWeatherCode(null), null);

    assert.equal(isRainOrStormWeatherCode(61), true);
    assert.equal(isRainOrStormWeatherCode(95), true);
    assert.equal(isRainOrStormWeatherCode(51), true);
    assert.equal(isRainOrStormWeatherCode(3), false);
    assert.equal(isRainOrStormWeatherCode(0), false);
    assert.equal(isRainOrStormWeatherCode(null), false);

    // 2. scoreFlyingConditions flags NO_GO on rain WMO code even if current precip is 0 (between rainbands)
    const rainCodeCond = scoreFlyingConditions({
      windScore: 2,
      windCheck: { flyable: true, category: 'MODERATE', reason: 'Ideal wind' },
      cloudCover: 75,
      visibility: 10000,
      precipitation: 0,
      weatherCode: 61,
    });
    assert.equal(rainCodeCond.rating, 'NO_GO');
    assert.ok(rainCodeCond.issues[0].includes('Light rain'));
    assert.ok(rainCodeCond.issues[0].includes('wet wings'));

    // 3. buildRainWarning returns null when dry and clear warning when rain is incoming within 6h
    assert.equal(buildRainWarning({ currentPrecipMm: 0, currentWeatherCode: 1, maxPrecipNext6hMm: 0, maxPrecipProbNext6hPct: 10 }), null);
    const incomingWarn = buildRainWarning({
      currentPrecipMm: 0,
      currentWeatherCode: 3,
      maxPrecipNext6hMm: 4.2,
      maxPrecipProbNext6hPct: 85,
      next6hWeatherCodes: [3, 61, 63],
    });
    assert.ok(incomingWarn && incomingWarn.includes('4.2 mm/h') && incomingWarn.includes('85%'));

    // 4. summarizeWeatherForLlm emits weatherCondition, maxPrecipNext6hMm, maxPrecipProbNext6hPct, rainWarning
    const rainyWeather = {
      current: {
        time: '2026-12-28T12:00',
        windSpeed10m: 14,
        windDirection10m: 280,
        windGusts: 17,
        temperature: 14,
        dewPoint: 12,
        cloudCover: 95,
        visibility: 8000,
        precipitation: 1.8,
        weatherCode: 63,
      },
      hourly: {
        times: Array.from({ length: 24 }, (_, hr) => `2026-12-28T${String(hr).padStart(2, '0')}:00`),
        windSpeed10m: Array(24).fill(14),
        windDirection10m: Array(24).fill(280),
        windGusts: Array(24).fill(17),
        windSpeed80m: Array(24).fill(16),
        windDirection80m: Array(24).fill(280),
        windSpeed180m: Array(24).fill(18),
        windDirection180m: Array(24).fill(285),
        temperature: Array(24).fill(14),
        dewPoint: Array(24).fill(12),
        cloudCover: Array(24).fill(95),
        visibility: Array(24).fill(8000),
        precipitation: Array.from({ length: 24 }, (_, hr) => (hr >= 12 && hr <= 15 ? 4.5 : 0.2)),
        precipProb: Array.from({ length: 24 }, (_, hr) => (hr >= 12 && hr <= 16 ? 90 : 35)),
        weatherCode: Array.from({ length: 24 }, (_, hr) => (hr >= 12 && hr <= 15 ? 63 : 3)),
        boundaryLayerHeight: Array(24).fill(800),
        cape: Array(24).fill(50),
        shortwaveRadiation: Array(24).fill(100),
      },
      units: { windSpeed: 'mph', temperature: '°C', precipitation: 'mm/h' },
    };

    const summary = summarizeWeatherForLlm(rainyWeather);
    assert.equal(summary.current.weatherCondition, 'Moderate rain');
    assert.equal(summary.maxPrecipNext6hMm, 4.5);
    assert.equal(summary.maxPrecipProbNext6hPct, 90);
    assert.ok(summary.rainWarning?.includes('Moderate rain'));
    assert.equal(summary.dailySummary[0].weatherCondition, 'Moderate rain');
    assert.equal(summary.dailySummary[0].maxPrecipProbPct, 90);

    // 5. analyzeFlyingConditions surfaces weatherCondition + rainWarning at top of issues[]
    cache.flushAll();
    const originalAxiosGet = axios.get;
    try {
      axios.get = async (url, config = {}) => {
        if (String(url).includes('api.open-meteo.com')) {
          const latCount = String(config?.params?.latitude || '').split(',').filter(Boolean).length || 1;
          const rawRain = {
            current: {
              time: '2026-12-28T12:00',
              wind_speed_10m: 14,
              wind_direction_10m: 280,
              wind_gusts_10m: 17,
              temperature_2m: 14,
              dew_point_2m: 12,
              cloud_cover: 95,
              visibility: 8000,
              precipitation: 1.8,
              weather_code: 63,
            },
            hourly: {
              time: rainyWeather.hourly.times,
              wind_speed_10m: rainyWeather.hourly.windSpeed10m,
              wind_direction_10m: rainyWeather.hourly.windDirection10m,
              wind_gusts_10m: rainyWeather.hourly.windGusts,
              wind_speed_80m: rainyWeather.hourly.windSpeed80m,
              wind_direction_80m: rainyWeather.hourly.windDirection80m,
              wind_speed_180m: rainyWeather.hourly.windSpeed180m,
              wind_direction_180m: rainyWeather.hourly.windDirection180m,
              temperature_2m: rainyWeather.hourly.temperature,
              dew_point_2m: rainyWeather.hourly.dewPoint,
              cloud_cover: rainyWeather.hourly.cloudCover,
              visibility: rainyWeather.hourly.visibility,
              precipitation: rainyWeather.hourly.precipitation,
              precipitation_probability: rainyWeather.hourly.precipProb,
              weather_code: rainyWeather.hourly.weatherCode,
              boundary_layer_height: rainyWeather.hourly.boundaryLayerHeight,
              cape: rainyWeather.hourly.cape,
              shortwave_radiation: rainyWeather.hourly.shortwaveRadiation,
            },
          };
          return { data: latCount > 1 ? Array.from({ length: latCount }, () => rawRain) : rawRain };
        }
        return originalAxiosGet(url, config);
      };

      const analyzed = await analyzeFlyingConditions({
        lat: 37.7138,
        lng: -122.5029,
        distance: 15,
        siteName: 'Fort Funston',
        forecastDays: 2,
      });
      assert.ok(analyzed.rainWarning?.includes('Moderate rain'));
      assert.equal(analyzed.sites[0].analysis.rating, 'NO_GO');
      assert.equal(analyzed.sites[0].analysis.weatherCondition, 'Moderate rain');
      assert.equal(analyzed.sites[0].analysis.maxPrecipNext6hMm, 4.5);
      assert.equal(analyzed.sites[0].analysis.maxPrecipProbNext6hPct, 90);
      assert.ok(analyzed.sites[0].analysis.issues[0].includes('Moderate rain'));
      assert.equal(analyzed.sites[0].outlook[0].weatherCondition, 'Moderate rain');
      assert.equal(analyzed.sites[0].outlook[0].maxPrecipProbPct, 90);
    } finally {
      axios.get = originalAxiosGet;
      cache.flushAll();
    }

    // 6. deterministicBrief highlights rain directly in the headline & wet-canopy safetyNotes
    const brief = buildDeterministicDayBrief({
      site: {
        name: 'Fort Funston',
        windDirections: { W: 2, NW: 2 },
        windDirectionsKnown: true,
        siteTypes: { ridgeSoaring: true },
      },
      day: {
        date: '2026-12-28',
        dayRating: 'NO_GO',
        avgWindMph: 14,
        maxGustMph: 18,
        dominantWindDirs: 'W',
        flyableDaylightHours: 0,
        totalDaylightHours: 13,
        maxPrecipMm: 9.1,
      },
    });
    assert.ok(brief?.headline.includes('Rain up to 9.1 mm/h'), `Expected rain in headline, got: ${brief?.headline}`);
    assert.ok(brief?.safetyNotes.some((n) => n.includes('wet canopy') || n.includes('parachutal stall')));

    // 7. buildContextStr treats city-only { lat, lng, name } as user location rather than a paragliding launch
    const cityCtx = buildContextStr({ lat: 37.7749, lng: -122.4194, name: 'San Francisco, CA' });
    assert.ok(cityCtx.includes("User's current location (San Francisco, CA): lat=37.7749, lng=-122.4194"));
    assert.ok(!cityCtx.includes('analyzing the following paragliding site'));
  });
});
