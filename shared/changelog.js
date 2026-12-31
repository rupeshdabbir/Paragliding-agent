/**
 * Canonical Changelog & Version Release Notes Contract for SkyPilot (Single Source of Truth)
 *
 * Zero-dependency ESM module shared across `client/`, `server/`, and `scripts/guardrails.mjs`.
 * `CURRENT_VERSION` and `CHANGELOG[0].version` are enforced by Guardrail #6 (`Version Parity`)
 * to match root, server, and client `package.json` versions.
 */

export const CURRENT_VERSION = '12.2.1';

/** @type {import('./types.d.ts').ChangelogRelease[]} */
export const CHANGELOG = [
    {
        version: '12.2.1',
        codename: 'Security & Maintenance',
        date: 'December 2026',
        badge: 'Internal',
        public: false,
        headline: 'Internal security and stability maintenance.',
        changes: [],
    },
    {
        version: '12.2.0',
        codename: 'Ground-Truth Cockpit',
        date: 'December 2026',
        badge: 'New Release',
        headline: 'Unified aviation Wind & Gust instruments, live Community Pilot Feed with 1-tap launch check-ins, and 6 new iconic US Live Launch Hubs.',
        changes: [
            {
                id: 'v12-2-wind-gust-readout',
                category: 'Flight Instruments',
                icon: 'wind',
                title: 'Unified Wind & Gust Readout across Map & Dashboard',
                description: 'Consistent Steady Wind and Gust Surge aviation instruments with color-coded gust spread and synced Now + Today Daylight Peak figures across Map Quick-Look and Morning Flight Desk.',
                action: { label: 'Open Flight Desk', to: '/dashboard' },
            },
            {
                id: 'v12-2-pilot-feed',
                category: 'Community Ground-Truth',
                icon: 'radio',
                title: 'Live Community Pilot Feed & 1-Tap Launch Check-Ins',
                description: 'Post 1-tap launch status (Flyable, Parawaiting, Blown Out), observed wind, and wings-in-air across all 2,366 sites—merged with public Telegram channel bridges and surfaced in Spot Cockpit, Dashboard, and Live Voice.',
                action: { label: 'Inspect Spot Cockpit', to: '/spot/pgs_37.6718_-122.4932' },
            },
            {
                id: 'v12-2-expanded-hubs',
                category: 'Local Telemetry',
                icon: 'compass',
                title: '6 New Iconic US Live Launch Hubs',
                description: 'Expanded local webcams, buoys, and ridge sensor hubs beyond Mussel Rock & Fort Funston to Ed Levin/Mission Peak, Torrey Pines (NOAA Buoy 46254), Point of the Mountain, Tiger Mountain, Santa Barbara, and Dunlap.',
                action: { label: 'Explore Live Map', to: '/' },
            },
            {
                id: 'site-info-dossier',
                category: 'Site Dossier',
                icon: 'compass',
                title: 'Site Intelligence & Launch Dossier (#site)',
                description: 'Dedicated launch dossier with interactive Esri Topo/Satellite terrain & 360° flyable wind cone, 8-sector wind matrix, radio & XC specs, live webcam previews, sibling launches, hazards, and local pilot beta.',
                action: { label: 'View Site Dossier', to: '/spot/pgs_37.6727_-122.4937#site' },
            },
        ],
    },
    {
        version: '12.1.0',
        codename: 'Zero-Friction Cockpit & 1-Tap Live',
        date: 'December 2026',
        badge: 'New Release',
        headline: 'Direct-to-map landing, 1-tap Live Voice calls, in-page spoken Dashboard briefs, 5-Gate Preflight telemetry, and full phone/tablet polish.',
        changes: [
            {
                id: 'v12-1-onboarding-ai',
                category: 'Onboarding & AI',
                icon: 'sparkles',
                title: 'Direct-to-Map Landing & Smart AI Upsell',
                description: 'Removed blocking 4-screen onboarding walls — land straight on the live Wind Map with a dismissible Welcome Tour and browser-aware AI unlock (Free Chrome Gemini Nano or BYOK).',
                action: { label: 'Replay Welcome Tour', event: 'start-cockpit-tour' },
            },
            {
                id: 'v12-1-live-voice',
                category: 'Live Voice',
                icon: 'mic',
                title: '1-Tap Live Calls & Automatic Location',
                description: 'Tap Talk Live, Spot Live Voice, or Ask Pilot Live to jump straight onto the call with automatic GPS/Edge-Geo location and smooth phone, tablet & desktop keyboard handling.',
                action: { label: 'Open Live Voice', to: '/chat?mode=voice' },
            },
            {
                id: 'v12-1-flight-desk',
                category: 'Flight Desk',
                icon: 'radio',
                title: 'In-Page Spoken Voice Brief & Ask Pilot Live',
                description: 'Listen to a natural spoken morning brief directly on the Dashboard via Gemini TTS with zero page navigation, or jump into 2-way voice via Ask Pilot Live.',
                action: { label: 'Open Flight Desk', to: '/dashboard' },
            },
            {
                id: 'v12-1-spot-telemetry',
                category: 'Spot Telemetry',
                icon: 'wind',
                title: '5-Gate Preflight Matrix, Rain Alerts & Spot Now',
                description: 'Instant glass-cockpit flight gates + animated 2-stage AI synthesis bar, Open-Meteo rain/WMO storm warnings across all tools, and site-local Now selected by default.',
                action: { label: 'Inspect Spot Cockpit', to: '/spot/pgs_37.6718_-122.4932' },
            },
            {
                id: 'v12-1-settings-ux',
                category: 'Settings UX',
                icon: 'compass',
                title: 'Spacious 4-Tab Settings Cockpit',
                description: 'Adaptive 2-pane desktop/tablet layout and zero-truncation mobile sheet with a dedicated Voice Co-Pilot tab and cleaner AI Engine setup.',
            },
        ],
    },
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
 * Return `true` if a release should be shown in public "What's New" UI & upgrade toasts.
 * Releases default to public unless explicitly marked `public: false` (e.g. silent security patches).
 *
 * @param {import('./types.d.ts').ChangelogRelease | null | undefined} release
 * @returns {boolean}
 */
export function isPublicRelease(release) {
    return Boolean(release && release.public !== false);
}

/**
 * Return only public release entries (filtering out `public: false` silent/internal releases).
 * @param {import('./types.d.ts').ChangelogRelease[]} [entries=CHANGELOG]
 * @returns {import('./types.d.ts').ChangelogRelease[]}
 */
export function getPublicChangelog(entries = CHANGELOG) {
    return Array.isArray(entries) ? entries.filter(isPublicRelease) : [];
}

/**
 * Return the newest public release entry, or `null` if none exist.
 * @param {import('./types.d.ts').ChangelogRelease[]} [entries=CHANGELOG]
 * @returns {import('./types.d.ts').ChangelogRelease | null}
 */
export function getLatestPublicRelease(entries = CHANGELOG) {
    return getPublicChangelog(entries)[0] || null;
}

/**
 * Determine whether the user has an unseen MAJOR public SkyPilot release.
 * Triggers the "What's New" popup toast & unseen top-bar badge strictly on MAJOR
 * public version bumps (`latestMajor > seenMajor`, e.g. `12.x -> 13.0.0`, or first
 * visit with no `lastSeenVersion`), while minor releases stay cleanly browsable in
 * Settings & ⌘K and `public: false` silent/internal releases never notify.
 *
 * @param {string | null | undefined} lastSeenVersion
 * @param {import('./types.d.ts').ChangelogRelease[]} [entries=CHANGELOG]
 * @returns {boolean}
 */
export function hasUnseenRelease(lastSeenVersion, entries = CHANGELOG) {
    const latestPublic = getLatestPublicRelease(entries);
    if (!latestPublic?.version) return false;
    if (!lastSeenVersion || !String(lastSeenVersion).trim()) return true;
    const [latestMajor] = parseSemver(latestPublic.version);
    const [seenMajor] = parseSemver(lastSeenVersion);
    return latestMajor > seenMajor;
}

/**
 * Format a semver string into a compact display tag:
 * - `'12.1.0'` → `'v12.1'`
 * - `'12.1.2'` → `'v12.1.2'`
 * - `'13.0.0'` → `'v13.0'`
 *
 * @param {string | null | undefined} [version=CURRENT_VERSION]
 * @returns {string}
 */
export function formatShortVersion(version = CURRENT_VERSION) {
    const raw = version && String(version).trim() ? version : CURRENT_VERSION;
    const [major, minor, patch] = parseSemver(raw);
    return patch > 0 ? `v${major}.${minor}.${patch}` : `v${major}.${minor}`;
}
