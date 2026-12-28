/**
 * Canonical Extensible Registry of Site Live Feeds (Cams, Bluff Sensors & Pilot Feeds)
 *
 * Zero-dependency ESM module shared by `server/` and `client/`.
 * Add new flying regions cleanly by appending an entry to `SITE_LIVE_FEEDS`.
 */

/** @type {Array<import('./types.d.ts').SiteLiveFeedConfig & { match: { siteGroups?: string[], namePatterns?: RegExp[], geoCenter?: { lat: number, lng: number, radiusKm: number } } }>} */
const FEED_DEFINITIONS = [
    {
        id: 'fort-funston',
        hubName: 'Fort Funston Live Hub',
        hubUrl: 'https://www.fellowfeathers.com/webcams-only/',
        hubCredit: 'fellowfeathers.com',
        match: {
            siteGroups: ['fort funston'],
            namePatterns: [/fort\s*funston/i],
            geoCenter: { lat: 37.7138, lng: -122.5029, radiusKm: 1.5 },
        },
        cams: [
            {
                id: 'ff-windsock',
                label: 'Fort Funston Windsock',
                sublabel: 'Fellow Feathers Live Still',
                type: 'image',
                imageUrl: 'https://www.flyfortfunston.org/archive.flyfunston.org/newwebcam/wslarge.jpg',
                watchUrl: 'https://www.fellowfeathers.com/webcams-only/',
            },
            {
                id: 'ff-ropes',
                label: 'Fort Funston Ropes Cam',
                sublabel: 'Launch Ramp Live Still',
                type: 'image',
                imageUrl: 'https://www.flyfortfunston.org/archive.flyfunston.org/newwebcam/ropes1wslarge.jpg',
                watchUrl: 'https://www.fellowfeathers.com/webcams-only/',
            },
            {
                id: 'fog-today',
                label: 'Bay Area Fog Satellite',
                sublabel: 'Marine Layer · fog.today',
                type: 'image',
                imageUrl: 'https://fog.today/current.jpg',
                watchUrl: 'https://fog.today/',
            },
        ],
        sensors: [
            {
                id: 'ndbc-46026',
                name: 'Farallones Buoy (46026)',
                role: '20 mi offshore early warning',
                provider: 'ndbc',
                url: 'https://www.ndbc.noaa.gov/station_page.php?station=46026',
                liveSource: 'ndbc-46026',
                note: 'Offshore Pacific buoy — leading indicator of incoming wind shifts.',
            },
            {
                id: 'sharp-park',
                name: 'Sharp Park Beach',
                role: 'Sea-level coastal sensor',
                provider: 'belchertown',
                url: 'https://weather.pacificaview.net',
                liveSource: 'sharp-park',
                note: 'Reliable sea-level coastal wind benchmark south of Fort Funston.',
            },
            {
                id: 'ff-kcasanfr69',
                name: 'Fort Funston (KCASANFR69)',
                role: 'Bluff-top sensor',
                provider: 'wunderground',
                url: 'https://www.wunderground.com/dashboard/pws/KCASANFR69',
                note: 'Local Weather Underground sensor on the Fort Funston bluff.',
            },
        ],
        pilotFeed: {
            provider: 'telegram',
            channelName: 'Fort Funston Pilots',
            status: 'coming_soon',
            description: 'Live Telegram pilot reports & flyability check-ins will stream here in the next update.',
        },
    },
    {
        id: 'mussel-rock',
        hubName: 'Mussel Rock Live Hub',
        hubUrl: 'https://musselrock.app/',
        hubCredit: 'musselrock.app',
        match: {
            siteGroups: ['mussel rock', 'the stables'],
            namePatterns: [/mussel\s*rock/i, /\bthe\s+stables\b/i],
            geoCenter: { lat: 37.669, lng: -122.494, radiusKm: 3.8 },
        },
        cams: [
            {
                id: 'mr-cam-1',
                label: 'Mussel Rock Cam 1',
                sublabel: 'Live Bluff & Windsock · YouTube',
                type: 'youtube',
                embedUrl: 'https://www.youtube.com/embed/vZEINdmawdc?autoplay=1&mute=1',
                watchUrl: 'https://www.youtube.com/watch?v=vZEINdmawdc',
            },
            {
                id: 'mr-cam-2',
                label: 'Mussel Rock Cam 2',
                sublabel: 'Coastal Ridge View · YouTube',
                type: 'youtube',
                embedUrl: 'https://www.youtube.com/embed/L6e1EEA-dQI?autoplay=1&mute=1',
                watchUrl: 'https://www.youtube.com/watch?v=L6e1EEA-dQI',
            },
            {
                id: 'ff-windsock',
                label: 'Fort Funston Windsock',
                sublabel: 'Fellow Feathers Live Still',
                type: 'image',
                imageUrl: 'https://www.flyfortfunston.org/archive.flyfunston.org/newwebcam/wslarge.jpg',
                watchUrl: 'https://www.fellowfeathers.com/webcams-only/',
            },
            {
                id: 'fog-today',
                label: 'Bay Area Fog Satellite',
                sublabel: 'Marine Layer · fog.today',
                type: 'image',
                imageUrl: 'https://fog.today/current.jpg',
                watchUrl: 'https://fog.today/',
            },
        ],
        sensors: [
            {
                id: 'sharp-park',
                name: 'Sharp Park Beach',
                role: 'Sea-level coastal sensor',
                provider: 'belchertown',
                url: 'https://weather.pacificaview.net',
                liveSource: 'sharp-park',
                note: 'Reliable sea-level wind benchmark for Mussel Rock.',
            },
            {
                id: 'ndbc-46026',
                name: 'Farallones Buoy (46026)',
                role: '20 mi offshore early warning',
                provider: 'ndbc',
                url: 'https://www.ndbc.noaa.gov/station_page.php?station=46026',
                liveSource: 'ndbc-46026',
                note: 'Offshore Pacific buoy — leading indicator of incoming wind shifts.',
            },
            {
                id: 'mr-pelican',
                name: 'Mussel Rock · Pelican',
                role: 'Tempest on-rock sensor',
                provider: 'tempest',
                url: 'https://tempestwx.com/station/111254/graph/280616/wind/2',
                note: 'Mounted directly on a pole on Mussel Rock.',
            },
            {
                id: 'mr-perch',
                name: "Mussel Rock · Dave's Perch",
                role: 'Tempest launch sensor',
                provider: 'tempest',
                url: 'https://tempestwx.com/station/111254/graph/280616/wind/2',
                note: "Mounted at Dave's Perch launch.",
            },
            {
                id: 'mr-coyote',
                name: 'Coyote (KCADALYC37)',
                role: 'South bluff sensor',
                provider: 'wunderground',
                url: 'https://www.wunderground.com/dashboard/pws/KCADALYC37',
                note: 'Caution: in rotor when wind is North.',
            },
            {
                id: 'mr-longview',
                name: 'Longview Dr (KCADALYC1)',
                role: 'North bluff sensor',
                provider: 'wunderground',
                url: 'https://www.wunderground.com/dashboard/pws/KCADALYC1',
                note: 'Caution: in rotor when wind is South.',
            },
        ],
        pilotFeed: {
            provider: 'telegram',
            channelName: 'Mussel Rock Pilots',
            status: 'coming_soon',
            description: 'Live Telegram pilot reports & flyability check-ins will stream here in the next update.',
        },
    },
];

function stripMatcher(def) {
    const { match, ...publicConfig } = def;
    return {
        ...publicConfig,
        cams: publicConfig.cams.map((c) => ({ ...c })),
        sensors: publicConfig.sensors.map((s) => ({ ...s })),
        pilotFeed: publicConfig.pilotFeed ? { ...publicConfig.pilotFeed } : null,
    };
}

/** Public canonical map keyed by feed id (`mussel-rock`, `fort-funston`, ...) */
export const SITE_LIVE_FEEDS = Object.fromEntries(
    FEED_DEFINITIONS.map((def) => [def.id, stripMatcher(def)])
);

function haversineKmSimple(lat1, lng1, lat2, lng2) {
    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLng = ((lng2 - lng1) * Math.PI) / 180;
    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Match a catalog site to its Live Feed configuration (cams, bluff sensors & pilot feed)
 * by `siteGroup` (case-insensitive), site name regex, or geo-radius.
 * Returns `null` when the site has no registered custom live feed.
 *
 * @param {{ id?: string, name?: string, siteGroup?: string, lat?: number, lng?: number } | null | undefined} site
 * @returns {import('./types.d.ts').SiteLiveFeedConfig | null}
 */
export function getSiteLiveFeedConfig(site) {
    if (!site || typeof site !== 'object') return null;

    const groupLower = String(site.siteGroup || '').trim().toLowerCase();
    const nameStr = String(site.name || '').trim();
    const hasCoords = Number.isFinite(Number(site.lat)) && Number.isFinite(Number(site.lng));
    const lat = hasCoords ? Number(site.lat) : null;
    const lng = hasCoords ? Number(site.lng) : null;

    // Pass 1: exact siteGroup or explicit name pattern match
    for (const def of FEED_DEFINITIONS) {
        const m = def.match || {};
        if (groupLower && Array.isArray(m.siteGroups) && m.siteGroups.includes(groupLower)) {
            return stripMatcher(def);
        }
        if (nameStr && Array.isArray(m.namePatterns) && m.namePatterns.some((rx) => rx.test(nameStr))) {
            return stripMatcher(def);
        }
    }

    // Pass 2: geo-radius proximity match
    if (lat !== null && lng !== null) {
        for (const def of FEED_DEFINITIONS) {
            const geo = def.match?.geoCenter;
            if (!geo) continue;
            if (haversineKmSimple(lat, lng, geo.lat, geo.lng) <= geo.radiusKm) {
                return stripMatcher(def);
            }
        }
    }

    return null;
}
