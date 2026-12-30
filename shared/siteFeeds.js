/**
 * Canonical Extensible Registry of Site Live Feeds (Cams, Bluff Sensors & Pilot Feeds)
 *
 * Zero-dependency ESM module shared by `server/` and `client/`.
 * Add new flying regions cleanly by appending an entry to `FEED_DEFINITIONS`.
 * Note: Community Pilot Feed (1-Tap Launch Check-Ins + optional Telegram bridge) is
 * enabled across ALL 2,366+ launches even when a site has no custom camera hub.
 */

/** @type {Array<import('./types.d.ts').SiteLiveFeedConfig & { match: { siteGroups?: string[], namePatterns?: RegExp[], geoCenter?: { lat: number, lng: number, radiusKm: number } } }>} */
const FEED_DEFINITIONS = [
    {
        id: 'fort-funston',
        hubName: 'Fort Funston Live Hub',
        hubUrl: 'https://www.fellowfeathers.com/webcams-only/',
        hubCredit: 'fellowfeathers.com',
        telegramChannel: null,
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
            enabled: true,
            provider: 'telegram',
            channelName: 'Fort Funston Pilots',
            status: 'live',
            description: 'Live 1-tap launch check-ins and community pilot reports from Fort Funston.',
        },
    },
    {
        id: 'mussel-rock',
        hubName: 'Mussel Rock Live Hub',
        hubUrl: 'https://musselrock.app/',
        hubCredit: 'musselrock.app',
        telegramChannel: null,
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
            enabled: true,
            provider: 'telegram',
            channelName: 'Mussel Rock Pilots',
            status: 'live',
            description: 'Live 1-tap launch check-ins and community pilot reports from Mussel Rock.',
        },
    },
    {
        id: 'ed-levin',
        hubName: 'Ed Levin & Mission Peak Hub',
        hubUrl: 'https://www.bapa.info/',
        hubCredit: 'bapa.info · ALERTCalifornia',
        telegramChannel: null,
        match: {
            siteGroups: ['ed levin', 'mission peak'],
            namePatterns: [/ed\s*levin/i, /\bmilpitas\b/i, /mission\s*peak/i],
            geoCenter: { lat: 37.456, lng: -121.864, radiusKm: 5.5 },
        },
        cams: [
            {
                id: 'alertca-monument-peak',
                label: 'Monument Peak Ridge Cam',
                sublabel: 'ALERTCalifornia · East Bay Ridge',
                type: 'link',
                watchUrl: 'https://ops.alertcalifornia.org/',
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
                id: 'bapa-ed-levin',
                name: 'BAPA Ed Levin Guide & Wind',
                role: 'Club launch guide & weather',
                provider: 'club',
                url: 'https://www.bapa.info/',
                note: 'Bay Area Paragliding Association launch status for 300 / 600 / 1750 & Mission Peak.',
            },
            {
                id: 'alertca-east-bay',
                name: 'ALERTCalifornia Monument Peak',
                role: 'Ridge-top visual & weather',
                provider: 'alertca',
                url: 'https://ops.alertcalifornia.org/',
                note: 'High-ridge camera & smoke/visibility network overlooking Ed Levin and Mission Peak.',
            },
        ],
        pilotFeed: {
            enabled: true,
            provider: 'telegram',
            channelName: 'Ed Levin / BAPA Pilots',
            status: 'live',
            description: 'Live 1-tap check-ins for Ed Levin 300/600/1750 and Mission Peak.',
        },
    },
    {
        id: 'torrey-pines',
        hubName: 'Torrey Pines Live Hub',
        hubUrl: 'https://www.flytorrey.com/weather/',
        hubCredit: 'flytorrey.com · NOAA NDBC',
        telegramChannel: null,
        match: {
            siteGroups: ['torrey pines', 'torrey pines gliderport'],
            namePatterns: [/torrey\s*pines/i, /la\s*jolla\s*gliderport/i],
            geoCenter: { lat: 32.8902, lng: -117.2512, radiusKm: 3.0 },
        },
        cams: [
            {
                id: 'torrey-gliderport-cam',
                label: 'Torrey Pines Gliderport Cam',
                sublabel: 'Live Bluff & Windsock · flytorrey.com',
                type: 'link',
                watchUrl: 'https://www.flytorrey.com/weather/',
            },
        ],
        sensors: [
            {
                id: 'ndbc-46254',
                name: 'Scripps Nearshore Buoy (46254)',
                role: 'Coastal ocean buoy near La Jolla',
                provider: 'ndbc',
                url: 'https://www.ndbc.noaa.gov/station_page.php?station=46254',
                liveSource: 'ndbc-46254',
                note: 'NOAA NDBC buoy off Scripps Pier — marine wind & swell check for Torrey Pines.',
            },
            {
                id: 'torrey-weather',
                name: 'Torrey Pines Gliderport Wind',
                role: 'Official bluff-top anemometer',
                provider: 'club',
                url: 'https://www.flytorrey.com/weather/',
                note: 'Live cliffside wind readings and flight line status from Torrey Pines Gliderport.',
            },
        ],
        pilotFeed: {
            enabled: true,
            provider: 'telegram',
            channelName: 'Torrey Pines Pilots',
            status: 'live',
            description: 'Live 1-tap launch check-ins and cliffside soaring reports from Torrey Pines.',
        },
    },
    {
        id: 'point-of-the-mountain',
        hubName: 'Point of the Mountain Hub',
        hubUrl: 'https://www.uhgpa.org/',
        hubCredit: 'uhgpa.org',
        telegramChannel: null,
        match: {
            siteGroups: ['point of the mountain', 'flight park'],
            namePatterns: [/point\s+of\s+the\s+mountain/i, /flight\s*park/i, /\bdraper\b/i],
            geoCenter: { lat: 40.453, lng: -111.903, radiusKm: 5.0 },
        },
        cams: [
            {
                id: 'uhgpa-south-north-cam',
                label: 'Flight Park South & North Cams',
                sublabel: 'Utah Hang Gliding & Paragliding Assoc.',
                type: 'link',
                watchUrl: 'https://www.uhgpa.org/',
            },
        ],
        sensors: [
            {
                id: 'uhgpa-south-side',
                name: 'Point of the Mountain · South Side',
                role: 'Morning laminar ridge sensor',
                provider: 'club',
                url: 'https://www.uhgpa.org/',
                note: 'Primary morning South-side ridge flow benchmark (watch katabatic switch).',
            },
            {
                id: 'uhgpa-north-side',
                name: 'Point of the Mountain · North Side',
                role: 'Evening glass-off sensor',
                provider: 'club',
                url: 'https://www.uhgpa.org/',
                note: 'Afternoon/evening North-side launch sensor maintained by UHGPA.',
            },
        ],
        pilotFeed: {
            enabled: true,
            provider: 'telegram',
            channelName: 'Point of the Mountain Pilots',
            status: 'live',
            description: 'Live South/North Side check-ins and pilot ground reports at Flight Park.',
        },
    },
    {
        id: 'tiger-mountain',
        hubName: 'Tiger Mountain Live Hub',
        hubUrl: 'https://www.cloudbase.org/',
        hubCredit: 'cloudbase.org · nwparagliding.com',
        telegramChannel: null,
        match: {
            siteGroups: ['tiger mountain', 'poo poo point'],
            namePatterns: [/tiger\s*mountain/i, /poo\s*poo\s*point/i, /\bissaquah\b/i],
            geoCenter: { lat: 47.498, lng: -122.008, radiusKm: 5.0 },
        },
        cams: [
            {
                id: 'tiger-lz-cam',
                label: 'Tiger Mountain LZ & Launch Cam',
                sublabel: 'Northwest Paragliding · Issaquah',
                type: 'link',
                watchUrl: 'https://www.nwparagliding.com/',
            },
        ],
        sensors: [
            {
                id: 'cloudbase-tiger-wind',
                name: 'Tiger Mountain Launch Wind',
                role: 'Cloudbase Country Club telemetry',
                provider: 'club',
                url: 'https://www.cloudbase.org/',
                note: 'Poo Poo Point North & South launch wind status and club advisories.',
            },
            {
                id: 'nwpg-tiger-lz',
                name: 'Issaquah LZ Weather',
                role: 'Landing zone wind & visibility',
                provider: 'club',
                url: 'https://www.nwparagliding.com/',
                note: 'Valley floor wind check for Poo Poo Point LZ approaches.',
            },
        ],
        pilotFeed: {
            enabled: true,
            provider: 'telegram',
            channelName: 'Tiger Mountain Pilots',
            status: 'live',
            description: 'Live Poo Poo Point launch check-ins and Issaquah LZ pilot reports.',
        },
    },
    {
        id: 'santa-barbara',
        hubName: 'Santa Barbara Live Hub',
        hubUrl: 'https://www.sbssa.info/',
        hubCredit: 'sbssa.info',
        telegramChannel: null,
        match: {
            siteGroups: ['elings park', 'santa barbara', 'la cumbre'],
            namePatterns: [/\belings\b/i, /la\s*cumbre/i, /santa\s*barbara/i],
            geoCenter: { lat: 34.432, lng: -119.723, radiusKm: 8.0 },
        },
        cams: [
            {
                id: 'sbssa-cam',
                label: 'Santa Barbara & Elings Cam',
                sublabel: 'Santa Barbara Soaring Association',
                type: 'link',
                watchUrl: 'https://www.sbssa.info/',
            },
        ],
        sensors: [
            {
                id: 'sbssa-wind',
                name: 'SBSSA Live Ridge & Elings Wind',
                role: 'Mountain & training hill telemetry',
                provider: 'club',
                url: 'https://www.sbssa.info/',
                note: 'Live launch wind links for Elings Park, Skyport, and La Cumbre Peak.',
            },
        ],
        pilotFeed: {
            enabled: true,
            provider: 'telegram',
            channelName: 'Santa Barbara Pilots',
            status: 'live',
            description: 'Live Elings Park & La Cumbre pilot check-ins from Santa Barbara.',
        },
    },
    {
        id: 'dunlap',
        hubName: 'Dunlap & Tollhouse Hub',
        hubUrl: 'https://www.cvhgpa.org/',
        hubCredit: 'cvhgpa.org',
        telegramChannel: null,
        match: {
            siteGroups: ['dunlap', 'tollhouse'],
            namePatterns: [/\bdunlap\b/i, /\btollhouse\b/i],
            geoCenter: { lat: 36.752, lng: -119.124, radiusKm: 10.0 },
        },
        cams: [
            {
                id: 'cvhgpa-cam',
                label: 'Dunlap / Tollhouse Ridge Cam',
                sublabel: 'Central Valley Hang Gliding & Paragliding',
                type: 'link',
                watchUrl: 'https://www.cvhgpa.org/',
            },
        ],
        sensors: [
            {
                id: 'cvhgpa-wind',
                name: 'CVHGPA Dunlap & Tollhouse Wind',
                role: 'Sierra foothills ridge telemetry',
                provider: 'club',
                url: 'https://www.cvhgpa.org/',
                note: 'Foothill thermal & valley-breeze status for Dunlap and Tollhouse launches.',
            },
        ],
        pilotFeed: {
            enabled: true,
            provider: 'telegram',
            channelName: 'Dunlap / CVHGPA Pilots',
            status: 'live',
            description: 'Live launch check-ins and XC thermal reports from Dunlap & Tollhouse.',
        },
    },
];

function stripMatcher(def) {
    const { match, ...publicConfig } = def;
    return {
        ...publicConfig,
        cams: publicConfig.cams.map((c) => ({ ...c })),
        sensors: publicConfig.sensors.map((s) => ({ ...s })),
        pilotFeed: publicConfig.pilotFeed ? { ...publicConfig.pilotFeed } : { enabled: true },
    };
}

/** Public canonical map keyed by feed id (`mussel-rock`, `fort-funston`, `ed-levin`, `torrey-pines`, ...) */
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
 * Returns `null` when the site has no registered custom cam/sensor hub.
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

/** Convenience alias matching SkyPilot v12.2 hub lookup naming */
export const getSiteFeedConfig = getSiteLiveFeedConfig;
