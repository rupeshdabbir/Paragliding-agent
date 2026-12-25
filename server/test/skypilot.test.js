import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';

import {
  degreesToCardinal,
  getSiteWindScore,
  isWindSpeedFlyable,
  scoreFlyingConditions,
} from '../utils/windUtils.js';
import { cache } from '../services/cache.js';
import {
  AI_PROVIDERS,
  AI_MODELS,
  getProviderFallbackChain,
  resolveProviderModel,
  isFallbackEligibleError,
} from '../config/aiCatalog.js';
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
  it('registers Gemini 3.5 Flash-Lite (default), Gemini 3.8 Flash, 3.7 Flash, and 2.5 Flash fallback chain', () => {
    assert.ok(AI_MODELS['gemini-3.5-flash-lite']);
    assert.ok(AI_MODELS['gemini-3.8-flash']);
    assert.ok(AI_MODELS['gemini-3.7-flash']);
    assert.ok(AI_MODELS['gemini-2.5-flash']);

    const chain = getProviderFallbackChain('gemini', 'gemini-3.8-flash');
    assert.equal(chain[0], 'gemini-3.8-flash');
    assert.ok(chain.includes('gemini-3.5-flash-lite'));
    assert.ok(chain.includes('gemini-2.5-flash'));
  });

  it('registers client-side WebAI open-source models and Chrome Built-in Gemini Nano', () => {
    const webAiModels = Object.values(AI_MODELS)
      .filter((m) => m.providerId === 'webai')
      .map((m) => m.id);
    assert.ok(webAiModels.includes('chrome-built-in'));
    assert.ok(webAiModels.includes('Qwen2.5-3B-Instruct-q4f16_1-MLC'));
    assert.ok(webAiModels.includes('Hermes-3-Llama-3.2-3B-q4f16_1-MLC'));
    assert.ok(webAiModels.includes('Qwen2.5-1.5B-Instruct-q4f16_1-MLC'));
    assert.ok(webAiModels.includes('Phi-3.5-mini-instruct-q4f16_1-MLC'));
  });

  it('resolves preferred model or defaults cleanly across all providers', () => {
    assert.equal(resolveProviderModel('gemini', 'gemini-3.8-flash'), 'gemini-3.8-flash');
    assert.equal(resolveProviderModel('gemini', null), 'gemini-3.5-flash-lite');
    assert.equal(resolveProviderModel('openai', 'gpt-4.1'), 'gpt-4.1');
    assert.ok(AI_PROVIDERS.anthropic.fallbackChain.length >= 2);
  });

  it('identifies fallback-eligible model errors (404, 429, 503)', () => {
    assert.equal(isFallbackEligibleError(new Error('404 Model not found')), true);
    assert.equal(isFallbackEligibleError(new Error('503 Service Unavailable')), true);
    assert.equal(isFallbackEligibleError(new Error('401 Invalid API key')), false);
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

  it('GET /api/health returns 200 ok with security headers', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    const body = await res.json();
    assert.equal(body.status, 'ok');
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

  it('POST /api/chat rejects webai provider cleanly with 400', async () => {
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-ai-provider': 'webai' },
      body: JSON.stringify({ message: 'Can I fly today?' }),
    });
    assert.equal(res.status, 400);
  });
});
