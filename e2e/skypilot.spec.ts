import { test, expect, type Page } from '@playwright/test';

const MOCK_SITE_FORT_FUNSTON = {
    id: 'fort-funston',
    name: 'Fort Funston',
    lat: 37.7138,
    lng: -122.5029,
    altitude: 165,
    region: 'CA',
    country: 'US',
    description: 'Iconic San Francisco coastal bluff site with smooth laminar Pacific marine layer winds.',
    rating: 'GO',
    siteTypes: { paragliding: true, ridgeSoaring: true, thermaling: false },
    windDirectionsKnown: true,
    windDirections: { N: 0, NE: 0, E: 0, SE: 0, S: 0, SW: 2, W: 2, NW: 1 },
    favorableDirections: ['SW', 'W'],
    marginalDirections: ['NW'],
    currentWindMph: 14,
    currentGustMph: 17,
    currentWindDir: 'W',
    currentWindDeg: 275,
    shearRisk: 'LOW',
};

const MOCK_SITE_MUSSEL_ROCK = {
    id: 'mussel-rock-1',
    name: 'Mussel Rock (Daly City)',
    lat: 37.6669,
    lng: -122.4939,
    altitude: 180,
    region: 'CA',
    country: 'US',
    description: 'Classic coastal ridge soaring launch overlooking the Pacific.',
    rating: 'GO',
    siteTypes: { paragliding: true, ridgeSoaring: true, thermaling: false },
    windDirectionsKnown: true,
    windDirections: { N: 0, NE: 0, E: 0, SE: 0, S: 0, SW: 1, W: 2, NW: 2 },
    favorableDirections: ['W', 'NW'],
    marginalDirections: ['SW'],
    currentWindMph: 13,
    currentGustMph: 16,
    currentWindDir: 'W',
    currentWindDeg: 280,
    shearRisk: 'LOW',
};

const MOCK_SITE_GUIDE = {
    rawNotes: 'Classic coastal ridge site. Watch afternoon sea-breeze convergence near the north bluff.',
    minRating: 'P2',
    hazards: ['Strong afternoon venturi near north cliff edge'],
    airspace: ['SFO Class B shelf above 1,500 ft'],
    windNuances: 'Best laminar flow 11 AM–4 PM in steady W-SW marine layer.',
};

const MOCK_SITES_PAYLOAD = {
    sites: [MOCK_SITE_FORT_FUNSTON, MOCK_SITE_MUSSEL_ROCK],
    weather: {
        time: '2026-12-28T12:00',
        windSpeed10m: 14,
        windDirection10m: 275,
        windGusts: 17,
        cloudCover: 20,
        precipitation: 0,
    },
    perSiteWeatherEnabled: true,
};

const MOCK_OBSERVATION_PAYLOAD = {
    available: true,
    stationId: 'KSFO',
    stationName: 'San Francisco Intl',
    lat: 37.619,
    lon: -122.375,
    distanceMi: 8.4,
    stationElevFt: 13,
    launchElevFt: 165,
    elevationDeltaFt: 152,
    observedAt: '2026-12-28T19:56:00.000Z',
    ageMinutes: 11,
    windSpeedMph: 13,
    windGustMph: 16,
    windSpeedKt: 11,
    windGustKt: 14,
    windDirDeg: 275,
    windDirCardinal: 'W',
    windVariable: false,
    tempC: 16,
    tempF: 60.8,
    dewpointC: 10,
    dewpointF: 50,
    visibilityMi: 10,
    altimeterHpa: 1016.2,
    flightCategory: 'VFR',
    rawMetar: 'KSFO 281956Z 27511G14KT 10SM FEW025 16/10 A3001',
    modelWindMph: 14,
    modelDeltaMph: -1,
    agreement: 'matches',
    summary: 'KSFO 13G16 mph W · Matches model',
};

const MODEL_META_BY_ID: Record<string, {
    id: string;
    openMeteoModel: string;
    label: string;
    shortLabel: string;
    resolution: string;
    horizon: string;
    horizonDays: number;
    region: string;
    description: string;
    pressureLevels: number[];
    supportsBoundaryLayerHeight: boolean;
    inConsensus: boolean;
}> = {
    auto: {
        id: 'auto',
        openMeteoModel: 'best_match',
        label: 'Auto',
        shortLabel: 'Auto',
        resolution: 'Best',
        horizon: '7 days',
        horizonDays: 7,
        region: 'Global',
        description: 'Open-Meteo best-match blend.',
        pressureLevels: [1000, 975, 950, 925, 900, 850, 800, 750, 700],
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
        region: 'North America',
        description: 'NOAA High-Resolution Rapid Refresh (3 km).',
        pressureLevels: [1000, 975, 950, 925, 900, 850, 800, 750, 700],
        supportsBoundaryLayerHeight: true,
        inConsensus: true,
    },
    ecmwf: {
        id: 'ecmwf',
        openMeteoModel: 'ecmwf_ifs025',
        label: 'ECMWF',
        shortLabel: 'ECMWF · 9km',
        resolution: '9 km',
        horizon: '7 days',
        horizonDays: 7,
        region: 'Global',
        description: 'ECMWF IFS 0.25° global model.',
        pressureLevels: [1000, 925, 850, 700],
        supportsBoundaryLayerHeight: false,
        inConsensus: true,
    },
    gfs: {
        id: 'gfs',
        openMeteoModel: 'gfs_global',
        label: 'GFS',
        shortLabel: 'GFS · 13km',
        resolution: '13 km',
        horizon: '7 days',
        horizonDays: 7,
        region: 'Global',
        description: 'NOAA GFS global model.',
        pressureLevels: [1000, 975, 950, 925, 900, 850, 800, 750, 700],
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
        region: 'Global / EU',
        description: 'DWD ICON Seamless.',
        pressureLevels: [1000, 975, 950, 925, 900, 850, 800, 750, 700],
        supportsBoundaryLayerHeight: true,
        inConsensus: true,
    },
};

function buildMockHourly(dates: string[]) {
    const hours = [];
    for (const date of dates) {
        for (let hr = 8; hr <= 19; hr++) {
            const hh = String(hr).padStart(2, '0');
            const wind = hr >= 11 && hr <= 16 ? 13 + (hr % 3) : 10;
            const gust = wind + 3;
            const dir = 270 + (hr % 4) * 4;
            const tempC = 14 + Math.max(0, 6 - Math.abs(14 - hr));
            const tempF = Math.round((tempC * 9 / 5 + 32) * 10) / 10;
            hours.push({
                time: `${date}T${hh}:00`,
                hour: hr,
                wind,
                gust,
                dir,
                dirCardinal: 'W',
                tempC,
                tempF,
                dewpointC: 9,
                dewpointF: 48.2,
                precipMm: 0,
                flyability: 'GO',
                lclFt: 3200,
                lclAslFt: 3365,
                blhFt: 3800,
                windSpeed10m: wind,
                windSpeed80m: wind + 2,
                windSpeed120m: wind + 3,
                windSpeed180m: wind + 4,
                windDirection: dir,
                windDirection80m: dir + 5,
                windDirection180m: dir + 8,
                windDirectionCardinal: 'W',
                windGusts: gust,
                cloudCover: 20,
                visibility: 16000,
                precipitation: 0,
                temperature: tempC,
                dewPoint: 9,
                humidity: 55,
                pressure: 1016,
                weatherCode: 1,
                windScore: 2,
                windShear: { speedDeltaMph: 4, dirShiftDeg: 8, level: 'LOW', warning: null },
                cloudbaseAglFt: 3200,
                cloudbaseAslFt: 3365,
                fogRisk: false,
                boundaryLayerFt: 3800,
                cape: 180,
                liftedIndex: -1.0,
                thermalLevel: 'MODERATE',
                thermalLabel: 'Moderate Thermals',
                overdevelopmentRisk: false,
                rating: 'GO',
                issues: [],
                positives: ['Wind direction is ideal for this site', 'Smooth laminar flow'],
            });
        }
    }
    return hours;
}

function buildMockVerticalProfile(modelId: string, hourly: ReturnType<typeof buildMockHourly>) {
    const meta = MODEL_META_BY_ID[modelId] || MODEL_META_BY_ID.auto;
    const pressureLevels = meta.pressureLevels;
    const altMap: Record<number, number> = {
        1000: 360, 975: 1080, 950: 1840, 925: 2620, 900: 3420,
        850: 4980, 800: 6620, 750: 8360, 700: 10180,
    };
    const tempFMap: Record<number, number> = {
        1000: 64, 975: 60, 950: 56, 925: 52, 900: 48,
        850: 41, 800: 35, 750: 29, 700: 22,
    };

    return {
        available: true,
        modelId: meta.id,
        openMeteoModel: meta.openMeteoModel,
        supportsBoundaryLayerHeight: meta.supportsBoundaryLayerHeight,
        pressureLevels,
        levelCount: pressureLevels.length,
        hours: hourly.slice(0, 24).map((h) => ({
            time: h.time,
            surfaceTempC: h.tempC,
            surfaceTempF: h.tempF,
            surfaceDewpointC: 9,
            surfaceDewpointF: 48.2,
            cloudCover: h.cloudCover,
            precipitation: 0,
            boundaryLayerHeightM: meta.supportsBoundaryLayerHeight ? 1160 : null,
            boundaryLayerHeightFt: meta.supportsBoundaryLayerHeight ? 3806 : null,
            lclAglFt: 3200,
            lclAslFt: 3365,
            levels: pressureLevels.map((p, idx) => ({
                pressureHpa: p,
                altitudeM: Math.round((altMap[p] || 1000) / 3.28084),
                altitudeFt: altMap[p] || 1000,
                windSpeedMph: h.wind + idx * 1.5,
                windDirDeg: (h.dir + idx * 3) % 360,
                windDirCardinal: 'W',
                tempC: Math.round(((tempFMap[p] - 32) * 5 / 9) * 10) / 10,
                tempF: tempFMap[p],
                dewpointC: Math.round(((tempFMap[p] - 12 - 32) * 5 / 9) * 10) / 10,
                dewpointF: tempFMap[p] - 12,
                relativeHumidity: 52 - idx * 3,
                thermalPotential: idx < 4 ? 72 : 30,
            })),
        })),
        units: { windSpeed: 'mph', altitude: 'ft', temp: '°C', pressure: 'hPa' },
    };
}

function buildMockForecastPayload(modelId = 'auto', site = MOCK_SITE_FORT_FUNSTON) {
    const meta = MODEL_META_BY_ID[modelId] || MODEL_META_BY_ID.auto;
    const dates = ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01'];
    const activeDates = modelId === 'hrrr' ? dates.slice(0, 2) : dates;
    const hourly = buildMockHourly(activeDates);

    const days = activeDates.map((date, idx) => ({
        date,
        dayName: idx === 0 ? 'Today' : idx === 1 ? 'Tomorrow' : `Day ${idx + 1}`,
        dayRating: idx === 2 ? 'MARGINAL' : 'GO',
        rating: idx === 2 ? 'MARGINAL' : 'GO',
        goHours: 8,
        marginalHours: 2,
        flyableDaylightHours: 8,
        totalDaylightHours: 12,
        bestWindowStart: `${date}T11:00`,
        bestWindowEnd: `${date}T16:00`,
        bestWindowHours: 5,
        bestWindow: '11am-4pm',
        maxWindMph: 15,
        avgWindMph: 14,
        avgWind: 14,
        maxGustMph: 18,
        maxGust: 18,
        avgCloudPct: 20,
        maxPrecipMm: 0,
        dominantWindDirs: 'W/NW',
        soaring: {
            maxShearMph: 4,
            maxDirShiftDeg: 8,
            shearRisk: 'LOW',
            avgCloudbaseAglFt: 3200,
            minCloudbaseAglFt: 2800,
            fogRisk: false,
            maxBoundaryLayerFt: 3800,
            maxCape: 180,
            thermalLevel: 'MODERATE',
            overdevelopmentRisk: false,
        },
        hours: hourly.filter((h) => h.time.startsWith(date)),
    }));

    const aiVerdict = {
        date: '2026-12-28',
        siteMode: 'ridgeSoaring',
        siteModeLabel: 'Ridge Soaring Day',
        rating: 'GO',
        confidence: 'high',
        headline: 'Smooth 14 mph W coastal laminar flow — prime ridge soaring.',
        reasoning: 'Steady west marine breeze aligned squarely on launch with low 3 mph gust spread and minimal vertical shear.',
        bestWindow: '11 AM–4 PM',
        safetyNotes: ['Watch afternoon sea-breeze surge near the north bluff.'],
        usedModel: 'gemini-3.5-flash-lite',
    };

    return {
        site,
        siteGuide: MOCK_SITE_GUIDE,
        modelId: meta.id,
        openMeteoModel: meta.openMeteoModel,
        modelMeta: meta,
        current: {
            time: '2026-12-28T12:00',
            windSpeed10m: 14,
            windDirection10m: 275,
            windGusts: 17,
            temperature: 17,
            dewPoint: 9,
            cloudCover: 20,
            visibility: 16000,
            precipitation: 0,
            humidity: 55,
            pressure: 1016,
            weatherCode: 1,
        },
        today: '2026-12-28',
        hourly,
        days,
        verticalProfile: buildMockVerticalProfile(meta.id, hourly),
        consensus: {
            available: true,
            targetHour: '2026-12-28T13:00',
            totalModels: 4,
            agreeCount: 4,
            agreementLabel: '4/4 Models Agree',
            confidence: 'high',
            avgWindMph: 14,
            avgGustMph: 17,
            windSpreadMph: 2,
            gustSpreadMph: 2,
            dirSpreadDeg: 10,
            dominantDirCardinal: 'W',
            modalRating: 'GO',
            warning: null,
            summary: '4/4 Models Agree · 14G17 mph W',
            models: [
                { id: 'hrrr', label: 'HRRR', resolution: '3 km', openMeteoModel: 'gfs_hrrr', available: true, windSpeedMph: 14, windGustMph: 17, windDirDeg: 275, windDirCardinal: 'W', cloudCover: 20, precipitation: 0, rating: 'GO', agrees: true },
                { id: 'ecmwf', label: 'ECMWF', resolution: '9 km', openMeteoModel: 'ecmwf_ifs025', available: true, windSpeedMph: 13, windGustMph: 16, windDirDeg: 278, windDirCardinal: 'W', cloudCover: 22, precipitation: 0, rating: 'GO', agrees: true },
                { id: 'gfs', label: 'GFS', resolution: '13 km', openMeteoModel: 'gfs_global', available: true, windSpeedMph: 15, windGustMph: 18, windDirDeg: 272, windDirCardinal: 'W', cloudCover: 18, precipitation: 0, rating: 'GO', agrees: true },
                { id: 'icon', label: 'ICON', resolution: '11 km', openMeteoModel: 'icon_seamless', available: true, windSpeedMph: 14, windGustMph: 17, windDirDeg: 280, windDirCardinal: 'W', cloudCover: 20, precipitation: 0, rating: 'GO', agrees: true },
            ],
        },
        units: { windSpeed: 'mph', temperature: '°C', visibility: 'm', precipitation: 'mm/h', pressure: 'hPa' },
        aiVerdict,
        aiVerdicts: { '2026-12-28': aiVerdict },
    };
}

const MOCK_BRIEF_PAYLOAD = {
    regionHeadline: 'Clean coastal ridge soaring across the SF Bay bluffs today.',
    siteOfDay: 'Fort Funston',
    overallSafetyNote: 'Confirm live windsock and sea-breeze convergence after 3 PM.',
    usedModel: 'gemini-3.5-flash-lite',
    rankings: [
        {
            siteName: 'Fort Funston',
            rank: 1,
            rating: 'GO',
            bestWindow: '11am-4pm',
            reasoning: 'Steady 14G17 mph W laminar flow aligned squarely on launch.',
            recommendedMode: 'ridgeSoaring',
        },
        {
            siteName: 'Mussel Rock (Daly City)',
            rank: 2,
            rating: 'GO',
            bestWindow: '12pm-4pm',
            reasoning: 'Smooth 13G16 mph W coastal lift with low shear.',
            recommendedMode: 'ridgeSoaring',
        },
    ],
    sitesSummary: [MOCK_SITE_FORT_FUNSTON, MOCK_SITE_MUSSEL_ROCK],
};

/**
 * Seed localStorage as an already-onboarded user (leaving theme unset so default Dark mode is verified!)
 * and stub API/tile endpoints so E2E tests run fast, offline-safe, and deterministically in CI.
 */
async function setupAppPage(page: Page) {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    page.on('console', (msg) => {
        if (msg.type() === 'error') {
            consoleErrors.push(msg.text());
        }
    });
    page.on('pageerror', (err) => {
        pageErrors.push(err.message);
    });

    await page.addInitScript(() => {
        localStorage.setItem('skypilot_disclaimer_accepted', 'true');
        localStorage.setItem('aiProvider', 'gemini');
        localStorage.setItem('geminiApiKey', 'AIzaSy_E2E_MOCK_KEY');
        localStorage.setItem('geminiModel', 'gemini-3.5-flash-lite');
        Object.defineProperty(navigator, 'geolocation', {
            configurable: true,
            value: {
                getCurrentPosition: (success: PositionCallback) =>
                    success({
                        coords: {
                            latitude: 37.7138,
                            longitude: -122.5029,
                            accuracy: 50,
                            altitude: null,
                            altitudeAccuracy: null,
                            heading: null,
                            speed: null,
                            toJSON: () => ({}),
                        },
                        timestamp: Date.now(),
                        toJSON: () => ({}),
                    }),
                watchPosition: () => 1,
                clearWatch: () => {},
            },
        });
    });

    // Stub map tiles with a 1x1 transparent PNG so Leaflet never logs network errors offline
    const blankPng = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
        'base64'
    );
    await page.route(/stadiamaps\.com|basemaps\.cartocdn\.com|arcgisonline\.com/, (route) =>
        route.fulfill({ status: 200, contentType: 'image/png', body: blankPng })
    );

    await page.route('**/api/health*', (route) =>
        route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ status: 'ok', freeTierEnabled: true, freeTierDailyLimit: 25 }),
        })
    );
    await page.route('**/api/location*', (route) =>
        route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ detected: true, lat: 37.7138, lng: -122.5029, city: 'San Francisco', region: 'CA', source: 'edge-geo' }),
        })
    );

    // O(1) site lookup route: GET /api/sites/:id
    await page.route(/\/api\/sites\/[^/?]+$/, (route) => {
        const url = new URL(route.request().url());
        const siteId = decodeURIComponent(url.pathname.split('/').pop() || '');
        const match = [MOCK_SITE_FORT_FUNSTON, MOCK_SITE_MUSSEL_ROCK].find(
            (s) => s.id === siteId
        );
        if (!match) {
            return route.fulfill({
                status: 404,
                contentType: 'application/json',
                body: JSON.stringify({ error: 'Site not found', id: siteId }),
            });
        }
        return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ site: match, siteGuide: MOCK_SITE_GUIDE }),
        });
    });

    // Nearby map sites route: GET /api/sites?...
    await page.route(/\/api\/sites(\?|$)/, (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MOCK_SITES_PAYLOAD) })
    );

    await page.route('**/api/observations*', (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MOCK_OBSERVATION_PAYLOAD) })
    );

    await page.route('**/api/brief*', (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MOCK_BRIEF_PAYLOAD) })
    );

    await page.route('**/api/search*', (route) =>
        route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                query: 'Fort',
                source: 'catalog',
                results: [MOCK_SITE_FORT_FUNSTON, MOCK_SITE_MUSSEL_ROCK],
            }),
        })
    );

    await page.route('**/api/forecast/verdict', (route) => {
        const payload = buildMockForecastPayload('auto');
        route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                aiVerdict: payload.aiVerdict,
                aiVerdicts: payload.aiVerdicts,
            }),
        });
    });

    await page.route(/\/api\/forecast(\?|$)/, (route) => {
        const url = new URL(route.request().url());
        const modelParam = url.searchParams.get('model') || url.searchParams.get('models') || 'auto';
        const skipAi = url.searchParams.get('skipAi') === '1';
        const payload = buildMockForecastPayload(modelParam);
        const body = skipAi ? { ...payload, aiVerdict: null, aiVerdicts: null } : payload;
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    });

    await page.route('**/api/models*', (route) =>
        route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                provider: 'gemini',
                source: 'live',
                fetchedAt: Date.now(),
                models: [
                    {
                        id: 'gemini-3.5-flash-lite',
                        providerId: 'gemini',
                        name: 'Gemini 3.5 Flash-Lite',
                        shortLabel: 'Gemini 3.5 Flash-Lite',
                        tier: 'Recommended',
                        recommended: true,
                        freeTier: true,
                        description: 'Ultra-fast responses with the highest free-tier quota.',
                    },
                ],
            }),
        })
    );

    return { consoleErrors, pageErrors };
}

test.describe('SkyPilot v12 End-to-End Regression Suite', () => {
    test('1. Map View defaults to Stratosphere Dusk Dark mode, loads Leaflet Compass Pins, syncs /?site= & opens Quick-Look Flight Card', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        const { consoleErrors, pageErrors } = await setupAppPage(page);

        await page.goto('/');

        // Verify default dark theme (Stratosphere Dusk)
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

        // Verify Leaflet container & Directional Launch Compass Pins render
        await expect(page.locator('.leaflet-container')).toBeVisible();
        const compassPinCircles = page.locator('.sp-compass-marker > div > div');
        await expect(compassPinCircles.first()).toBeVisible();

        // Click a site pin -> URL syncs /?site=... and Quick-Look Flight Card appears
        await compassPinCircles.first().click();
        await expect(page).toHaveURL(/\?site=/);
        await expect(page.getByRole('button', { name: /Full Cockpit/i })).toBeVisible();
        await expect(page.getByRole('button', { name: /Ask AI/i }).last()).toBeVisible();

        expect(consoleErrors).toEqual([]);
        expect(pageErrors).toEqual([]);
    });

    test('2. Spot Flight Cockpit (/spot/fort-funston) renders Top AI Brief -> Meteogram -> Windgram/Emagram, switches HRRR model & toggles Thermals | Wind', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        const { consoleErrors, pageErrors } = await setupAppPage(page);

        await page.goto('/spot/fort-funston');

        // Verify all 3 primary cockpit sections are visible
        const aiBriefSection = page.locator('section[aria-label="SkyPilot AI Command Brief"]');
        const meteogramSection = page.locator('section[aria-label="Forecast Meteogram"]');
        const verticalHeading = page.getByRole('heading', { name: /Vertical Profile — Windgram & Emagram/i });

        await expect(aiBriefSection).toBeVisible();
        await expect(meteogramSection).toBeVisible();
        await expect(verticalHeading).toBeVisible();

        // Assert Top-Hero hierarchy: AI Brief sits ABOVE Meteogram, which sits ABOVE Vertical Profile
        const briefBox = await aiBriefSection.boundingBox();
        const meteoBox = await meteogramSection.boundingBox();
        const vertBox = await verticalHeading.boundingBox();
        expect(briefBox).not.toBeNull();
        expect(meteoBox).not.toBeNull();
        expect(vertBox).not.toBeNull();
        expect(briefBox!.y).toBeLessThan(meteoBox!.y);
        expect(meteoBox!.y).toBeLessThan(vertBox!.y);

        // Verify Consensus + Live NOAA METAR ground-truth + Live Emagram Sounding SVG
        await expect(page.getByText(/4\/4 Models Agree/i).first()).toBeVisible();
        await expect(page.getByText(/KSFO/i).first()).toBeVisible();
        await expect(page.locator('svg[aria-label="Atmospheric Emagram Sounding"]')).toBeVisible();

        // Switch weather model pill to HRRR -> updates ?model=hrrr in URL
        const hrrrTab = page.getByRole('tab', { name: /HRRR/i });
        await hrrrTab.click();
        await expect(page).toHaveURL(/model=hrrr/);
        await expect(hrrrTab).toHaveAttribute('aria-selected', 'true');

        // Click an hour column inside the Meteogram SVG
        const hourHitTargets = meteogramSection.locator('svg rect.cursor-pointer');
        await expect(hourHitTargets.first()).toBeVisible();
        await hourHitTargets.nth(3).click({ force: true });

        // Toggle Windgram mode: Thermals -> Wind -> Thermals
        await expect(page.getByText('Thermal Potential:')).toBeVisible();
        await page.getByRole('button', { name: 'Wind', exact: true }).click();
        await expect(page.getByText('Wind Speed (mph):')).toBeVisible();
        await page.getByRole('button', { name: 'Thermals', exact: true }).click();
        await expect(page.getByText('Thermal Potential:')).toBeVisible();

        expect(consoleErrors).toEqual([]);
        expect(pageErrors).toEqual([]);
    });

    test('3. Pilot Dashboard (/dashboard & /brief alias) renders Top Pick Hero, Live METAR Pulse & 5-Day Outlook Matrix', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        const { consoleErrors, pageErrors } = await setupAppPage(page);

        await page.goto('/dashboard');

        await expect(page.getByText(/TOP PICK TODAY/i)).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Fort Funston' })).toBeVisible();
        await expect(page.getByText('Live NOAA METAR Pulse')).toBeVisible();
        await expect(page.getByText('KSFO').first()).toBeVisible();
        await expect(page.getByRole('heading', { name: '5-Day Regional Outlook Matrix' })).toBeVisible();
        await expect(page.getByRole('button', { name: /Open Full Cockpit/i })).toBeVisible();

        // Verify /brief alias renders the same Pilot Dashboard seamlessly
        await page.goto('/brief');
        await expect(page.getByRole('heading', { name: '5-Day Regional Outlook Matrix' })).toBeVisible();
        await expect(page.getByText('Live NOAA METAR Pulse')).toBeVisible();

        expect(consoleErrors).toEqual([]);
        expect(pageErrors).toEqual([]);
    });

    test('4. Ask SkyPilot (/chat) streams SSE reply + Flight Card, toggles Live Voice & survives 1440px <-> 375px resize', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        const { consoleErrors, pageErrors } = await setupAppPage(page);

        await page.route('**/api/chat/stream', async (route) => {
            const donePayload = {
                reply: 'Fort Funston is prime right now with steady 14G17 mph W coastal flow and low shear.',
                toolResults: [
                    {
                        tool: 'analyze_flying_conditions',
                        result: {
                            sites: [
                                {
                                    site: MOCK_SITE_FORT_FUNSTON,
                                    analysis: {
                                        rating: 'GO',
                                        windSpeed: 14,
                                        windGusts: 17,
                                        windDirCardinal: 'W',
                                        bestWindow: '11am-4pm',
                                        positives: ['Smooth laminar W breeze on launch'],
                                        issues: [],
                                    },
                                },
                            ],
                        },
                    },
                ],
                usedModel: 'gemini-3.5-flash-lite',
            };
            const sseBody = [
                'event: status\ndata: {"step":"Evaluating coastal ridge wind & shear","tool":"analyze_flying_conditions"}\n\n',
                ': keepalive\n\n',
                'event: chunk\ndata: {"delta":"Fort Funston is prime right now with steady 14G17 mph W coastal flow and low shear."}\n\n',
                `event: done\ndata: ${JSON.stringify(donePayload)}\n\n`,
            ].join('');

            await route.fulfill({
                status: 200,
                headers: {
                    'Content-Type': 'text/event-stream; charset=utf-8',
                    'Cache-Control': 'no-cache',
                },
                body: sseBody,
            });
        });

        await page.goto('/chat');

        // Verify Text Co-Pilot | Live Voice segmented tabs
        const textTab = page.getByRole('tab', { name: /Text Co-Pilot/i });
        const voiceTab = page.getByRole('tab', { name: /Live Voice/i });
        await expect(textTab).toHaveAttribute('aria-selected', 'true');
        await expect(voiceTab).toBeVisible();

        // Stream a response cleanly and confirm Inline Flight Card + tool trace render
        const composer = page.getByPlaceholder('Ask about conditions, sites, or weather...');
        await composer.fill('Can I fly Fort Funston today?');
        await composer.press('Enter');

        await expect(page.getByText('Fort Funston is prime right now with steady 14G17 mph W coastal flow and low shear.')).toBeVisible();
        await expect(page.getByRole('button', { name: /Open Cockpit/i })).toBeVisible();
        await expect(page.getByLabel('Stop streaming')).toHaveCount(0);

        // Toggle Live Voice tab -> verify contextual Ready bar, Voice popover & Muse canvas avatar -> switch back to Text Co-Pilot
        await voiceTab.click();
        await expect(page.getByText(/Ready ·/i)).toBeVisible();
        await expect(page.getByRole('button', { name: /Voice persona: Fola/i })).toBeVisible();
        await expect(page.getByText('Conversation Engine')).toHaveCount(0);
        await expect(page.locator('.live-avatar-wrap canvas')).toBeVisible();
        await textTab.click();
        await expect(composer).toBeVisible();

        // Viewport resize resilience: desktop 1440px -> mobile 375px -> desktop 1440px
        await page.setViewportSize({ width: 375, height: 812 });
        await expect(composer).toBeVisible();
        const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(mobileOverflow).toBeLessThanOrEqual(4);

        await page.setViewportSize({ width: 1440, height: 900 });
        await expect(composer).toBeVisible();

        expect(consoleErrors).toEqual([]);
        expect(pageErrors).toEqual([]);
    });

    test('5. Global ⌘K Command Palette, 3-Tab Settings <dialog>, and Stratosphere Dusk <-> Alpine Horizon Theme Toggle', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        const { consoleErrors, pageErrors } = await setupAppPage(page);

        await page.goto('/');

        // Open Command Palette via TopCommandDock button
        await page.getByRole('button', { name: /Open Command Palette/i }).click();
        const palette = page.locator('[role="dialog"][aria-label="SkyPilot Command Palette"]');
        await expect(palette).toBeVisible();

        const paletteInput = palette.getByPlaceholder(/Jump to launch/i);
        await paletteInput.fill('Fort');
        await expect(palette.getByText('Fort Funston')).toBeVisible();

        // Close Command Palette with Escape
        await page.keyboard.press('Escape');
        await expect(palette).not.toBeVisible();

        // Open 3-Tab Settings <dialog>
        await page.getByRole('button', { name: 'Open Settings' }).click();
        const dialog = page.locator('dialog.skypilot-dialog');
        await expect(dialog).toBeVisible();

        // Tab 1: Pilot Profile
        await dialog.getByRole('tab', { name: /Pilot Profile/i }).click();
        await expect(dialog.getByText(/Live Safety Envelope/i)).toBeVisible();
        await expect(dialog.getByRole('button', { name: /P3 · Intermediate/i })).toBeVisible();

        // Tab 2: AI Engine (key-only auto-optimized routing, no model picker clutter)
        await dialog.getByRole('tab', { name: /AI Engine/i }).click();
        await expect(dialog.getByRole('listbox')).toHaveCount(0);

        // Tab 3: Display & Updates
        await dialog.getByRole('tab', { name: /Display & Updates/i }).click();
        await expect(dialog.getByText('Stratosphere Dusk')).toBeVisible();
        await expect(dialog.getByText('Alpine Horizon')).toBeVisible();
        await expect(dialog.getByText('Live PWA Update Engine')).toBeVisible();

        // Close Settings cleanly via Escape
        await page.keyboard.press('Escape');
        await expect(dialog).not.toBeVisible();

        // Toggle theme dark -> light -> dark from TopCommandDock
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
        await page.getByRole('button', { name: /Switch to Alpine Horizon/i }).click();
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
        await page.getByRole('button', { name: /Switch to Stratosphere Dusk/i }).click();
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

        expect(consoleErrors).toEqual([]);
        expect(pageErrors).toEqual([]);
    });

    test('6. Editorial /welcome page renders hero, mini-instrument preview & Trust Strip cleanly', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        const { consoleErrors, pageErrors } = await setupAppPage(page);

        await page.goto('/welcome');

        await expect(page.getByRole('heading', { name: /Flight decisions,\s*not weather spreadsheets\./i })).toBeVisible();
        await expect(page.getByText('Multi-Model Consensus')).toBeVisible();
        await expect(page.getByText('9-Level Windgram & Emagram')).toBeVisible();
        await expect(page.getByText('Live NOAA METAR Reality')).toBeVisible();
        await expect(page.getByRole('button', { name: /Open Live Map/i })).toBeVisible();
        await expect(page.getByRole('button', { name: /View Morning Dashboard/i })).toBeVisible();
        await expect(page.getByRole('button', { name: /Try Voice Co-Pilot/i })).toBeVisible();

        expect(consoleErrors).toEqual([]);
        expect(pageErrors).toEqual([]);
    });
});
