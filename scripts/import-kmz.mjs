#!/usr/bin/env node
/**
 * SkyPilot Extendable KMZ Launch Catalog Importer (`npm run import:kmz -- <file.kmz>`)
 *
 * Parses ParaglidingSpots.com `.kmz` (or `.kml`) regional/world archives into SkyPilot's
 * normalized local database (`server/data/sitesCatalog.json`), preserving:
 * - Granular sub-launches (e.g., Ed Levin 300 / 600 / 1750, Mussel Rock Walker's / Lemmings / Tomcat)
 * - Exact 16-point compass wind arcs (`windArc`) mapped cleanly onto 8-point `windDirections` (0/1/2)
 * - Launch elevation (ft ASL), site type flags (TO/TOC/TOW/TH/-HG), region, rating, clean notes
 * - Automatic nearest Landing Zone (`nearestLz`) matching & vertical drop (`verticalDropFt`)
 *
 * Non-destructive & extendable: running again with another regional KMZ (e.g. Europe, Asia, World)
 * merges cleanly with existing sites in `server/data/sitesCatalog.json` and curated overrides.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const FALLBACK_PATH = path.join(ROOT, 'server/data/fallbackSites.json');
const CATALOG_PATH = path.join(ROOT, 'server/data/sitesCatalog.json');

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
 * into SkyPilot's canonical 8-point `{ N, NE, E, SE, S, SW, W, NW }` (0 / 1 / 2) map.
 */
export function parseWindArcToDirections(rawArc = '') {
    const dirs = { N: 0, NE: 0, E: 0, SE: 0, S: 0, SW: 0, W: 0, NW: 0 };
    const clean = String(rawArc || '').toUpperCase().trim();
    if (!clean) return { windDirections: {}, windDirectionsKnown: false };

    if (clean === 'ALL' || clean === '360' || clean.includes('ALL DIR')) {
        for (const c of COMPASS_8) dirs[c] = 2;
        return { windDirections: dirs, windDirectionsKnown: true };
    }

    const mark16Index = (idx16, score = 2) => {
        const norm = ((idx16 % 16) + 16) % 16;
        if (norm % 2 === 0) {
            const c8 = COMPASS_8[norm / 2];
            dirs[c8] = Math.max(dirs[c8], score);
        } else {
            // Intermediate 16-point heading (e.g. WSW between SW and W)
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
                // Sweep shortest arc between the two compass points (<= 180 deg = 8 steps)
                const cwSteps = (endIdx - startIdx + 16) % 16;
                const ccwSteps = (startIdx - endIdx + 16) % 16;
                const stepDir = cwSteps <= ccwSteps ? 1 : -1;
                const totalSteps = Math.min(cwSteps, ccwSteps);

                for (let step = 0; step <= totalSteps; step++) {
                    const idx16 = (startIdx + step * stepDir + 16) % 16;
                    const isEndpoint = step === 0 || step === totalSteps;
                    // Intermediate 16-point endpoints on a wide arc mark outer neighbor as marginal (1)
                    // while inner/exact cardinals are ideal (2).
                    if (isEndpoint && idx16 % 2 === 1 && totalSteps >= 2) {
                        const prevStep = (idx16 - stepDir + 16) % 16;
                        const inner8 = COMPASS_8[(prevStep / 2) % 8];
                        const outerStep = (idx16 + stepDir + 16) % 16;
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

    return {
        windDirections: parsedAny ? dirs : {},
        windDirectionsKnown: parsedAny,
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
        .replace(/&auml;/g, 'ä');
}

/**
 * Turn raw KMZ titles like:
 *   "TO (WSW-SW) Ed Levin_'1750', CA"  -> name: "Ed Levin · 1750, CA", siteGroup: "Ed Levin", launchName: "1750"
 *   "TO (W-S) Ed Levin_2_'600', CA"    -> name: "Ed Levin · 600, CA",  siteGroup: "Ed Levin", launchName: "600"
 *   "TOC (W-SW) Mussel Rock_Dumps_Walker's (Walker)" -> name: "Mussel Rock · Walker's (Dumps)"
 */
function normalizeLaunchName(rawRemainder = '', prefix = 'TO') {
    let cleaned = decodeHtmlEntities(rawRemainder).trim();

    // Extract trailing state/province code like ", CA" or ", UT"
    let regionSuffix = '';
    const stateMatch = cleaned.match(/,\s*([A-Z]{2,3})$/);
    if (stateMatch) {
        regionSuffix = stateMatch[1];
        cleaned = cleaned.slice(0, stateMatch.index).trim();
    }

    // Split underscore-delimited hierarchy (`Site_SubLaunch` or `Site_2_'600'`)
    const rawParts = cleaned
        .split('_')
        .map((p) => p.replace(/^['"]+|['"]+$/g, '').trim())
        .filter(Boolean);

    let siteGroup = rawParts[0] || cleaned;
    let launchName = '';

    if (rawParts.length >= 2) {
        // Drop purely numeric ordering artifacts like "_2_" or "_3_" when a descriptive launch name follows
        const tailParts = rawParts.slice(1).filter((p, idx, arr) => !(arr.length > 1 && /^\d{1,2}$/.test(p) && idx === 0));
        launchName = tailParts.join(' · ');
    }

    // Add Training Hill marker cleanly when prefix is TH and not already stated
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

function extractDescriptionFields(descHtml = '') {
    const altMatch = descHtml.match(/\bH\s+(\d{1,5})\b/);
    const altMeters = altMatch ? parseInt(altMatch[1], 10) : 0;
    const altitude = altMeters > 0 ? Math.round(altMeters * 3.28084) : 0;

    const ratingMatch = descHtml.match(/rating\s+(\d+)\/(\d+)/i);
    const siteRating = ratingMatch ? `${ratingMatch[1]}/${ratingMatch[2]}` : null;

    const regionMatch = descHtml.match(/Region:\s*([^<]+)/i);
    const regionRaw = regionMatch ? decodeHtmlEntities(regionMatch[1]).replace(/\s*-\s*$/, '').trim() : '';

    const countryMatch = descHtml.match(/Region:[^<]*-\s*<a[^>]*>([^<]+)<\/a>/i);
    const countryName = countryMatch ? decodeHtmlEntities(countryMatch[1]).trim() : '';

    const flightsMatch = descHtml.match(/See flights near this point\s*\[\s*(\d+)\s*\]/i);
    const flightCount = flightsMatch ? parseInt(flightsMatch[1], 10) : 0;

    // Extract clean pilot notes before the XContest link / HTML table bloat
    const beforeLinks = descHtml.split(/<a\s+href=|<table\b/i)[0] || '';
    const noteLines = beforeLinks
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .split('\n')
        .map((l) => decodeHtmlEntities(l).trim())
        .filter((l) => l && !/^H\s+\d+$/i.test(l) && !/^rating\s+\d+\/\d+$/i.test(l) && !/^Update\s+\d/i.test(l));

    const description = noteLines.join(' ').replace(/\s+/g, ' ').trim().slice(0, 280);

    return { altitude, siteRating, region: regionRaw, countryName, flightCount, description };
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

function parseKmlSites(kmlText) {
    const placemarks = kmlText.match(/<(?:kml:)?Placemark\b[\s\S]*?<\/(?:kml:)?Placemark>/g) || [];
    const launches = [];
    const landingZones = [];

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

        // Landing Zones (`LZ ...`)
        if (/^LZ(?:-HG)?\b/i.test(rawName)) {
            const { altitude } = extractDescriptionFields(descHtml);
            landingZones.push({
                name: rawName.replace(/^LZ(?:-HG)?\s*/i, '').trim() || 'LZ',
                lat: Number(lat.toFixed(5)),
                lng: Number(lng.toFixed(5)),
                altitude,
            });
            continue;
        }

        // Launch sites: TO, TOC, TOW, TH (with optional -HG suffix) + explicit `(WIND_ARC)`
        const headerMatch = rawName.match(/^(TO[CW]?|TH)(-HG)?\s*\(([^)]+)\)\s*(.+)$/);
        if (!headerMatch) continue;

        const [, basePrefix, hgSuffix, windArcRaw, remainder] = headerMatch;
        const isHgOnly = Boolean(hgSuffix);
        const windArc = windArcRaw.trim();
        const { windDirections, windDirectionsKnown } = parseWindArcToDirections(windArc);
        const { name, siteGroup, launchName, stateCode } = normalizeLaunchName(remainder, basePrefix);
        const { altitude, siteRating, region, countryName, flightCount, description } = extractDescriptionFields(descHtml);

        const descLower = `${description} ${rawName}`.toLowerCase();
        const isCoastal = basePrefix === 'TOC' || descLower.includes('soaring') || descLower.includes('coastal') || descLower.includes('dune');
        const isThermal = basePrefix === 'TO' && (descLower.includes('thermal') || descLower.includes('xc') || altitude >= 900);
        const isWinch = basePrefix === 'TOW';

        const countryCode = /usa|united states/i.test(countryName)
            ? 'US'
            : /canada/i.test(countryName)
                ? 'CA'
                : /mexico/i.test(countryName)
                    ? 'MX'
                    : (countryName.slice(0, 2).toUpperCase() || '');

        launches.push({
            id: `pgs_${lat.toFixed(4)}_${lng.toFixed(4)}`,
            name,
            siteGroup,
            ...(launchName ? { launchName } : {}),
            lat: Number(lat.toFixed(5)),
            lng: Number(lng.toFixed(5)),
            altitude,
            country: countryCode,
            ...(region ? { region } : stateCode ? { region: stateCode } : {}),
            description: description || `${basePrefix === 'TOC' ? 'Coastal soaring' : basePrefix === 'TH' ? 'Training hill' : 'Mountain'} launch site (ParaglidingSpots).`,
            source: 'paraglidingspots',
            windArc,
            windDirectionsKnown,
            windDirections,
            ...(siteRating ? { siteRating } : {}),
            ...(flightCount > 0 ? { flightCount } : {}),
            siteTypes: {
                paragliding: !isHgOnly,
                hanggliding: isHgOnly || descLower.includes('hangglid') || descLower.includes('hang glid'),
                thermaling: isThermal,
                ridgeSoaring: isCoastal || basePrefix === 'TH',
                winch: isWinch,
            },
        });
    }

    // Attach nearest LZ within 6 km to each launch (gives vertical drop & LZ coords for free!)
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
            if (site.altitude > 0 && bestLz.altitude > 0 && site.altitude > bestLz.altitude) {
                site.verticalDropFt = site.altitude - bestLz.altitude;
            }
        }
    }

    return { launches, landingZonesCount: landingZones.length };
}

function mergeCatalog(primaryLists) {
    const merged = [];
    for (const list of primaryLists) {
        for (const site of list) {
            if (!site?.name || !Number.isFinite(site.lat) || !Number.isFinite(site.lng)) continue;
            const dup = merged.some((m) => {
                const distKm = haversineKm(m.lat, m.lng, site.lat, site.lng);
                // Preserve distinct sub-launches (e.g. Ed Levin 300/600/1750, Mussel Rock Walker's/Lemmings)
                // Only collapse when virtually identical spot (< 60m) OR identical name within 1.5 km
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
    const { launches, landingZonesCount } = parseKmlSites(kmlText);
    const verifiedCount = launches.filter((s) => s.windDirectionsKnown).length;
    console.log(`[import-kmz] Parsed ${launches.length} launches (${verifiedCount} wind-verified) & ${landingZonesCount} landing zones.`);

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

    // Prefer granular KMZ launches over coarse generic duplicates for multi-launch hills (like Ed Levin / Mussel Rock),
    // while keeping curated sites that aren't already represented by a nearby KMZ launch (e.g., Fort Funston PG flag, international spots).
    const filteredCurated = curated.filter((c) => {
        // Keep Fort Funston curated override so PG pilots see it even though KMZ marks it TOC-HG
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

    // Priority: Curated overrides (e.g., Fort Funston + non-overlapping international spots) -> Newly imported KMZ -> Existing non-curated catalog (OSM/Europe/PGE)
    const merged = mergeCatalog([filteredCurated, launches, existing]);

    const sourceCounts = {};
    for (const s of merged) {
        const src = s.source || 'curated';
        sourceCounts[src] = (sourceCounts[src] || 0) + 1;
    }

    const output = {
        generatedAt: new Date().toISOString(),
        attribution: 'Launch catalog compiled from ParaglidingSpots.com (community non-profit), OpenStreetMap contributors (ODbL), ParaglidingEarth (CC BY-SA 3.0), and curated pilot records.',
        count: merged.length,
        sources: sourceCounts,
        sites: merged,
    };

    // Write compact JSON (no 2-space indent bloat -> keeps file size lean & startup instant!)
    fs.writeFileSync(CATALOG_PATH, JSON.stringify(output), 'utf-8');
    const sizeKb = Math.round(fs.statSync(CATALOG_PATH).size / 1024);
    console.log(`✅ Wrote ${merged.length} launches (${sizeKb} KB) to ${path.relative(ROOT, CATALOG_PATH)}`);
    console.log('   Sources:', sourceCounts);
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
    main();
}
