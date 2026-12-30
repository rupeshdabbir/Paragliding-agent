import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CATALOG_PATH = join(__dirname, '..', 'data', 'sitesCatalog.json');
const GUIDES_PATH = join(__dirname, '..', 'data', 'siteGuides.json');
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
 * Convert a site ID or site name into a normalized URL-safe slug for shareable `/spot/:id` links.
 * @param {string | number | null | undefined} value
 * @returns {string}
 */
export function slugifySiteId(value = '') {
    return String(value || '')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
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
/** @type {Map<string, any>} */
let SITE_BY_ID = new Map();
/** @type {Map<string, any>} */
let SITE_BY_ID_LOWER = new Map();
/** @type {Map<string, any>} */
let SITE_BY_SLUG = new Map();
let CATALOG_META = {
    generatedAt: null,
    attribution: '',
    sources: {},
    windVerifiedCount: 0,
};

/** @type {Record<string, any> | null} */
let GUIDES_MAP = null;
let GUIDES_META = { count: 0, enrichedCount: 0 };

function ensureGuidesLoaded() {
    if (GUIDES_MAP !== null) return GUIDES_MAP;
    try {
        const parsed = JSON.parse(readFileSync(GUIDES_PATH, 'utf-8'));
        GUIDES_MAP = parsed?.guides && typeof parsed.guides === 'object' ? parsed.guides : {};
        const ids = Object.keys(GUIDES_MAP);
        GUIDES_META = {
            count: ids.length,
            enrichedCount: ids.filter((id) => Boolean(GUIDES_MAP[id]?.enrichedAt)).length,
        };
    } catch {
        GUIDES_MAP = {};
        GUIDES_META = { count: 0, enrichedCount: 0 };
    }
    return GUIDES_MAP;
}

function buildIndex(rawSites = [], meta = {}) {
    /** @type {IndexedCatalogEntry[]} */
    const entries = [];
    const byId = new Map();
    const byIdLower = new Map();
    const bySlug = new Map();
    let windVerifiedCount = 0;

    for (const raw of rawSites) {
        if (!raw || !raw.name || !Number.isFinite(raw.lat) || !Number.isFinite(raw.lng)) continue;
        const windDirectionsKnown = raw.windDirectionsKnown ?? hasVerifiedWindDirections(raw.windDirections);
        if (windDirectionsKnown) windVerifiedCount++;

        const nameSlug = slugifySiteId(raw.name);
        const canonicalId = raw.id ? String(raw.id) : (nameSlug || `site_${raw.lat.toFixed(4)}_${raw.lng.toFixed(4)}`);

        const site = {
            ...raw,
            id: canonicalId,
            source: raw.source || 'curated',
            windDirectionsKnown,
        };
        byId.set(canonicalId, site);
        byIdLower.set(canonicalId.toLowerCase(), site);

        const idSlug = slugifySiteId(canonicalId);
        if (idSlug && !bySlug.has(idSlug)) bySlug.set(idSlug, site);
        if (nameSlug && !bySlug.has(nameSlug)) bySlug.set(nameSlug, site);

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
    SITE_BY_ID = byId;
    SITE_BY_ID_LOWER = byIdLower;
    SITE_BY_SLUG = bySlug;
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
 * Expose catalog & site guide metadata for `/api/health` and observability.
 */
export function getCatalogStats() {
    ensureGuidesLoaded();
    return {
        count: INDEXED_CATALOG.length,
        windVerifiedCount: CATALOG_META.windVerifiedCount,
        guideCount: GUIDES_META.count,
        enrichedGuideCount: GUIDES_META.enrichedCount,
        sources: CATALOG_META.sources,
        generatedAt: CATALOG_META.generatedAt,
        attribution: CATALOG_META.attribution,
    };
}

/**
 * O(1) lookup of a launch record in the local catalog by exact `id`, case-insensitive `id`,
 * or normalized URL slug (e.g. `pgs_37.4567_-121.8567` or `fort-funston`).
 * @param {string | number | null | undefined} id
 */
export function getSiteById(id) {
    if (id === null || id === undefined) return null;
    const raw = String(id).trim();
    if (!raw) return null;

    if (SITE_BY_ID.has(raw)) return SITE_BY_ID.get(raw);
    const lower = raw.toLowerCase();
    if (SITE_BY_ID_LOWER.has(lower)) return SITE_BY_ID_LOWER.get(lower);

    const slug = slugifySiteId(raw);
    if (slug && SITE_BY_SLUG.has(slug)) return SITE_BY_SLUG.get(slug);

    return null;
}

/**
 * Look up a launch record in the local catalog by exact `id`, or by closest coordinates within `maxDistKm`.
 * @param {string | null | undefined} id
 * @param {number | null | undefined} lat
 * @param {number | null | undefined} lng
 * @param {number} [maxDistKm=0.35]
 */
export function findCatalogSiteByIdOrCoords(id, lat, lng, maxDistKm = 0.35) {
    const byId = getSiteById(id);
    if (byId) return byId;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

    let best = null;
    let bestDist = maxDistKm;
    for (const entry of INDEXED_CATALOG) {
        const s = entry.site;
        if (Math.abs(s.lat - lat) > 0.02 || Math.abs(s.lng - lng) > 0.02) continue;
        const d = haversineKm(lat, lng, s.lat, s.lng);
        if (d < bestDist) {
            bestDist = d;
            best = s;
        }
    }
    return best;
}

/**
 * Lazy-load a launch's rich site guide (cleaned pilot notes + Phase 2 AI safety fields) by site ID.
 * @param {string | null | undefined} siteId
 */
export function getSiteGuide(siteId) {
    if (!siteId) return null;
    const guides = ensureGuidesLoaded();
    return guides[siteId] || null;
}

/**
 * Find sibling/nearby catalog launches sharing the same `siteGroup` OR within `maxDistanceKm`
 * of `(site.lat, site.lng)`, excluding the site itself. Sorted by same-group first, then distance.
 *
 * @param {any} site
 * @param {{ maxCount?: number, maxDistanceKm?: number }} [opts]
 */
export function getSiblingSites(site, { maxCount = 6, maxDistanceKm = 5 } = {}) {
    if (!site || !Number.isFinite(Number(site.lat)) || !Number.isFinite(Number(site.lng))) {
        return [];
    }

    const selfId = String(site.id || '').trim();
    const selfGroup = String(site.siteGroup || '').trim().toLowerCase();
    const lat = Number(site.lat);
    const lng = Number(site.lng);
    const maxDist = Math.max(Number(maxDistanceKm) || 5, 0.5);
    const limit = Math.max(Number(maxCount) || 6, 1);

    const candidates = [];
    for (const entry of INDEXED_CATALOG) {
        const s = entry.site;
        if (!s || String(s.id) === selfId) continue;
        if (s.siteTypes?.paragliding === false) continue;

        const sameGroup = Boolean(selfGroup && entry.groupLower && entry.groupLower === selfGroup);
        const distKm = haversineKm(lat, lng, s.lat, s.lng);
        if (!sameGroup && distKm > maxDist) continue;

        const idealDirs = CARDINALS.filter((c) => Number(s.windDirections?.[c]) >= 2);
        const marginalDirs = CARDINALS.filter((c) => Number(s.windDirections?.[c]) === 1);
        const fallbackArc = idealDirs.length > 0
            ? idealDirs.join('/')
            : (marginalDirs.length > 0 ? marginalDirs.join('/') : null);

        candidates.push({
            sameGroup,
            distKm,
            item: {
                id: s.id,
                name: s.name,
                launchName: s.launchName || null,
                altitude: Number(s.altitude) || 0,
                windArc: s.windArc || fallbackArc,
                lat: s.lat,
                lng: s.lng,
                distanceKm: Math.round(distKm * 100) / 100,
            },
        });
    }

    candidates.sort((a, b) => {
        if (a.sameGroup !== b.sameGroup) return a.sameGroup ? -1 : 1;
        return a.distKm - b.distKm;
    });

    return candidates.slice(0, limit).map((c) => c.item);
}

/**
 * Format compact, high-signal local site metadata & safety guide facts for LLM prompts
 * (`aiVerdict.js` and `gemini.js`), strictly capped so prompt tokens stay lean and fast.
 * @param {any} site
 * @param {any} guide
 * @param {number} [maxChars=850]
 * @returns {string}
 */
export function formatSiteGuideForPrompt(site, guide, maxChars = 850) {
    if (!site && !guide) return '';
    const lines = [];

    const quickTags = [
        site?.verticalDropFt > 0 ? `Vertical drop: ${site.verticalDropFt}ft` : null,
        site?.accessType ? `Access: ${site.accessType}` : null,
        site?.topLanding === true ? 'Top-landing possible' : site?.topLanding === false ? 'No top-landing' : null,
        site?.radioFreqs?.length ? `Radio: ${site.radioFreqs.join(', ')}` : null,
        site?.siteRecordKm != null ? `Site record: ${site.siteRecordKm} km` : null,
        guide?.minRating ? `Min rating: ${guide.minRating}` : null,
        guide?.idealWindMph ? `Ideal wind: ${guide.idealWindMph.min}-${guide.idealWindMph.max} mph` : null,
        guide?.bestSeasons?.length ? `Best seasons: ${guide.bestSeasons.join(', ')}` : null,
    ].filter(Boolean);

    if (quickTags.length > 0) {
        lines.push(`Site Facts: ${quickTags.join(' | ')}`);
    }
    if (guide?.hazards?.length) {
        lines.push(`Local Hazards: ${guide.hazards.join('; ')}`);
    }
    if (guide?.airspace?.length) {
        lines.push(`Airspace: ${guide.airspace.join('; ')}`);
    }
    if (guide?.windNuances) {
        lines.push(`Wind Nuances: ${guide.windNuances}`);
    }
    if (!guide?.hazards?.length && !guide?.windNuances && guide?.rawNotes) {
        // Fallback to cleaned KMZ guide excerpt when Phase 2 AI enrichment hasn't run on this site yet
        const compactNotes = String(guide.rawNotes).replace(/\s+/g, ' ').trim().slice(0, 520);
        if (compactNotes) lines.push(`Local Pilot Notes: ${compactNotes}`);
    }

    const joined = lines.join('\n').trim();
    return joined.length > maxChars ? `${joined.slice(0, maxChars - 1)}…` : joined;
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

    // If all launches within the radius fit inside `limit`, return every single one!
    if (matches.length <= maxLimit) {
        return matches.map(({ _exactDistKm, ...site }) => site);
    }

    // Two-pass site-group diversity when radius has more launches than `limit`:
    // Pass 1 picks the primary launch (highest flightCount, then closest) from EVERY distinct
    // siteGroup inside the radius first so 6 sub-launches at one hill (e.g. Mussel Rock)
    // NEVER crowd out distinct flying hills inside the radius (e.g. Ed Levin, Mission Peak).
    // Pass 2 fills remaining slots with secondary sub-launches sorted by distance.
    const byGroup = new Map();
    for (const m of matches) {
        const gKey = (m.siteGroup || m.name).toLowerCase().trim();
        if (!byGroup.has(gKey)) byGroup.set(gKey, []);
        byGroup.get(gKey).push(m);
    }

    const primaries = [];
    const secondaries = [];
    for (const groupSites of byGroup.values()) {
        // Primary = most popular launch in this hill/group, tie-broken by closest distance
        const sortedGroup = [...groupSites].sort(
            (a, b) => (b.flightCount || 0) - (a.flightCount || 0) || a._exactDistKm - b._exactDistKm
        );
        primaries.push(sortedGroup[0]);
        for (let i = 1; i < sortedGroup.length; i++) {
            secondaries.push(sortedGroup[i]);
        }
    }

    primaries.sort((a, b) => a._exactDistKm - b._exactDistKm);
    secondaries.sort((a, b) => a._exactDistKm - b._exactDistKm);

    const selected = primaries.slice(0, maxLimit);
    if (selected.length < maxLimit) {
        selected.push(...secondaries.slice(0, maxLimit - selected.length));
    }

    selected.sort((a, b) => a._exactDistKm - b._exactDistKm);
    return selected.map(({ _exactDistKm, ...site }) => site);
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
