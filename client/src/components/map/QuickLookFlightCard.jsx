import { memo, useMemo, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Drawer } from 'vaul';
import {
    X, Star, Share2, Sparkles, ArrowRight,
    Mountain, Compass
} from 'lucide-react';
import { formatSupportedWindDirections } from '../../../../shared/pilotProfile.js';
import { toast } from '../UpdateToast.jsx';
import SkyPilotLoader from '../SkyPilotLoader.jsx';
import { getCanonicalSiteId, normalizeForecastDay } from './MapHelpers.jsx';
import { prefetchRoute } from '../../utils/routePrefetch.js';
import { cachedFetchJson } from '../../utils/fastCache.js';

function getStatusStyles(rating) {
    if (rating === 'GO') {
        return {
            label: 'GO',
            bg: 'var(--go-soft)',
            color: 'var(--go)',
            border: 'var(--go-border)',
            bar: 'var(--go)',
        };
    }
    if (rating === 'MARGINAL') {
        return {
            label: 'MARG',
            bg: 'var(--marg-soft)',
            color: 'var(--marg)',
            border: 'var(--marg-border)',
            bar: 'var(--marg)',
        };
    }
    if (rating === 'LOADING') {
        return {
            label: 'LOADING',
            bg: 'var(--accent-soft)',
            color: 'var(--accent)',
            border: 'var(--accent-border)',
            bar: 'var(--accent)',
        };
    }
    return {
        label: 'NO-GO',
        bg: 'var(--nogo-soft)',
        color: 'var(--nogo)',
        border: 'var(--nogo-border)',
        bar: 'var(--nogo)',
    };
}

function formatHourShort(hr) {
    if (hr === 0) return '12a';
    if (hr === 12) return '12p';
    return hr < 12 ? `${hr}a` : `${hr - 12}p`;
}

function QuickLookCardBody({
    site,
    forecast,
    loadingForecast,
    timeSlot,
    slotTelemetry,
    isFavorite,
    onToggleFavorite,
    onClose,
    onOpenCockpit,
    onAskAi,
    showCloseButton = true,
}) {
    const siteId = getCanonicalSiteId(site);
    const activeDayOffset = timeSlot?.dayOffset ?? 0;
    const activeDay = forecast?.days?.[activeDayOffset] || forecast?.days?.[0] || null;
    const normDay = useMemo(() => normalizeForecastDay(activeDay), [activeDay]);
    const effectiveRating = slotTelemetry?.rating || normDay?.rating || site.rating || 'LOADING';
    const status = getStatusStyles(effectiveRating);

    const repHour = activeDay?.hours?.[12] || activeDay?.hours?.[5] || activeDay?.hours?.[0] || null;
    const windMph = slotTelemetry?.windMph ?? site.currentWindMph ?? normDay?.avgWindMph ?? null;
    const gustMph = slotTelemetry?.gustMph ?? site.currentGustMph ?? normDay?.maxGustMph ?? null;
    const windDir = slotTelemetry?.windDir
        || site.currentWindDir
        || repHour?.dirCardinal
        || repHour?.windDirectionCardinal
        || repHour?.windDirCardinal
        || activeDay?.dominantWindDirs?.split('/')?.[0]
        || '—';
    const windDeg = slotTelemetry?.windDeg ?? site.currentWindDeg ?? repHour?.dir ?? repHour?.windDirection ?? null;

    const supportedDirs = useMemo(() => {
        if (site.windArc) return site.windArc;
        if (site.windDirectionsKnown === false) return 'Verify locally';
        const formatted = formatSupportedWindDirections(site.windDirections);
        if (!formatted || formatted === 'Unknown') return 'Verify locally';
        return formatted.replace(/\s*\(ideal\)/g, '').replace(/\s*\(marginal\)/g, '*');
    }, [site.windArc, site.windDirections, site.windDirectionsKnown]);

    // Daylight hours (7am-7pm) for compact flyability bar
    const daylightHours = useMemo(() => {
        const hours = activeDay?.hours || [];
        return hours.filter((h) => {
            const hr = typeof h.hour === 'number'
                ? h.hour
                : parseInt(String(h.time || '').slice(11, 13), 10);
            return hr >= 7 && hr <= 19;
        });
    }, [activeDay]);

    const briefSummary = useMemo(() => {
        const dayDate = activeDay?.date;
        const aiForDay = (dayDate && forecast?.aiVerdicts?.[dayDate]) || (activeDayOffset === 0 ? forecast?.aiVerdict : null);
        if (aiForDay?.headline) {
            return { isAi: true, text: aiForDay.headline };
        }

        const dirKnown = site.windDirectionsKnown !== false &&
            Object.values(site.windDirections || {}).some((v) => Number(v) >= 1);
        const dirScore = dirKnown && windDir && windDir !== '—'
            ? Number(site.windDirections?.[windDir] ?? 0)
            : null;
        const avgSpd = normDay?.avgWindMph != null ? Math.round(normDay.avgWindMph) : null;
        const maxGst = normDay?.maxGustMph != null ? Math.round(normDay.maxGustMph) : null;

        const parts = [];
        if (dirScore === 0 && windDir && windDir !== '—') {
            parts.push(`Off-direction ${windDir} flow (faces ${supportedDirs})`);
        } else if (dirScore === 1 && windDir && windDir !== '—') {
            parts.push(`Cross-axis ${windDir} flow (faces ${supportedDirs})`);
        } else if (dirScore === 2 && windDir && windDir !== '—') {
            const spread = windMph != null && gustMph != null ? Math.max(0, Math.round(gustMph) - Math.round(windMph)) : null;
            parts.push(
                spread != null && spread > 6
                    ? `On-axis ${windDir} flow · gusty +${spread} mph spread`
                    : `On-axis ${windDir} flow`
            );
        } else if (windMph != null && windDir && windDir !== '—') {
            parts.push(`Live ${windDir} ${Math.round(windMph)} mph`);
        }

        if (normDay?.bestWindow) {
            parts.push(`Peak ${normDay.bestWindow}`);
        }
        if (avgSpd != null && maxGst != null) {
            parts.push(`Daylight avg ${avgSpd} G ${maxGst} mph`);
        } else if (avgSpd != null) {
            parts.push(`Daylight avg ${avgSpd} mph`);
        }

        if (parts.length > 0) {
            return { isAi: false, text: parts.join(' · ') };
        }
        return { isAi: false, text: 'Syncing hourly winds, aspect alignment, and cloudbase…' };
    }, [activeDay, normDay, activeDayOffset, forecast, site.windDirections, site.windDirectionsKnown, supportedDirs, windDir, windMph, gustMph]);

    const lclText = activeDay?.soaring?.avgCloudbaseAglFt
        ? `${(activeDay.soaring.avgCloudbaseAglFt / 1000).toFixed(1)}k ft`
        : site.shearRisk && site.shearRisk !== 'LOW'
            ? `${site.shearRisk} Shear`
            : 'Low Shear';

    const handleShare = async () => {
        const shareUrl = `${window.location.origin}/?site=${encodeURIComponent(siteId)}`;
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(shareUrl);
                toast.success('Launch link copied', {
                    description: `/?site=${siteId}`,
                });
            } else {
                toast('Shareable link ready', { description: shareUrl });
            }
        } catch {
            toast('Shareable link', { description: shareUrl });
        }
    };

    const handlePrefetchCockpit = useCallback(() => {
        prefetchRoute('/spot');
        if (siteId) {
            cachedFetchJson(`/api/sites/${encodeURIComponent(siteId)}`).catch(() => {});
        }
    }, [siteId]);

    const handlePrefetchChat = useCallback(() => {
        prefetchRoute('/chat');
    }, []);

    return (
        <div className="flex flex-col gap-3.5">
            {/* Top Status + Actions */}
            <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
                        <span
                            className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold font-mono-tab uppercase tracking-wide"
                            style={{
                                background: status.bg,
                                color: status.color,
                                border: `1px solid ${status.border}`,
                            }}
                        >
                            <span
                                className="w-1.5 h-1.5 rounded-full"
                                style={{ background: status.color }}
                            />
                            {status.label}
                        </span>
                        <span
                            className="px-2 py-0.5 rounded-full text-[11px] font-medium"
                            style={{
                                background: 'var(--bg-elevated)',
                                color: 'var(--text-secondary)',
                                border: '1px solid var(--border-hairline)',
                            }}
                        >
                            {timeSlot?.label || 'Now'}
                        </span>
                        {site._aiRated && (
                            <span className="badge-accent px-2 py-0.5 rounded-full text-[10.5px] font-semibold inline-flex items-center gap-1">
                                <Sparkles size={10} /> AI
                            </span>
                        )}
                    </div>

                    <h2
                        className="text-[17px] font-semibold font-display leading-snug truncate"
                        style={{ color: 'var(--text-primary)' }}
                        title={site.name}
                    >
                        {site.name}
                    </h2>

                    <div
                        className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs"
                        style={{ color: 'var(--text-secondary)' }}
                    >
                        {site.altitude > 0 && (
                            <span className="inline-flex items-center gap-1 font-mono-tab">
                                <Mountain size={12} style={{ color: 'var(--text-muted)' }} />
                                {Math.round(site.altitude).toLocaleString()} ft
                            </span>
                        )}
                        <span className="inline-flex items-center gap-1 truncate">
                            <Compass size={12} style={{ color: 'var(--accent)' }} />
                            Faces {supportedDirs}
                        </span>
                    </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                    <button
                        type="button"
                        onClick={() => onToggleFavorite(site)}
                        aria-label={isFavorite ? 'Remove from saved launches' : 'Save launch'}
                        title={isFavorite ? 'Saved launch' : 'Save launch'}
                        className="press w-8 h-8 rounded-xl flex items-center justify-center"
                        style={{
                            background: isFavorite ? 'var(--marg-soft)' : 'var(--bg-elevated)',
                            border: `1px solid ${isFavorite ? 'var(--marg-border)' : 'var(--border-hairline)'}`,
                            color: isFavorite ? 'var(--marg)' : 'var(--text-secondary)',
                        }}
                    >
                        <Star size={14} fill={isFavorite ? 'currentColor' : 'none'} />
                    </button>

                    <button
                        type="button"
                        onClick={handleShare}
                        aria-label="Share launch link"
                        title="Copy shareable link"
                        className="press w-8 h-8 rounded-xl flex items-center justify-center"
                        style={{
                            background: 'var(--bg-elevated)',
                            border: '1px solid var(--border-hairline)',
                            color: 'var(--accent)',
                        }}
                    >
                        <Share2 size={14} />
                    </button>

                    {showCloseButton && (
                        <button
                            type="button"
                            onClick={onClose}
                            aria-label="Close flight card"
                            className="press w-8 h-8 rounded-xl flex items-center justify-center"
                            style={{
                                background: 'var(--bg-elevated)',
                                border: '1px solid var(--border-hairline)',
                                color: 'var(--text-secondary)',
                            }}
                        >
                            <X size={15} />
                        </button>
                    )}
                </div>
            </div>

            {/* Hairline-Divided Precision Telemetry Strip (Zero Nested Bubbles) */}
            <div
                className="py-3 border-y flex items-center gap-3"
                style={{ borderColor: 'var(--border-hairline)' }}
            >
                {/* Primary Left Metric: Wind Speed + Gust + Heading */}
                <div className="min-w-0 pr-1">
                    <div className="flex items-baseline gap-1.5 font-mono-tab whitespace-nowrap">
                        <span
                            className="text-[26px] font-bold leading-none tracking-tight"
                            style={{ color: 'var(--text-primary)' }}
                        >
                            {windMph != null ? Math.round(windMph) : '—'}
                        </span>
                        {windMph != null && (
                            <span
                                className="text-xs font-medium"
                                style={{ color: 'var(--text-secondary)' }}
                            >
                                {gustMph != null && Math.round(gustMph) > Math.round(windMph) + 1
                                    ? `G ${Math.round(gustMph)} mph`
                                    : 'mph'}
                            </span>
                        )}
                    </div>
                    <div
                        className="text-xs font-mono-tab font-medium mt-1"
                        style={{ color: 'var(--accent)' }}
                    >
                        {windDir}{windDeg != null ? ` ${Math.round(windDeg)}°` : ''}
                    </div>
                </div>

                {/* Right Quiet Columns Separated by 1px Vertical Hairlines */}
                <div className="flex-1 grid grid-cols-2 min-w-0">
                    <div
                        className="pl-3 pr-2 border-l min-w-0"
                        style={{ borderColor: 'var(--border-hairline)' }}
                    >
                        <div
                            className="text-[10px] uppercase tracking-wider font-medium"
                            style={{ color: 'var(--text-muted)' }}
                        >
                            Window
                        </div>
                        <div
                            className="text-xs font-semibold font-mono-tab mt-0.5 truncate"
                            style={{ color: effectiveRating === 'GO' ? 'var(--go)' : 'var(--text-primary)' }}
                        >
                            {loadingForecast && !normDay
                                ? '…'
                                : normDay?.bestWindow || (effectiveRating === 'NO_GO' ? 'None' : 'Check')}
                        </div>
                        <div className="text-[11px] font-mono-tab truncate mt-0.5" style={{ color: 'var(--text-muted)' }}>
                            {normDay
                                ? `${normDay.goHours}/${normDay.totalDaylightHours}h GO`
                                : timeSlot?.label || 'Live'}
                        </div>
                    </div>

                    <div
                        className="pl-3 border-l min-w-0"
                        style={{ borderColor: 'var(--border-hairline)' }}
                    >
                        <div
                            className="text-[10px] uppercase tracking-wider font-medium"
                            style={{ color: 'var(--text-muted)' }}
                        >
                            Base
                        </div>
                        <div
                            className="text-xs font-semibold font-mono-tab mt-0.5 truncate"
                            style={{ color: 'var(--text-primary)' }}
                        >
                            {loadingForecast && !activeDay ? '…' : lclText}
                        </div>
                        <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--text-muted)' }}>
                            {activeDay?.soaring?.thermalLevel
                                ? activeDay.soaring.thermalLevel.toLowerCase()
                                : 'soaring'}
                        </div>
                    </div>
                </div>
            </div>

            {/* Compact Daylight Flyability Bar */}
            <div className="sp-elevated rounded-xl px-3 py-2.5 space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                    <span className="font-medium" style={{ color: 'var(--text-secondary)' }}>
                        Daylight Flyability ({activeDay?.dayName || timeSlot?.label || 'Today'})
                    </span>
                    {loadingForecast && daylightHours.length > 0 && (
                        <span className="font-mono-tab" style={{ color: 'var(--accent)' }}>
                            updating…
                        </span>
                    )}
                </div>

                {daylightHours.length > 0 ? (
                    <>
                        <div className="grid grid-flow-col auto-cols-fr gap-1 h-5 items-end">
                            {daylightHours.map((h, i) => {
                                const r = h.rating || h.flyability || 'NO_GO';
                                const st = getStatusStyles(r);
                                const hr = typeof h.hour === 'number'
                                    ? h.hour
                                    : parseInt(String(h.time || '').slice(11, 13), 10);
                                const spd = Math.round(h.wind ?? h.windSpeed10m ?? 0);
                                const gst = Math.round(h.gust ?? h.windGusts ?? spd);
                                const dir = h.dirCardinal || h.windDirectionCardinal || h.windDirCardinal || '';
                                const heightPct = Math.max(30, Math.min(100, (spd / 22) * 100));
                                return (
                                    <div
                                        key={h.time || i}
                                        title={`${formatHourShort(hr)} · ${spd} G ${gst} mph ${dir} · ${st.label}`}
                                        className="w-full rounded-[4px] transition-all"
                                        style={{
                                            height: `${heightPct}%`,
                                            background: st.bar,
                                            opacity: r === 'NO_GO' ? 0.55 : 0.92,
                                        }}
                                    />
                                );
                            })}
                        </div>
                        <div
                            className="flex justify-between text-[10px] font-mono-tab"
                            style={{ color: 'var(--text-muted)' }}
                        >
                            <span>7a</span>
                            <span>10a</span>
                            <span>1p</span>
                            <span>4p</span>
                            <span>7p</span>
                        </div>
                    </>
                ) : loadingForecast ? (
                    <div className="py-1">
                        <SkyPilotLoader
                            size="sm"
                            compact
                            label="Loading hourly wind profile…"
                        />
                    </div>
                ) : (
                    <div
                        className="h-5 rounded-md"
                        style={{ background: 'var(--bg-subtle)' }}
                    />
                )}
            </div>

            {/* Unboxed, Honest Rule / AI Summary Line */}
            <p className="text-xs leading-relaxed flex items-start gap-2" style={{ color: 'var(--text-secondary)' }}>
                {briefSummary.isAi ? (
                    <span className="badge-accent font-mono-tab text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded shrink-0 mt-0.5">
                        ✦ AI
                    </span>
                ) : (
                    <span
                        className="font-mono-tab text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded shrink-0 mt-0.5"
                        style={{
                            background: 'var(--bg-subtle)',
                            color: 'var(--text-muted)',
                            border: '1px solid var(--border-hairline)',
                        }}
                    >
                        RULE
                    </span>
                )}
                <span>{briefSummary.text}</span>
            </p>

            {/* Action Buttons */}
            <div className="pt-2 border-t flex items-center gap-2" style={{ borderColor: 'var(--border-hairline)' }}>
                <button
                    type="button"
                    onClick={() => onOpenCockpit(site)}
                    onMouseEnter={handlePrefetchCockpit}
                    onFocus={handlePrefetchCockpit}
                    className="press flex-1 py-2.5 px-3 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                    style={{
                        background: 'var(--accent-solid)',
                        color: '#ffffff',
                    }}
                >
                    <span>Full Cockpit</span>
                    <ArrowRight size={14} />
                </button>
                <button
                    type="button"
                    onClick={() => onAskAi(site)}
                    onMouseEnter={handlePrefetchChat}
                    onFocus={handlePrefetchChat}
                    className="press py-2.5 px-3.5 rounded-xl text-xs font-semibold sp-elevated inline-flex items-center justify-center gap-1.5"
                    style={{ color: 'var(--text-primary)' }}
                >
                    <Sparkles size={13} style={{ color: 'var(--accent)' }} />
                    <span>Ask AI</span>
                </button>
            </div>
        </div>
    );
}

/**
 * SkyPilot v12 Quick-Look Flight Card
 * - Desktop (`>= 768px`): sleek `.sp-glass` floating card on the right with Framer Motion spring
 * - Mobile (`< 768px`): Vaul swipeable bottom sheet (`z-index: 1500` above Leaflet panes)
 */
function QuickLookFlightCard({
    site,
    forecast = null,
    loadingForecast = false,
    timeSlot = null,
    slotTelemetry = null,
    isMobile = false,
    isFavorite = false,
    onToggleFavorite,
    onClose,
    onOpenCockpit,
    onAskAi,
}) {
    if (isMobile) {
        return (
            <Drawer.Root
                open={Boolean(site)}
                onOpenChange={(open) => {
                    if (!open) onClose();
                }}
                modal={false}
            >
                <Drawer.Portal>
                    <Drawer.Content
                        aria-label={site ? `${site.name} quick-look flight card` : 'Flight quick-look'}
                        className="fixed bottom-0 left-0 right-0 flex flex-col rounded-t-3xl outline-none"
                        style={{
                            zIndex: 1500,
                            maxHeight: '78vh',
                            background: 'var(--bg-surface)',
                            borderTop: '1px solid var(--border-strong)',
                            boxShadow: 'var(--shadow-float)',
                            paddingBottom: 'max(16px, env(safe-area-inset-bottom))',
                        }}
                    >
                        {/* Native Vaul Drag Handle */}
                        <div className="flex justify-center pt-3 pb-2 shrink-0">
                            <div
                                className="w-10 h-1.5 rounded-full"
                                style={{ background: 'var(--border-strong)' }}
                            />
                        </div>

                        <Drawer.Title className="sr-only">
                            {site?.name || 'Launch Quick-Look'}
                        </Drawer.Title>
                        <Drawer.Description className="sr-only">
                            Live flyability conditions and quick actions for the selected paragliding launch.
                        </Drawer.Description>

                        <div className="px-4 pb-2 overflow-y-auto">
                            {site && (
                                <QuickLookCardBody
                                    site={site}
                                    forecast={forecast}
                                    loadingForecast={loadingForecast}
                                    timeSlot={timeSlot}
                                    slotTelemetry={slotTelemetry}
                                    isFavorite={isFavorite}
                                    onToggleFavorite={onToggleFavorite}
                                    onClose={onClose}
                                    onOpenCockpit={onOpenCockpit}
                                    onAskAi={onAskAi}
                                />
                            )}
                        </div>
                    </Drawer.Content>
                </Drawer.Portal>
            </Drawer.Root>
        );
    }

    return (
        <div
            className="pointer-events-none px-2 sm:px-5"
            style={{
                position: 'absolute',
                top: 82,
                left: 0,
                right: 0,
                bottom: 88,
                zIndex: 1450,
            }}
        >
            <div className="max-w-[1400px] mx-auto h-full flex justify-end items-start">
                <AnimatePresence>
                    {site && (
                        <motion.aside
                            key={getCanonicalSiteId(site)}
                            initial={{ opacity: 0, x: 24, scale: 0.98 }}
                            animate={{ opacity: 1, x: 0, scale: 1 }}
                            exit={{ opacity: 0, x: 20, scale: 0.98 }}
                            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                            aria-label={`${site.name} quick-look flight card`}
                            className="pointer-events-auto sp-glass rounded-2xl p-4 overflow-y-auto w-[356px] max-w-full max-h-full"
                        >
                            <QuickLookCardBody
                                site={site}
                                forecast={forecast}
                                loadingForecast={loadingForecast}
                                timeSlot={timeSlot}
                                slotTelemetry={slotTelemetry}
                                isFavorite={isFavorite}
                                onToggleFavorite={onToggleFavorite}
                                onClose={onClose}
                                onOpenCockpit={onOpenCockpit}
                                onAskAi={onAskAi}
                            />
                        </motion.aside>
                    )}
                </AnimatePresence>
            </div>
        </div>
    );
}

export default memo(QuickLookFlightCard);
