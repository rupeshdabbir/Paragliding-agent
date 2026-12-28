#!/usr/bin/env node
/**
 * SkyPilot Resumable Site Guide AI Enrichment Pipeline (`npm run enrich:sites`)
 *
 * Reads full cleaned pilot guides from `server/data/siteGuides.json` + launch metadata
 * from `server/data/sitesCatalog.json`, calls Google Gemini (`@google/genai`) with
 * strict JSON output + Zod validation (`SiteGuideEnrichmentSchema`), and saves structured
 * safety intelligence (`minRating`, `hazards[]`, `airspace[]`, `windNuances`, `bestSeasons[]`,
 * `idealWindMph`, `launchSurface`, `xcPotential`, `launchSummary`, `lzSummary`) back into
 * `server/data/siteGuides.json`.
 *
 * Key properties:
 *  - Strictly grounded: extracts ONLY facts explicitly stated in the site's pilot notes.
 *  - Incremental & resumable: skips sites whose `enrichedSourceHash === sourceHash`,
 *    checkpoints to disk every 10 sites, and orders by popularity (`flightCount` desc).
 *
 * Usage:
 *   npm run enrich:sites -- --dry-run --limit=50
 *   npm run enrich:sites -- --min-flights=10 --limit=200
 *   npm run enrich:sites -- --site="Ed Levin"
 *   npm run enrich:sites -- --model=gemini-3.5-flash-lite --concurrency=4 --limit=300
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from '../server/node_modules/dotenv/lib/main.js';
import { GoogleGenAI } from '../server/node_modules/@google/genai/dist/node/index.mjs';
import { parseSiteGuideEnrichmentJson } from '../server/schemas/contracts.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CATALOG_PATH = path.join(ROOT, 'server/data/sitesCatalog.json');
const GUIDES_PATH = path.join(ROOT, 'server/data/siteGuides.json');

// Load .env from project root, then server/ (never prints secrets)
dotenv.config({ path: path.join(ROOT, '.env') });
dotenv.config({ path: path.join(ROOT, 'server/.env') });

function parseArgs(argv) {
    const opts = {
        limit: 50,
        minFlights: 0,
        siteFilter: '',
        model: 'gemini-3.5-flash-lite',
        concurrency: 3,
        dryRun: false,
        force: false,
    };
    for (const arg of argv) {
        if (arg === '--dry-run') opts.dryRun = true;
        else if (arg === '--force') opts.force = true;
        else if (arg.startsWith('--limit=')) opts.limit = Math.max(1, parseInt(arg.split('=')[1], 10) || 50);
        else if (arg.startsWith('--min-flights=')) opts.minFlights = Math.max(0, parseInt(arg.split('=')[1], 10) || 0);
        else if (arg.startsWith('--site=')) opts.siteFilter = arg.slice('--site='.length).trim().toLowerCase();
        else if (arg.startsWith('--model=')) opts.model = arg.slice('--model='.length).trim() || opts.model;
        else if (arg.startsWith('--concurrency=')) opts.concurrency = Math.min(8, Math.max(1, parseInt(arg.split('=')[1], 10) || 3));
    }
    return opts;
}

export function buildEnrichmentPrompt(site, rawNotes) {
    return `You are a strict paragliding site-guide data extractor.
Extract ONLY factual metadata explicitly stated in the pilot notes below. NEVER invent, guess, or assume hazards, airspace rules, skill ratings, seasons, or wind limits that are not directly supported by the text. If a field is not mentioned, return null (or [] for arrays).

SITE: ${site.name} (${site.region || site.country || 'Unknown'})
LAUNCH ALTITUDE: ${site.altitude ? `${site.altitude}ft ASL` : 'Unknown'}
FAVORABLE WIND ARC: ${site.windArc || 'Unknown'}

PILOT NOTES:
"""
${rawNotes.slice(0, 3500)}
"""

Return ONLY valid JSON matching this exact schema:
{
  "minRating": "P1" | "P2" | "P3" | "P4" | "P5" | null,
  "idealWindMph": { "min": number, "max": number } | null,
  "launchSurface": "short phrase like grass slope, dirt ramp, coastal bluff, rock, snow" | null,
  "bestSeasons": ["spring" | "summer" | "fall" | "winter"],
  "xcPotential": "none" | "local" | "regional" | "classic" | null,
  "hazards": ["concise factual hazard/rotor/powerline/blow-back warnings from the notes (max 6)"],
  "airspace": ["concise factual airspace limits/ceilings/TFRs from the notes (max 5)"],
  "windNuances": "1-2 sentence summary of site-specific wind behavior, thermal cycles, or rotor triggers from the notes" | null,
  "launchSummary": "1-2 sentence clean summary of launch setup/access from the notes" | null,
  "lzSummary": "1-2 sentence clean summary of landing zone / top landing from the notes" | null
}`;
}

function saveGuidesToDisk(guidesMap) {
    const ids = Object.keys(guidesMap);
    const enrichedCount = ids.filter((id) => Boolean(guidesMap[id]?.enrichedAt)).length;
    const output = {
        generatedAt: new Date().toISOString(),
        count: ids.length,
        enrichedCount,
        guides: guidesMap,
    };
    fs.writeFileSync(GUIDES_PATH, JSON.stringify(output), 'utf-8');
    return { count: ids.length, enrichedCount };
}

async function enrichOne(ai, model, site, guide) {
    const prompt = buildEnrichmentPrompt(site, guide.rawNotes);
    const lower = model.toLowerCase();
    const config = {
        temperature: 0.1,
        maxOutputTokens: 1024,
        responseMimeType: 'application/json',
    };
    if (lower.includes('helium') || lower.includes('neon') || lower.includes('carbon') || lower.includes('hydrogen')) {
        config.thinkingConfig = { thinkingLevel: 'minimal' };
    }

    const res = await ai.models.generateContent({
        model,
        contents: prompt,
        config,
    });
    const raw = typeof res?.text === 'string'
        ? res.text.trim().replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '').trim()
        : '';

    const validated = parseSiteGuideEnrichmentJson(raw);
    if (!validated.success) {
        throw new Error(validated.error);
    }

    return {
        ...guide,
        ...validated.data,
        enrichedAt: new Date().toISOString(),
        enrichedModel: model,
        enrichedSourceHash: guide.sourceHash,
    };
}

async function main() {
    const opts = parseArgs(process.argv.slice(2));
    if (!fs.existsSync(CATALOG_PATH) || !fs.existsSync(GUIDES_PATH)) {
        console.error('Missing sitesCatalog.json or siteGuides.json. Run `npm run import:kmz -- <file.kmz>` first.');
        process.exit(1);
    }

    const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf-8'));
    const guidesDoc = JSON.parse(fs.readFileSync(GUIDES_PATH, 'utf-8'));
    const sites = Array.isArray(catalog.sites) ? catalog.sites : [];
    const guidesMap = guidesDoc.guides || {};

    // Select candidate launches that have meaningful notes (>60 chars) and need enrichment
    const candidates = sites
        .filter((s) => {
            if (!s.id || !guidesMap[s.id]?.rawNotes) return false;
            const g = guidesMap[s.id];
            if (g.rawNotes.length < 60) return false;
            if (!opts.force && g.enrichedSourceHash && g.enrichedSourceHash === g.sourceHash) return false;
            if ((s.flightCount || 0) < opts.minFlights) return false;
            if (opts.siteFilter) {
                const hay = `${s.name} ${s.siteGroup || ''} ${s.region || ''}`.toLowerCase();
                if (!hay.includes(opts.siteFilter)) return false;
            }
            return true;
        })
        .sort((a, b) => (b.flightCount || 0) - (a.flightCount || 0) || (guidesMap[b.id].rawNotes.length - guidesMap[a.id].rawNotes.length))
        .slice(0, opts.limit);

    const estInputTokens = Math.round(
        candidates.reduce((sum, s) => sum + Math.min(guidesMap[s.id].rawNotes.length, 3500) + 700, 0) / 4
    );

    console.log(`[enrich-sites] Model: ${opts.model} | Eligible candidates: ${candidates.length} (est. ~${estInputTokens.toLocaleString()} input tokens)`);
    if (candidates.length === 0) {
        console.log('[enrich-sites] Nothing to enrich — all matching guides are up to date.');
        return;
    }

    if (opts.dryRun) {
        console.log('[enrich-sites] --dry-run preview (top 15):');
        candidates.slice(0, 15).forEach((s, idx) => {
            console.log(`  ${String(idx + 1).padStart(2, ' ')}. ${s.name} (${s.flightCount || 0} flights, ${guidesMap[s.id].rawNotes.length} chars)`);
        });
        return;
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
        console.error('[enrich-sites] Missing GEMINI_API_KEY in environment or .env. Pass --dry-run to preview candidates.');
        process.exit(1);
    }

    const ai = new GoogleGenAI({ apiKey });
    let completed = 0;
    let succeeded = 0;
    let failed = 0;
    let cursor = 0;

    async function worker() {
        while (cursor < candidates.length) {
            const idx = cursor++;
            const site = candidates[idx];
            const guide = guidesMap[site.id];
            try {
                const enriched = await enrichOne(ai, opts.model, site, guide);
                guidesMap[site.id] = enriched;
                succeeded++;
                const tags = [
                    enriched.minRating ? `min:${enriched.minRating}` : null,
                    enriched.hazards?.length ? `${enriched.hazards.length} hazards` : null,
                    enriched.airspace?.length ? `${enriched.airspace.length} airspace` : null,
                ].filter(Boolean).join(', ');
                console.log(`  ✔ [${succeeded + failed}/${candidates.length}] ${site.name}${tags ? ` (${tags})` : ''}`);
            } catch (err) {
                failed++;
                console.warn(`  ✗ [${succeeded + failed}/${candidates.length}] ${site.name}: ${err.message}`);
            }
            completed++;
            if (completed % 10 === 0) {
                saveGuidesToDisk(guidesMap);
            }
        }
    }

    await Promise.all(Array.from({ length: Math.min(opts.concurrency, candidates.length) }, () => worker()));
    const finalStats = saveGuidesToDisk(guidesMap);
    console.log(`\n✅ Enrichment complete: ${succeeded} enriched, ${failed} failed. Total guides: ${finalStats.count} (${finalStats.enrichedCount} AI-enriched).`);
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
    main().catch((err) => {
        console.error('[enrich-sites] Fatal error:', err.message);
        process.exit(1);
    });
}
