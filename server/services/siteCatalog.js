import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CATALOG_PATH = join(__dirname, '..', 'data', 'sitesCatalog.json');
const FALLBACK_PATH = join(__dirname, '..', 'data', 'fallbackSites.json');

const CARDINALS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

/**
 * Calculate Haversine distance in kilometers between two coordinates.
 * @param {number} lat1
 * @param {number} lng1
 * @param {number} lat2
 * @param {number} lng2
 * @returns {number}
 */
export function haversineKm(lat1, lng1, lat2, lng2) {
    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLng = ((lng2 - lng1) * Math.PI) / 180;
    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Return true when a windDirections object has at least one workable cardinal (>= 1).
 * @param {Record<string, number> | null | undefined} dirs
 * @returns {boolean}
 */
export function hasVerifiedWindDirections(dirs) {
    if (!dirs || typeof dirs !== 'object') return false;
    return CARDINALS.some((c) => Number(dirs[c]) >= 1);
}

/**
 * Normalize a free-text query or site name into searchable tokens.
 * Strips trailing "ft" from numeric altitude tokens so "Ed Levin 600ft" matches "Ed Levin · 600, CA".
 * @param {string} text
 * @returns {string[]}
 */
export function tokenizeQuery(text = '') {
    return String(text || '')
        .toLowerCase()
        .replace(/['"`]/g, '')
        .split(/[^a-z0-9]+/)
        .map((t) => (/^\d{2,5}ft$/.test(t) ? t.slice(0, -2) : t))
        .filter((t) => t.length >= 2 || /^\d+$/.test(t));
}

/**
 * @typedef {Object} IndexedCatalogEntry
 * @property {any} site
 * @property {string} nameLower
 * @property {string} groupLower
 * @property {string} launchLower
 * @property {string} metaLower
 * @property {string[]} nameTokens
 * @property {string[]} launchTokens
 * @property {string[]} metaTokens
 */

/** @type {IndexedCatalogEntry[]} */
let INDEXED_CATALOG = [];
let CATALOG_META = {
    generatedAt: null,
    attribution: '',
    sources: {},
    windVerifiedCount: 0,
};

function buildIndex(rawSites = [], meta = {}) {
    /** @type {IndexedCatalogEntry[]} */
    const entries = [];
    let windVerifiedCount = 0;

    for (const raw of rawSites) {
        if (!raw || !raw.name || !Number.isFinite(raw.lat) || !Number.isFinite(raw.lng)) continue;
        const windDirectionsKnown = raw.windDirectionsKnown ?? hasVerifiedWindDirections(raw.windDirections);
        if (windDirectionsKnown) windVerifiedCount++;

        const site = {
            ...raw,
            source: raw.source || 'curated',
            windDirectionsKnown,
        };

        const nameLower = String(site.name).toLowerCase();
        const groupLower = String(site.siteGroup || '').toLowerCase();
        const launchLower = String(site.launchName || '').toLowerCase();
        const metaLower = `${nameLower} ${groupLower} ${launchLower} ${site.region || ''} ${site.country || ''} ${site.description || ''} ${site.altitude || ''}`.toLowerCase();

        entries.push({
            site,
            nameLower,
            groupLower,
            launchLower,
            metaLower,
            nameTokens: tokenizeQuery(`${site.name} ${site.siteGroup || ''}`),
            launchTokens: tokenizeQuery(site.launchName || ''),
            metaTokens: tokenizeQuery(metaLower),
        });
    }

    INDEXED_CATALOG = entries;
    CATALOG_META = {
        generatedAt: meta.generatedAt || null,
        attribution: meta.attribution || '',
        sources: meta.sources || {},
        windVerifiedCount,
    };
}

function loadCatalogFromDisk() {
    try {
        const parsed = JSON.parse(readFileSync(CATALOG_PATH, 'utf-8'));
        const sites = Array.isArray(parsed?.sites) ? parsed.sites : [];
        if (sites.length > 0) {
            buildIndex(sites, parsed);
            return;
        }
    } catch {
        // Fall through to fallbackSites.json
    }

    try {
        const fallback = JSON.parse(readFileSync(FALLBACK_PATH, 'utf-8'));
        if (Array.isArray(fallback) && fallback.length > 0) {
            buildIndex(fallback, { sources: { curated: fallback.length } });
        }
    } catch (err) {
        console.warn('[siteCatalog] Could not load static site catalogs:', err.message);
    }
}

// Initialize once at startup (~10ms for ~2,400 sites)
loadCatalogFromDisk();

/**
 * Expose catalog metadata for `/api/health` and observability.
 */
export function getCatalogStats() {
    return {
        count: INDEXED_CATALOG.length,
        windVerifiedCount: CATALOG_META.windVerifiedCount,
        sources: CATALOG_META.sources,
        generatedAt: CATALOG_META.generatedAt,
        attribution: CATALOG_META.attribution,
    };
}

/**
 * Spatial radius query over the local verified catalog (< 2ms, zero network calls).
 * By default filters out hang-gliding-only (`paragliding === false`) ramps.
 * @param {{ lat: number, lng: number, distanceKm?: number, limit?: number, includeHangglidingOnly?: boolean }} opts
 */
export function findCatalogSitesNearby({
    lat,
    lng,
    distanceKm = 50,
    limit = 10,
    includeHangglidingOnly = false,
}) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return [];
    const maxDist = Math.max(Number(distanceKm) || 50, 1);
    const maxLimit = Math.max(Number(limit) || 10, 1);

    // Fast bounding-box pre-filter (~111 km per degree of latitude)
    const latDelta = maxDist / 110.5 + 0.05;
    const cosLat = Math.max(Math.cos((lat * Math.PI) / 180), 0.15);
    const lngDelta = maxDist / (111.32 * cosLat) + 0.05;

    const matches = [];
    for (const entry of INDEXED_CATALOG) {
        const s = entry.site;
        if (!includeHangglidingOnly && s.siteTypes?.paragliding === false) continue;
        if (Math.abs(s.lat - lat) > latDelta || Math.abs(s.lng - lng) > lngDelta) continue;

        const distKm = haversineKm(lat, lng, s.lat, s.lng);
        if (distKm <= maxDist) {
            matches.push({
                ...s,
                distanceFromSearch: Math.round(distKm),
                _exactDistKm: distKm,
            });
        }
    }

    matches.sort((a, b) => a._exactDistKm - b._exactDistKm);
    return matches.slice(0, maxLimit).map(({ _exactDistKm, ...site }) => site);
}

/**
 * Smart multi-launch tokenized search over the local verified catalog (< 2ms).
 * Handles:
 *  - Site-group queries: "Ed Levin" -> returns 1750, 600, 300, Training Hill cleanly ranked
 *  - Specific sub-launch queries: "Ed Levin 600" or "Ed Levin 600ft" -> ranks Ed Levin · 600, CA #1
 *  - Region / state queries: "Mussel Rock", "Santa Barbara", "Torrey Pines"
 *
 * @param {string} query
 * @param {{ refLat?: number, refLng?: number, limit?: number, includeHangglidingOnly?: boolean }} [opts]
 */
export function searchCatalogSites(
    query,
    { refLat = 37.7749, refLng = -122.4194, limit = 8, includeHangglidingOnly = false } = {}
) {
    const clean = String(query || '').trim().toLowerCase();
    const tokens = tokenizeQuery(clean);
    if (!clean || tokens.length === 0) return { results: [], exactMatchCount: 0 };

    const maxLimit = Math.max(Number(limit) || 8, 1);
    const scored = [];

    for (const entry of INDEXED_CATALOG) {
        const s = entry.site;
        if (!includeHangglidingOnly && s.siteTypes?.paragliding === false) continue;

        let score = 0;

        const allInName = tokens.every((t) => entry.nameTokens.some((nt) => nt === t || nt.startsWith(t)));
        const allInMeta = allInName || tokens.every((t) => entry.metaTokens.some((mt) => mt === t || mt.startsWith(t)));

        if (entry.nameLower === clean) {
            score += 1000;
        } else if (entry.groupLower && entry.groupLower === clean) {
            // Exact siteGroup hit (e.g. "Ed Levin" -> all Ed Levin sub-launches cluster cleanly!)
            score += 750;
        } else if (allInName) {
            score += 600;
            // Extra precision boost when a token matches the exact sub-launch label (e.g., "600", "1750", "walker")
            const launchHits = tokens.filter((t) => entry.launchTokens.some((lt) => lt === t || lt.startsWith(t))).length;
            if (launchHits > 0) score += 160 + launchHits * 30;
            // Slight boost when site name starts with the query phrase
            if (entry.nameLower.startsWith(clean)) score += 60;
        } else if (entry.nameLower.includes(clean)) {
            score += 480;
        } else if (allInMeta) {
            score += 260;
        } else if (tokens.length >= 2) {
            // Partial match when at least 60% of tokens hit name/group (handles extra words like "Ed Levin park")
            const nameHits = tokens.filter((t) => entry.nameTokens.some((nt) => nt === t || nt.startsWith(t))).length;
            const ratio = nameHits / tokens.length;
            if (ratio >= 0.6) {
                score += Math.round(140 * ratio);
            }
        }

        if (score <= 0) continue;

        const distKm = Number.isFinite(refLat) && Number.isFinite(refLng)
            ? haversineKm(refLat, refLng, s.lat, s.lng)
            : 0;

        // Gentle tie-breaker preference for wind-verified + popular launches, plus proximity
        if (s.windDirectionsKnown) score += 20;
        if (s.source === 'paraglidingspots' || s.source === 'curated') score += 15;
        if (s.flightCount > 0) score += Math.min(Math.log10(s.flightCount + 1) * 10, 25);

        scored.push({
            score,
            distKm,
            altitude: Number(s.altitude) || 0,
            site: {
                ...s,
                distanceFromSearch: Math.round(distKm),
            },
        });
    }

    scored.sort((a, b) => {
        // Group same score tier cleanly: if within 15 pts and same siteGroup, order higher/main launches first
        if (Math.abs(b.score - a.score) > 18) return b.score - a.score;
        if (a.site.siteGroup && a.site.siteGroup === b.site.siteGroup) {
            return b.altitude - a.altitude || a.distKm - b.distKm;
        }
        if (b.score !== a.score) return b.score - a.score;
        return a.distKm - b.distKm;
    });

    const exactMatchCount = scored.filter((x) => x.score >= 480).length;
    // If we already have strong name/group hits (e.g. "Ed Levin" -> 1750/600/300), don't dilute the dropdown
    // with incidental description-only mentions from unrelated sites (e.g. "same frequency as Ed Levin").
    const filtered = exactMatchCount >= 1
        ? scored.filter((x) => x.score >= 380 || scored.length <= 3)
        : scored;

    return {
        results: filtered.slice(0, maxLimit).map((x) => x.site),
        exactMatchCount,
    };
}
