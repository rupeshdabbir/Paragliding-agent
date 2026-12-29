import { useRef, useEffect, useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import {
    LocateFixed,
    Send,
    Square,
    Trash2,
    Sparkles,
    Key,
    AudioLines,
    Copy,
    Check,
    ChevronDown,
    ArrowLeft,
    ArrowRight,
    AlertTriangle,
    Mic,
    MessageSquare,
    CheckCircle2,
    Loader2,
    RotateCcw,
} from 'lucide-react';
import { toast } from './UpdateToast.jsx';
import SkyPilotLogo from './SkyPilotLogo.jsx';
import { getModelMeta, getAIProvider } from '../utils/aiHeaders.jsx';
import { useAppConfig } from '../context/AppConfigContext.jsx';

const DRAWER_PROMPTS = [
    { text: 'Can I fly here today?', icon: '🪂' },
    { text: 'Best sites within 35 miles?', icon: '🗺️' },
    { text: 'Wind shear & altitude winds right now?', icon: '💨' },
    { text: 'Better window to fly later?', icon: '⏰' },
];

const PAGE_PROMPTS = [
    { text: 'Can I fly today near me?', icon: '📍', category: 'Conditions' },
    { text: 'Best sites within 35 miles?', icon: '🗺️', category: 'Sites' },
    { text: 'Wind shear & altitude winds right now?', icon: '💨', category: 'Wind' },
    { text: 'Better time window to fly today?', icon: '⏰', category: 'Timing' },
    { text: 'Can I do kiting right now?', icon: '🪁', category: 'Kiting' },
    { text: 'Is it safe to fly in thermals today?', icon: '☀️', category: 'Safety' },
];

const TOOL_TRACE_LABELS = {
    get_paragliding_sites: 'Scanned launch catalog',
    get_weather_forecast: 'Fetched multi-altitude forecast',
    analyze_flying_conditions: 'Evaluated wind, gusts & shear',
    lookup_site_conditions: 'Checked site, models & live METAR',
    get_live_observations: 'Checked live NOAA METAR',
};

function slugifySiteId(site) {
    if (site?.id) return String(site.id);
    return String(site?.name || 'spot')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '');
}

function getRatingBadgeMeta(rating) {
    const norm = String(rating || '').toUpperCase();
    if (norm === 'GO') return { label: 'GO', className: 'badge-go' };
    if (norm === 'MARGINAL' || norm === 'MARG') return { label: 'MARG', className: 'badge-marg' };
    return { label: 'NO-GO', className: 'badge-nogo' };
}

function extractFlightCards(toolResults = []) {
    const cards = [];
    const seen = new Set();

    for (const tr of toolResults) {
        if (tr.tool === 'analyze_flying_conditions' && Array.isArray(tr.result?.sites)) {
            for (const item of tr.result.sites) {
                const site = item?.site;
                if (!site?.name) continue;
                const key = slugifySiteId(site);
                if (seen.has(key)) continue;
                seen.add(key);

                const cur = item.weather?.current || {};
                const windMph = item.analysis?.windSpeed ?? cur.windSpeed10m ?? site.currentWindMph;
                const gustMph = item.analysis?.windGusts ?? cur.windGusts ?? site.currentGustMph;
                const windDir = item.analysis?.windDirCardinal ?? cur.windDirCardinal ?? site.currentWindDir ?? '';
                const bestWindow = item.analysis?.bestWindow || item.bestWindow || null;
                const summaryNote =
                    item.analysis?.rating === 'NO_GO'
                        ? item.analysis?.issues?.[0]
                        : item.analysis?.positives?.[0] || item.analysis?.issues?.[0];

                cards.push({
                    id: key,
                    site,
                    rating: item.analysis?.rating || site.rating || 'MARGINAL',
                    windMph: Number.isFinite(Number(windMph)) ? Math.round(Number(windMph)) : null,
                    gustMph: Number.isFinite(Number(gustMph)) ? Math.round(Number(gustMph)) : null,
                    windDir,
                    bestWindow,
                    summaryNote,
                });
            }
        } else if (tr.tool === 'lookup_site_conditions' && tr.result?.site?.name) {
            const site = tr.result.site;
            const key = slugifySiteId(site);
            if (!seen.has(key)) {
                seen.add(key);
                const cur = tr.result.currentConditions || {};
                const windMph = cur.windSpeedMph ?? cur.windSpeed10m ?? site.currentWindMph;
                const gustMph = cur.windGustsMph ?? cur.windGusts ?? site.currentGustMph;
                const windDir = cur.windDirCardinal ?? site.currentWindDir ?? '';
                const firstDay = Array.isArray(tr.result.outlook) ? tr.result.outlook[0] : null;
                cards.push({
                    id: key,
                    site,
                    rating: tr.result.rating || firstDay?.rating || site.rating || null,
                    windMph: Number.isFinite(Number(windMph)) ? Math.round(Number(windMph)) : null,
                    gustMph: Number.isFinite(Number(gustMph)) ? Math.round(Number(gustMph)) : null,
                    windDir,
                    bestWindow: firstDay?.bestWindow || null,
                    summaryNote: tr.result.modelLabel
                        ? `${tr.result.modelLabel}${tr.result.observation?.stationId ? ` · METAR ${tr.result.observation.stationId}` : ''}`
                        : (site.region || null),
                });
            }
        } else if (tr.tool === 'get_paragliding_sites' && Array.isArray(tr.result?.sites)) {
            for (const site of tr.result.sites.slice(0, 4)) {
                if (!site?.name) continue;
                const key = slugifySiteId(site);
                if (seen.has(key)) continue;
                seen.add(key);

                cards.push({
                    id: key,
                    site,
                    rating: site.rating || null,
                    windMph: Number.isFinite(Number(site.currentWindMph)) ? Math.round(Number(site.currentWindMph)) : null,
                    gustMph: Number.isFinite(Number(site.currentGustMph)) ? Math.round(Number(site.currentGustMph)) : null,
                    windDir: site.currentWindDir || '',
                    bestWindow: null,
                    summaryNote: site.region || (site.altitude ? `${Math.round(site.altitude).toLocaleString()} ft ASL` : null),
                });
            }
        }
    }

    return cards.slice(0, 4);
}

function InlineFlightCard({ card, onOpenSpot }) {
    const badge = card.rating ? getRatingBadgeMeta(card.rating) : null;
    const windStr =
        card.windMph != null
            ? `${card.windDir ? `${card.windDir} ` : ''}${card.windMph}${card.gustMph != null ? ` G ${card.gustMph}` : ''} mph`
            : null;

    return (
        <div className="sp-elevated sp-card-hover rounded-xl p-3 flex flex-col justify-between gap-2">
            <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                    <div
                        className="text-[13.5px] font-semibold font-display truncate"
                        style={{ color: 'var(--text-primary)' }}
                    >
                        {card.site.name}
                    </div>
                    {(card.site.region || card.site.altitude > 0) && (
                        <div className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                            {[
                                card.site.region,
                                card.site.altitude > 0 ? `${Math.round(card.site.altitude).toLocaleString()} ft` : null,
                            ]
                                .filter(Boolean)
                                .join(' · ')}
                        </div>
                    )}
                </div>
                {badge && (
                    <span className={`${badge.className} text-[10.5px] font-semibold px-2 py-0.5 rounded-full shrink-0 font-mono-tab`}>
                        {badge.label}
                    </span>
                )}
            </div>

            {(windStr || card.bestWindow) && (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] font-mono-tab" style={{ color: 'var(--text-secondary)' }}>
                    {windStr && <span>{windStr}</span>}
                    {card.bestWindow && (
                        <span style={{ color: 'var(--text-muted)' }}>· {card.bestWindow}</span>
                    )}
                </div>
            )}

            {card.summaryNote && (
                <div className="text-[11.5px] line-clamp-2 leading-snug" style={{ color: 'var(--text-secondary)' }}>
                    {card.summaryNote}
                </div>
            )}

            <div className="pt-1 flex items-center justify-between">
                <button
                    type="button"
                    onClick={() => onOpenSpot(card.id, card.site)}
                    className="press inline-flex items-center gap-1 text-xs font-semibold"
                    style={{ color: 'var(--accent)' }}
                >
                    <span>Open Cockpit</span>
                    <ArrowRight size={12} />
                </button>
            </div>
        </div>
    );
}

function ToolTraceDisclosure({ toolResults = [] }) {
    if (!toolResults.length) return null;

    const summaryLabels = toolResults.map((t) => TOOL_TRACE_LABELS[t.tool] || t.tool);
    const headline =
        toolResults.length === 1
            ? summaryLabels[0]
            : `Checked ${toolResults.length} telemetry tools`;

    return (
        <details className="group">
            <summary
                className="list-none inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11.5px] font-mono-tab cursor-pointer sp-elevated select-none"
                style={{ color: 'var(--text-secondary)' }}
            >
                <CheckCircle2 size={12} style={{ color: 'var(--go)' }} className="shrink-0" />
                <span className="truncate max-w-[280px] sm:max-w-[420px]">{headline}</span>
                <ChevronDown
                    size={12}
                    className="shrink-0 opacity-65 transition-transform duration-200 group-open:rotate-180"
                />
            </summary>
            <div
                className="mt-1.5 p-2.5 rounded-xl text-[11.5px] font-mono-tab space-y-1 sp-elevated expand-in"
                style={{ color: 'var(--text-secondary)' }}
            >
                {toolResults.map((t, idx) => {
                    const count = Array.isArray(t.result?.sites)
                        ? ` (${t.result.sites.length} sites)`
                        : t.result?.current?.windSpeed10m != null
                            ? ` (${Math.round(t.result.current.windSpeed10m)} mph)`
                            : '';
                    return (
                        <div key={`${t.tool}-${idx}`} className="flex items-center gap-1.5">
                            <span style={{ color: 'var(--go)' }}>•</span>
                            <span style={{ color: 'var(--text-primary)' }}>{t.tool}</span>
                            <span style={{ color: 'var(--text-muted)' }}>
                                — {TOOL_TRACE_LABELS[t.tool] || 'completed'}
                                {count}
                            </span>
                        </div>
                    );
                })}
            </div>
        </details>
    );
}

function LiveThinkingPill({ step }) {
    const stepText = step || 'Checking live telemetry…';
    const isBusyStatus = /busy|503|retrying|high demand|switching|backup/i.test(stepText);

    return (
        <div className="flex items-center gap-2 expand-in" role="status" aria-live="polite">
            <div
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-mono-tab sp-elevated"
                style={{
                    background: isBusyStatus ? 'var(--marg-soft)' : 'var(--bg-elevated)',
                    color: isBusyStatus ? 'var(--marg)' : 'var(--text-secondary)',
                    borderColor: isBusyStatus ? 'var(--marg-border)' : 'var(--accent-border)',
                }}
            >
                <Loader2
                    size={12}
                    className="animate-spin shrink-0"
                    style={{ color: isBusyStatus ? 'var(--marg)' : 'var(--accent)' }}
                />
                <span className="truncate max-w-[300px] sm:max-w-[460px]">
                    {stepText}
                </span>
            </div>
        </div>
    );
}

function formatInlineMarkdown(text) {
    const parts = text.split(/(\*\*[^*]+\*\*)/g);
    return parts.map((part, i) => {
        if (part.startsWith('**') && part.endsWith('**')) {
            return (
                <strong key={i} style={{ color: 'var(--text-primary)', fontWeight: 600 }}>
                    {part.slice(2, -2)}
                </strong>
            );
        }
        return part.split(/(`[^`]+`)/g).map((p, j) => {
            if (p.startsWith('`') && p.endsWith('`')) {
                return (
                    <code
                        key={j}
                        className="font-mono-tab text-[0.85em] px-1.5 py-0.5 rounded"
                        style={{
                            background: 'var(--accent-soft)',
                            color: 'var(--accent)',
                        }}
                    >
                        {p.slice(1, -1)}
                    </code>
                );
            }
            return p;
        });
    });
}

function MarkdownBody({ content = '' }) {
    return (
        <div className="text-[14px] leading-relaxed space-y-1.5" style={{ color: 'var(--text-primary)' }}>
            {String(content)
                .split('\n')
                .map((line, i) => {
                    if (line.startsWith('# ')) {
                        return (
                            <h1 key={i} className="text-base font-semibold font-display pt-1">
                                {line.slice(2)}
                            </h1>
                        );
                    }
                    if (line.startsWith('## ')) {
                        return (
                            <h2 key={i} className="text-[15px] font-semibold font-display pt-1">
                                {line.slice(3)}
                            </h2>
                        );
                    }
                    if (line.startsWith('### ')) {
                        return (
                            <h3
                                key={i}
                                className="text-[13.5px] font-semibold font-display pt-0.5"
                                style={{ color: 'var(--text-secondary)' }}
                            >
                                {line.slice(4)}
                            </h3>
                        );
                    }
                    if (line.startsWith('- ') || line.startsWith('* ')) {
                        return (
                            <div key={i} className="flex items-start gap-2">
                                <span style={{ color: 'var(--accent)' }} className="mt-0.5 shrink-0">
                                    •
                                </span>
                                <span>{formatInlineMarkdown(line.slice(2))}</span>
                            </div>
                        );
                    }
                    if (line.startsWith('✅') || line.startsWith('⚠️') || line.startsWith('🚫')) {
                        return (
                            <div
                                key={i}
                                className="px-2.5 py-1.5 rounded-lg text-[13.5px]"
                                style={{ background: 'var(--bg-subtle)' }}
                            >
                                {formatInlineMarkdown(line)}
                            </div>
                        );
                    }
                    if (line.trim() === '') return <div key={i} className="h-1" />;
                    return <p key={i}>{formatInlineMarkdown(line)}</p>;
                })}
        </div>
    );
}

function AffectMessageItem({ message, onOpenSpot, onEnterLive, onRetry, onOpenUpsell, hasNoUserAi }) {
    const [copied, setCopied] = useState(false);
    const isUser = message.role === 'user';
    const toolResults = message.toolResults || [];
    const flightCards = useMemo(
        () => (isUser ? [] : extractFlightCards(toolResults)),
        [isUser, toolResults]
    );
    const isBusyError = Boolean(message.isError && (message.providerBusy || message.errorCode === '503'));
    const isAuthKeyError = Boolean(
        message.isError &&
        (message.errorCode === 'auth' ||
            /api\s*key|invalid.*key|missing.*key|unconfigured|unauthorized/i.test(String(message.content || '')))
    );
    const showAddKeyAction = Boolean(isAuthKeyError && typeof onOpenUpsell === 'function');
    const canRetry = Boolean(
        message.isError
        && !showAddKeyAction
        && message.retryPrompt
        && typeof onRetry === 'function'
        && ['503', 'timeout', 'network', '429', 'unknown'].includes(message.errorCode || 'unknown')
    );

    const handleCopy = async () => {
        try {
            await navigator.clipboard.writeText(String(message.content || ''));
            setCopied(true);
            toast.success('Brief copied to clipboard');
            window.setTimeout(() => setCopied(false), 1800);
        } catch {
            toast.error('Could not copy message');
        }
    };

    if (isUser) {
        return (
            <div className="flex justify-end expand-in">
                <div className="max-w-[85%] sm:max-w-[75%] space-y-1">
                    <div
                        className="rounded-2xl rounded-br-md px-4 py-2.5 text-[14px] leading-relaxed"
                        style={{
                            background: 'var(--accent-solid)',
                            color: '#ffffff',
                        }}
                    >
                        {message.content}
                    </div>
                    {message.timestamp && (
                        <div className="text-[10.5px] font-mono-tab text-right px-1" style={{ color: 'var(--text-muted)' }}>
                            {new Date(message.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            {message.isVoiceTurn ? ' · 🎙 Voice' : ''}
                        </div>
                    )}
                </div>
            </div>
        );
    }

    return (
        <div className="group flex flex-col gap-2 max-w-full sm:max-w-[92%] expand-in">
            {/* Collapsible Tool Execution Trace Pill */}
            {toolResults.length > 0 && <ToolTraceDisclosure toolResults={toolResults} />}

            {/* Assistant Content */}
            <div
                className="relative overflow-hidden rounded-2xl rounded-bl-md px-4 py-3.5"
                style={{
                    background: showAddKeyAction
                        ? 'var(--accent-soft)'
                        : isBusyError
                            ? 'var(--marg-soft)'
                            : message.isError
                                ? 'var(--nogo-soft)'
                                : 'var(--bg-surface)',
                    border: `1px solid ${
                        showAddKeyAction
                            ? 'var(--accent-border)'
                            : isBusyError
                                ? 'var(--marg-border)'
                                : message.isError
                                    ? 'var(--nogo-border)'
                                    : 'var(--border-hairline)'
                    }`,
                }}
            >
                {!message.isError && (
                    <span
                        aria-hidden="true"
                        className="absolute left-0 top-0 bottom-0 w-[3px]"
                        style={{ background: 'var(--ai-grad)' }}
                    />
                )}
                {message.isError ? (
                    <div className="flex items-start justify-between gap-3 flex-wrap sm:flex-nowrap">
                        <div className="flex items-start gap-3 min-w-0">
                            <div
                                className="w-8 h-8 rounded-xl shrink-0 flex items-center justify-center"
                                style={{
                                    background: showAddKeyAction
                                        ? 'var(--bg-surface)'
                                        : isBusyError
                                            ? 'var(--marg-soft)'
                                            : 'var(--nogo-soft)',
                                    color: showAddKeyAction
                                        ? 'var(--accent)'
                                        : isBusyError
                                            ? 'var(--marg)'
                                            : 'var(--nogo)',
                                    border: `1px solid ${
                                        showAddKeyAction
                                            ? 'var(--accent-border)'
                                            : isBusyError
                                                ? 'var(--marg-border)'
                                                : 'var(--nogo-border)'
                                    }`,
                                }}
                            >
                                {showAddKeyAction ? <Key size={15} /> : <AlertTriangle size={15} />}
                            </div>
                            <div className="min-w-0">
                                <div
                                    className="text-xs font-semibold mb-1"
                                    style={{
                                        color: showAddKeyAction
                                            ? 'var(--accent)'
                                            : isBusyError
                                                ? 'var(--marg)'
                                                : 'var(--nogo)',
                                    }}
                                >
                                    {showAddKeyAction
                                        ? hasNoUserAi
                                            ? 'Add AI Key (Free/Paid) for Detailed Insights'
                                            : 'Check Your AI API Key'
                                        : isBusyError
                                            ? 'AI Temporarily Busy (High Demand)'
                                            : message.errorCode === '429'
                                                ? 'Rate Limited'
                                                : message.errorCode === 'auth'
                                                    ? 'API Key Error'
                                                    : message.errorCode === 'network'
                                                        ? 'Network Error'
                                                        : 'Something went wrong'}
                                </div>
                                <p className="text-[13.5px] leading-relaxed" style={{ color: 'var(--text-primary)' }}>
                                    {showAddKeyAction && hasNoUserAi
                                        ? 'Add an AI key (free/paid) for detailed insights — Gemini, Claude, GPT, Grok, or free Chrome Gemini Nano.'
                                        : message.content}
                                </p>
                            </div>
                        </div>

                        {showAddKeyAction && (
                            <button
                                type="button"
                                onClick={() =>
                                    onOpenUpsell(
                                        'ask-ai',
                                        message.retryPrompt || null,
                                        message.retryPrompt && typeof onRetry === 'function'
                                            ? () => onRetry(message)
                                            : null
                                    )
                                }
                                className="press inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold shrink-0 self-start"
                                style={{
                                    background: 'var(--accent-solid)',
                                    color: '#ffffff',
                                }}
                            >
                                <span>Add AI Key</span>
                                <ArrowRight size={12} />
                            </button>
                        )}

                        {canRetry && (
                            <button
                                type="button"
                                onClick={() => onRetry(message)}
                                className="press inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold shrink-0 self-start"
                                style={{
                                    background: 'var(--bg-surface)',
                                    border: `1px solid ${isBusyError ? 'var(--marg-border)' : 'var(--border-strong)'}`,
                                    color: 'var(--text-primary)',
                                }}
                            >
                                <RotateCcw size={12} />
                                <span>Retry</span>
                            </button>
                        )}
                    </div>
                ) : (
                    <div className="pl-1 space-y-2">
                        <div className="flex items-center gap-1.5 text-[11px] font-mono-tab">
                            <span className="font-semibold" style={{ color: 'var(--accent)' }}>
                                ✦ SkyPilot AI
                            </span>
                            {message.usedModel && (
                                <>
                                    <span style={{ color: 'var(--border-strong)' }}>·</span>
                                    <span style={{ color: 'var(--text-muted)' }}>
                                        {getModelMeta(getAIProvider(), message.usedModel)?.shortLabel || message.usedModel}
                                    </span>
                                </>
                            )}
                        </div>
                        <MarkdownBody content={message.content} />
                    </div>
                )}
            </div>

            {/* Generative UI Inline Flight Cards */}
            {flightCards.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-0.5">
                    {flightCards.map((card) => (
                        <InlineFlightCard key={card.id} card={card} onOpenSpot={onOpenSpot} />
                    ))}
                </div>
            )}

            {/* Metadata + Hover Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <div className="flex items-center gap-2 text-[10.5px] font-mono-tab" style={{ color: 'var(--text-muted)' }}>
                    {message.timestamp && (
                        <span>
                            {new Date(message.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                    )}
                    {message.isVoiceTurn && (
                        <span className="badge-accent px-1.5 py-0.5 rounded-full text-[10px]">
                            🎙 Voice
                        </span>
                    )}
                    {message.usedModel && (
                        <span
                            className="px-1.5 py-0.5 rounded text-[10px]"
                            style={{
                                background: 'var(--bg-subtle)',
                                border: '1px solid var(--border-hairline)',
                            }}
                        >
                            {message.usedModel}
                        </span>
                    )}
                </div>

                {!message.isError && (
                    <div className="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity duration-150">
                        <button
                            type="button"
                            onClick={handleCopy}
                            className="press inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px]"
                            style={{
                                background: 'var(--bg-subtle)',
                                border: '1px solid var(--border-hairline)',
                                color: 'var(--text-secondary)',
                            }}
                            title="Copy response"
                        >
                            {copied ? <Check size={11} style={{ color: 'var(--go)' }} /> : <Copy size={11} />}
                            <span>{copied ? 'Copied' : 'Copy'}</span>
                        </button>
                        {onEnterLive && (
                            <button
                                type="button"
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => {
                                    if (document.activeElement instanceof HTMLElement) {
                                        document.activeElement.blur();
                                    }
                                    window.scrollTo(0, 0);
                                    onEnterLive();
                                }}
                                className="press inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px]"
                                style={{
                                    background: 'var(--accent-soft)',
                                    border: '1px solid var(--accent-border)',
                                    color: 'var(--accent)',
                                }}
                                title="Continue briefing in Live Voice"
                            >
                                <Mic size={11} />
                                <span>Voice</span>
                            </button>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}

/**
 * Shared SkyPilot v12 Chat Co-Pilot surface (`affectUI` ergonomics).
 * Used by BOTH `ChatDrawer` (map side drawer) and `/chat` (`ChatPage` / `Chat`).
 */
export default function ChatPanel({
    variant = 'drawer', // 'drawer' | 'page'
    messages = [],
    loading = false,
    thinkingStep = '',
    input = '',
    setInput,
    onSend,
    onSendPrompt = null,
    onRetry = null,
    onStop,
    onClear,
    hasKey = false,
    onOpenSettings,
    onOpenUpsell = null,
    shareLocation = false,
    onToggleLocation,
    locationLoading = false,
    effectiveLocation = null,
    contextSite = null,
    backLabel = null,
    onBack = null,
    isMobile = false,
    autoFocus = false,
    // Page-variant optional extras
    hasProfile = false,
    profileSummary = '',
    onOpenProfile = null,
    activeEngineLabel = '',
    // Gemini Live Voice integration
    liveMode = false,
    liveActive = false,
    onEnterLive = null,
    onExitLive = null,
    liveStageNode = null,
}) {
    const navigate = useNavigate();
    const { hasKey: ctxHasKey, isWebAI, openAiUpsell: ctxOpenAiUpsell } = useAppConfig();
    const hasNoUserAi = !ctxHasKey && !isWebAI;
    const isPage = variant === 'page';
    const isEmpty = messages.length === 0;
    const messagesContainerRef = useRef(null);
    const inputRef = useRef(null);

    const triggerAiUpsell = (feature = 'ask-ai', promptText = null, onConnected = null) => {
        const opener = onOpenUpsell || ctxOpenAiUpsell;
        if (typeof opener === 'function') {
            opener({
                feature,
                siteName: contextSite?.name || undefined,
                prompt: promptText || undefined,
                onConnected: onConnected || undefined,
            });
        } else {
            onOpenSettings?.();
        }
    };

    const handleSubmitComposer = () => {
        const trimmed = String(input || '').trim();
        if (!trimmed || loading) return;
        if (!hasKey) {
            triggerAiUpsell('ask-ai', trimmed, () => {
                if (typeof onSendPrompt === 'function') {
                    setInput?.('');
                    onSendPrompt(trimmed);
                } else {
                    onSend?.();
                }
            });
            return;
        }
        onSend?.();
    };

    const handlePromptClick = (promptText) => {
        if (!hasKey) {
            setInput?.(promptText);
            triggerAiUpsell('ask-ai', promptText, () => {
                if (typeof onSendPrompt === 'function') {
                    setInput?.('');
                    onSendPrompt(promptText);
                } else {
                    onSend?.();
                }
            });
            return;
        }
        setInput?.(promptText);
        inputRef.current?.focus();
    };

    useEffect(() => {
        const el = messagesContainerRef.current;
        if (!el) return;
        if (messages.length === 0 && !loading) {
            el.scrollTop = 0;
            return;
        }
        el.scrollTop = el.scrollHeight;
    }, [messages, loading]);

    const dismissKeyboard = () => {
        inputRef.current?.blur();
        if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
        }
        if (typeof window !== 'undefined') {
            window.scrollTo(0, 0);
        }
    };

    const handleTriggerLiveVoice = (autoStart = true) => {
        dismissKeyboard();
        if (!hasKey) {
            triggerAiUpsell('live-voice', null, () => onEnterLive?.({ autoStart: true }));
        } else {
            onEnterLive?.({ autoStart });
        }
    };

    useEffect(() => {
        if (autoFocus && !liveMode) {
            const isDesktopFine =
                typeof window !== 'undefined' &&
                window.matchMedia?.('(pointer: fine)')?.matches &&
                window.innerWidth >= 768;
            if (!isDesktopFine) return undefined;
            const t = window.setTimeout(() => inputRef.current?.focus(), 220);
            return () => window.clearTimeout(t);
        }
        return undefined;
    }, [autoFocus, liveMode]);

    const handleKeyDown = (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSubmitComposer();
        }
    };

    const handleOpenSpot = (spotId, site) => {
        navigate(`/spot/${encodeURIComponent(spotId)}`, { state: { site } });
    };

    const prompts = isPage ? PAGE_PROMPTS : DRAWER_PROMPTS;
    const showModeHeader = Boolean(isPage && onEnterLive);

    // Drawer live voice renders full-bleed inside drawer; page mode keeps the sleek Text | Live Voice segmented toggle above
    if (liveMode && liveStageNode && !showModeHeader) {
        return liveStageNode;
    }

    return (
        <div
            className={`flex flex-col flex-1 min-h-0 relative ${
                isPage ? 'max-w-[980px] w-full mx-auto px-2 sm:px-5 pt-1.5 sm:pt-3 pb-2 sm:pb-4 gap-2 sm:gap-3' : ''
            }`}
        >
            {/* v12 Page Header: compact single-row mode toggle on mobile, full title on sm+ */}
            {showModeHeader && (
                <div className="w-full flex items-center justify-between gap-2 sm:gap-3 shrink-0">
                    <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
                        {onBack && backLabel && (
                            <button
                                type="button"
                                onClick={onBack}
                                title={`Back to ${backLabel}`}
                                aria-label={`Back to ${backLabel}`}
                                className="press sp-elevated inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium shrink-0"
                                style={{ color: 'var(--text-primary)' }}
                            >
                                <ArrowLeft size={13} style={{ color: 'var(--accent)' }} />
                                <span className="sm:hidden">Back</span>
                                <span className="hidden sm:inline truncate max-w-[220px]">
                                    Back to {backLabel}
                                </span>
                            </button>
                        )}
                        <div className="hidden sm:flex items-center gap-2.5 min-w-0">
                            <SkyPilotLogo size={36} />
                            <div className="min-w-0">
                                <h1 className="text-base sm:text-lg font-semibold font-display truncate">
                                    SkyPilot AI Co-Pilot
                                </h1>
                                <div className="text-xs truncate" style={{ color: 'var(--text-secondary)' }}>
                                    {contextSite?.name
                                        ? `Briefing ${contextSite.name} · Tool traces & Live Voice`
                                        : 'Live telemetry traces, Flight Cards & 60 FPS Live Voice'}
                                </div>
                            </div>
                        </div>
                    </div>

                    <div
                        role="tablist"
                        aria-label="Co-pilot mode"
                        className={`relative inline-flex items-center p-[3px] rounded-xl shrink-0 ${
                            onBack && backLabel ? 'ml-auto' : 'mx-auto sm:mx-0'
                        }`}
                        style={{
                            background: 'var(--bg-subtle)',
                            border: '1px solid var(--border-hairline)',
                        }}
                    >
                        {[
                            { id: 'text', label: 'Text Co-Pilot', icon: MessageSquare, active: !liveMode },
                            { id: 'voice', label: 'Live Voice', icon: Mic, active: liveMode },
                        ].map((tab) => {
                            const Icon = tab.icon;
                            return (
                                <button
                                    key={tab.id}
                                    type="button"
                                    role="tab"
                                    aria-selected={tab.active}
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={() => {
                                        dismissKeyboard();
                                        if (tab.id === 'voice') onEnterLive?.({ autoStart: false });
                                        else onExitLive?.();
                                    }}
                                    className="press relative z-10 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[9px] text-xs whitespace-nowrap"
                                    style={{
                                        color: tab.active ? 'var(--text-primary)' : 'var(--text-secondary)',
                                        fontWeight: tab.active ? 600 : 500,
                                    }}
                                >
                                    {tab.active && (
                                        <motion.span
                                            layoutId="chat-mode-segmented-pill"
                                            transition={{ type: 'spring', stiffness: 420, damping: 32, mass: 0.8 }}
                                            className="absolute inset-0 rounded-[9px] -z-10"
                                            style={{
                                                background: 'var(--bg-surface)',
                                                border: '1px solid var(--border-hairline)',
                                                boxShadow: '0 2px 6px rgba(0, 0, 0, 0.14)',
                                            }}
                                        />
                                    )}
                                    <Icon size={13} style={{ color: tab.active ? 'var(--accent)' : 'currentColor' }} />
                                    <span>{tab.label}</span>
                                    {tab.id === 'voice' && liveActive && (
                                        <span
                                            className="w-1.5 h-1.5 rounded-full live-dot"
                                            style={{ background: 'var(--go)' }}
                                        />
                                    )}
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* Page-variant Live Voice Stage mounted seamlessly inside bounded cockpit card */}
            {liveMode && liveStageNode ? (
                <div className="flex-1 min-h-0 sp-card rounded-2xl overflow-hidden flex flex-col">
                    {liveStageNode}
                </div>
            ) : (
                <div
                    className={`flex flex-col flex-1 min-h-0 relative ${
                        isPage ? 'sp-card rounded-2xl overflow-hidden' : ''
                    }`}
                >
                    {/* Subtle Top Context Strip inside Page Cockpit Card */}
                    {isPage && (
                        <div
                            className="shrink-0 px-4 py-2 border-b flex flex-wrap items-center justify-between gap-2 text-xs"
                            style={{
                                borderColor: 'var(--border-hairline)',
                                background: 'var(--bg-elevated)',
                            }}
                        >
                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
                                <span
                                    className="inline-flex items-center gap-1.5 font-medium truncate"
                                    style={{ color: 'var(--text-primary)' }}
                                >
                                    <span
                                        className="w-1.5 h-1.5 rounded-full shrink-0"
                                        style={{ background: loading ? 'var(--accent)' : 'var(--go)' }}
                                    />
                                    <span className="truncate max-w-[200px] sm:max-w-[260px]">
                                        {contextSite?.name
                                            ? contextSite.name
                                            : effectiveLocation && shareLocation
                                                ? effectiveLocation.name
                                                    || `${Number(effectiveLocation.lat).toFixed(2)}, ${Number(effectiveLocation.lng).toFixed(2)}`
                                                : 'Local Forecast'}
                                    </span>
                                </span>

                                <span style={{ color: 'var(--border-strong)' }}>·</span>

                                <button
                                    type="button"
                                    onClick={onOpenProfile || onOpenSettings}
                                    className="press font-mono-tab text-[11.5px] hover:underline truncate max-w-[180px]"
                                    style={{ color: 'var(--text-secondary)' }}
                                >
                                    {hasProfile ? profileSummary : 'P3 · EN-B'}
                                </button>

                                <span className="hidden sm:inline" style={{ color: 'var(--border-strong)' }}>·</span>

                                <button
                                    type="button"
                                    onClick={onOpenSettings}
                                    className="press hidden sm:inline-flex items-center gap-1 font-mono-tab text-[11px]"
                                    style={{ color: 'var(--text-muted)' }}
                                >
                                    <Sparkles size={10} style={{ color: 'var(--accent)' }} />
                                    <span>{activeEngineLabel || 'Auto-routed AI'}</span>
                                </button>
                            </div>

                            {messages.length > 0 && onClear && (
                                <button
                                    type="button"
                                    onClick={onClear}
                                    className="press inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium shrink-0"
                                    style={{
                                        background: 'var(--bg-surface)',
                                        border: '1px solid var(--border-hairline)',
                                        color: 'var(--text-secondary)',
                                    }}
                                >
                                    <Trash2 size={11} />
                                    <span>Clear thread</span>
                                </button>
                            )}
                        </div>
                    )}

                    {/* Messages Viewport */}
                    <div
                        ref={messagesContainerRef}
                        className={`flex-1 min-h-0 overflow-y-auto overscroll-contain relative ${isPage ? 'px-4 sm:px-6 py-4 sm:py-5' : 'px-4 py-5'}`}
                    >
                        {loading && (
                            <div
                                className="absolute top-0 left-0 right-0 h-[2px] overflow-hidden z-10"
                                style={{ background: 'var(--border-hairline)' }}
                            >
                                <div
                                    style={{
                                        position: 'absolute',
                                        top: 0,
                                        left: 0,
                                        height: '100%',
                                        width: '35%',
                                        background: 'var(--ai-grad)',
                                        animation: 'shimmer-slide 1.4s ease-in-out infinite',
                                    }}
                                />
                            </div>
                        )}

                        <div className="flex flex-col flex-1 min-h-full w-full">
                            {isEmpty ? (
                                <div className="flex-1 flex flex-col items-center justify-center py-4 sm:py-6 screen-enter">
                                    <div className="mb-3.5">
                                        <SkyPilotLogo size={52} animated />
                                    </div>
                                    <div className="font-display font-semibold text-xl sm:text-2xl text-center mb-1.5">
                                        {contextSite
                                            ? `Flying at ${contextSite.name}`
                                            : isPage
                                                ? 'Your AI Flight Advisor'
                                                : 'SkyPilot AI'}
                                    </div>
                                    <p
                                        className="text-xs sm:text-sm text-center max-w-md mb-4 leading-relaxed"
                                        style={{ color: 'var(--text-secondary)' }}
                                    >
                                        {contextSite
                                            ? 'Ask about launch alignment, kiting windows, vertical shear, thermals, or safer nearby sites.'
                                            : 'Ask about flyable windows, multi-model consensus, vertical wind shear, or live METAR deltas.'}
                                    </p>

                                    {!hasKey && (
                                        <div
                                            className="w-full max-w-xl ai-hero-card rounded-2xl p-3.5 sm:p-4 mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-left"
                                        >
                                            <div className="flex items-start gap-2.5 min-w-0">
                                                <div
                                                    className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5"
                                                    style={{
                                                        background: 'var(--accent-soft)',
                                                        border: '1px solid var(--accent-border)',
                                                        color: 'var(--accent)',
                                                    }}
                                                >
                                                    <Sparkles size={15} />
                                                </div>
                                                <div className="min-w-0 space-y-0.5">
                                                    <div className="font-display text-xs sm:text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                                                        Unlock SkyPilot AI Co-Pilot
                                                    </div>
                                                    <p className="text-[11.5px] leading-snug" style={{ color: 'var(--text-secondary)' }}>
                                                        Add an AI key (free/paid) for detailed insights — Gemini, Claude, GPT, Grok, or free Chrome Gemini Nano.
                                                    </p>
                                                </div>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => triggerAiUpsell('ask-ai')}
                                                className="press self-start sm:self-center inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold shrink-0"
                                                style={{
                                                    background: 'var(--accent-solid)',
                                                    color: '#ffffff',
                                                }}
                                            >
                                                <span>Unlock AI Co-Pilot</span>
                                                <ArrowRight size={12} />
                                            </button>
                                        </div>
                                    )}

                                    {onEnterLive && (
                                        <button
                                            type="button"
                                            className="press ai-pill-brand inline-flex items-center gap-2 px-4 py-2.5 rounded-full text-xs font-semibold mb-4 shadow-md"
                                            onMouseDown={(e) => e.preventDefault()}
                                            onClick={() => handleTriggerLiveVoice(true)}
                                        >
                                            <AudioLines size={15} />
                                            <span>Talk Live with SkyPilot</span>
                                        </button>
                                    )}

                                    <div
                                        className={`grid gap-2 w-full ${
                                            isPage ? 'grid-cols-1 sm:grid-cols-2 max-w-xl' : 'grid-cols-2'
                                        }`}
                                    >
                                        {prompts.map((p) => (
                                            <button
                                                key={p.text}
                                                type="button"
                                                onClick={() => handlePromptClick(p.text)}
                                                className="press sp-elevated sp-card-hover rounded-xl px-3 py-2.5 flex items-center gap-2.5 text-left"
                                            >
                                                <span className="text-base shrink-0">{p.icon}</span>
                                                <div className="min-w-0">
                                                    <div
                                                        className="text-xs font-medium leading-snug"
                                                        style={{ color: 'var(--text-primary)' }}
                                                    >
                                                        {p.text}
                                                    </div>
                                                    {p.category && (
                                                        <div
                                                            className="text-[10.5px] mt-0.5"
                                                            style={{ color: 'var(--text-muted)' }}
                                                        >
                                                            {p.category}
                                                        </div>
                                                    )}
                                                </div>
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            ) : (
                                <div className="flex flex-col gap-4 pb-2">
                                    {messages.map((msg, i) => (
                                        <AffectMessageItem
                                            key={msg.id || i}
                                            message={msg}
                                            onOpenSpot={handleOpenSpot}
                                            onEnterLive={onEnterLive ? () => handleTriggerLiveVoice(true) : null}
                                            onRetry={onRetry}
                                            onOpenUpsell={triggerAiUpsell}
                                            hasNoUserAi={hasNoUserAi}
                                        />
                                    ))}
                                    {loading && <LiveThinkingPill step={thinkingStep} />}
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Calm Mobile-Anti-Zoom Prompt Composer */}
                    <div
                        className="shrink-0 border-t px-3.5 sm:px-5 pt-2.5"
                        style={{
                            borderColor: 'var(--border-hairline)',
                            background: isPage ? 'var(--bg-elevated)' : 'var(--bg-surface)',
                            paddingBottom: isMobile ? 'max(12px, env(safe-area-inset-bottom))' : '12px',
                        }}
                    >
                        <div className="w-full">
                            {/* Context & Utility Chips Row */}
                            <div className="flex flex-wrap items-center gap-1.5 mb-2">
                                <button
                                    type="button"
                                    onClick={onToggleLocation}
                                    className="press inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] font-medium"
                                    style={{
                                        background: shareLocation && effectiveLocation ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                                        border: `1px solid ${shareLocation && effectiveLocation ? 'var(--accent-border)' : 'var(--border-hairline)'}`,
                                        color: shareLocation && effectiveLocation ? 'var(--accent)' : 'var(--text-secondary)',
                                    }}
                                >
                                    {locationLoading ? (
                                        <Loader2 size={11} className="animate-spin" />
                                    ) : (
                                        <LocateFixed size={11} />
                                    )}
                                    <span>
                                        {effectiveLocation && shareLocation
                                            ? contextSite
                                                ? contextSite.name
                                                : effectiveLocation.name
                                                    || `${Number(effectiveLocation.lat).toFixed(3)}, ${Number(effectiveLocation.lng).toFixed(3)}`
                                            : 'Share location'}
                                    </span>
                                </button>

                                {!isPage && messages.length > 0 && onClear && (
                                    <button
                                        type="button"
                                        onClick={onClear}
                                        className="press inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11.5px]"
                                        style={{
                                            background: 'transparent',
                                            border: '1px solid var(--border-hairline)',
                                            color: 'var(--text-muted)',
                                        }}
                                    >
                                        <Trash2 size={11} />
                                        <span>Clear</span>
                                    </button>
                                )}

                                {isPage && (
                                    <span
                                        className="ml-auto hidden sm:inline text-[11px] font-mono-tab"
                                        style={{ color: 'var(--text-muted)' }}
                                    >
                                        Enter to send · Shift+Enter newline
                                    </span>
                                )}
                            </div>

                            {/* Input + Action Buttons */}
                            <div className="flex items-end gap-2">
                                <textarea
                                    ref={inputRef}
                                    value={input}
                                    onChange={(e) => setInput?.(e.target.value)}
                                    onKeyDown={handleKeyDown}
                                    placeholder="Ask about conditions, sites, or weather..."
                                    rows={1}
                                    className="flex-1 rounded-xl px-3 py-2.5 min-h-[44px] text-[16px] sm:text-[14px] leading-[1.35] placeholder:text-[14px] placeholder:whitespace-nowrap placeholder:overflow-hidden placeholder:text-ellipsis outline-none resize-none max-h-28 overflow-y-auto"
                                    style={{
                                        background: 'var(--bg-surface)',
                                        border: '1px solid var(--border-hairline)',
                                        color: 'var(--text-primary)',
                                        fontFamily: 'var(--font-body)',
                                    }}
                                />

                                {loading ? (
                                    <button
                                        type="button"
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={onStop}
                                        title="Stop streaming"
                                        aria-label="Stop streaming"
                                        className="press w-10 h-10 rounded-xl shrink-0 flex items-center justify-center badge-nogo"
                                    >
                                        <Square size={14} fill="currentColor" />
                                    </button>
                                ) : (
                                    <>
                                        {onEnterLive && (
                                            <button
                                                type="button"
                                                onMouseDown={(e) => e.preventDefault()}
                                                onClick={() => handleTriggerLiveVoice(true)}
                                                title="Switch to SkyPilot Live Voice"
                                                aria-label="Start SkyPilot Live Voice"
                                                className={`press w-10 h-10 rounded-xl shrink-0 flex items-center justify-center ${
                                                    liveActive ? 'badge-go' : 'badge-accent'
                                                }`}
                                            >
                                                <AudioLines size={17} />
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            onMouseDown={(e) => e.preventDefault()}
                                            onClick={() => {
                                                if (typeof window !== 'undefined' && window.innerWidth < 768) {
                                                    dismissKeyboard();
                                                }
                                                handleSubmitComposer();
                                            }}
                                            disabled={!input.trim()}
                                            aria-label="Send message"
                                            className="press w-10 h-10 rounded-xl shrink-0 flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed"
                                            style={{
                                                background: input.trim() ? 'var(--accent-solid)' : 'var(--bg-subtle)',
                                                color: input.trim() ? '#ffffff' : 'var(--text-muted)',
                                            }}
                                        >
                                            <Send size={15} />
                                        </button>
                                    </>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
