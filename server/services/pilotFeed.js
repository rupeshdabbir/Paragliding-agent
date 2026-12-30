/**
 * Live Community Pilot Feed Service (1-Tap Launch Check-Ins + Public Telegram Channel Bridge)
 *
 * Powers real-time ground-truth pilot reports across ALL 2,366+ SkyPilot launches:
 *   - Source A: 1-Tap Launch Check-Ins (bounded 40/site, 24h active window, sanitized plain text,
 *               best-effort disk persistence to `server/data/pilotReports.json` when writable,
 *               silently in-memory on read-only serverless environments like Vercel).
 *   - Source B: Public Telegram Channel Bridge (`https://t.me/s/<channel>` with 3.5s timeout +
 *               3-min NodeCache TTL, configurable via `TELEGRAM_CHANNEL_MAP` JSON env or hub metadata).
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import NodeCache from 'node-cache';
import { getSiteLiveFeedConfig } from '../../shared/siteFeeds.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PERSIST_PATH = path.join(__dirname, '..', 'data', 'pilotReports.json');

const MAX_REPORTS_PER_SITE = 40;
const ACTIVE_WINDOW_MS = 24 * 60 * 60 * 1000; // 24 hours
const TELEGRAM_TIMEOUT_MS = 3500;
const telegramCache = new NodeCache({ stdTTL: 180, checkperiod: 60, maxKeys: 100 });

const VALID_CARDINALS = new Set(['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW', 'VAR']);

/** @type {Map<string, Array<any>>} */
const checkInStore = new Map();
let diskLoaded = false;

/**
 * Strip all HTML tags, decode common HTML entities, and normalize whitespace to safe plain text.
 * @param {unknown} raw
 * @param {number} [maxLen=280]
 * @returns {string}
 */
export function sanitizePlainText(raw, maxLen = 280) {
    if (raw === null || raw === undefined) return '';
    return String(raw)
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&#x27;/gi, "'")
        .replace(/&#(\d+);/g, (_, num) => {
            const code = Number(num);
            return Number.isFinite(code) && code >= 32 && code <= 126 ? String.fromCharCode(code) : ' ';
        })
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLen);
}

function normalizeWindDir(rawDir) {
    if (!rawDir) return null;
    const up = String(rawDir).trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
    if (!up) return null;
    return VALID_CARDINALS.has(up) ? up : up;
}

function statusDisplayLabel(status) {
    if (status === 'FLYABLE') return 'Flyable';
    if (status === 'PARAWAITING') return 'Parawaiting';
    if (status === 'BLOWN_OUT') return 'Blown Out';
    return 'Update';
}

function formatAgeCompact(ageMinutes) {
    if (!Number.isFinite(ageMinutes) || ageMinutes < 1) return 'just now';
    if (ageMinutes < 60) return `${Math.round(ageMinutes)}m ago`;
    const hrs = Math.round(ageMinutes / 60);
    return `${hrs}h ago`;
}

function ensureDiskLoaded() {
    if (diskLoaded) return;
    diskLoaded = true;
    if (process.env.NODE_ENV === 'test') return;
    try {
        if (!fs.existsSync(PERSIST_PATH)) return;
        const raw = fs.readFileSync(PERSIST_PATH, 'utf-8');
        const parsed = JSON.parse(raw);
        const now = Date.now();
        if (parsed && typeof parsed === 'object') {
            for (const [siteId, list] of Object.entries(parsed)) {
                if (!Array.isArray(list)) continue;
                const fresh = list
                    .filter((r) => r && r.createdAt && now - Date.parse(r.createdAt) <= ACTIVE_WINDOW_MS)
                    .slice(0, MAX_REPORTS_PER_SITE);
                if (fresh.length > 0) checkInStore.set(siteId, fresh);
            }
        }
    } catch {
        // Silently ignore missing or unreadable disk cache (e.g. cold serverless boot)
    }
}

function persistCheckInsBestEffort() {
    if (process.env.NODE_ENV === 'test') return;
    try {
        const serialized = {};
        const now = Date.now();
        for (const [siteId, list] of checkInStore.entries()) {
            const fresh = list
                .filter((r) => r && r.createdAt && now - Date.parse(r.createdAt) <= ACTIVE_WINDOW_MS)
                .slice(0, MAX_REPORTS_PER_SITE);
            if (fresh.length > 0) serialized[siteId] = fresh;
        }
        fs.writeFileSync(PERSIST_PATH, JSON.stringify(serialized, null, 2), 'utf-8');
    } catch {
        // Read-only filesystem (e.g. Vercel serverless EROFS) — stay cleanly in-memory
    }
}

function pruneSiteCheckIns(siteId, nowMs = Date.now()) {
    ensureDiskLoaded();
    const list = checkInStore.get(siteId);
    if (!list || list.length === 0) return [];
    const fresh = list
        .filter((r) => {
            const ts = Date.parse(r.createdAt);
            return Number.isFinite(ts) && nowMs - ts <= ACTIVE_WINDOW_MS;
        })
        .slice(0, MAX_REPORTS_PER_SITE);
    if (fresh.length !== list.length) {
        if (fresh.length > 0) checkInStore.set(siteId, fresh);
        else checkInStore.delete(siteId);
    }
    return fresh;
}

/**
 * Resolve optional Telegram channel username from `process.env.TELEGRAM_CHANNEL_MAP` JSON
 * (keyed by hubId or siteId) or explicit hub fallback.
 */
export function resolveTelegramChannelForSite({ siteId = null, hubId = null, fallbackChannel = null } = {}) {
    const rawMap = process.env.TELEGRAM_CHANNEL_MAP;
    if (rawMap && typeof rawMap === 'string') {
        try {
            const parsed = JSON.parse(rawMap);
            if (parsed && typeof parsed === 'object') {
                const candidate =
                    (siteId && parsed[siteId]) ||
                    (hubId && parsed[hubId]) ||
                    null;
                if (typeof candidate === 'string' && candidate.trim()) {
                    return candidate.trim().replace(/^@/, '');
                }
            }
        } catch {
            // Ignore malformed env JSON cleanly
        }
    }
    if (typeof fallbackChannel === 'string' && fallbackChannel.trim()) {
        return fallbackChannel.trim().replace(/^@/, '');
    }
    return null;
}

/**
 * Infer pilot status (`FLYABLE` | `PARAWAITING` | `BLOWN_OUT` | `INFO`) from free-form text.
 */
export function inferReportStatusFromText(text) {
    const lower = String(text || '').toLowerCase();
    if (/\b(blown\s*out|too\s*strong|nuking|unflyable|rotor|gusting\s*(?:2[5-9]|3\d)|rain(?:ing)?|thunderstorm|storm|no[-\s]?go|crossed)\b/.test(lower)) {
        return 'BLOWN_OUT';
    }
    if (/\b(parawaiting|waiting|too\s*light|light\s*cycles|fogged\s*in|marine\s*layer|socked\s*in|off\s*direction|borderline|marginal)\b/.test(lower)) {
        return 'PARAWAITING';
    }
    if (/\b(flyable|soaring|smooth|glassy|epic|wings?\s*(?:in\s*the\s*air|up)|launchable|ridge\s*lift|on\s*and\s*up|great\s*cycles|thermaling|good\s*to\s*go)\b/.test(lower)) {
        return 'FLYABLE';
    }
    return 'INFO';
}

/**
 * Parse public Telegram web preview HTML (`https://t.me/s/<channelUsername>`)
 * into structured `PilotReport[]` within the last 24 hours.
 * Exported directly for deterministic offline unit testing.
 *
 * @param {string} html
 * @param {{ channelUsername: string, siteId?: string, siteName?: string, nowMs?: number }} opts
 */
export function parseTelegramPreviewHtml(
    html,
    { channelUsername = '', siteId = '', siteName = '', nowMs = Date.now() } = {}
) {
    if (!html || typeof html !== 'string') return [];

    // Split on message wrapper blocks from Telegram's public /s/ preview HTML
    const blocks = html.split(/<div[^>]*class="[^"]*tgme_widget_message_wrap[^"]*"[^>]*>/i).slice(1);
    const reports = [];

    for (const block of blocks) {
        const textMatch = block.match(/<div[^>]*class="[^"]*tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
        if (!textMatch) continue;
        const note = sanitizePlainText(textMatch[1], 280);
        if (note.length < 3) continue;

        const timeMatch = block.match(/<time[^>]*datetime="([^"]+)"[^>]*>/i);
        const createdAtRaw = timeMatch?.[1] || null;
        const createdMs = createdAtRaw ? Date.parse(createdAtRaw) : NaN;
        if (!Number.isFinite(createdMs)) continue;
        const ageMs = nowMs - createdMs;
        if (ageMs > ACTIVE_WINDOW_MS || ageMs < -300_000) continue;

        const authorMatch = block.match(/<span[^>]*dir="auto"[^>]*>([\s\S]*?)<\/span>/i)
            || block.match(/<a[^>]*class="[^"]*tgme_widget_message_owner_name[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
        const pilotName = sanitizePlainText(authorMatch?.[1] || `@${channelUsername || 'telegram'}`, 40) || 'Telegram Pilot';

        const postMatch = block.match(/data-post="([^"]+)"/i);
        const postRef = postMatch?.[1] || null;

        // Extract wind speed in mph if mentioned (e.g. "14 mph", "12-16mph", "15G19 mph")
        let windMph = null;
        const windMatch = note.match(/\b(\d{1,2})(?:\s*(?:-|to|g)\s*(\d{1,2}))?\s*mph\b/i);
        if (windMatch) {
            const parsedSpd = Number(windMatch[1]);
            if (Number.isFinite(parsedSpd) && parsedSpd >= 0 && parsedSpd <= 100) windMph = parsedSpd;
        }

        // Extract cardinal wind direction near mph/wind context if mentioned
        let windDir = null;
        const dirMatch = note.match(/\b(?:from\s+|mph\s+|wind[s]?\s+)?(NNW|NNE|WNW|WSW|ENE|ESE|SSW|SSE|NW|NE|SW|SE|N|S|E|W)\b/);
        if (dirMatch && VALID_CARDINALS.has(dirMatch[1])) {
            windDir = dirMatch[1];
        }

        // Extract wings in the air count if mentioned (e.g. "5 wings up", "3 gliders in the air")
        let wingsInAir = null;
        const wingsMatch = note.match(/\b(\d{1,2})\s*(?:wings?|gliders?|pilots?)\s*(?:up|in\s+the\s+air|soaring|flying)\b/i);
        if (wingsMatch) {
            const parsedWings = Number(wingsMatch[1]);
            if (Number.isFinite(parsedWings) && parsedWings >= 0 && parsedWings <= 100) wingsInAir = parsedWings;
        }

        const ageMinutes = Math.max(0, Math.round(ageMs / 60000));
        reports.push({
            id: postRef ? `tg_${postRef.replace(/[^a-zA-Z0-9_-]/g, '_')}` : `tg_${crypto.randomBytes(6).toString('hex')}`,
            siteId,
            siteName,
            source: 'telegram',
            status: inferReportStatusFromText(note),
            pilotName,
            windMph,
            windDir,
            wingsInAir,
            note,
            createdAt: new Date(createdMs).toISOString(),
            ageMinutes,
            url: postRef ? `https://t.me/${postRef}` : (channelUsername ? `https://t.me/s/${channelUsername}` : null),
        });
    }

    return reports.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 20);
}

/**
 * Fetch recent public Telegram channel messages (`https://t.me/s/<channelUsername>`)
 * with a strict 3.5s timeout and 3-min NodeCache TTL. Gracefully returns `[]` on failure.
 */
export async function fetchTelegramChannelReports(channelUsername, { siteId = '', siteName = '' } = {}) {
    const cleanChannel = String(channelUsername || '').trim().replace(/^@/, '').replace(/[^a-zA-Z0-9_]/g, '');
    if (!cleanChannel) return [];

    const cacheKey = `tg:${cleanChannel.toLowerCase()}`;
    const cached = telegramCache.get(cacheKey);
    if (cached !== undefined) {
        const now = Date.now();
        return cached.map((r) => ({
            ...r,
            siteId: siteId || r.siteId,
            siteName: siteName || r.siteName,
            ageMinutes: Math.max(0, Math.round((now - Date.parse(r.createdAt)) / 60000)),
        }));
    }

    try {
        const res = await fetch(`https://t.me/s/${encodeURIComponent(cleanChannel)}`, {
            method: 'GET',
            headers: {
                Accept: 'text/html',
                'User-Agent': 'SkyPilot-Paragliding/12.2 (+https://canifly.me)',
            },
            signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
        });
        if (!res.ok) {
            telegramCache.set(cacheKey, [], 60);
            return [];
        }
        const html = await res.text();
        const parsed = parseTelegramPreviewHtml(html, { channelUsername: cleanChannel, siteId, siteName });
        telegramCache.set(cacheKey, parsed, 180);
        return parsed;
    } catch {
        telegramCache.set(cacheKey, [], 60);
        return [];
    }
}

/**
 * Record a sanitized 1-Tap Launch Check-In for any launch site.
 */
export function addPilotCheckIn({
    siteId,
    siteName = '',
    status = 'INFO',
    pilotName = '',
    windMph = null,
    windDir = null,
    wingsInAir = null,
    note = '',
}) {
    const cleanSiteId = String(siteId || '').trim();
    const cleanSiteName = sanitizePlainText(siteName || cleanSiteId, 160);
    const cleanPilot = sanitizePlainText(pilotName || 'Local Pilot', 40) || 'Local Pilot';
    const cleanNote = sanitizePlainText(note, 280);
    const parsedWind = windMph !== null && windMph !== undefined && windMph !== '' && Number.isFinite(Number(windMph))
        ? Math.round(Number(windMph))
        : null;
    const parsedWings = wingsInAir !== null && wingsInAir !== undefined && wingsInAir !== '' && Number.isFinite(Number(wingsInAir))
        ? Math.round(Number(wingsInAir))
        : null;

    const report = {
        id: `chk_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
        siteId: cleanSiteId,
        siteName: cleanSiteName,
        source: 'checkin',
        status,
        pilotName: cleanPilot,
        windMph: parsedWind,
        windDir: normalizeWindDir(windDir),
        wingsInAir: parsedWings,
        note: cleanNote,
        createdAt: new Date().toISOString(),
        ageMinutes: 0,
        url: null,
    };

    const existing = pruneSiteCheckIns(cleanSiteId);
    const updated = [report, ...existing].slice(0, MAX_REPORTS_PER_SITE);
    checkInStore.set(cleanSiteId, updated);
    persistCheckInsBestEffort();
    return report;
}

function buildGroundPulse(latestReport) {
    if (!latestReport) return null;
    const parts = [statusDisplayLabel(latestReport.status)];
    if (latestReport.windMph !== null && latestReport.windMph !== undefined) {
        parts.push(`${latestReport.windMph} mph${latestReport.windDir ? ` ${latestReport.windDir}` : ''}`);
    } else if (latestReport.windDir) {
        parts.push(latestReport.windDir);
    }
    if (latestReport.wingsInAir !== null && latestReport.wingsInAir !== undefined && latestReport.wingsInAir > 0) {
        parts.push(`${latestReport.wingsInAir} ${latestReport.wingsInAir === 1 ? 'wing' : 'wings'} up`);
    }
    parts.push(formatAgeCompact(latestReport.ageMinutes));
    return parts.join(' · ');
}

function computeConsensusStatus(reports = []) {
    if (!reports || reports.length === 0) return null;
    const substantive = reports.filter((r) => r.status && r.status !== 'INFO').slice(0, 3);
    if (substantive.length === 0) return reports[0].status || 'INFO';
    const counts = {};
    for (const r of substantive) {
        counts[r.status] = (counts[r.status] || 0) + 1;
    }
    // Prefer modal status among top 3 most recent reports; tie breaks to newest report
    let best = substantive[0].status;
    let bestCount = counts[best] || 0;
    for (const [st, cnt] of Object.entries(counts)) {
        if (cnt > bestCount) {
            best = st;
            bestCount = cnt;
        }
    }
    return best;
}

/**
 * Unified Pilot Feed for ANY launch site (merges 1-tap check-ins + optional Telegram bridge).
 */
export async function getPilotFeedForSite({
    siteId,
    siteName = '',
    hubId = null,
    telegramChannel = null,
} = {}) {
    const cleanSiteId = String(siteId || '').trim();
    const nowMs = Date.now();
    const checkIns = pruneSiteCheckIns(cleanSiteId, nowMs).map((r) => ({
        ...r,
        ageMinutes: Math.max(0, Math.round((nowMs - Date.parse(r.createdAt)) / 60000)),
    }));

    const resolvedChannel = resolveTelegramChannelForSite({
        siteId: cleanSiteId,
        hubId,
        fallbackChannel: telegramChannel,
    });

    const tgReports = resolvedChannel
        ? await fetchTelegramChannelReports(resolvedChannel, { siteId: cleanSiteId, siteName })
        : [];

    const merged = [...checkIns, ...tgReports]
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .slice(0, MAX_REPORTS_PER_SITE);

    const latestReport = merged[0] || null;
    const sources = [];
    if (checkIns.length > 0) sources.push('Launch Check-In');
    if (tgReports.length > 0) sources.push('Telegram');
    if (sources.length === 0) sources.push('Launch Check-In');

    return {
        enabled: true,
        siteId: cleanSiteId,
        siteName: siteName || latestReport?.siteName || cleanSiteId,
        consensusStatus: computeConsensusStatus(merged),
        latestReport,
        groundPulse: buildGroundPulse(latestReport),
        totalReports24h: merged.length,
        sources,
        telegramChannel: resolvedChannel,
        reports: merged,
    };
}

function haversineKm(lat1, lng1, lat2, lng2) {
    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLng = ((lng2 - lng1) * Math.PI) / 180;
    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function listActiveCheckInSiteIds(nowMs = Date.now()) {
    ensureDiskLoaded();
    const activeIds = [];
    for (const siteId of [...checkInStore.keys()]) {
        if (pruneSiteCheckIns(siteId, nowMs).length > 0) {
            activeIds.push(siteId);
        }
    }
    return activeIds;
}

/**
 * Batched regional Pilot Feed summary across a list of nearby/dashboard sites in one fast call.
 * Automatically includes any active 24h check-ins whose catalog site is within `distanceKm` of
 * `center` OR shares a Live Launch Hub (`hubId`) with any target site (so clustered launches like
 * `Mussel Rock · Jungle` or `Ed Levin 600` are never missed when `getSites()` deduplicates).
 */
export async function getRegionalPilotFeed(
    sites = [],
    { center = null, distanceKm = 60, resolveSiteById = null } = {}
) {
    const normalized = (Array.isArray(sites) ? sites : [])
        .map((s) => (typeof s === 'string' ? { id: s, name: s } : s))
        .filter((s) => s && s.id)
        .slice(0, 20);

    const seenTargetIds = new Set(normalized.map((s) => s.id));
    const targetHubIds = new Set();
    for (const s of normalized) {
        const hubId = getSiteLiveFeedConfig(s)?.id;
        if (hubId) targetHubIds.add(hubId);
    }

    // Merge any active 24h check-in sites within radius or sharing a hubId with target sites
    const activeSiteIds = listActiveCheckInSiteIds();
    for (const activeId of activeSiteIds) {
        if (seenTargetIds.has(activeId)) continue;
        const resolved = typeof resolveSiteById === 'function' ? resolveSiteById(activeId) : null;
        if (!resolved) continue;

        const hubMatch = Boolean(getSiteLiveFeedConfig(resolved)?.id && targetHubIds.has(getSiteLiveFeedConfig(resolved).id));
        const radiusMatch = Boolean(
            center &&
            Number.isFinite(Number(center.lat)) &&
            Number.isFinite(Number(center.lng)) &&
            Number.isFinite(Number(resolved.lat)) &&
            Number.isFinite(Number(resolved.lng)) &&
            haversineKm(Number(center.lat), Number(center.lng), Number(resolved.lat), Number(resolved.lng)) <= distanceKm
        );

        if (hubMatch || radiusMatch) {
            seenTargetIds.add(activeId);
            normalized.push(resolved);
        }
    }

    const feeds = await Promise.all(
        normalized.map((site) => {
            const hubCfg = getSiteLiveFeedConfig(site);
            return getPilotFeedForSite({
                siteId: site.id,
                siteName: site.name || site.id,
                hubId: hubCfg?.id || null,
                telegramChannel: hubCfg?.telegramChannel || null,
            });
        })
    );

    const bySiteId = {};
    const allReports = [];
    const seenIds = new Set();

    for (const feed of feeds) {
        bySiteId[feed.siteId] = {
            consensusStatus: feed.consensusStatus,
            groundPulse: feed.groundPulse,
            totalReports24h: feed.totalReports24h,
            latestReport: feed.latestReport,
        };
        for (const r of feed.reports) {
            if (seenIds.has(r.id)) continue;
            seenIds.add(r.id);
            allReports.push(r);
        }
    }

    allReports.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    const topSite = normalized[0] || null;
    const topHubCfg = topSite ? getSiteLiveFeedConfig(topSite) : null;

    return {
        reports: allReports.slice(0, 25),
        bySiteId,
        latestReport: allReports[0] || null,
        totalReports24h: allReports.length,
        topHub: topHubCfg
            ? {
                id: topHubCfg.id,
                hubName: topHubCfg.hubName,
                hubUrl: topHubCfg.hubUrl,
                hubCredit: topHubCfg.hubCredit,
                camCount: topHubCfg.cams.length,
                sensorCount: topHubCfg.sensors.length,
            }
            : null,
    };
}

export function clearPilotFeedForTests() {
    checkInStore.clear();
    telegramCache.flushAll();
    diskLoaded = true;
}
