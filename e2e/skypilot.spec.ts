import { test, expect, type Page } from '@playwright/test';

const MOCK_SITES_PAYLOAD = {
    sites: [
        {
            id: 'mussel-rock-1',
            name: 'Mussel Rock (Daly City)',
            lat: 37.6669,
            lng: -122.4939,
            altitude: 180,
            description: 'Classic coastal ridge soaring launch overlooking the Pacific.',
            rating: 'GO',
            siteTypes: { ridgeSoaring: true, thermaling: false },
            windDirections: { W: 2, NW: 2, SW: 1, E: 0 },
            currentWindMph: 14,
            currentGustMph: 17,
            currentWindDir: 'W',
            currentWindDeg: 275,
            shearRisk: 'LOW',
        },
    ],
};

const MOCK_FORECAST_PAYLOAD = {
    site: MOCK_SITES_PAYLOAD.sites[0],
    aiVerdicts: {
        '2026-12-25': {
            date: '2026-12-25',
            siteMode: 'ridgeSoaring',
            siteModeLabel: 'Ridge Soaring Day',
            rating: 'GO',
            confidence: 'high',
            headline: 'Smooth 14 mph W coastal laminar flow — prime ridge soaring.',
            reasoning: 'Steady west wind with low 3 mph gust spread and minimal vertical shear aloft.',
            bestWindow: '12pm-4pm',
            safetyNotes: ['Watch afternoon sea-breeze surge near the cliff edge.'],
            usedModel: 'gemini-3.5-flash-lite',
        },
    },
    aiVerdict: {
        date: '2026-12-25',
        siteMode: 'ridgeSoaring',
        siteModeLabel: 'Ridge Soaring Day',
        rating: 'GO',
        confidence: 'high',
        headline: 'Smooth 14 mph W coastal laminar flow — prime ridge soaring.',
        reasoning: 'Steady west wind with low 3 mph gust spread and minimal vertical shear aloft.',
        bestWindow: '12pm-4pm',
        safetyNotes: ['Watch afternoon sea-breeze surge near the cliff edge.'],
        usedModel: 'gemini-3.5-flash-lite',
    },
    days: [
        {
            date: '2026-12-25',
            dayName: 'Today',
            rating: 'GO',
            avgWind: 14,
            maxGust: 17,
            goHours: 7,
            totalDaylightHours: 10,
            bestWindow: '12pm-4pm',
            soaring: {
                maxShearMph: 4,
                maxDirShiftDeg: 10,
                shearRisk: 'LOW',
                avgCloudbaseAglFt: 3200,
                minCloudbaseAglFt: 2800,
                fogRisk: false,
                maxBoundaryLayerFt: 3600,
                maxCape: 120,
                thermalLevel: 'STABLE',
                overdevelopmentRisk: false,
            },
            hours: [
                {
                    time: '2026-12-25T12:00',
                    hour: 12,
                    windSpeed10m: 14,
                    windSpeed80m: 16,
                    windSpeed120m: 17,
                    windSpeed180m: 18,
                    windDirection10m: 275,
                    windDirCardinal: 'W',
                    windGusts: 17,
                    temperature: 17,
                    dewPoint: 9,
                    cloudCover: 20,
                    visibility: 16000,
                    precipitation: 0,
                    rating: 'GO',
                    shear: { speedDeltaMph: 4, dirShiftDeg: 10, level: 'LOW', warning: null },
                    cloudbase: { cloudbaseAglFt: 3200, cloudbaseAslFt: 3380, fogRisk: false },
                    thermal: { cape: 120, thermalTopAglFt: 3600, level: 'STABLE', label: 'Stable / Smooth', overdevelopmentRisk: false },
                },
            ],
        },
    ],
};

/**
 * Seed localStorage as an already-onboarded Gemini user and stub network endpoints
 * so tests run fast, offline-safe, and deterministically in CI.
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
        // Stub geolocation so MapView immediately centers on SF Bay without OS permission popups
        Object.defineProperty(navigator, 'geolocation', {
            configurable: true,
            value: {
                getCurrentPosition: (success: PositionCallback) =>
                    success({
                        coords: {
                            latitude: 37.6669,
                            longitude: -122.4939,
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

    // Stub external map tiles with a tiny transparent PNG so Leaflet never logs network errors
    const blankPng = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
        'base64'
    );
    await page.route(/stadiamaps\.com|basemaps\.cartocdn\.com/, (route) =>
        route.fulfill({ status: 200, contentType: 'image/png', body: blankPng })
    );

    await page.route('**/api/health*', (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'ok', freeTierEnabled: false }) })
    );
    await page.route('**/api/location*', (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ detected: false, source: 'none' }) })
    );
    await page.route('**/api/sites*', (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MOCK_SITES_PAYLOAD) })
    );
    await page.route('**/api/forecast/verdict', (route) =>
        route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                aiVerdict: MOCK_FORECAST_PAYLOAD.aiVerdict,
                aiVerdicts: MOCK_FORECAST_PAYLOAD.aiVerdicts,
            }),
        })
    );
    await page.route(/\/api\/forecast(\?|$)/, (route) => {
        const url = new URL(route.request().url());
        const skipAi = url.searchParams.get('skipAi') === '1';
        const payload = skipAi
            ? { ...MOCK_FORECAST_PAYLOAD, aiVerdict: null, aiVerdicts: null }
            : MOCK_FORECAST_PAYLOAD;
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) });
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
                    {
                        id: 'gemini-helium',
                        providerId: 'gemini',
                        name: 'Gemini Helium',
                        shortLabel: 'Gemini Helium',
                        tier: 'Reasoning',
                        recommended: false,
                        freeTier: true,
                        description: 'High-reasoning Gemini Helium fallback.',
                    },
                    {
                        id: 'gemini-4-neon',
                        providerId: 'gemini',
                        name: 'Gemini 4 Neon',
                        shortLabel: 'Gemini 4 Neon',
                        tier: 'Frontier',
                        recommended: false,
                        freeTier: false,
                        description: 'Frontier reasoning for paid API keys.',
                    },
                ],
            }),
        })
    );

    return { consoleErrors, pageErrors };
}

test.describe('SkyPilot Core UI & Regression Suite', () => {
    test('loads map pins, opens SiteForecast, and renders AI Verdict + Soaring telemetry', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        const { consoleErrors, pageErrors } = await setupAppPage(page);

        await page.goto('/');
        await expect(page.getByText('All 1')).toBeVisible();

        // Click the Leaflet site marker
        await page.locator('.leaflet-marker-icon').last().click();

        await expect(page.getByRole('heading', { name: 'Mussel Rock (Daly City)' })).toBeVisible();
        await expect(page.getByText('Smooth 14 mph W coastal laminar flow').first()).toBeVisible();
        await expect(page.getByText('gemini-3.5-flash-lite').first()).toBeVisible();
        await expect(page.getByText('Launch Wind Sector', { exact: true })).toBeVisible();
        await expect(page.getByText('Wind Shear', { exact: true })).toBeVisible();
        await expect(page.getByText('Cloudbase (LCL)', { exact: true })).toBeVisible();
        await expect(page.getByText('Thermal Top', { exact: true })).toBeVisible();

        expect(consoleErrors).toEqual([]);
        expect(pageErrors).toEqual([]);
    });

    test('ChatDrawer survives desktop -> mobile (DevTools) -> desktop resize without collapsing', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        const { consoleErrors, pageErrors } = await setupAppPage(page);

        await page.goto('/');
        // Open desktop ChatDrawer via vertical "Ask SkyPilot" tab
        await page.getByRole('button', { name: /Ask SkyPilot/i }).click();

        const drawer = page.locator('.chat-drawer');
        await expect(drawer).toHaveClass(/is-open/);
        await expect(drawer).toHaveClass(/is-desktop/);

        const beforeBox = await drawer.boundingBox();
        expect(beforeBox).not.toBeNull();
        expect(beforeBox!.height).toBeGreaterThanOrEqual(780);

        // Simulate docking DevTools on the right (viewport drops < 768px -> mobile mode)
        await page.setViewportSize({ width: 680, height: 800 });
        await expect(drawer).toHaveClass(/is-mobile/);

        // Simulate closing DevTools (viewport returns to desktop 1440x900)
        await page.setViewportSize({ width: 1440, height: 900 });
        await expect(drawer).toHaveClass(/is-desktop/);

        const afterBox = await drawer.boundingBox();
        expect(afterBox).not.toBeNull();
        // Drawer must span full height below navbar (~840px), NOT collapse to bottom-right
        expect(afterBox!.height).toBeGreaterThanOrEqual(780);
        expect(afterBox!.y).toBeLessThanOrEqual(70);

        expect(consoleErrors).toEqual([]);
        expect(pageErrors).toEqual([]);
    });

    test('SSE streaming chat processes tool status, keepalive pings, chunks, and terminates cleanly', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        const { consoleErrors, pageErrors } = await setupAppPage(page);

        await page.route('**/api/chat/stream', async (route) => {
            const sseBody = [
                'event: status\ndata: {"step":"Reading multi-altitude wind & soaring data ⛰️","tool":"get_weather_forecast"}\n\n',
                ': keepalive\n\n',
                'event: status\ndata: {"step":"Synthesizing flight brief ✨"}\n\n',
                'event: chunk\ndata: {"delta":"Yes — kiting looks great at Mussel Rock right now! "}\n\n',
                'event: chunk\ndata: {"delta":"Steady 14 mph W with low shear."}\n\n',
                'event: done\ndata: {"reply":"Yes — kiting looks great at Mussel Rock right now! Steady 14 mph W with low shear.","toolResults":[],"usedModel":"gemini-3.5-flash-lite"}\n\n',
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

        await page.goto('/');
        await page.getByRole('button', { name: /Ask SkyPilot/i }).click();

        const textarea = page.getByPlaceholder('Ask about conditions, sites, or weather...');
        await textarea.fill('I want to do kiting right now. Is it possible?');
        await textarea.press('Enter');

        await expect(page.getByText('Yes — kiting looks great at Mussel Rock right now! Steady 14 mph W with low shear.')).toBeVisible();
        // Streaming indicator must stop cleanly once `done` arrives
        await expect(page.getByText('AI Flight Advisor')).toBeVisible();
        await expect(page.getByLabel('Stop streaming')).toHaveCount(0);

        expect(consoleErrors).toEqual([]);
        expect(pageErrors).toEqual([]);
    });

    test('AI Settings opens on streamlined key-only Cloud AI tab (auto-optimized, no model picker) and offers Chrome AI FREE tab', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        const { consoleErrors, pageErrors } = await setupAppPage(page);

        await page.goto('/');
        // Open Settings dropdown -> click "AI Model & Key Settings" to open native <dialog>
        await page.getByTitle('Settings').click();
        await page.getByRole('button', { name: /AI Model & Key Settings/i }).click();

        const dialog = page.locator('dialog.skypilot-dialog');
        await expect(dialog).toBeVisible();

        // Cloud AI is default tab — streamlined key input + auto-optimized note (no confusing model list!)
        await expect(dialog.getByRole('tab', { name: /Cloud AI/i })).toHaveAttribute('aria-selected', 'true');
        await expect(dialog.getByText(/Auto-optimized:/i)).toBeVisible();
        await expect(dialog.getByRole('listbox')).toHaveCount(0);

        // Switch to Chrome AI (FREE) built-in Gemini Nano tab
        await dialog.getByRole('tab', { name: /Chrome AI/i }).click();
        await expect(dialog.getByRole('radio', { name: /Chrome Gemini Nano/i })).toBeVisible();
        expect(await dialog.locator('.ai-local-card').count()).toBe(1);

        // Close cleanly with Escape key (native <dialog>)
        await page.keyboard.press('Escape');
        await expect(dialog).not.toBeVisible();

        expect(consoleErrors).toEqual([]);
        expect(pageErrors).toEqual([]);
    });

    test('Search -> Select (keyboard Enter) opens multi-launch SiteForecast & Local Site Dossier cleanly', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        const { consoleErrors, pageErrors } = await setupAppPage(page);

        const edLevin600 = {
            id: 'pgs_37.4614_-121.8599',
            name: 'Ed Levin · 600, CA',
            siteGroup: 'Ed Levin',
            launchName: '600',
            lat: 37.46137,
            lng: -121.85987,
            altitude: 1115,
            verticalDropFt: 607,
            region: 'CA',
            windArc: 'W-S',
            windDirectionsKnown: true,
            favorableDirections: ['S', 'SW', 'W'],
            windDirections: { N: 0, NE: 0, E: 0, SE: 0, S: 2, SW: 2, W: 2, NW: 0 },
            siteRecordKm: 10.2,
            topLanding: true,
            radioFreqs: ['147.495 MHz'],
            siteTypes: { paragliding: true, thermaling: true, ridgeSoaring: false },
        };

        await page.route('**/api/search*', (route) =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    query: 'Ed Levin 600',
                    source: 'catalog',
                    results: [edLevin600],
                }),
            })
        );

        await page.route(/\/api\/forecast(\?|$)/, (route) => {
            const url = new URL(route.request().url());
            if (url.searchParams.get('siteName')?.includes('Ed Levin')) {
                return route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({
                        ...MOCK_FORECAST_PAYLOAD,
                        site: edLevin600,
                        siteGuide: {
                            rawNotes: 'Ed Levin is open to pilots of all levels. Watch afternoon thermal gusts near the 600 spine.',
                            minRating: 'P2',
                            hazards: ['Strong afternoon valley wind compression near 600 spine'],
                        },
                        aiVerdict: null,
                        aiVerdicts: null,
                    }),
                });
            }
            return route.continue();
        });

        await page.goto('/');
        const searchInput = page.getByPlaceholder('Search PG Site...');
        await searchInput.fill('Ed Levin 600');
        await expect(page.getByText('Ed Levin · 600, CA')).toBeVisible();
        await expect(page.getByText('W-S')).toBeVisible();

        // Select via keyboard Enter
        await searchInput.press('Enter');

        // Forecast drawer opens for Ed Levin · 600 with Site Dossier & Hazards
        await expect(page.getByRole('heading', { name: 'Ed Levin · 600, CA' })).toBeVisible();
        await expect(page.getByText('Local Site Dossier & Safety Beta')).toBeVisible();
        await expect(page.getByText('147.495 MHz')).toBeVisible();
        await expect(page.getByText('Top-landable')).toBeVisible();
        await expect(page.getByText('Strong afternoon valley wind compression near 600 spine')).toBeVisible();

        expect(consoleErrors).toEqual([]);
        expect(pageErrors).toEqual([]);
    });

    test('Gemini Live Voice Muse Cockpit opens inside Ask SkyPilot, renders reactive canvas avatar, voice & mode controls cleanly', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        const { consoleErrors, pageErrors } = await setupAppPage(page);

        await page.goto('/');
        // Open Ask SkyPilot drawer
        await page.getByRole('button', { name: /Ask SkyPilot/i }).click();

        // Launch Live Voice from the hero CTA
        await page.getByRole('button', { name: /Talk Live with SkyPilot/i }).click();

        // Verify Muse cockpit HUD, reactive canvas avatar, voice presets, and engine switcher
        await expect(page.getByText('VOICE READY')).toBeVisible();
        await expect(page.getByRole('heading', { name: 'SkyPilot Live Co-Pilot' })).toBeVisible();

        const avatarCanvas = page.locator('.live-avatar-wrap canvas');
        await expect(avatarCanvas).toBeVisible();
        const box = await avatarCanvas.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.width).toBeGreaterThanOrEqual(180);
        expect(box!.height).toBeGreaterThanOrEqual(180);

        // Select voice preset Kore & toggle Duplex 1 preview mode
        await page.getByRole('radio', { name: /Kore/i }).click();
        await expect(page.getByRole('radio', { name: /Kore/i })).toHaveAttribute('aria-checked', 'true');
        await page.getByRole('radio', { name: /Duplex 1/i }).click();
        await expect(page.getByText(/Continuous mic capture active only while in call/i)).toBeVisible();
        await page.getByRole('radio', { name: /Live 1/i }).click();

        // Verify primary Start CTA is visible and interactive
        await expect(page.getByRole('button', { name: /Start Live Voice Briefing/i })).toBeVisible();

        // Switch cleanly back to Text Chat
        await page.getByRole('button', { name: /Text Chat/i }).click();
        await expect(page.getByPlaceholder('Ask about conditions, sites, or weather...')).toBeVisible();

        expect(consoleErrors).toEqual([]);
        expect(pageErrors).toEqual([]);
    });
});
