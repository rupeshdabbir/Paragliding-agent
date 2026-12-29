import { memo, useState, useRef, useEffect, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { motion, AnimatePresence } from 'motion/react';
import * as Popover from '@radix-ui/react-popover';
import {
    Sparkles,
    Mic,
    Send,
    X,
    ChevronDown,
    ChevronUp,
    RefreshCw,
    AlertTriangle,
    Key,
    Radio,
    Wrench,
    ArrowRight,
    Copy,
    ExternalLink,
    Gauge,
    SlidersHorizontal,
    CheckCircle2,
} from 'lucide-react';
import { toast } from '../UpdateToast.jsx';
import { getAIHeaders, getModelMeta, getAIProvider, isWebAIActive } from '../../utils/aiHeaders.jsx';
import { prefetchRoute } from '../../utils/routePrefetch.js';
import { useAppConfig } from '../../context/AppConfigContext.jsx';
import { runLocalChatAgent } from '../../services/aiOrchestrator.js';
import { formatSupportedWindDirections } from '../../../../shared/pilotProfile.js';

const QUICK_CHIPS = [
    'Can I kite here at 4pm?',
    'Explain shear & mixing top',
    'HRRR vs ECMWF spread',
];

const AI_SYNTHESIS_STEPS = [
    'Evaluating 9-level wind shear & mixing top…',
    'Cross-checking HRRR, ECMWF, GFS & ICON…',
    'Synthesizing calibrated pilot brief…',
];

const INLINE_MAX_RETRIES = 2;
const INLINE_RETRY_BACKOFF_MS = [800, 1500];
const INLINE_ATTEMPT_TIMEOUT_MS = 22_000;

function sleepWithSignal(ms, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
            return;
        }
        const onAbort = () => {
            clearTimeout(timer);
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}

function isBusyChatFailure(status, body, text = '') {
    if (status === 503) return true;
    if (body?.providerBusy) return true;
    const combined = `${body?.error || ''} ${text || ''}`.toLowerCase();
    return (
        combined.includes('503') ||
        combined.includes('overloaded') ||
        combined.includes('high demand') ||
        combined.includes('temporarily busy') ||
        combined.includes('service unavailable') ||
        combined.includes('unavailable')
    );
}

function getRatingBadgeClass(rating) {
    if (rating === 'GO') return 'badge-go';
    if (rating === 'MARGINAL') return 'badge-marg';
    return 'badge-nogo';
}

function formatVerdictStamp(rating, bestWindow, selectedDate, today) {
    let dayWord = 'TODAY';
    if (selectedDate && today && selectedDate !== today) {
        try {
            const d = new Date(`${selectedDate}T12:00:00`);
            dayWord = d.toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase();
        } catch {
            dayWord = selectedDate.slice(5);
        }
    }
    if (rating === 'GO') {
        return bestWindow ? `✓ GO ${dayWord} · ${bestWindow}` : `✓ GO ${dayWord}`;
    }
    if (rating === 'MARGINAL') {
        return bestWindow ? `△ MARGINAL ${dayWord} · ${bestWindow}` : `△ MARGINAL ${dayWord}`;
    }
    return `✕ NO-GO ${dayWord}`;
}

function formatAiModelName(rawModel) {
    if (!rawModel) return null;
    const str = String(rawModel).trim();
    if (!str || str === 'Instant Weather Brief' || str === 'SkyPilot AI') return null;
    const meta = getModelMeta(getAIProvider(), str);
    if (meta?.shortLabel && meta.shortLabel !== str) return meta.shortLabel;
    if (meta?.name && meta.name !== str) return meta.name;
    // Clean pretty formatter for raw model slugs like `gemini-3.5-flash-lite`
    if (/^[a-z0-9._-]+$/i.test(str) && str.includes('-')) {
        return str
            .split('-')
            .map((part) => {
                if (/^gpt$/i.test(part)) return 'GPT';
                if (/^\d/.test(part)) return part;
                return part.charAt(0).toUpperCase() + part.slice(1);
            })
            .join(' ')
            .replace(/\bFlash Lite\b/g, 'Flash-Lite')
            .replace(/\bGPT (\d)/g, 'GPT-$1');
    }
    return str;
}

function isAuthKeyError(raw, status = null) {
    if (status === 401 || status === 403) return true;
    if (!raw) return false;
    const lower = String(typeof raw === 'string' ? raw : (raw?.message || '')).toLowerCase();
    return (
        lower.includes('api_key_invalid') ||
        lower.includes('invalid api key') ||
        lower.includes('missing api key') ||
        lower.includes('no api key') ||
        (lower.includes('api key') && (
            lower.includes('invalid') ||
            lower.includes('expired') ||
            lower.includes('missing') ||
            lower.includes('not valid') ||
            lower.includes('not found') ||
            lower.includes('unauthorized') ||
            lower.includes('required')
        ))
    );
}

/**
 * Unwrap raw provider JSON error payloads (e.g. `{"error":{"code":400,"message":...}}`)
 * into a concise, pilot-friendly message so raw JSON never leaks into the UI.
 */
function sanitizeAiErrorMessage(raw, fallback = 'AI assistant is currently unavailable.') {
    if (!raw) return fallback;
    let text = typeof raw === 'string' ? raw.trim() : String(raw?.message || raw || '').trim();
    if (!text) return fallback;

    // Extract embedded JSON object if present (including prefixed strings like `Error: {"error":...}`)
    const jsonStart = text.indexOf('{');
    const jsonEnd = text.lastIndexOf('}');
    if (jsonStart !== -1 && jsonEnd > jsonStart) {
        try {
            const parsed = JSON.parse(text.slice(jsonStart, jsonEnd + 1));
            const extracted =
                parsed?.error?.message ||
                (typeof parsed?.error === 'string' ? parsed.error : null) ||
                parsed?.message ||
                parsed?.detail;
            if (extracted && typeof extracted === 'string') {
                text = extracted.trim();
            } else {
                const prefix = text.slice(0, jsonStart).replace(/[:\s-]+$/, '').trim();
                text = prefix || fallback;
            }
        } catch {
            // Strip raw JSON braces if unparseable
            const prefix = text.slice(0, jsonStart).replace(/[:\s-]+$/, '').trim();
            text = prefix || fallback;
        }
    }

    const lower = text.toLowerCase();
    if (lower.includes('api key') && (lower.includes('invalid') || lower.includes('expired') || lower.includes('missing') || lower.includes('not valid') || lower.includes('not found'))) {
        return 'AI key missing or invalid — open AI Studio to connect a free Gemini key or enable Chrome Built-in AI.';
    }
    if (lower.includes('quota') || lower.includes('rate limit') || lower.includes('429') || lower.includes('resource_exhausted')) {
        return 'AI rate limit reached — try again shortly or connect your own key in AI Studio.';
    }
    if (lower.includes('overloaded') || lower.includes('503') || lower.includes('unavailable')) {
        return 'AI model is temporarily busy — please retry in a moment.';
    }

    return text.length > 180 ? `${text.slice(0, 177).trim()}…` : text;
}

/**
 * Render scannable cockpit markdown:
 * - Constrained measure (`max-w-[74ch]`), airy `14.5px / 1.68` reading rhythm
 * - Bold callouts in `--text-primary`
 * - Inline `NO-GO` / `MARGINAL` / `GO` verdicts styled as semantic micro-badges
 * - Clean Aurora bullet markers & comfortable list spacing
 */
function InlineMarkdown({ text }) {
    if (!text) return null;
    const lines = String(text)
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);

    const renderSemanticTokens = (str, keyPrefix) => {
        // Match standalone uppercase NO-GO / NO_GO / MARGINAL / GO verdicts without catching words like "good" or "going"
        const tokens = str.split(/(\bNO[-_]GO\b|\bMARGINAL\b|\bGO\b)/g);
        return tokens.map((tok, idx) => {
            if (/^NO[-_]GO$/.test(tok)) {
                return (
                    <span
                        key={`${keyPrefix}-${idx}`}
                        className="badge-nogo inline-flex items-center px-1.5 py-[1px] mx-0.5 rounded-md font-mono-tab text-[11px] font-bold tracking-wide align-baseline"
                    >
                        NO-GO
                    </span>
                );
            }
            if (tok === 'MARGINAL') {
                return (
                    <span
                        key={`${keyPrefix}-${idx}`}
                        className="badge-marg inline-flex items-center px-1.5 py-[1px] mx-0.5 rounded-md font-mono-tab text-[11px] font-bold tracking-wide align-baseline"
                    >
                        MARGINAL
                    </span>
                );
            }
            if (tok === 'GO') {
                return (
                    <span
                        key={`${keyPrefix}-${idx}`}
                        className="badge-go inline-flex items-center px-1.5 py-[1px] mx-0.5 rounded-md font-mono-tab text-[11px] font-bold tracking-wide align-baseline"
                    >
                        GO
                    </span>
                );
            }
            return <span key={`${keyPrefix}-${idx}`}>{tok}</span>;
        });
    };

    const renderRichInline = (str, lineIdx) => {
        const parts = str.split(/(\*\*[^*]+\*\*)/g);
        return parts.map((p, i) =>
            p.startsWith('**') && p.endsWith('**') ? (
                <strong key={`b-${lineIdx}-${i}`} style={{ color: 'var(--text-primary)', fontWeight: 600 }}>
                    {renderSemanticTokens(p.slice(2, -2), `bs-${lineIdx}-${i}`)}
                </strong>
            ) : (
                <span key={`t-${lineIdx}-${i}`}>{renderSemanticTokens(p, `ts-${lineIdx}-${i}`)}</span>
            )
        );
    };

    return (
        <div
            className="max-w-[74ch] space-y-2.5 text-[14.5px] leading-[1.68]"
            style={{ color: 'var(--text-secondary)' }}
        >
            {lines.map((line, i) => {
                if (/^[-•*]\s+/.test(line)) {
                    const body = line.replace(/^[-•*]\s+/, '');
                    return (
                        <div key={i} className="flex items-start gap-2.5 pl-1">
                            <span
                                aria-hidden="true"
                                className="mt-[9px] w-1.5 h-1.5 rounded-full shrink-0"
                                style={{ background: 'var(--ai-grad)' }}
                            />
                            <span className="min-w-0">{renderRichInline(body, i)}</span>
                        </div>
                    );
                }
                if (/^\d+[.)]\s+/.test(line)) {
                    const num = line.match(/^(\d+)[.)]/)[1];
                    const body = line.replace(/^\d+[.)]\s+/, '');
                    return (
                        <div key={i} className="flex items-start gap-2.5 pl-1">
                            <span
                                className="font-mono-tab text-[12px] font-semibold mt-[2px] shrink-0"
                                style={{ color: 'var(--accent)' }}
                            >
                                {num}.
                            </span>
                            <span className="min-w-0">{renderRichInline(body, i)}</span>
                        </div>
                    );
                }
                const isLeadTakeaway = i === 0;
                return (
                    <p
                        key={i}
                        className="m-0"
                        style={isLeadTakeaway ? { color: 'var(--text-primary)' } : undefined}
                    >
                        {renderRichInline(line, i)}
                    </p>
                );
            })}
        </div>
    );
}

function extractWorkableCardinals(windDirections) {
    const formatted = formatSupportedWindDirections(windDirections);
    if (!formatted || formatted === 'Unknown') return [];
    return formatted
        .split(',')
        .map((chunk) => chunk.trim().split(/\s+/)[0]?.toUpperCase())
        .filter(Boolean);
}

/**
 * Compute the 5-Gate Glass-Cockpit Preflight Matrix for deterministic Rule-Based Telemetry.
 * Strictly uses `formatSupportedWindDirections()` (never raw `Object.keys(windDirections)`).
 */
function buildPreflightGates({ selectedDay, site, verdict }) {
    if (!selectedDay) return [];

    // 1. Wind & Gust Gate
    const avgWind = Math.round(selectedDay.avgWindMph ?? 0);
    const maxGust = Math.round(selectedDay.maxGustMph ?? avgWind);
    const spread = Math.max(0, maxGust - avgWind);
    const windTone = maxGust <= 22 && avgWind <= 18
        ? 'go'
        : maxGust <= 26 && avgWind <= 22
            ? 'marg'
            : 'nogo';
    const windSub = maxGust > 26
        ? 'Exceeds gust limit'
        : spread >= 9
            ? `+${spread} mph gust spread`
            : maxGust > 22
                ? 'Gusty window'
                : 'Avg / max gust';

    // 2. Direction Gate (strictly via formatSupportedWindDirections)
    const supportedCardinals = extractWorkableCardinals(site?.windDirections);
    const dirsKnown = site?.windDirectionsKnown !== false && supportedCardinals.length > 0;
    const rawDominant = String(selectedDay.dominantWindDirs || 'Var').trim();
    const domTokens = rawDominant.split('/').map((t) => t.trim().toUpperCase()).filter(Boolean);
    const shortDominant = domTokens.length > 3 ? `${domTokens.slice(0, 3).join('/')}` : (rawDominant || 'Var');
    const shortSupported = supportedCardinals.slice(0, 3).join('/');

    let dirTone = 'marg';
    let dirSub = 'Verify aspect locally';
    if (dirsKnown) {
        const hasOverlap = domTokens.some((d) => supportedCardinals.includes(d));
        const reasoningMisses = /misses supported/i.test(verdict?.reasoning || '');
        const flyableHrs = Number(selectedDay.flyableDaylightHours ?? 0);
        if (hasOverlap && !reasoningMisses && flyableHrs > 0) {
            dirTone = 'go';
            dirSub = `Matches ${shortSupported}`;
        } else if (hasOverlap && !reasoningMisses) {
            dirTone = 'marg';
            dirSub = `Cross · Wants ${shortSupported}`;
        } else {
            dirTone = 'nogo';
            dirSub = `Needs ${shortSupported}`;
        }
    }

    // 3. Vertical Shear Gate
    const soaring = selectedDay.soaring || {};
    const shearRisk = String(soaring.shearRisk || 'LOW').toUpperCase();
    const maxShearMph = Math.round(soaring.maxShearMph ?? 0);
    const maxDirShiftDeg = Math.round(soaring.maxDirShiftDeg ?? 0);
    const shearTone = shearRisk === 'SEVERE' || shearRisk === 'HIGH'
        ? 'nogo'
        : shearRisk === 'MODERATE'
            ? 'marg'
            : 'go';
    const shearVal = maxShearMph > 0 || maxDirShiftDeg > 0
        ? `+${maxShearMph} mph · Δ${maxDirShiftDeg}°`
        : 'Minimal';
    const shearSub = shearRisk === 'SEVERE' || shearRisk === 'HIGH'
        ? 'High shear aloft'
        : shearRisk === 'MODERATE'
            ? 'Moderate shear'
            : 'Low shear';

    // 4. Cloudbase (LCL) Gate
    const minLcl = soaring.minCloudbaseAglFt;
    const avgLcl = soaring.avgCloudbaseAglFt;
    let lclVal = '—';
    let lclTone = 'neutral';
    let lclSub = 'No LCL estimate';
    if (minLcl != null && minLcl < 600) {
        lclVal = `~${Math.max(0, Math.round(minLcl)).toLocaleString()} ft AGL`;
        lclTone = minLcl < 300 ? 'nogo' : 'marg';
        lclSub = 'Fog / low cloud risk';
    } else if (avgLcl != null) {
        lclVal = `${Math.round(avgLcl).toLocaleString()} ft AGL`;
        lclTone = avgLcl >= 1500 ? 'go' : 'marg';
        lclSub = avgLcl >= 1500 ? 'Clear ceiling' : 'Low ceiling';
    }

    // 5. Precipitation Gate
    const precipMm = Number(selectedDay.maxPrecipMm ?? 0);
    const precipTone = precipMm >= 0.5 ? 'nogo' : precipMm > 0 ? 'marg' : 'go';
    const precipVal = precipMm > 0 ? `${precipMm.toFixed(1)} mm/h` : 'Dry';
    const precipSub = precipMm >= 2
        ? 'Active rain'
        : precipMm >= 0.5
            ? 'Wet launch risk'
            : precipMm > 0
                ? 'Trace moisture'
                : '0.0 mm/h';

    return [
        { id: 'wind', label: 'Wind & Gust', value: `${avgWind} G ${maxGust} mph`, sub: windSub, tone: windTone },
        { id: 'dir', label: 'Direction', value: shortDominant, sub: dirSub, tone: dirTone, title: rawDominant },
        { id: 'shear', label: 'Shear', value: shearVal, sub: shearSub, tone: shearTone },
        { id: 'lcl', label: 'Cloudbase', value: lclVal, sub: lclSub, tone: lclTone },
        { id: 'precip', label: 'Precip', value: precipVal, sub: precipSub, tone: precipTone },
    ];
}

function getGateToneTokens(tone) {
    if (tone === 'go') {
        return {
            dot: 'var(--go)',
            border: 'var(--go-border)',
            bg: 'var(--bg-surface)',
            sub: 'var(--go)',
        };
    }
    if (tone === 'marg') {
        return {
            dot: 'var(--marg)',
            border: 'var(--marg-border)',
            bg: 'var(--marg-soft)',
            sub: 'var(--marg)',
        };
    }
    if (tone === 'nogo') {
        return {
            dot: 'var(--nogo)',
            border: 'var(--nogo-border)',
            bg: 'var(--nogo-soft)',
            sub: 'var(--nogo)',
        };
    }
    return {
        dot: 'var(--text-muted)',
        border: 'var(--border-hairline)',
        bg: 'var(--bg-surface)',
        sub: 'var(--text-muted)',
    };
}

/**
 * TOP HERO SLOT of SpotPage:
 * - SkyPilot AI Command Brief (.ai-hero-card with Aurora Indigo-Sky top hairline)
 * - Verdict badge, RULE vs ✦ AI source indicator, Multi-Model Consensus summary
 * - Live NOAA METAR Ground-Truth Pill right beside the brief
 * - Inline "Ask SkyPilot about <Site>..." quick-input + 3 one-tap chips + Live Voice trigger
 *   sending real requests to POST /api/chat (or local WebAI) with collapsible tool trace!
 */
function AiCommandBrief({
    site,
    verdict,
    isAiVerdict = false,
    verdictLoading = false,
    verdictStatus = null,
    verdictError = null,
    onRetryVerdict,
    consensus = null,
    observation = null,
    obsLoading = false,
    selectedHour = null,
    selectedDay = null,
    today = null,
    modelMeta = null,
}) {
    const navigate = useNavigate();
    const location = useLocation();
    const { hasKey, isWebAI, hasServerOrUserAi, openSettings, openAiUpsell } = useAppConfig();
    const hasNoUserAi = !hasKey && !isWebAI;

    const triggerAiUpsell = (ctx = {}) => {
        if (typeof openAiUpsell === 'function') {
            openAiUpsell(ctx);
        } else {
            openSettings();
        }
    };

    const [question, setQuestion] = useState('');
    const [asking, setAsking] = useState(false);
    const [askStatus, setAskStatus] = useState({ phase: 'idle', attempt: 0, maxAttempts: INLINE_MAX_RETRIES, message: null });
    const [lastPrompt, setLastPrompt] = useState('');
    const [inlineAnswer, setInlineAnswer] = useState(null);
    const [askError, setAskError] = useState(null);
    const [askBusy, setAskBusy] = useState(false);
    const [toolsExpanded, setToolsExpanded] = useState(false);
    const [synthStepIdx, setSynthStepIdx] = useState(0);
    const [synthElapsedMs, setSynthElapsedMs] = useState(0);
    const abortRef = useRef(null);

    const isSynthesizingAi = Boolean(
        !isAiVerdict &&
        (verdictLoading || verdictStatus?.phase === 'loading' || verdictStatus?.phase === 'retrying')
    );

    // Cycle live AI synthesis micro-steps & elapsed ticker while upgrading from Flight Rules -> AI Verdict
    useEffect(() => {
        if (!isSynthesizingAi) {
            setSynthStepIdx(0);
            setSynthElapsedMs(0);
            return undefined;
        }
        const start = Date.now();
        setSynthStepIdx(0);
        setSynthElapsedMs(0);
        const stepTimer = setInterval(() => {
            setSynthStepIdx((prev) => (prev + 1) % AI_SYNTHESIS_STEPS.length);
        }, 1600);
        const clockTimer = setInterval(() => {
            setSynthElapsedMs(Date.now() - start);
        }, 200);
        return () => {
            clearInterval(stepTimer);
            clearInterval(clockTimer);
        };
    }, [isSynthesizingAi]);

    const preflightGates = useMemo(
        () => buildPreflightGates({ selectedDay, site, verdict }),
        [selectedDay, site, verdict]
    );

    // Clear previous spot's inline AI answer when switching sites
    useEffect(() => {
        abortRef.current?.abort();
        setInlineAnswer(null);
        setAskError(null);
        setAskBusy(false);
        setAskStatus({ phase: 'idle', attempt: 0, maxAttempts: INLINE_MAX_RETRIES, message: null });
        setLastPrompt('');
        setAsking(false);
        setToolsExpanded(false);
    }, [site?.id]);

    useEffect(() => () => abortRef.current?.abort(), []);

    const rating = verdict?.rating || selectedDay?.dayRating || 'MARGINAL';
    const bestWindow = verdict?.bestWindow || null;
    const headline = verdict?.headline || (
        selectedDay
            ? `${selectedDay.avgWindMph ?? 0} G ${selectedDay.maxGustMph ?? 0} mph ${selectedDay.dominantWindDirs || ''} · ${selectedDay.flyableDaylightHours ?? 0}/${selectedDay.totalDaylightHours ?? 13} flyable hrs`
            : 'Analyzing live flight conditions...'
    );
    const reasoning = verdict?.reasoning || 'Loading multi-model wind alignment, vertical shear, and boundary-layer mixing data.';
    const safetyNotes = Array.isArray(verdict?.safetyNotes) ? verdict.safetyNotes : [];

    const metarAgreementColor = observation?.agreement === 'matches'
        ? 'var(--go)'
        : observation?.agreement === 'stronger'
            ? 'var(--nogo)'
            : observation?.agreement === 'lighter'
                ? 'var(--accent)'
                : 'var(--text-secondary)';

    const runInlineAsk = async (rawPrompt, { bypassAuthGate = false } = {}) => {
        const promptText = String(rawPrompt || '').trim();
        if (!promptText || !site) return;

        // Smart contextual AI upsell: intercept before firing a doomed unauthenticated request
        if (!bypassAuthGate && !hasServerOrUserAi) {
            triggerAiUpsell({
                feature: 'ask-ai',
                siteName: site?.name,
                prompt: promptText,
                onConnected: () => {
                    setQuestion('');
                    runInlineAsk(promptText, { bypassAuthGate: true });
                },
            });
            return;
        }

        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;

        setAsking(true);
        setAskError(null);
        setAskBusy(false);
        setLastPrompt(promptText);
        setToolsExpanded(false);
        setInlineAnswer({ prompt: promptText, reply: null, toolResults: [], usedModel: null, durationMs: null, askedAt: Date.now() });

        const initialStatusMsg = `Analyzing ${site.name} ${modelMeta?.shortLabel || 'forecast'} + sounding${observation?.available ? ` + ${observation.stationId}` : ''}…`;
        setAskStatus({ phase: 'loading', attempt: 0, maxAttempts: INLINE_MAX_RETRIES, message: initialStatusMsg });

        const t0 = Date.now();
        const supportedDirs = site.windDirectionsKnown !== false
            ? formatSupportedWindDirections(site.windDirections)
            : 'Unverified launch wind directions';

        const hourSnippet = selectedHour
            ? `Selected forecast hour: ${selectedHour.time}, ${Math.round(selectedHour.wind ?? 0)} G ${Math.round(selectedHour.gust ?? 0)} mph from ${selectedHour.dirCardinal || ''} (${selectedHour.dir ?? 0}°), flyability ${selectedHour.flyability || selectedHour.rating || 'UNKNOWN'}, LCL ${selectedHour.lclFt ?? 'n/a'} ft, BLH ${selectedHour.blhFt ?? 'n/a'} ft.`
            : '';
        const metarSnippet = observation?.available
            ? `Live NOAA METAR (${observation.stationId}, ${observation.distanceMi} mi away, ${observation.ageMinutes}m ago): ${observation.windSpeedMph ?? 0}${observation.windGustMph ? ` G ${observation.windGustMph}` : ''} mph ${observation.windDirCardinal || ''}, ${observation.summary || ''}.`
            : '';
        const consensusSnippet = consensus?.available
            ? `Multi-model consensus (${consensus.agreementLabel}): avg ${consensus.avgWindMph ?? '?'} G ${consensus.avgGustMph ?? '?'} mph, wind spread ${consensus.windSpreadMph ?? '?'} mph, gust spread ${consensus.gustSpreadMph ?? '?'} mph.`
            : '';

        const contextualMessage = `[Spot Cockpit Context: ${site.name} (${site.lat?.toFixed(4)}, ${site.lng?.toFixed(4)}, alt ${site.altitude || 0} ft, faces: ${supportedDirs}, active model: ${modelMeta?.shortLabel || 'Auto'}). ${hourSnippet} ${metarSnippet} ${consensusSnippet}]\n\nPilot question: ${promptText}\n\nAnswer in 1 bold takeaway sentence followed by 2–3 brief bullet points with exact mph/ft numbers.`;

        let parsedProfile = null;
        const rawProfile = localStorage.getItem('skypilot_pilot_profile') || '';
        try { parsedProfile = rawProfile ? JSON.parse(rawProfile) : null; } catch { /* ignore */ }

        try {
            if (isWebAI || isWebAIActive()) {
                const localRes = await runLocalChatAgent({
                    message: contextualMessage,
                    history: [],
                    location: { lat: site.lat, lng: site.lng, name: site.name },
                    pilotProfile: parsedProfile,
                });
                if (controller.signal.aborted) return;
                setInlineAnswer({
                    prompt: promptText,
                    reply: localRes.reply,
                    toolResults: localRes.toolResults || [],
                    usedModel: localRes.usedModel || 'Chrome Gemini Nano',
                    durationMs: Date.now() - t0,
                    askedAt: t0,
                    answeredAt: Date.now(),
                });
                setAskStatus({ phase: 'ready', attempt: 0, maxAttempts: INLINE_MAX_RETRIES, message: null });
                return;
            }

            const payloadStr = JSON.stringify({
                message: contextualMessage,
                history: [],
                location: { lat: site.lat, lng: site.lng, name: site.name },
            });

            for (let attempt = 0; attempt <= INLINE_MAX_RETRIES; attempt++) {
                if (controller.signal.aborted) return;

                if (attempt > 0) {
                    setAskStatus({
                        phase: 'retrying',
                        attempt,
                        maxAttempts: INLINE_MAX_RETRIES,
                        message: `Gemini API is busy — retrying (${attempt}/${INLINE_MAX_RETRIES})…`,
                    });
                }

                const attemptController = new AbortController();
                const onOuterAbort = () => attemptController.abort();
                controller.signal.addEventListener('abort', onOuterAbort, { once: true });

                let timedOut = false;
                const watchdog = setTimeout(() => {
                    timedOut = true;
                    attemptController.abort();
                }, INLINE_ATTEMPT_TIMEOUT_MS);

                let res = null;
                let data = null;
                let fetchErr = null;
                try {
                    res = await fetch('/api/chat', {
                        method: 'POST',
                        signal: attemptController.signal,
                        headers: {
                            'Content-Type': 'application/json',
                            ...getAIHeaders(),
                            ...(rawProfile ? { 'x-pilot-profile': rawProfile } : {}),
                        },
                        body: payloadStr,
                    });
                    data = await res.json().catch(() => ({}));
                } catch (err) {
                    fetchErr = err;
                } finally {
                    clearTimeout(watchdog);
                    controller.signal.removeEventListener('abort', onOuterAbort);
                }

                if (controller.signal.aborted) return;

                if (res?.ok) {
                    setInlineAnswer({
                        prompt: promptText,
                        reply: data?.reply || 'No response returned.',
                        toolResults: Array.isArray(data?.toolResults) ? data.toolResults : [],
                        usedModel: data?.usedModel || 'SkyPilot AI',
                        durationMs: Date.now() - t0,
                        askedAt: t0,
                        answeredAt: Date.now(),
                    });
                    setAskStatus({ phase: 'ready', attempt, maxAttempts: INLINE_MAX_RETRIES, message: null });
                    return;
                }

                const isBusy = timedOut || isBusyChatFailure(res?.status, data, fetchErr?.message);
                if (isBusy) {
                    if (attempt < INLINE_MAX_RETRIES) {
                        const nextRetry = attempt + 1;
                        setAskStatus({
                            phase: 'retrying',
                            attempt: nextRetry,
                            maxAttempts: INLINE_MAX_RETRIES,
                            message: `Gemini API is busy — retrying (${nextRetry}/${INLINE_MAX_RETRIES})…`,
                        });
                        await sleepWithSignal(INLINE_RETRY_BACKOFF_MS[attempt] || 1200, controller.signal);
                        continue;
                    }
                    setAskBusy(true);
                    setAskError('Gemini API is experiencing high demand right now.');
                    setAskStatus({ phase: 'busy', attempt: INLINE_MAX_RETRIES, maxAttempts: INLINE_MAX_RETRIES, message: null });
                    return;
                }

                const detail = data?.error || fetchErr?.message || (res ? `AI request failed (${res.status})` : 'Unable to reach SkyPilot AI.');

                // If the user has zero personal keys configured and the server key failed auth,
                // seamlessly open AiUpsellModal instead of showing a red error banner.
                if (hasNoUserAi && !bypassAuthGate && isAuthKeyError(detail, res?.status)) {
                    setAskError(null);
                    setAskBusy(false);
                    setInlineAnswer(null);
                    setAskStatus({ phase: 'idle', attempt: 0, maxAttempts: INLINE_MAX_RETRIES, message: null });
                    setQuestion(promptText);
                    triggerAiUpsell({
                        feature: 'ask-ai',
                        siteName: site?.name,
                        prompt: promptText,
                        onConnected: () => {
                            setQuestion('');
                            runInlineAsk(promptText, { bypassAuthGate: true });
                        },
                    });
                    return;
                }

                throw new Error(detail);
            }
        } catch (err) {
            if (err.name === 'AbortError' || controller.signal.aborted) return;
            if (hasNoUserAi && !bypassAuthGate && isAuthKeyError(err.message)) {
                setAskError(null);
                setAskBusy(false);
                setInlineAnswer(null);
                setAskStatus({ phase: 'idle', attempt: 0, maxAttempts: INLINE_MAX_RETRIES, message: null });
                setQuestion(promptText);
                triggerAiUpsell({
                    feature: 'ask-ai',
                    siteName: site?.name,
                    prompt: promptText,
                    onConnected: () => {
                        setQuestion('');
                        runInlineAsk(promptText, { bypassAuthGate: true });
                    },
                });
                return;
            }
            setAskError(sanitizeAiErrorMessage(err.message, 'Unable to reach SkyPilot AI — check AI Studio settings.'));
            setAskStatus({ phase: 'error', attempt: 0, maxAttempts: INLINE_MAX_RETRIES, message: null });
        } finally {
            if (!controller.signal.aborted) {
                setAsking(false);
            }
        }
    };

    const handleSubmit = (e) => {
        e.preventDefault();
        const trimmed = question.trim();
        if (!trimmed || asking) return;
        if (hasServerOrUserAi) setQuestion('');
        runInlineAsk(trimmed);
    };

    const navigateToLiveVoice = () => {
        const siteIdentifier = site?.id || site?.name;
        const siteQuery = siteIdentifier ? `&site=${encodeURIComponent(String(siteIdentifier))}` : '';
        navigate(`/chat?mode=voice&autostart=1${siteQuery}`, {
            state: {
                site: site || undefined,
                autoStart: true,
                returnTo: `${location.pathname}${location.search}`,
                returnLabel: site?.name || 'Spot Cockpit',
            },
        });
    };

    const handleLiveVoice = () => {
        if (!hasServerOrUserAi) {
            triggerAiUpsell({
                feature: 'live-voice',
                siteName: site?.name,
                onConnected: () => navigateToLiveVoice(),
            });
            return;
        }
        navigateToLiveVoice();
    };

    const handleContinueInFullChat = () => {
        const siteIdentifier = site?.id || site?.name;
        const q = siteIdentifier ? `?site=${encodeURIComponent(String(siteIdentifier))}` : '';
        const seedMessages = inlineAnswer?.reply
            ? [
                {
                    role: 'user',
                    content: inlineAnswer.prompt,
                    timestamp: inlineAnswer.askedAt || Date.now() - 1000,
                },
                {
                    role: 'assistant',
                    content: inlineAnswer.reply,
                    usedModel: inlineAnswer.usedModel || 'SkyPilot AI',
                    timestamp: inlineAnswer.answeredAt || Date.now(),
                },
            ]
            : undefined;
        navigate(`/chat${q}`, {
            state: {
                site: site || undefined,
                returnTo: `${location.pathname}${location.search}`,
                returnLabel: site?.name || 'Spot Cockpit',
                seedMessages,
            },
        });
    };

    const verdictModelLabel = isAiVerdict ? formatAiModelName(verdict?.usedModel) : null;
    const inlineModelLabel = formatAiModelName(inlineAnswer?.usedModel);
    const suppressVerdictKeyError = Boolean(hasNoUserAi && verdictError && isAuthKeyError(verdictError));
    const showVisibleVerdictError = Boolean(verdictError && !suppressVerdictKeyError);
    const showUnlockStrip = Boolean(hasNoUserAi && !isAiVerdict && !verdictLoading && !isSynthesizingAi);

    return (
        <section className="ai-hero-card rounded-2xl p-4 sm:p-5 space-y-3.5 stagger-1" aria-label="SkyPilot AI Command Brief">
            <div className="flex flex-wrap lg:flex-nowrap items-start justify-between gap-4">
                {/* Left: Primary Verdict Stamp + Provenance + Left-Accented AI Reasoning Block */}
                <div className="space-y-3 flex-1 min-w-0">
                    {/* Clean 2-Part Verdict + Distinct Provenance Bar */}
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className={`${getRatingBadgeClass(rating)} px-3 py-1 rounded-full font-bold tracking-wide text-[12px]`}>
                            {formatVerdictStamp(rating, bestWindow, selectedDay?.date, today)}
                        </span>

                        {isAiVerdict ? (
                            <span
                                className="badge-accent px-2.5 py-0.5 rounded-full font-semibold inline-flex items-center gap-1 text-[11.5px]"
                                title={`Synthesized by ${verdict?.usedModel || 'SkyPilot AI'}`}
                            >
                                <Sparkles size={11} />
                                <span>SkyPilot AI{verdictModelLabel ? ` · ${verdictModelLabel}` : ''}</span>
                            </span>
                        ) : (
                            <span
                                className="px-2.5 py-0.5 rounded-full font-mono-tab text-[11px] font-semibold inline-flex items-center gap-1.5"
                                style={{
                                    background: 'var(--bg-subtle)',
                                    color: 'var(--text-primary)',
                                    border: '1px solid var(--accent-border)',
                                }}
                                title="Deterministic flight-safety rules computed from live Open-Meteo wind, direction, shear & cloudbase — zero AI latency"
                            >
                                <Gauge size={11.5} style={{ color: 'var(--accent)' }} />
                                <span>Flight Rules · Instant</span>
                            </span>
                        )}
                    </div>

                    {/* Left-Accented Verdict Block: Smoothly Morphs Instant Flight Rules (5-Gate Matrix) <-> ✦ AI Verdict */}
                    <div className="relative pl-4 py-0.5">
                        <span
                            aria-hidden="true"
                            className="absolute left-0 top-0 bottom-0 w-[3px] rounded-full"
                            style={{
                                background: isAiVerdict
                                    ? 'var(--ai-grad)'
                                    : 'linear-gradient(180deg, var(--accent) 0%, rgba(148, 163, 184, 0.45) 100%)',
                            }}
                        />

                        <AnimatePresence mode="wait" initial={false}>
                            {isAiVerdict ? (
                                <motion.div
                                    key="ai-verdict-body"
                                    initial={{ opacity: 0, y: 4 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    exit={{ opacity: 0, y: -4 }}
                                    transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                                >
                                    <div
                                        className="text-[10px] font-bold uppercase tracking-[0.1em] inline-flex items-center gap-1 mb-1"
                                        style={{ color: 'var(--accent)' }}
                                    >
                                        <span>✦ AI Verdict</span>
                                    </div>
                                    <h1
                                        className="text-[20px] sm:text-[23px] font-semibold font-display tracking-[-0.025em] leading-[1.25] m-0"
                                        style={{ color: 'var(--text-primary)' }}
                                    >
                                        {headline}
                                    </h1>
                                    <p
                                        className="pl-3.5 mt-2 border-l text-[14px] leading-[1.6] m-0 max-w-[64ch]"
                                        style={{
                                            borderColor: 'var(--border-hairline)',
                                            color: 'var(--text-secondary)',
                                        }}
                                    >
                                        {reasoning}
                                    </p>
                                </motion.div>
                            ) : (
                                <motion.div
                                    key="rule-telemetry-body"
                                    initial={{ opacity: 0, y: 4 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    exit={{ opacity: 0, y: -4 }}
                                    transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                                >
                                    <div
                                        className="text-[10px] font-bold uppercase tracking-[0.1em] inline-flex items-center gap-1.5 mb-1"
                                        style={{ color: 'var(--accent)' }}
                                    >
                                        <SlidersHorizontal size={10} />
                                        <span>Instant Flight Rules</span>
                                    </div>
                                    <h1
                                        className="text-[20px] sm:text-[23px] font-semibold font-display tracking-[-0.025em] leading-[1.25] m-0"
                                        style={{ color: 'var(--text-primary)' }}
                                    >
                                        {headline}
                                    </h1>

                                    {preflightGates.length > 0 ? (
                                        <div
                                            className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-2 mt-3"
                                            aria-label="Preflight Safety Gate Matrix"
                                        >
                                            {preflightGates.map((gate, idx) => {
                                                const tk = getGateToneTokens(gate.tone);
                                                return (
                                                    <div
                                                        key={gate.id}
                                                        title={gate.title || `${gate.label}: ${gate.value} (${gate.sub})`}
                                                        className={`rounded-xl px-3 py-2 space-y-0.5 min-w-0 ${idx === 4 ? 'col-span-2 sm:col-span-1' : ''}`}
                                                        style={{
                                                            background: tk.bg,
                                                            border: `1px solid ${tk.border}`,
                                                        }}
                                                    >
                                                        <div className="flex items-center gap-1.5 min-w-0">
                                                            <span
                                                                className="w-1.5 h-1.5 rounded-full shrink-0"
                                                                style={{
                                                                    background: tk.dot,
                                                                    boxShadow: `0 0 6px ${tk.dot}`,
                                                                }}
                                                                aria-hidden="true"
                                                            />
                                                            <span
                                                                className="text-[9.5px] font-bold uppercase tracking-[0.08em] truncate"
                                                                style={{ color: 'var(--text-muted)' }}
                                                            >
                                                                {gate.label}
                                                            </span>
                                                        </div>
                                                        <div
                                                            className="font-mono-tab text-[13px] font-semibold truncate leading-snug"
                                                            style={{ color: 'var(--text-primary)' }}
                                                        >
                                                            {gate.value}
                                                        </div>
                                                        <div
                                                            className="text-[11px] font-medium truncate leading-tight"
                                                            style={{ color: tk.sub }}
                                                        >
                                                            {gate.sub}
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    ) : (
                                        <p
                                            className="pl-3.5 mt-2 border-l text-[14px] leading-[1.6] m-0 max-w-[64ch]"
                                            style={{
                                                borderColor: 'var(--border-hairline)',
                                                color: 'var(--text-secondary)',
                                            }}
                                        >
                                            {reasoning}
                                        </p>
                                    )}
                                </motion.div>
                            )}
                        </AnimatePresence>
                    </div>

                    {/* Live AI Upgrade Bar OR Sleek Contextual AI Unlock Strip (when hasNoUserAi & no AI verdict active) */}
                    <AnimatePresence initial={false}>
                        {!isAiVerdict && (isSynthesizingAi || verdictStatus?.phase === 'busy' || showVisibleVerdictError) ? (
                            <motion.div
                                key={isSynthesizingAi ? 'ai-synth-live' : 'ai-synth-fallback'}
                                initial={{ opacity: 0, y: -4 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -4 }}
                                transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                                role="status"
                                aria-live="polite"
                                className="relative overflow-hidden rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5"
                                style={
                                    isSynthesizingAi && verdictStatus?.phase !== 'retrying'
                                        ? {
                                            background: 'linear-gradient(135deg, rgba(56, 189, 248, 0.08) 0%, rgba(99, 102, 241, 0.07) 52%, rgba(168, 85, 247, 0.06) 100%), var(--bg-surface)',
                                            border: '1px solid rgba(99, 102, 241, 0.34)',
                                        }
                                        : {
                                            background: 'var(--marg-soft)',
                                            border: '1px solid var(--marg-border)',
                                        }
                                }
                            >
                                {isSynthesizingAi ? (
                                    <>
                                        <div className="flex flex-wrap items-center gap-2 min-w-0 text-xs">
                                            <span className="badge-go px-2 py-0.5 rounded-full text-[10.5px] font-semibold inline-flex items-center gap-1 shrink-0">
                                                <CheckCircle2 size={11} />
                                                <span>Instant Flight Rules</span>
                                            </span>
                                            <ArrowRight size={12} style={{ color: 'var(--text-muted)' }} className="shrink-0" aria-hidden="true" />
                                            <span className="inline-flex items-center gap-1.5 min-w-0">
                                                <span
                                                    className="w-5 h-5 rounded-md flex items-center justify-center shrink-0"
                                                    style={
                                                        verdictStatus?.phase === 'retrying'
                                                            ? { background: 'var(--marg-soft)', color: 'var(--marg)', border: '1px solid var(--marg-border)' }
                                                            : { background: 'var(--ai-grad)', color: '#ffffff' }
                                                    }
                                                    aria-hidden="true"
                                                >
                                                    <Sparkles size={11} className="animate-pulse" />
                                                </span>
                                                <span className="font-semibold shrink-0" style={{ color: 'var(--text-primary)' }}>
                                                    SkyPilot AI
                                                </span>
                                                <span
                                                    className="text-[11.5px] truncate"
                                                    style={{ color: verdictStatus?.phase === 'retrying' ? 'var(--marg)' : 'var(--text-secondary)' }}
                                                >
                                                    {verdictStatus?.phase === 'retrying'
                                                        ? (verdictStatus.message || `Gemini API is busy — retrying (${verdictStatus.attempt}/${verdictStatus.maxAttempts})…`)
                                                        : AI_SYNTHESIS_STEPS[synthStepIdx]}
                                                </span>
                                            </span>
                                        </div>

                                        <div className="flex items-center gap-2 shrink-0 font-mono-tab text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                            <span
                                                className="w-1.5 h-1.5 rounded-full live-dot"
                                                style={{ background: verdictStatus?.phase === 'retrying' ? 'var(--marg)' : 'var(--accent)' }}
                                                aria-hidden="true"
                                            />
                                            <span>{(synthElapsedMs / 1000).toFixed(1)}s</span>
                                        </div>

                                        {/* GPU-accelerated 2px Aurora Sweep Progress Track */}
                                        <div
                                            aria-hidden="true"
                                            className="absolute left-0 right-0 bottom-0 h-[2px] overflow-hidden"
                                            style={{ background: 'var(--border-hairline)' }}
                                        >
                                            <div
                                                className="h-full"
                                                style={{
                                                    width: '34%',
                                                    background: verdictStatus?.phase === 'retrying' ? 'var(--marg)' : 'var(--ai-grad)',
                                                    animation: 'shimmer-slide 1.85s cubic-bezier(0.4, 0, 0.2, 1) infinite',
                                                    willChange: 'transform',
                                                }}
                                            />
                                        </div>
                                    </>
                                ) : (
                                    <>
                                        <div className="flex flex-wrap items-center gap-2 text-xs min-w-0">
                                            <span className="badge-go px-2 py-0.5 rounded-full text-[10.5px] font-semibold inline-flex items-center gap-1 shrink-0">
                                                <CheckCircle2 size={11} />
                                                <span>Instant Flight Rules</span>
                                            </span>
                                            <span className="inline-flex items-center gap-1.5 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
                                                <AlertTriangle size={12} style={{ color: 'var(--marg)' }} className="shrink-0" />
                                                <span>
                                                    {verdictStatus?.phase === 'busy'
                                                        ? 'AI temporarily busy — showing live deterministic flight rules.'
                                                        : sanitizeAiErrorMessage(verdictError, 'AI synthesis unavailable — showing live deterministic flight rules.')}
                                                </span>
                                            </span>
                                        </div>

                                        <div className="flex items-center gap-1.5 shrink-0 text-xs">
                                            {onRetryVerdict && (
                                                <button
                                                    type="button"
                                                    onClick={onRetryVerdict}
                                                    className="press px-2.5 py-1 rounded-lg text-[11.5px] font-semibold inline-flex items-center gap-1"
                                                    style={{
                                                        background: 'var(--bg-surface)',
                                                        border: '1px solid var(--border-strong)',
                                                        color: 'var(--text-primary)',
                                                    }}
                                                >
                                                    <RefreshCw size={11} />
                                                    <span>Retry AI</span>
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                onClick={openSettings}
                                                className="press px-2.5 py-1 rounded-lg text-[11.5px] font-semibold inline-flex items-center gap-1 badge-accent"
                                            >
                                                <Key size={11} />
                                                <span>AI Studio</span>
                                            </button>
                                        </div>
                                    </>
                                )}
                            </motion.div>
                        ) : showUnlockStrip ? (
                            <motion.div
                                key="ai-unlock-strip"
                                initial={{ opacity: 0, y: -4 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -4 }}
                                transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                                className="relative overflow-hidden rounded-xl px-3.5 py-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5"
                                style={{
                                    background: 'linear-gradient(135deg, rgba(56, 189, 248, 0.08) 0%, rgba(99, 102, 241, 0.07) 52%, rgba(168, 85, 247, 0.06) 100%), var(--bg-surface)',
                                    border: '1px solid rgba(99, 102, 241, 0.34)',
                                }}
                            >
                                <div className="flex flex-wrap items-center gap-2 min-w-0 text-xs">
                                    <span className="badge-go px-2 py-0.5 rounded-full text-[10.5px] font-semibold inline-flex items-center gap-1 shrink-0">
                                        <CheckCircle2 size={11} />
                                        <span>Instant Flight Rules</span>
                                    </span>
                                    <span className="inline-flex items-center gap-1.5 min-w-0" style={{ color: 'var(--text-secondary)' }}>
                                        <Sparkles size={12} style={{ color: 'var(--accent)' }} className="shrink-0" />
                                        <span className="text-[12px] leading-snug">
                                            <strong style={{ color: 'var(--text-primary)', fontWeight: 600 }}>
                                                Add AI key (free/paid) for detailed insights
                                            </strong>{' '}
                                            <span style={{ color: 'var(--text-muted)' }}>or free Chrome Gemini Nano</span>
                                        </span>
                                    </span>
                                </div>

                                <button
                                    type="button"
                                    onClick={() => triggerAiUpsell({ feature: 'spot-brief', siteName: site?.name })}
                                    className="press px-3 py-1.5 rounded-xl text-xs font-semibold shrink-0 inline-flex items-center gap-1.5"
                                    style={{ background: 'var(--accent-solid)', color: '#ffffff' }}
                                >
                                    <span>Add AI Key</span>
                                    <ArrowRight size={12} />
                                </button>
                            </motion.div>
                        ) : null}
                    </AnimatePresence>

                    {(consensus?.warning || safetyNotes.length > 0) && (
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                            {consensus?.warning && (
                                <span
                                    className="inline-flex items-center gap-1.5 text-[11.5px] font-medium px-2.5 py-1 rounded-lg"
                                    style={{
                                        background: 'var(--marg-soft)',
                                        border: '1px solid var(--marg-border)',
                                        color: 'var(--marg)',
                                    }}
                                >
                                    <AlertTriangle size={11} className="shrink-0" />
                                    <span>{consensus.warning}</span>
                                </span>
                            )}
                            {safetyNotes.map((note, idx) => (
                                <span
                                    key={idx}
                                    className="inline-flex items-center gap-1 text-[11.5px] px-2.5 py-1 rounded-lg"
                                    style={{
                                        background: 'var(--marg-soft)',
                                        border: '1px solid var(--marg-border)',
                                        color: 'var(--text-secondary)',
                                    }}
                                >
                                    <AlertTriangle size={11} style={{ color: 'var(--marg)' }} className="shrink-0" />
                                    <span>{note}</span>
                                </span>
                            ))}
                        </div>
                    )}
                </div>

                {/* Right: Live NOAA METAR Ground-Truth Card (Clickable Radix Popover Inspector when available) */}
                {!obsLoading && observation?.available ? (
                    <Popover.Root>
                        <Popover.Trigger asChild>
                            <button
                                type="button"
                                aria-label={`Inspect Live NOAA METAR ${observation.stationId}`}
                                className="group press sp-card hover:border-[var(--accent-border)] rounded-xl px-3.5 py-2.5 w-full sm:w-auto sm:min-w-[245px] lg:max-w-[295px] shrink-0 space-y-1 text-left"
                            >
                                <div className="flex items-center justify-between gap-2 text-[11px]">
                                    <span
                                        className="font-semibold uppercase tracking-wider inline-flex items-center gap-1"
                                        style={{ color: 'var(--text-muted)' }}
                                    >
                                        <Radio size={11} style={{ color: 'var(--accent)' }} />
                                        Live NOAA METAR
                                    </span>
                                    <span className="font-mono-tab font-semibold" style={{ color: 'var(--go)' }}>
                                        ● {observation.ageMinutes != null ? `${observation.ageMinutes}m ago` : 'Live'}
                                    </span>
                                </div>

                                <div className="flex items-baseline justify-between gap-3">
                                    <span
                                        className="text-xs font-semibold truncate"
                                        style={{ color: 'var(--text-primary)' }}
                                        title={observation.stationName || observation.stationId}
                                    >
                                        {observation.stationId}
                                        {observation.stationName ? ` · ${observation.stationName.split(',')[0]}` : ''}
                                    </span>
                                    <span
                                        className="text-sm font-semibold font-mono-tab whitespace-nowrap"
                                        style={{ color: 'var(--text-primary)' }}
                                    >
                                        {observation.windSpeedMph != null
                                            ? `${Math.round(observation.windSpeedMph)}${observation.windGustMph ? ` G ${Math.round(observation.windGustMph)}` : ''} mph`
                                            : 'Calm'}
                                    </span>
                                </div>

                                <div className="flex items-center justify-between gap-2 text-[11px] font-mono-tab">
                                    <span className="truncate" style={{ color: metarAgreementColor }}>
                                        {observation.summary || `${observation.windDirCardinal || 'VRB'} · ${observation.distanceMi ?? '?'} mi`}
                                    </span>
                                    {observation.flightCategory && (
                                        <span
                                            className="px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0"
                                            style={{
                                                background: 'var(--bg-elevated)',
                                                color: 'var(--text-secondary)',
                                                border: '1px solid var(--border-hairline)',
                                            }}
                                        >
                                            {observation.flightCategory}
                                        </span>
                                    )}
                                </div>

                                <div className="text-[10.5px] font-mono-tab flex items-center justify-between gap-2" style={{ color: 'var(--text-muted)' }}>
                                    <span className="truncate">
                                        {observation.windVariable
                                            ? 'VRB'
                                            : `${observation.windDirCardinal || ''} ${observation.windDirDeg != null ? `${observation.windDirDeg}°` : ''}`.trim()}
                                        {observation.tempF != null ? ` · ${Math.round(observation.tempF)}°F` : ''}
                                        {observation.distanceMi != null ? ` · ${observation.distanceMi} mi` : ''}
                                    </span>
                                    <span
                                        className="text-[10.5px] font-sans font-medium opacity-75 group-hover:opacity-100 transition-opacity shrink-0"
                                        style={{ color: 'var(--accent)' }}
                                    >
                                        Inspect ↗
                                    </span>
                                </div>
                            </button>
                        </Popover.Trigger>

                        <Popover.Portal>
                            <Popover.Content
                                align="end"
                                sideOffset={8}
                                collisionPadding={12}
                                className="sp-glass rounded-2xl p-4 w-[min(360px,calc(100vw-24px))] space-y-3 outline-none"
                                style={{
                                    zIndex: 1600,
                                    background: 'var(--bg-surface)',
                                    border: '1px solid var(--border-strong)',
                                    boxShadow: 'var(--shadow-float)',
                                }}
                            >
                                {/* Station Header */}
                                <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                        <div className="flex items-center gap-1.5">
                                            <Radio size={12} style={{ color: 'var(--accent)' }} className="shrink-0" />
                                            <span className="text-[10.5px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                                                Live NOAA METAR Station
                                            </span>
                                        </div>
                                        <div className="text-sm font-semibold font-display mt-0.5 truncate" style={{ color: 'var(--text-primary)' }}>
                                            {observation.stationId}
                                            {observation.stationName ? ` · ${observation.stationName}` : ''}
                                        </div>
                                        <div className="text-[11px] font-mono-tab mt-0.5" style={{ color: 'var(--text-muted)' }}>
                                            {observation.ageMinutes != null ? `${observation.ageMinutes}m ago` : 'Live'}
                                            {observation.distanceMi != null ? ` · ${observation.distanceMi} mi away` : ''}
                                            {observation.elevationDeltaFt != null
                                                ? ` · Δ ${observation.elevationDeltaFt >= 0 ? '+' : ''}${Math.round(observation.elevationDeltaFt).toLocaleString()} ft`
                                                : ''}
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                        {observation.flightCategory && (
                                            <span
                                                className={`${observation.flightCategory === 'VFR' ? 'badge-go' : observation.flightCategory === 'MVFR' ? 'badge-marg' : 'badge-nogo'} px-2 py-0.5 rounded-full font-mono-tab text-[10.5px] font-semibold`}
                                            >
                                                {observation.flightCategory}
                                            </span>
                                        )}
                                        <Popover.Close
                                            aria-label="Close METAR inspector"
                                            className="press p-1 rounded-lg"
                                            style={{ color: 'var(--text-muted)' }}
                                        >
                                            <X size={14} />
                                        </Popover.Close>
                                    </div>
                                </div>

                                {/* Live Wind + Temp/Dewpoint Grid */}
                                <div className="grid grid-cols-2 gap-2 font-mono-tab">
                                    <div className="sp-elevated rounded-xl px-3 py-2">
                                        <div className="text-[10px] uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                                            Live Wind
                                        </div>
                                        <div className="text-sm font-semibold mt-0.5" style={{ color: 'var(--text-primary)' }}>
                                            {observation.windSpeedMph != null
                                                ? `${Math.round(observation.windSpeedMph)}${observation.windGustMph ? ` G ${Math.round(observation.windGustMph)}` : ''} mph`
                                                : 'Calm'}
                                        </div>
                                        <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                                            {observation.windVariable
                                                ? 'Variable direction'
                                                : `${observation.windDirCardinal || '—'}${observation.windDirDeg != null ? ` (${observation.windDirDeg}°)` : ''}`}
                                        </div>
                                    </div>

                                    <div className="sp-elevated rounded-xl px-3 py-2">
                                        <div className="text-[10px] uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                                            Temp / Dewpoint
                                        </div>
                                        <div className="text-sm font-semibold mt-0.5" style={{ color: 'var(--text-primary)' }}>
                                            {observation.tempF != null ? `${Math.round(observation.tempF)}°F` : '—'}
                                            {observation.dewpointF != null ? ` / ${Math.round(observation.dewpointF)}°F` : ''}
                                        </div>
                                        <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                                            {observation.stationElevFt != null
                                                ? `Elev ${Math.round(observation.stationElevFt).toLocaleString()} ft`
                                                : 'Surface obs'}
                                        </div>
                                    </div>
                                </div>

                                {/* Model vs Live Reality Delta */}
                                {observation.summary && (
                                    <div
                                        className="rounded-xl px-3 py-2 text-xs font-mono-tab"
                                        style={{
                                            background: 'var(--bg-elevated)',
                                            border: '1px solid var(--border-hairline)',
                                            color: metarAgreementColor,
                                        }}
                                    >
                                        <span className="font-sans text-[10.5px] uppercase tracking-wider block mb-0.5" style={{ color: 'var(--text-muted)' }}>
                                            Model vs Live Reality
                                        </span>
                                        {observation.summary}
                                    </div>
                                )}

                                {/* Raw METAR String + 1-Click Copy */}
                                {observation.rawMetar && (
                                    <div className="space-y-1">
                                        <div className="flex items-center justify-between text-[10.5px]">
                                            <span className="uppercase tracking-wider font-semibold" style={{ color: 'var(--text-muted)' }}>
                                                Raw METAR
                                            </span>
                                            <button
                                                type="button"
                                                onClick={async () => {
                                                    try {
                                                        await navigator.clipboard.writeText(observation.rawMetar);
                                                        toast.success(`Copied ${observation.stationId} METAR`);
                                                    } catch {
                                                        toast.error('Could not copy METAR');
                                                    }
                                                }}
                                                className="press inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-medium"
                                                style={{
                                                    background: 'var(--bg-subtle)',
                                                    border: '1px solid var(--border-hairline)',
                                                    color: 'var(--text-secondary)',
                                                }}
                                            >
                                                <Copy size={10} />
                                                <span>Copy</span>
                                            </button>
                                        </div>
                                        <code
                                            className="block font-mono-tab text-[11px] leading-relaxed p-2.5 rounded-xl break-words"
                                            style={{
                                                background: 'var(--bg-subtle)',
                                                border: '1px solid var(--border-hairline)',
                                                color: 'var(--text-primary)',
                                            }}
                                        >
                                            {observation.rawMetar}
                                        </code>
                                    </div>
                                )}

                                {/* External NOAA AviationWeather Link */}
                                <a
                                    href={`https://aviationweather.gov/data/metar/?ids=${encodeURIComponent(observation.stationId)}&decoded=1`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="press w-full py-2 px-3 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 badge-accent"
                                    style={{ textDecoration: 'none' }}
                                >
                                    <span>View on AviationWeather.gov</span>
                                    <ExternalLink size={12} />
                                </a>
                            </Popover.Content>
                        </Popover.Portal>
                    </Popover.Root>
                ) : (
                    <div
                        className="sp-card rounded-xl px-3.5 py-2.5 w-full sm:w-auto sm:min-w-[245px] lg:max-w-[295px] shrink-0 space-y-1"
                        aria-label="Live NOAA METAR observation"
                    >
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span
                                className="font-semibold uppercase tracking-wider inline-flex items-center gap-1"
                                style={{ color: 'var(--text-muted)' }}
                            >
                                <Radio size={11} style={{ color: 'var(--accent)' }} />
                                Live NOAA METAR
                            </span>
                            <span className="font-mono-tab" style={{ color: 'var(--text-muted)' }}>
                                {obsLoading ? 'Syncing…' : 'Offline'}
                            </span>
                        </div>

                        {obsLoading ? (
                            <div className="space-y-1.5 py-1">
                                <div className="h-3.5 w-32 rounded" style={{ background: 'var(--bg-elevated)' }} />
                                <div className="h-3 w-44 rounded" style={{ background: 'var(--bg-elevated)' }} />
                            </div>
                        ) : (
                            <div className="space-y-0.5 py-0.5">
                                <div className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
                                    No nearby METAR
                                </div>
                                <div className="text-[11px] leading-snug" style={{ color: 'var(--text-muted)' }}>
                                    {observation?.reason || 'No active NOAA weather station within 60 mi.'}
                                </div>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* Inline Quick Ask SkyPilot Bar */}
            <div className="pt-3 border-t space-y-2.5" style={{ borderColor: 'var(--border-hairline)' }}>
                <form onSubmit={handleSubmit} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                    <div
                        className="flex-1 min-w-[200px] flex items-center gap-2 px-3.5 py-2 rounded-xl"
                        style={{
                            background: 'var(--bg-surface)',
                            border: '1px solid var(--border-hairline)',
                        }}
                    >
                        <Sparkles size={14} style={{ color: 'var(--accent)' }} className="shrink-0" />
                        <input
                            type="text"
                            value={question}
                            onChange={(e) => setQuestion(e.target.value)}
                            placeholder={`Ask SkyPilot about ${site?.name || 'this launch'}...`}
                            aria-label={`Ask SkyPilot about ${site?.name || 'this launch'}`}
                            className="flex-1 bg-transparent text-[13.5px] outline-none min-w-0"
                            style={{ color: 'var(--text-primary)' }}
                        />
                    </div>
                    <button
                        type="submit"
                        disabled={asking || !question.trim()}
                        className="press px-4 py-2 rounded-xl text-xs font-semibold shrink-0 inline-flex items-center gap-1.5 disabled:opacity-50"
                        style={{ background: 'var(--accent-solid)', color: '#ffffff' }}
                    >
                        <Send size={12} />
                        <span>Ask SkyPilot</span>
                    </button>
                    <button
                        type="button"
                        onClick={handleLiveVoice}
                        onMouseEnter={() => prefetchRoute('/chat')}
                        onFocus={() => prefetchRoute('/chat')}
                        className="press px-3.5 py-2 rounded-xl text-xs font-semibold shrink-0 sp-card inline-flex items-center gap-1.5"
                        style={{ color: 'var(--text-primary)' }}
                    >
                        <Mic size={13} style={{ color: 'var(--accent)' }} />
                        <span>Live Voice</span>
                    </button>
                </form>

                {/* One-tap inline chips */}
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span style={{ color: 'var(--text-muted)' }}>Quick ask:</span>
                    {QUICK_CHIPS.map((chip) => (
                        <button
                            key={chip}
                            type="button"
                            disabled={asking}
                            onClick={() => runInlineAsk(chip)}
                            className="press px-2.5 py-1 rounded-full sp-elevated hover:border-[var(--accent-border)] hover:text-[var(--text-primary)] text-[12px] disabled:opacity-50"
                            style={{ color: 'var(--text-secondary)' }}
                        >
                            {chip}
                        </button>
                    ))}
                </div>

                {/* Smoothly Expanding Luminous Inline AI Response Card */}
                <AnimatePresence initial={false}>
                    {(asking || inlineAnswer || askError) && (
                        <motion.div
                            key="inline-ai-response"
                            initial={{ opacity: 0, y: -6 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -6 }}
                            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                            className="relative overflow-hidden rounded-2xl pl-5 pr-4 py-4 space-y-3"
                            style={{
                                background: 'linear-gradient(135deg, rgba(56, 189, 248, 0.08) 0%, rgba(99, 102, 241, 0.07) 48%, rgba(168, 85, 247, 0.06) 100%), var(--bg-elevated)',
                                border: '1px solid rgba(99, 102, 241, 0.36)',
                                boxShadow: 'var(--shadow-card)',
                            }}
                        >
                            <span
                                aria-hidden="true"
                                className="absolute left-0 top-0 bottom-0 w-[4px]"
                                style={{ background: 'var(--ai-grad)' }}
                            />
                            {asking ? (
                                <div className="flex items-center justify-between gap-2">
                                    <div
                                        role="status"
                                        aria-live="polite"
                                        className="flex items-center gap-2.5 text-xs font-mono-tab"
                                        style={{ color: askStatus.phase === 'retrying' ? 'var(--marg)' : 'var(--accent)' }}
                                    >
                                        <span
                                            className="w-6 h-6 rounded-lg ai-pill-brand flex items-center justify-center shrink-0"
                                            aria-hidden="true"
                                        >
                                            <RefreshCw size={12} className="animate-spin" />
                                        </span>
                                        <span>
                                            {askStatus.message || `Analyzing ${site?.name} ${modelMeta?.shortLabel || 'forecast'} + sounding…`}
                                        </span>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            abortRef.current?.abort();
                                            setAsking(false);
                                            setInlineAnswer(null);
                                            setAskStatus({ phase: 'idle', attempt: 0, maxAttempts: INLINE_MAX_RETRIES, message: null });
                                        }}
                                        aria-label="Cancel request"
                                        className="press p-1 rounded-lg"
                                        style={{ color: 'var(--text-muted)' }}
                                    >
                                        <X size={14} />
                                    </button>
                                </div>
                            ) : askError ? (
                                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                    <div
                                        role="status"
                                        aria-live="polite"
                                        className="flex items-center gap-2"
                                        style={{ color: askBusy ? 'var(--marg)' : 'var(--nogo)' }}
                                    >
                                        <AlertTriangle size={14} className="shrink-0" />
                                        <span>{askError}</span>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        {lastPrompt && (
                                            <button
                                                type="button"
                                                onClick={() => runInlineAsk(lastPrompt)}
                                                className="press px-2.5 py-1 rounded-lg font-semibold inline-flex items-center gap-1"
                                                style={{
                                                    background: 'var(--bg-surface)',
                                                    border: '1px solid var(--border-strong)',
                                                    color: 'var(--text-primary)',
                                                }}
                                            >
                                                <RefreshCw size={11} />
                                                <span>Retry</span>
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            onClick={openSettings}
                                            className="press px-2.5 py-1 rounded-lg font-semibold badge-accent inline-flex items-center gap-1"
                                        >
                                            <Key size={11} /> AI Studio
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => { setAskError(null); setAskBusy(false); setInlineAnswer(null); }}
                                            aria-label="Close error"
                                            className="press p-1 rounded-lg"
                                            style={{ color: 'var(--text-muted)' }}
                                        >
                                            <X size={14} />
                                        </button>
                                    </div>
                                </div>
                            ) : inlineAnswer?.reply ? (
                                <>
                                    {/* Crisp Conversation Header + Action Bar */}
                                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                                            <span
                                                className="w-6 h-6 rounded-lg ai-pill-brand flex items-center justify-center shrink-0"
                                                aria-hidden="true"
                                            >
                                                <Sparkles size={12} />
                                            </span>
                                            <span
                                                className="text-xs font-semibold font-display"
                                                style={{ color: 'var(--text-primary)' }}
                                            >
                                                SkyPilot AI
                                            </span>
                                            <span
                                                className="px-2 py-0.5 rounded-full font-mono-tab text-[11px]"
                                                style={{
                                                    background: 'var(--bg-surface)',
                                                    border: '1px solid var(--border-hairline)',
                                                    color: 'var(--text-secondary)',
                                                }}
                                            >
                                                {inlineModelLabel || 'AI Co-Pilot'}
                                                {inlineAnswer.durationMs ? ` · ${(inlineAnswer.durationMs / 1000).toFixed(1)}s` : ''}
                                            </span>
                                        </div>

                                        <div className="flex flex-wrap items-center gap-1.5">
                                            {inlineAnswer.toolResults?.length > 0 && (
                                                <button
                                                    type="button"
                                                    onClick={() => setToolsExpanded((v) => !v)}
                                                    className="press inline-flex items-center gap-1 px-2 py-1 rounded-lg font-mono-tab text-[11px]"
                                                    style={{
                                                        background: 'var(--bg-surface)',
                                                        border: '1px solid var(--border-hairline)',
                                                        color: 'var(--text-secondary)',
                                                    }}
                                                >
                                                    <Wrench size={10} />
                                                    <span>{inlineAnswer.toolResults.length} tool{inlineAnswer.toolResults.length > 1 ? 's' : ''}</span>
                                                    {toolsExpanded ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                onClick={async () => {
                                                    try {
                                                        await navigator.clipboard.writeText(inlineAnswer.reply);
                                                        toast('Answer copied');
                                                    } catch {
                                                        toast.error('Could not copy answer');
                                                    }
                                                }}
                                                className="press px-2.5 py-1 rounded-lg text-[11.5px] font-medium inline-flex items-center gap-1 hover:border-[var(--border-strong)]"
                                                style={{
                                                    background: 'var(--bg-surface)',
                                                    border: '1px solid var(--border-hairline)',
                                                    color: 'var(--text-secondary)',
                                                }}
                                            >
                                                <Copy size={11} />
                                                <span>Copy</span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={handleContinueInFullChat}
                                                onMouseEnter={() => prefetchRoute('/chat')}
                                                onFocus={() => prefetchRoute('/chat')}
                                                className="press px-2.5 py-1 rounded-lg text-[11.5px] font-semibold inline-flex items-center gap-1"
                                                style={{ background: 'var(--accent-solid)', color: '#ffffff' }}
                                            >
                                                <span>Continue in Full Chat</span>
                                                <ArrowRight size={11} />
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setInlineAnswer(null)}
                                                aria-label="Close AI response"
                                                className="press p-1 rounded-lg"
                                                style={{ color: 'var(--text-muted)' }}
                                            >
                                                <X size={14} />
                                            </button>
                                        </div>
                                    </div>

                                    {toolsExpanded && inlineAnswer.toolResults?.length > 0 && (
                                        <div
                                            className="rounded-xl p-2.5 space-y-1 text-[11.5px] font-mono-tab"
                                            style={{
                                                background: 'var(--bg-surface)',
                                                border: '1px solid var(--border-hairline)',
                                                color: 'var(--text-secondary)',
                                            }}
                                        >
                                            {inlineAnswer.toolResults.map((tr, i) => (
                                                <div key={i} className="flex items-center justify-between gap-2">
                                                    <span style={{ color: 'var(--accent)' }}>↳ {tr.tool}</span>
                                                    <span className="truncate" style={{ color: 'var(--text-muted)' }}>
                                                        {tr.error ? `Error: ${tr.error}` : 'OK'}
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    )}

                                    {/* Sleek Quoted User Prompt Strip */}
                                    <div
                                        className="text-xs px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 max-w-full"
                                        style={{
                                            background: 'var(--bg-surface)',
                                            border: '1px solid var(--border-hairline)',
                                            color: 'var(--text-secondary)',
                                        }}
                                    >
                                        <span className="font-mono-tab font-semibold shrink-0" style={{ color: 'var(--accent)' }}>
                                            Q:
                                        </span>
                                        <span className="truncate">“{inlineAnswer.prompt}”</span>
                                    </div>

                                    {/* Scannable Cockpit Markdown Body */}
                                    <div className="pt-0.5">
                                        <InlineMarkdown text={inlineAnswer.reply} />
                                    </div>

                                    {/* Smooth Hairline Footer Follow-Up Bar */}
                                    <div
                                        className="pt-3 border-t flex flex-wrap items-center justify-between gap-2 text-xs"
                                        style={{ borderColor: 'var(--border-hairline)' }}
                                    >
                                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                            Want deeper analysis or a multi-day comparison?
                                        </span>
                                        <div className="flex flex-wrap items-center gap-2">
                                            <button
                                                type="button"
                                                onClick={handleContinueInFullChat}
                                                onMouseEnter={() => prefetchRoute('/chat')}
                                                onFocus={() => prefetchRoute('/chat')}
                                                className="press px-2.5 py-1 rounded-lg text-[11.5px] font-semibold badge-accent inline-flex items-center gap-1"
                                            >
                                                <span>Continue in Full Chat</span>
                                                <ArrowRight size={11} />
                                            </button>
                                            <button
                                                type="button"
                                                onClick={handleLiveVoice}
                                                onMouseEnter={() => prefetchRoute('/chat')}
                                                onFocus={() => prefetchRoute('/chat')}
                                                className="press px-2.5 py-1 rounded-lg text-[11.5px] font-semibold inline-flex items-center gap-1 hover:border-[var(--border-strong)]"
                                                style={{
                                                    background: 'var(--bg-surface)',
                                                    border: '1px solid var(--border-hairline)',
                                                    color: 'var(--text-primary)',
                                                }}
                                            >
                                                <Mic size={11} style={{ color: 'var(--accent)' }} />
                                                <span>Discuss in Voice</span>
                                            </button>
                                        </div>
                                    </div>
                                </>
                            ) : null}
                        </motion.div>
                    )}
                </AnimatePresence>
            </div>
        </section>
    );
}

export default memo(AiCommandBrief);
