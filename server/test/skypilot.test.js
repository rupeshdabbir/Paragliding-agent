import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';

import {
  degreesToCardinal,
  angularDiffDeg,
  getSiteWindScore,
  computeWindShear,
  computeCloudbaseFt,
  computeThermalQuality,
  isWindSpeedFlyable,
  scoreFlyingConditions,
} from '../utils/windUtils.js';
import { normalizeOpenMeteoPayload } from '../tools/getWeather.js';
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
} from '../schemas/contracts.js';
import {
  getCatalogStats,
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

    // Deprecated alias `gemini-4-helium` auto-migrates to `gemini-3.5-flash-lite`
    assert.equal(resolveProviderModel('gemini', 'gemini-4-helium'), 'gemini-3.5-flash-lite');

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
    assert.ok(brief.reasoning.includes('378 ft AGL fog risk'));
    assert.ok(brief.reasoning.includes('Next workable window'));
    assert.ok(brief.reasoning.includes('11am–3pm'));
    assert.ok(brief.safetyNotes.some((n) => n.includes('minimum P3')));
    assert.ok(brief.safetyNotes.some((n) => n.includes('11 mph gust spread')));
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
