/**
 * Canonical Changelog & Version Release Notes Contract for SkyPilot (Single Source of Truth)
 *
 * Zero-dependency ESM module shared across `client/`, `server/`, and `scripts/guardrails.mjs`.
 * `CURRENT_VERSION` and `CHANGELOG[0].version` are enforced by Guardrail #6 (`Version Parity`)
 * to match root, server, and client `package.json` versions.
 */

export const CURRENT_VERSION = '12.0.0';

/** @type {import('./types.d.ts').ChangelogRelease[]} */
export const CHANGELOG = [
    {
        version: '12.0.0',
        codename: 'Stratosphere Cockpit',
        date: 'December 2026',
        badge: 'Major Release',
        headline: 'Ground-up aviation cockpit overhaul, 5-model weather engine, 60 FPS Live Voice Co-Pilot, and live local launch telemetry.',
        changes: [
            {
                id: 'v12-cockpit-ui',
                category: 'Cockpit & UI',
                icon: 'compass',
                title: 'Stratosphere Dusk & Alpine Horizon',
                description: 'Redesigned Live Map, Morning Flight Desk Dashboard, and Spot Cockpit with directional wind pins, Time-Travel Forecast dock, and ⌘K search across 2,366 sites.',
                action: { label: 'Open Flight Desk', to: '/dashboard' },
            },
            {
                id: 'v12-weather-engine',
                category: 'Weather Engine',
                icon: 'wind',
                title: '5-Model Toggle, 9-Level Windgram & Live METAR',
                description: 'Switch live between Auto, HRRR 3 km, ECMWF 9 km, GFS 13 km, and ICON 11 km with multi-model consensus, interactive Windy Meteogram, 9-level Emagram, and clickable NOAA METAR ground-truth.',
                action: { label: 'Inspect Spot Cockpit', to: '/spot/pgs_37.6718_-122.4932' },
            },
            {
                id: 'v12-live-voice',
                category: 'Live Voice AI',
                icon: 'mic',
                title: '60 FPS Paragliding Voice Co-Pilot',
                description: 'Real-time Gemini Live voice briefings with 7 animated flight scenes, authentic voice previews, 14-day site-by-name lookup, on-demand model switching, and mandatory source citations.',
                action: { label: 'Try Live Voice', to: '/chat?mode=voice' },
            },
            {
                id: 'v12-local-telemetry',
                category: 'Local Telemetry',
                icon: 'radio',
                title: 'Live Launch Hubs (Cams, Buoys & Windsocks)',
                description: 'Collapsible Live Launch Hub for Mussel Rock & Fort Funston with live Sharp Park wind, NOAA Farallones Buoy 46026, YouTube Live Cams, and musselrock.app links.',
                action: { label: 'View Live Hub', to: '/spot/pgs_37.6718_-122.4932' },
            },
            {
                id: 'v12-speed-pwa',
                category: 'Speed & PWA',
                icon: 'zap',
                title: 'React 19, Instant Cache & Live Auto-Updates',
                description: 'Upgraded to React 19.3 with sub-400ms progressive Dashboard loads, keyless Esri Alpine Topo Light Mode, purged 4,300+ lines of legacy code, and automatic live PWA updates.',
                action: { label: 'Take 25s Tour', event: 'start-cockpit-tour' },
            },
        ],
    },
    {
        version: '11.0.0',
        codename: 'Key-Only Smart AI',
        date: 'December 2026',
        badge: 'Release',
        headline: 'Zero-clutter AI routing, Gemini 3.5 Flash-Lite default, and Chrome Built-in Gemini Nano.',
        changes: [
            {
                id: 'v11-key-only',
                category: 'AI Engine',
                icon: 'sparkles',
                title: 'Key-Only Smart Adaptive Fallback',
                description: 'Paste one API key for Gemini, Claude, OpenAI, or Grok and SkyPilot automatically routes across top models with 503 retries and per-key cooldown recovery.',
                action: { label: 'Open AI Co-Pilot', to: '/chat' },
            },
            {
                id: 'v11-flash-lite',
                category: 'AI Engine',
                icon: 'zap',
                title: 'Gemini 3.5 Flash-Lite & Server Free Tier',
                description: 'Sub-second 7-day verdicts and regional briefs powered by Gemini 3.5 Flash-Lite with graceful fallback to instant zero-LLM deterministic pilot briefs.',
            },
            {
                id: 'v11-gemini-nano',
                category: 'Local AI',
                icon: 'shield-check',
                title: 'Zero-Download Chrome Built-in Gemini Nano',
                description: 'Private on-device flight summaries using Chrome Prompt API with zero multi-GB downloads and offline-safe deterministic summaries.',
            },
        ],
    },
    {
        version: '10.0.0',
        codename: 'Local-First 2,366 Launches',
        date: 'December 2026',
        badge: 'Release',
        headline: 'Instant spatial launch catalog with verified wind sectors, site dossiers, and hazards.',
        changes: [
            {
                id: 'v10-catalog',
                category: 'Site Catalog',
                icon: 'layers',
                title: '2,366+ Verified Paragliding Launches',
                description: 'Sub-25ms local spatial indexing across multi-launch hills (like Ed Levin 300/600/1750 and Mussel Rock) with verified favorable wind sectors.',
            },
            {
                id: 'v10-dossiers',
                category: 'Safety Dossiers',
                icon: 'shield-check',
                title: 'Site Guides, Airspace & Rotor Protection',
                description: 'Structured minimum ratings, LZ summaries, airspace ceilings, and strict lee-side rotor filtering so unworkable wind directions are never recommended.',
            },
            {
                id: 'v10-pilot-calibration',
                category: 'Personalization',
                icon: 'compass',
                title: 'Pilot Profile Calibration (P1–P4)',
                description: 'Tailors gust-spread margins, laminar ridge vs. thermal scoring, and AI safety cautions to your certification, wing class, and experience.',
            },
        ],
    },
];

/**
 * Parse a semver string (e.g. `'12.0.0'` or `'v12.0.0'`) into `[major, minor, patch]`.
 * @param {string | null | undefined} version
 * @returns {[number, number, number]}
 */
function parseSemver(version) {
    const cleaned = String(version || '')
        .trim()
        .replace(/^v/i, '')
        .split('-')[0];
    const parts = cleaned.split('.').map((p) => {
        const n = Number.parseInt(p, 10);
        return Number.isFinite(n) && n >= 0 ? n : 0;
    });
    return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

/**
 * Compare two semantic version strings.
 * Returns `1` if `a > b`, `-1` if `a < b`, or `0` if equal.
 *
 * @param {string | null | undefined} a
 * @param {string | null | undefined} b
 * @returns {-1 | 0 | 1}
 */
export function compareSemver(a, b) {
    const [aMaj, aMin, aPat] = parseSemver(a);
    const [bMaj, bMin, bPat] = parseSemver(b);
    if (aMaj !== bMaj) return aMaj > bMaj ? 1 : -1;
    if (aMin !== bMin) return aMin > bMin ? 1 : -1;
    if (aPat !== bPat) return aPat > bPat ? 1 : -1;
    return 0;
}

/**
 * Return the newest release entry (`CHANGELOG[0]`).
 * @returns {import('./types.d.ts').ChangelogRelease}
 */
export function getLatestRelease() {
    return CHANGELOG[0];
}

/**
 * Find a release entry by version string (accepts `'12.0.0'` or `'v12.0.0'`).
 * @param {string | null | undefined} version
 * @returns {import('./types.d.ts').ChangelogRelease | null}
 */
export function getReleaseByVersion(version) {
    const normalized = String(version || '').trim().replace(/^v/i, '');
    if (!normalized) return null;
    return CHANGELOG.find((r) => r.version === normalized) || null;
}

/**
 * Determine whether the user has not yet seen the current SkyPilot release.
 * Returns `true` if `lastSeenVersion` is empty/null or strictly older than `CURRENT_VERSION`.
 *
 * @param {string | null | undefined} lastSeenVersion
 * @returns {boolean}
 */
export function hasUnseenRelease(lastSeenVersion) {
    if (!lastSeenVersion || !String(lastSeenVersion).trim()) return true;
    return compareSemver(CURRENT_VERSION, lastSeenVersion) > 0;
}
