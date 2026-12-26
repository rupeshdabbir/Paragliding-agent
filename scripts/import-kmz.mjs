#!/usr/bin/env node
/**
 * SkyPilot Extendable KMZ Launch Catalog & Site Guide Importer (`npm run import:kmz -- <file.kmz>`)
 *
 * Parses ParaglidingSpots.com `.kmz` (or `.kml`) regional/world archives into SkyPilot's
 * two-tier local database:
 *  1. `server/data/sitesCatalog.json` — compact spatial + search index (~1.5-2 MB):
 *     - Granular sub-launches (e.g., Ed Levin 300 / 600 / 1750, Mussel Rock Walker's / Lemmings / Tomcat)
 *     - Exact 16-point compass wind arcs (`windArc`) + 8-point `windDirections` (0/1/2)
 *       + explicit `favorableDirections` & `marginalDirections` arrays
 *     - Elevation (ft ASL), vertical drop (`verticalDropFt`) from nearest LZ, site type flags,
 *       site rating, flight count, XC site record (`siteRecordKm`), usage, access type,
 *       top-landing flag, VHF/USHPA radio frequencies (`radioFreqs`), club URL, PGE/PGS IDs
 *  2. `server/data/siteGuides.json` — lazy-loaded rich site guide dossier keyed by `site.id`:
 *     - Full cleaned pilot notes (launch beta, LZ notes, blow-back/rotor/airspace warnings, XC routes)
 *     - SHA-256 `sourceHash` so Phase 2 (`npm run enrich:sites`) only calls Gemini on new/changed guides
 *     - Non-destructively preserves existing AI-enriched safety fields when `sourceHash` matches
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const FALLBACK_PATH = path.join(ROOT, 'server/data/fallbackSites.json');
const CATALOG_PATH = path.join(ROOT, 'server/data/sitesCatalog.json');
const GUIDES_PATH = path.join(ROOT, 'server/data/siteGuides.json');

const COMPASS_16 = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const COMPASS_8 = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

function haversineKm(lat1, lng1, lat2, lng2) {
    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLng = ((lng2 - lng1) * Math.PI) / 180;
    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Convert a 16-point ParaglidingSpots wind orientation string such as:
 *   "W-SW", "WSW-SSW", "NW-NE", "NW-W, E-SE", "NNW-NNE", "SW", "ALL"
 * into SkyPilot's canonical 8-point `{ N, NE, E, SE, S, SW, W, NW }` (0 / 1 / 2) map
 * plus explicit `favorableDirections` (`score === 2`) and `marginalDirections` (`score === 1`).
 */
export function parseWindArcToDirections(rawArc = '') {
    const dirs = { N: 0, NE: 0, E: 0, SE: 0, S: 0, SW: 0, W: 0, NW: 0 };
    const clean = String(rawArc || '').toUpperCase().trim();
    if (!clean) {
        return { windDirections: {}, windDirectionsKnown: false, favorableDirections: [], marginalDirections: [] };
    }

    if (clean === 'ALL' || clean === '360' || clean.includes('ALL DIR')) {
        for (const c of COMPASS_8) dirs[c] = 2;
        return {
            windDirections: dirs,
            windDirectionsKnown: true,
            favorableDirections: [...COMPASS_8],
            marginalDirections: [],
        };
    }

    const mark16Index = (idx16, score = 2) => {
        const norm = ((idx16 % 16) + 16) % 16;
        if (norm % 2 === 0) {
            const c8 = COMPASS_8[norm / 2];
            dirs[c8] = Math.max(dirs[c8], score);
        } else {
            const left = COMPASS_8[((norm - 1) / 2) % 8];
            const right = COMPASS_8[((norm + 1) / 2) % 8];
            dirs[left] = Math.max(dirs[left], score);
            dirs[right] = Math.max(dirs[right], score);
        }
    };

    const segments = clean.split(/[,;/]+/).map((s) => s.trim()).filter(Boolean);
    let parsedAny = false;

    for (const seg of segments) {
        const parts = seg.split('-').map((p) => p.trim()).filter(Boolean);
        if (parts.length === 1) {
            const idx = COMPASS_16.indexOf(parts[0]);
            if (idx !== -1) {
                mark16Index(idx, 2);
                parsedAny = true;
            }
        } else if (parts.length >= 2) {
            const startIdx = COMPASS_16.indexOf(parts[0]);
            const endIdx = COMPASS_16.indexOf(parts[parts.length - 1]);
            if (startIdx !== -1 && endIdx !== -1) {
                const cwSteps = (endIdx - startIdx + 16) % 16;
                const ccwSteps = (startIdx - endIdx + 16) % 16;
                const stepDir = cwSteps <= ccwSteps ? 1 : -1;
                const totalSteps = Math.min(cwSteps, ccwSteps);

                for (let step = 0; step <= totalSteps; step++) {
                    const idx16 = (startIdx + step * stepDir + 16) % 16;
                    const isEndpoint = step === 0 || step === totalSteps;
                    if (isEndpoint && idx16 % 2 === 1 && totalSteps >= 2) {
                        const towardInside = step === 0 ? stepDir : -stepDir;
                        const innerStep = (idx16 + towardInside + 16) % 16;
                        const inner8 = COMPASS_8[(innerStep / 2) % 8];
                        const outerStep = (idx16 - towardInside + 16) % 16;
                        const outer8 = COMPASS_8[(outerStep / 2) % 8];
                        dirs[inner8] = Math.max(dirs[inner8], 2);
                        dirs[outer8] = Math.max(dirs[outer8], 1);
                    } else {
                        mark16Index(idx16, 2);
                    }
                }
                parsedAny = true;
            }
        }
    }

    const favorableDirections = parsedAny ? COMPASS_8.filter((c) => dirs[c] === 2) : [];
    const marginalDirections = parsedAny ? COMPASS_8.filter((c) => dirs[c] === 1) : [];

    return {
        windDirections: parsedAny ? dirs : {},
        windDirectionsKnown: parsedAny,
        favorableDirections,
        marginalDirections,
    };
}

function decodeHtmlEntities(str = '') {
    return str
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&uuml;/g, 'ü')
        .replace(/&ouml;/g, 'ö')
        .replace(/&auml;/g, 'ä')
        .replace(/&deg;/gi, '°');
}

function normalizeLaunchName(rawRemainder = '', prefix = 'TO') {
    let cleaned = decodeHtmlEntities(rawRemainder).trim();

    let regionSuffix = '';
    const stateMatch = cleaned.match(/,\s*([A-Z]{2,3})$/);
    if (stateMatch) {
        regionSuffix = stateMatch[1];
        cleaned = cleaned.slice(0, stateMatch.index).trim();
    }

    const rawParts = cleaned
        .split('_')
        .map((p) => p.replace(/^['"]+|['"]+$/g, '').trim())
        .filter(Boolean);

    const siteGroup = rawParts[0] || cleaned;
    let launchName = '';

    if (rawParts.length >= 2) {
        const tailParts = rawParts.slice(1).filter((p, idx, arr) => !(arr.length > 1 && /^\d{1,2}$/.test(p) && idx === 0));
        launchName = tailParts.join(' · ');
    }

    if (prefix === 'TH' && !/training/i.test(cleaned)) {
        launchName = launchName ? `${launchName} (Training Hill)` : 'Training Hill';
    }

    let displayName = launchName ? `${siteGroup} · ${launchName}` : siteGroup;
    if (regionSuffix) displayName += `, ${regionSuffix}`;

    return {
        name: displayName,
        siteGroup,
        launchName: launchName || null,
        stateCode: regionSuffix || null,
    };
}

/**
 * Clean full human-readable pilot notes from a ParaglidingSpots KMZ HTML description.
 * Strips `<script>`, `<style>`, photo galleries, XContest/Leonardo widgets, and footer attribution,
 * while preserving launch beta, hazards, airspace rules, radio frequencies, and XC route notes.
 */
export function extractRichDescriptionMetadata(descHtml = '') {
    const altMatch = descHtml.match(/\bH\s+(\d{1,5})\b/);
    const altMeters = altMatch ? parseInt(altMatch[1], 10) : 0;
    const altitude = altMeters > 0 ? Math.round(altMeters * 3.28084) : 0;

    const hdMatch = descHtml.match(/\bHD\s+(\d{1,5})\s*m?\b/i);
    const hdMeters = hdMatch ? parseInt(hdMatch[1], 10) : 0;
    const hdFeet = hdMeters > 0 ? Math.round(hdMeters * 3.28084) : 0;

    const ratingMatch = descHtml.match(/rating\s+(\d+)\/(\d+)/i);
    const siteRating = ratingMatch ? `${ratingMatch[1]}/${ratingMatch[2]}` : null;

    const regionMatch = descHtml.match(/Region:\s*([^<]+)/i);
    const regionRaw = regionMatch ? decodeHtmlEntities(regionMatch[1]).replace(/\s*-\s*$/, '').trim() : '';

    const countryMatch = descHtml.match(/Region:[^<]*-\s*<a[^>]*>([^<]+)<\/a>/i);
    const countryName = countryMatch ? decodeHtmlEntities(countryMatch[1]).trim() : '';

    const flightsMatch = descHtml.match(/See flights near this point\s*\[\s*(\d+)\s*\]/i);
    const flightCount = flightsMatch ? parseInt(flightsMatch[1], 10) : 0;

    const recordMatch = descHtml.match(/Site record\s*:\s*(?:<a[^>]*>)?\s*([\d.]+)\s*(?:&nbsp;|\s)*km/i);
    const siteRecordKm = recordMatch ? Number(parseFloat(recordMatch[1]).toFixed(1)) : null;

    const pgeMatch = descHtml.match(/paraglidingearth\.com\/(?:index\.php\?site=|en-html\/site\.php\?id=)(\d+)/i);
    const pgeSiteId = pgeMatch ? parseInt(pgeMatch[1], 10) : null;

    const pgsMatch = descHtml.match(/paraglidingspots\.com\/fb\.aspx\?id=(\d+)/i);
    const pgsSiteId = pgsMatch ? parseInt(pgsMatch[1], 10) : null;

    const updatedMatch = descHtml.match(/last update\s+(\d{1,2}\/\d{4})/i);
    const lastUpdated = updatedMatch ? updatedMatch[1] : null;

    const clubLinkMatch = descHtml.match(/Link to more information\s*:\s*<a\s+href=['"](https?:\/\/[^'"]+)['"]/i)
        || descHtml.match(/\bclub\s*:\s*(?:<a\s+href=['"])?(https?:\/\/[^\s'"<>]+)/i);
    const clubUrl = clubLinkMatch ? clubLinkMatch[1].replace(/[.,;)]+$/, '').trim() : null;

    // Extract clean short summary (first block before links/tables)
    const beforeLinks = descHtml.split(/<a\s+href=|<table\b/i)[0] || '';
    const shortLines = beforeLinks
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .split('\n')
        .map((l) => decodeHtmlEntities(l).trim())
        .filter((l) => l && !/^H\s+\d+$/i.test(l) && !/^rating\s+\d+\/\d+$/i.test(l) && !/^Update\s+\d/i.test(l));
    const description = shortLines.join(' ').replace(/\s+/g, ' ').trim().slice(0, 280);

    // Extract full cleaned pilot guide across the ENTIRE description (excluding scripts/styles/photo/meta widgets/footer)
    const stripped = descHtml
        .replace(/<script\b[\s\S]*?<\/script>/gi, '')
        .replace(/<style\b[\s\S]*?<\/style>/gi, '')
        // Strip photo gallery tables (`pgsimg.com`) and Region/Leonardo metadata tables
        .replace(/<table\b[^>]*>[\s\S]*?(?:pgsimg\.com|Region:|See flights near this point|windrose)[\s\S]*?<\/table>/gi, '\n')
        // Strip XContest boilerplate links & PGE "More information" footer
        .replace(/<a\b[^>]*>Direct link to www\.xcontest\.org flights<\/a>/gi, '')
        .replace(/<center>[\s\S]*?More information on ParaglidingEarth[\s\S]*?<\/center>/gi, '')
        // Strip footer coordinates & copyright
        .replace(/<hr\s*\/?>[\s\S]*$/i, '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, '\n')
        .replace(/<[^>]+>/g, ' ');

    const cleanedGuideLines = stripped
        .split('\n')
        .map((l) => decodeHtmlEntities(l).replace(/\s+/g, ' ').trim())
        .filter((l) => (
            l &&
            !/^H\s+\d+$/i.test(l) &&
            !/^rating\s+\d+\/\d+$/i.test(l) &&
            !/^Update\s+\d/i.test(l) &&
            !/^no further info found$/i.test(l)
        ));

    const rawNotes = cleanedGuideLines.join('\n').trim().slice(0, 4000);
    const fullLower = `${description}\n${rawNotes}`.toLowerCase();

    // Deterministic pilot metadata extraction (100% grounded in KMZ text)
    let usage = null;
    if (/\bfrequently used\b/.test(fullLower)) usage = 'frequent';
    else if (/\bregularly used\b|\bcommonly used\b/.test(fullLower)) usage = 'regular';
    else if (/\brarely used\b|\bseldom used\b|\boccasionally used\b/.test(fullLower)) usage = 'rare';

    let accessType = null;
    if (/\b4wd\b|\b4x4\b|\bhigh clearance\b/.test(fullLower)) accessType = '4wd';
    else if (/\bcable\s*car\b|\bgondola\b|\bchair\s*lift\b|\bski\s*lift\b/.test(fullLower)) accessType = 'lift';
    else if (/\broad access\b|\bdrive[- ]?up\b|\bshuttle\b|\bpaved road\b/.test(fullLower)) accessType = 'road';
    else if (/\bhike[- ]?(?:and|&)[- ]?fly\b|\bhike[- ]?up\b|\bwalk[- ]?up\b|\bfoot access\b|\btrail\b/.test(fullLower)) accessType = 'hike';

    let topLanding = null;
    if (/\bno\s+top\s*-?\s*land|\btop\s*-?\s*landing\s+(?:not|impossible|prohibited|forbidden)/.test(fullLower)) {
        topLanding = false;
    } else if (/\btop\s*-?\s*land(?:ing)?\b/.test(fullLower)) {
        topLanding = true;
    }

    // Extract VHF / 2m / USHPA radio frequencies (e.g. "147.495 MHz", "146.52 MHz", "151.925 MHz")
    const freqMatches = [...`${description}\n${rawNotes}`.matchAll(/\b(1[3-7]\d\.\d{2,3})\s*(?:MHz|mhz)?\b/g)];
    const radioFreqs = [...new Set(freqMatches.map((m) => `${m[1]} MHz`))].slice(0, 4);

    return {
        altitude,
        hdFeet,
        siteRating,
        region: regionRaw,
        countryName,
        flightCount,
        siteRecordKm,
        pgeSiteId,
        pgsSiteId,
        lastUpdated,
        clubUrl,
        usage,
        accessType,
        topLanding,
        radioFreqs,
        description,
        rawNotes,
    };
}

function readKmlFromInput(inputPath) {
    const ext = path.extname(inputPath).toLowerCase();
    if (ext === '.kml') {
        return fs.readFileSync(inputPath, 'utf-8');
    }
    return execFileSync('unzip', ['-p', inputPath, '*.kml'], {
        maxBuffer: 80 * 1024 * 1024,
        encoding: 'utf-8',
    });
}

function computeSourceHash(text = '') {
    return crypto.createHash('sha256').update(text).digest('hex').slice(0, 12);
}

function parseKmlSites(kmlText) {
    const placemarks = kmlText.match(/<(?:kml:)?Placemark\b[\s\S]*?<\/(?:kml:)?Placemark>/g) || [];
    const launches = [];
    const landingZones = [];
    const guidesById = new Map();

    for (const pm of placemarks) {
        const nameMatch = pm.match(/<(?:kml:)?name>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/(?:kml:)?name>/);
        const descMatch = pm.match(/<(?:kml:)?description>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/(?:kml:)?description>/);
        const coordMatch = pm.match(/<(?:kml:)?coordinates>([\s\S]*?)<\/(?:kml:)?coordinates>/);
        if (!nameMatch || !coordMatch) continue;

        const rawName = decodeHtmlEntities(nameMatch[1]).trim();
        const descHtml = descMatch ? descMatch[1] : '';
        const [lngStr, latStr] = coordMatch[1].trim().split(',');
        const lat = parseFloat(latStr);
        const lng = parseFloat(lngStr);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

        if (/^LZ(?:-HG)?\b/i.test(rawName)) {
            const { altitude } = extractRichDescriptionMetadata(descHtml);
            landingZones.push({
                name: rawName.replace(/^LZ(?:-HG)?\s*/i, '').trim() || 'LZ',
                lat: Number(lat.toFixed(5)),
                lng: Number(lng.toFixed(5)),
                altitude,
            });
            continue;
        }

        const headerMatch = rawName.match(/^(TO[CW]?|TH)(-HG)?\s*\(([^)]+)\)\s*(.+)$/);
        if (!headerMatch) continue;

        const [, basePrefix, hgSuffix, windArcRaw, remainder] = headerMatch;
        const isHgOnly = Boolean(hgSuffix);
        const windArc = windArcRaw.trim();
        const {
            windDirections,
            windDirectionsKnown,
            favorableDirections,
            marginalDirections,
        } = parseWindArcToDirections(windArc);
        const { name, siteGroup, launchName, stateCode } = normalizeLaunchName(remainder, basePrefix);
        const meta = extractRichDescriptionMetadata(descHtml);

        const descLower = `${meta.description} ${rawName}`.toLowerCase();
        const isCoastal = basePrefix === 'TOC' || descLower.includes('soaring') || descLower.includes('coastal') || descLower.includes('dune');
        const isThermal = basePrefix === 'TO' && (descLower.includes('thermal') || descLower.includes('xc') || meta.altitude >= 900);
        const isWinch = basePrefix === 'TOW';
        const isTrainingHill = basePrefix === 'TH' || /training\s*hill/i.test(descLower);

        const countryCode = /usa|united states/i.test(meta.countryName)
            ? 'US'
            : /canada/i.test(meta.countryName)
                ? 'CA'
                : /mexico/i.test(meta.countryName)
                    ? 'MX'
                    : (meta.countryName.slice(0, 2).toUpperCase() || '');

        const id = `pgs_${lat.toFixed(4)}_${lng.toFixed(4)}`;
        const hasGuide = meta.rawNotes.length >= 40;

        if (hasGuide) {
            guidesById.set(id, {
                rawNotes: meta.rawNotes,
                sourceHash: computeSourceHash(meta.rawNotes),
            });
        }

        launches.push({
            id,
            name,
            siteGroup,
            ...(launchName ? { launchName } : {}),
            lat: Number(lat.toFixed(5)),
            lng: Number(lng.toFixed(5)),
            altitude: meta.altitude,
            ...(meta.hdFeet > 0 ? { verticalDropFt: meta.hdFeet } : {}),
            country: countryCode,
            ...(meta.region ? { region: meta.region } : stateCode ? { region: stateCode } : {}),
            description: meta.description || `${basePrefix === 'TOC' ? 'Coastal soaring' : basePrefix === 'TH' ? 'Training hill' : 'Mountain'} launch site (ParaglidingSpots).`,
            source: 'paraglidingspots',
            windArc,
            windDirectionsKnown,
            favorableDirections,
            ...(marginalDirections.length > 0 ? { marginalDirections } : {}),
            windDirections,
            ...(meta.siteRating ? { siteRating: meta.siteRating } : {}),
            ...(meta.flightCount > 0 ? { flightCount: meta.flightCount } : {}),
            ...(meta.siteRecordKm != null ? { siteRecordKm: meta.siteRecordKm } : {}),
            ...(meta.usage ? { usage: meta.usage } : {}),
            ...(meta.accessType ? { accessType: meta.accessType } : {}),
            ...(meta.topLanding !== null ? { topLanding: meta.topLanding } : {}),
            ...(meta.radioFreqs.length > 0 ? { radioFreqs: meta.radioFreqs } : {}),
            ...(meta.clubUrl ? { clubUrl: meta.clubUrl } : {}),
            ...(meta.pgeSiteId ? { pgeSiteId: meta.pgeSiteId } : {}),
            ...(meta.pgsSiteId ? { pgsSiteId: meta.pgsSiteId } : {}),
            ...(meta.lastUpdated ? { lastUpdated: meta.lastUpdated } : {}),
            ...(hasGuide ? { hasGuide: true } : {}),
            siteTypes: {
                paragliding: !isHgOnly,
                hanggliding: isHgOnly || descLower.includes('hangglid') || descLower.includes('hang glid'),
                thermaling: isThermal,
                ridgeSoaring: isCoastal || isTrainingHill,
                winch: isWinch,
                ...(isTrainingHill ? { trainingHill: true } : {}),
            },
        });
    }

    // Attach nearest LZ within 6 km to each launch
    for (const site of launches) {
        let bestLz = null;
        let bestDist = 6.0;
        for (const lz of landingZones) {
            if (Math.abs(lz.lat - site.lat) > 0.08 || Math.abs(lz.lng - site.lng) > 0.1) continue;
            const d = haversineKm(site.lat, site.lng, lz.lat, lz.lng);
            if (d < bestDist) {
                bestDist = d;
                bestLz = lz;
            }
        }
        if (bestLz) {
            site.nearestLz = {
                name: bestLz.name,
                lat: bestLz.lat,
                lng: bestLz.lng,
                altitude: bestLz.altitude,
                distanceKm: Number(bestDist.toFixed(2)),
            };
            if (!site.verticalDropFt && site.altitude > 0 && bestLz.altitude > 0 && site.altitude > bestLz.altitude) {
                site.verticalDropFt = site.altitude - bestLz.altitude;
            }
        }
    }

    return { launches, landingZonesCount: landingZones.length, guidesById };
}

function mergeCatalog(primaryLists) {
    const merged = [];
    for (const list of primaryLists) {
        for (const site of list) {
            if (!site?.name || !Number.isFinite(site.lat) || !Number.isFinite(site.lng)) continue;
            // Ensure favorableDirections & marginalDirections are populated even for curated/OSM sites
            if (!Array.isArray(site.favorableDirections) && site.windDirections) {
                site.favorableDirections = COMPASS_8.filter((c) => Number(site.windDirections[c]) === 2);
                const marg = COMPASS_8.filter((c) => Number(site.windDirections[c]) === 1);
                if (marg.length > 0) site.marginalDirections = marg;
            }
            const dup = merged.some((m) => {
                const distKm = haversineKm(m.lat, m.lng, site.lat, site.lng);
                if (distKm < 0.06) return true;
                if (m.name.toLowerCase() === site.name.toLowerCase() && distKm < 1.5) return true;
                return false;
            });
            if (!dup) merged.push(site);
        }
    }
    return merged;
}

function main() {
    const inputPath = process.argv.slice(2).find((a) => !a.startsWith('--'));
    if (!inputPath) {
        console.error('Usage: node scripts/import-kmz.mjs <path-to-paraglidingspots.kmz>');
        process.exit(1);
    }
    const resolvedInput = path.resolve(inputPath);
    if (!fs.existsSync(resolvedInput)) {
        console.error(`File not found: ${resolvedInput}`);
        process.exit(1);
    }

    console.log(`[import-kmz] Reading ${path.basename(resolvedInput)}…`);
    const kmlText = readKmlFromInput(resolvedInput);
    const { launches, landingZonesCount, guidesById } = parseKmlSites(kmlText);
    const verifiedCount = launches.filter((s) => s.windDirectionsKnown).length;
    console.log(`[import-kmz] Parsed ${launches.length} launches (${verifiedCount} wind-verified), ${landingZonesCount} LZs, & ${guidesById.size} site guides.`);

    const existing = fs.existsSync(CATALOG_PATH)
        ? (JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf-8')).sites || [])
            .filter((s) => s.source && s.source !== 'curated')
        : [];
    const curated = fs.existsSync(FALLBACK_PATH)
        ? JSON.parse(fs.readFileSync(FALLBACK_PATH, 'utf-8')).map((s) => ({
            ...s,
            source: 'curated',
            windDirectionsKnown: true,
        }))
        : [];

    const filteredCurated = curated.filter((c) => {
        if (/fort funston/i.test(c.name)) return true;
        const cLower = c.name.toLowerCase();
        const coveredByGranularKmz = launches.some((k) => {
            if (!k.siteTypes?.paragliding) return false;
            const d = haversineKm(k.lat, k.lng, c.lat, c.lng);
            if (d < 1.2) return true;
            if (d < 2.6 && k.siteGroup) {
                const groupWords = k.siteGroup.toLowerCase().split(/\s+/).filter((w) => w.length >= 4);
                return groupWords.some((w) => cLower.includes(w));
            }
            return false;
        });
        return !coveredByGranularKmz;
    });

    const merged = mergeCatalog([filteredCurated, launches, existing]);

    const sourceCounts = {};
    const fieldStats = { radio: 0, access: 0, record: 0, topLanding: 0, pgeId: 0, clubUrl: 0 };
    for (const s of merged) {
        const src = s.source || 'curated';
        sourceCounts[src] = (sourceCounts[src] || 0) + 1;
        if (s.radioFreqs?.length) fieldStats.radio++;
        if (s.accessType) fieldStats.access++;
        if (s.siteRecordKm != null) fieldStats.record++;
        if (s.topLanding !== undefined) fieldStats.topLanding++;
        if (s.pgeSiteId) fieldStats.pgeId++;
        if (s.clubUrl) fieldStats.clubUrl++;
    }

    const catalogOutput = {
        generatedAt: new Date().toISOString(),
        attribution: 'Launch catalog compiled from ParaglidingSpots.com (community non-profit), OpenStreetMap contributors (ODbL), ParaglidingEarth (CC BY-SA 3.0), and curated pilot records.',
        count: merged.length,
        sources: sourceCounts,
        sites: merged,
    };

    fs.writeFileSync(CATALOG_PATH, JSON.stringify(catalogOutput), 'utf-8');
    const catalogKb = Math.round(fs.statSync(CATALOG_PATH).size / 1024);

    // Non-destructively merge `server/data/siteGuides.json`, preserving Phase 2 AI enrichments when sourceHash matches
    const existingGuides = fs.existsSync(GUIDES_PATH)
        ? (JSON.parse(fs.readFileSync(GUIDES_PATH, 'utf-8')).guides || {})
        : {};

    const mergedGuides = { ...existingGuides };
    for (const [id, fresh] of guidesById.entries()) {
        const prev = existingGuides[id];
        if (prev && prev.sourceHash === fresh.sourceHash) {
            mergedGuides[id] = { ...prev, rawNotes: fresh.rawNotes };
        } else {
            mergedGuides[id] = fresh;
        }
    }

    const guideIds = Object.keys(mergedGuides);
    const enrichedCount = guideIds.filter((id) => Boolean(mergedGuides[id]?.enrichedAt)).length;
    const guidesOutput = {
        generatedAt: new Date().toISOString(),
        count: guideIds.length,
        enrichedCount,
        guides: mergedGuides,
    };
    fs.writeFileSync(GUIDES_PATH, JSON.stringify(guidesOutput), 'utf-8');
    const guidesKb = Math.round(fs.statSync(GUIDES_PATH).size / 1024);

    console.log(`✅ Wrote ${merged.length} launches (${catalogKb} KB) to ${path.relative(ROOT, CATALOG_PATH)}`);
    console.log(`✅ Wrote ${guideIds.length} site guides (${guidesKb} KB, ${enrichedCount} AI-enriched) to ${path.relative(ROOT, GUIDES_PATH)}`);
    console.log('   Sources:', sourceCounts);
    console.log('   Rich metadata:', fieldStats);
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
    main();
}
