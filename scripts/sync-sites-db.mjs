#!/usr/bin/env node
/**
 * SkyPilot Open-Data Launch Catalog Sync (`npm run sync:sites`)
 *
 * Builds a compact, verified static launch database (`server/data/sitesCatalog.json`)
 * from documented, open-licensed public sources so SkyPilot resolves launches in ~2ms
 * with real 8-point wind directions — even when upstream APIs are under maintenance.
 *
 * Sources (all open-licensed with attribution):
 * 1. Curated verified catalog (`server/data/fallbackSites.json`) — highest priority
 * 2. ParaglidingEarth Public API (`CC BY-SA 3.0`) — auto-ingested whenever online
 * 3. OpenStreetMap Overpass API (`ODbL`) — `sport=free_flying` launches with explicit wind tags
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const FALLBACK_PATH = path.join(ROOT, 'server/data/fallbackSites.json');
const OUTPUT_PATH = path.join(ROOT, 'server/data/sitesCatalog.json');

const CARDINALS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

// Primary regions for initial fast sync; pass `--countries=us,fr,ch,de,es,it,at,gb,ca,au,nz,br,mx,in` to expand
const DEFAULT_COUNTRIES = ['us', 'ca', 'fr', 'ch', 'de', 'at', 'it', 'es', 'gb'];

// Regional Overpass bounding boxes [south, west, north, east] for fast, reliable queries
const OSM_REGIONS = [
    { name: 'US-West', bbox: '31.5,-125.0,49.0,-102.0' },
    { name: 'US-East', bbox: '25.0,-102.0,47.5,-66.5' },
    { name: 'Alps-WestEurope', bbox: '42.0,-5.5,51.5,17.0' },
];

function haversineKm(lat1, lng1, lat2, lng2) {
    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLng = ((lng2 - lng1) * Math.PI) / 180;
    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function hasValidWindDirections(dirs) {
    if (!dirs || typeof dirs !== 'object') return false;
    return CARDINALS.some((c) => Number(dirs[c]) >= 1);
}

function parseOsmWindDirectionsStrict(tags = {}) {
    const dirs = { N: 0, NE: 0, E: 0, SE: 0, S: 0, SW: 0, W: 0, NW: 0 };
    let found = false;

    for (const c of CARDINALS) {
        const val = String(tags[`free_flying:wind_direction:${c}`] || tags[`wind:${c}`] || '').toLowerCase();
        if (val === 'yes' || val === 'good' || val === '2') {
            dirs[c] = 2;
            found = true;
        } else if (val === 'marginal' || val === '1') {
            dirs[c] = 1;
            found = true;
        }
    }

    const rawDir = tags['free_flying:wind_direction'] || tags['wind_direction'] || tags['direction'];
    if (typeof rawDir === 'string' && rawDir.trim()) {
        const tokens = rawDir.toUpperCase().split(/[,;/\s-]+/).map((s) => s.trim());
        for (const t of tokens) {
            if (t in dirs) {
                dirs[t] = 2;
                found = true;
            }
        }
    }

    return found ? dirs : null;
}

async function fetchParaglidingEarthCountries(countries) {
    const sites = [];
    for (const iso of countries) {
        const url = `https://paragliding.earth/api/geojson/getCountrySites.php?iso=${encodeURIComponent(iso)}&style=detailled`;
        try {
            const res = await fetch(url, {
                headers: { 'User-Agent': 'SkyPilot-CatalogSync/1.0', Accept: 'application/json' },
                signal: AbortSignal.timeout(6000),
            });
            if (!res.ok) {
                console.warn(`[sync-sites] ParaglidingEarth (${iso}) returned HTTP ${res.status} — skipping PGE for now.`);
                if (res.status === 503 || res.status === 403) break; // Maintenance mode — stop immediately
                continue;
            }
            const data = await res.json();
            const features = Array.isArray(data?.features) ? data.features : [];
            for (const f of features) {
                const p = f.properties || {};
                const [lng, lat] = f.geometry?.coordinates || [];
                if (!Number.isFinite(lat) || !Number.isFinite(lng) || !p.name) continue;
                const dirs = {
                    N: parseInt(p.N || '0', 10) || 0,
                    NE: parseInt(p.NE || '0', 10) || 0,
                    E: parseInt(p.E || '0', 10) || 0,
                    SE: parseInt(p.SE || '0', 10) || 0,
                    S: parseInt(p.S || '0', 10) || 0,
                    SW: parseInt(p.SW || '0', 10) || 0,
                    W: parseInt(p.W || '0', 10) || 0,
                    NW: parseInt(p.NW || '0', 10) || 0,
                };
                sites.push({
                    name: String(p.name).trim(),
                    lat: Number(lat.toFixed(5)),
                    lng: Number(lng.toFixed(5)),
                    altitude: Math.round((parseInt(p.takeoff_altitude || '0', 10) || 0) * 3.28084),
                    country: (p.countryCode || iso).toUpperCase(),
                    description: String(p.takeoff_description || '').slice(0, 280),
                    source: 'paraglidingearth',
                    windDirectionsKnown: hasValidWindDirections(dirs),
                    siteTypes: {
                        paragliding: p.paragliding === '1' || p.paragliding === undefined,
                        hanggliding: p.hanggliding === '1',
                        thermaling: p.thermals === '1',
                        ridgeSoaring: p.soaring === '1',
                        winch: p.winch === '1',
                    },
                    windDirections: dirs,
                });
            }
            console.log(`[sync-sites] ParaglidingEarth (${iso}): imported ${features.length} sites`);
        } catch (err) {
            console.warn(`[sync-sites] ParaglidingEarth (${iso}) unreachable (${err.message}) — skipping PGE for now.`);
            break;
        }
    }
    return sites;
}

async function fetchOsmTaggedTakeoffs() {
    const sites = [];
    for (const region of OSM_REGIONS) {
        // Pull ONLY takeoffs that explicitly include wind direction tags so every catalog entry is verified!
        const query = `[out:json][timeout:18];(
            nwr["sport"="free_flying"]["free_flying:site"!="landing"]["free_flying:wind_direction"](${region.bbox});
            nwr["sport"="free_flying"]["free_flying:site"!="landing"]["direction"](${region.bbox});
            nwr["sport"="free_flying"]["free_flying:site"!="landing"]["free_flying:wind_direction:N"](${region.bbox});
            nwr["sport"="free_flying"]["free_flying:site"!="landing"]["free_flying:wind_direction:S"](${region.bbox});
            nwr["sport"="free_flying"]["free_flying:site"!="landing"]["free_flying:wind_direction:E"](${region.bbox});
            nwr["sport"="free_flying"]["free_flying:site"!="landing"]["free_flying:wind_direction:W"](${region.bbox});
        );out center tags;`;

        try {
            const res = await fetch('https://overpass-api.de/api/interpreter', {
                method: 'POST',
                headers: {
                    'User-Agent': 'SkyPilot-CatalogSync/1.0',
                    'Content-Type': 'application/x-www-form-urlencoded',
                    Accept: 'application/json',
                },
                body: `data=${encodeURIComponent(query)}`,
                signal: AbortSignal.timeout(20000),
            });
            if (!res.ok) {
                console.warn(`[sync-sites] OSM Overpass (${region.name}) returned HTTP ${res.status}`);
                continue;
            }
            const data = await res.json();
            const elements = Array.isArray(data?.elements) ? data.elements : [];
            let added = 0;
            for (const el of elements) {
                const tags = el.tags || {};
                if (tags['free_flying:site'] === 'landing' || tags.site === 'landing') continue;
                const lat = el.lat ?? el.center?.lat;
                const lng = el.lon ?? el.center?.lon;
                const name = String(tags.name || tags['name:en'] || '').trim();
                const windDirections = parseOsmWindDirectionsStrict(tags);
                if (!Number.isFinite(lat) || !Number.isFinite(lng) || !name || !windDirections) continue;

                const eleM = parseFloat(tags.ele || tags.altitude || '0');
                const altitude = Number.isFinite(eleM) && eleM > 0 ? Math.round(eleM * 3.28084) : 0;

                sites.push({
                    name,
                    lat: Number(lat.toFixed(5)),
                    lng: Number(lng.toFixed(5)),
                    altitude,
                    country: tags['addr:country'] || '',
                    description: String(tags.description || tags.note || tags['free_flying:description'] || '').slice(0, 240),
                    source: 'openstreetmap',
                    windDirectionsKnown: true,
                    siteTypes: {
                        paragliding: tags['free_flying:paragliding'] !== 'no',
                        hanggliding: tags['free_flying:hanggliding'] === 'yes',
                        thermaling: tags['free_flying:thermaling'] === 'yes' || altitude > 1000,
                        ridgeSoaring: tags['free_flying:soaring'] === 'yes' || altitude <= 1200,
                        winch: tags['free_flying:winch'] === 'yes',
                    },
                    windDirections,
                });
                added++;
            }
            console.log(`[sync-sites] OSM (${region.name}): imported ${added} wind-verified launches`);
        } catch (err) {
            console.warn(`[sync-sites] OSM (${region.name}) failed: ${err.message}`);
        }
    }
    return sites;
}

function deduplicateSites(lists) {
    const merged = [];
    for (const list of lists) {
        for (const site of list) {
            if (!site?.name || !Number.isFinite(site.lat) || !Number.isFinite(site.lng)) continue;
            const exists = merged.some((m) => {
                const distKm = haversineKm(m.lat, m.lng, site.lat, site.lng);
                // Preserve distinct sub-launches (e.g., Ed Levin 300/600/1750, Mussel Rock sub-launches)
                if (distKm < 0.06) return true;
                if (m.name.toLowerCase() === site.name.toLowerCase() && distKm < 1.5) return true;
                return false;
            });

            if (!exists) {
                merged.push(site);
            }
        }
    }
    return merged;
}

async function main() {
    const curated = JSON.parse(fs.readFileSync(FALLBACK_PATH, 'utf-8')).map((s) => ({
        ...s,
        source: 'curated',
        windDirectionsKnown: hasValidWindDirections(s.windDirections),
    }));

    const existing = fs.existsSync(OUTPUT_PATH)
        ? JSON.parse(fs.readFileSync(OUTPUT_PATH, 'utf-8')).sites || []
        : [];
    const existingPgs = existing.filter((s) => s.source === 'paraglidingspots');
    const existingOther = existing.filter((s) => s.source && s.source !== 'paraglidingspots' && s.source !== 'curated');

    const countriesArg = process.argv.find((a) => a.startsWith('--countries='));
    const countries = countriesArg
        ? countriesArg.split('=')[1].split(',').map((c) => c.trim().toLowerCase()).filter(Boolean)
        : DEFAULT_COUNTRIES;

    const pgeSites = await fetchParaglidingEarthCountries(countries);
    const osmSites = await fetchOsmTaggedTakeoffs();

    // Keep curated sites that aren't already represented by granular KMZ sub-launches (always keeping Fort Funston PG override)
    const filteredCurated = curated.filter((c) => {
        if (/fort funston/i.test(c.name)) return true;
        const cLower = c.name.toLowerCase();
        return !existingPgs.some((k) => {
            if (!k.siteTypes?.paragliding) return false;
            const d = haversineKm(k.lat, k.lng, c.lat, c.lng);
            if (d < 1.2) return true;
            if (d < 2.6 && k.siteGroup) {
                const groupWords = k.siteGroup.toLowerCase().split(/\s+/).filter((w) => w.length >= 4);
                return groupWords.some((w) => cLower.includes(w));
            }
            return false;
        });
    });

    // Priority: Existing ParaglidingSpots KMZ launches -> Curated overrides -> ParaglidingEarth (CC BY-SA 3.0) -> OSM wind-verified (ODbL)
    const merged = deduplicateSites([existingPgs, filteredCurated, pgeSites, osmSites, existingOther]);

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

    fs.writeFileSync(OUTPUT_PATH, JSON.stringify(output), 'utf-8');
    console.log(`✅ Wrote ${merged.length} verified launch sites to ${path.relative(ROOT, OUTPUT_PATH)}`);
}

main().catch((err) => {
    console.error('[sync-sites] Fatal error:', err);
    process.exit(1);
});
