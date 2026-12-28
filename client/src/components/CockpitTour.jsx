import { useState, useEffect, useCallback, useId, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
    Compass,
    Clock,
    Search,
    Sliders,
    ArrowLeft,
    ArrowRight,
    Sparkles,
    ShieldAlert,
    X,
} from 'lucide-react';
import { useTheme } from '../context/ThemeContext.jsx';
import SkyPilotLogo from './SkyPilotLogo.jsx';

const TOUR_STEPS = [
    {
        id: 'map-overview',
        targetSelector: null,
        placement: 'center',
        icon: Compass,
        eyebrow: 'Welcome to SkyPilot · 1 / 4',
        title: 'Your Paragliding Weather Cockpit',
        description:
            'Live wind pins across 2,366 launches, 5 weather models (HRRR, ECMWF, GFS, ICON), NOAA METAR, and AI flight briefings — explore freely with zero sign-up.',
        badges: ['2,366 Launches', '5 Models', 'Free to Explore'],
        safetyNote: 'Models & AI can be wrong — always verify live windsocks before launch.',
    },
    {
        id: 'time-scrubber',
        targetSelector: '[data-tour="time-scrubber"]',
        placement: 'top',
        icon: Clock,
        eyebrow: 'Step 2 of 4 · Forecast Dock',
        title: 'Forecast Time-Travel & GO Filter',
        description:
            'Scrub from Now through Today PM, Tomorrow, and the week ahead—or filter straight to GO and Saved sites in one tap.',
    },
    {
        id: 'nav-dock',
        targetSelector: '[data-tour="nav-dock"]',
        placement: 'bottom',
        icon: Search,
        eyebrow: 'Step 3 of 4 · Navigation & ⌘K',
        title: 'Command Dock & ⌘K Instant Jump',
        description:
            'Switch effortlessly between Live Map, Morning Flight Desk Dashboard, and Ask AI—or press ⌘K anywhere to jump to any of 2,366 launches.',
    },
    {
        id: 'pilot-controls',
        targetSelector: '[data-tour="pilot-controls"]',
        placement: 'bottom',
        icon: Sliders,
        eyebrow: 'Step 4 of 4 · Calibration & AI',
        title: 'Pilot Profile, Models & Optional AI',
        description:
            'Tune your P1–P4 limits, switch HRRR/ECMWF/GFS/ICON, or connect a free Gemini key / Chrome Gemini Nano anytime for AI Verdicts & Live Voice.',
    },
];

const SPOTLIGHT_PAD = 8;
const CARD_MAX_WIDTH = 400;

function measureTargetRect(selector) {
    if (!selector || typeof document === 'undefined') return null;
    const el = document.querySelector(selector);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return null;
    return {
        x: Math.max(4, r.left - SPOTLIGHT_PAD),
        y: Math.max(4, r.top - SPOTLIGHT_PAD),
        width: r.width + SPOTLIGHT_PAD * 2,
        height: r.height + SPOTLIGHT_PAD * 2,
    };
}

function getFallbackCenterSpotlight(vw, vh) {
    const w = Math.min(480, Math.max(240, vw - 48));
    const h = Math.min(220, Math.max(140, Math.round(vh * 0.28)));
    return {
        x: Math.round((vw - w) / 2),
        y: Math.round((vh - h) / 2),
        width: w,
        height: h,
    };
}

function computeCardPosition(rect, placement, vw, vh, cardHeight) {
    const cardW = Math.min(CARD_MAX_WIDTH, vw - 24);
    const cardH = Math.min(cardHeight || 260, vh - 24);
    const margin = 12;

    if (!rect || placement === 'center') {
        return {
            width: cardW,
            left: Math.round((vw - cardW) / 2),
            top: Math.max(margin, Math.round((vh - cardH) / 2)),
        };
    }

    const centerX = rect.x + rect.width / 2;
    const left = Math.max(margin, Math.min(vw - cardW - margin, Math.round(centerX - cardW / 2)));

    let top;
    if (placement === 'top') {
        const preferredTop = rect.y - cardH - 16;
        top = preferredTop >= margin ? preferredTop : Math.max(margin, Math.round((vh - cardH) / 2));
    } else {
        const preferredTop = rect.y + rect.height + 16;
        top =
            preferredTop + cardH <= vh - margin
                ? preferredTop
                : Math.max(margin, rect.y - cardH - 16);
    }

    return {
        width: cardW,
        left,
        top: Math.max(margin, Math.min(vh - cardH - margin, Math.round(top))),
    };
}

/**
 * SkyPilot v12 Dismissible Welcome & 4-Stop Interactive Spotlight Tour (`z-[6500]`).
 * - Step 1 floats over the live glowing Map introducing "What is SkyPilot" with 1-tap Skip & Explore
 * - Steps 2–4 glide an animated SVG spotlight + Aurora focus ring across live cockpit controls
 * - Auto-navigates to `/` when launched from another page; keyboard accessible & reduced-motion safe
 */
export default function CockpitTour({ open, onClose }) {
    const location = useLocation();
    const navigate = useNavigate();
    const { theme } = useTheme();
    const prefersReducedMotion = useReducedMotion();
    const maskId = useId();
    const cardRef = useRef(null);

    const [stepIndex, setStepIndex] = useState(0);
    const [viewport, setViewport] = useState(() => ({
        vw: typeof window !== 'undefined' ? window.innerWidth : 1280,
        vh: typeof window !== 'undefined' ? window.innerHeight : 800,
    }));
    const [targetRect, setTargetRect] = useState(null);
    const [measuredCardHeight, setMeasuredCardHeight] = useState(310);

    const step = TOUR_STEPS[stepIndex] || TOUR_STEPS[0];
    const isFirst = stepIndex === 0;
    const isLast = stepIndex === TOUR_STEPS.length - 1;

    // Reset to step 0 & jump to `/` whenever tour opens
    useEffect(() => {
        if (!open) return;
        setStepIndex(0);
        if (location.pathname !== '/') {
            navigate('/');
        }
    }, [open, location.pathname, navigate]);

    const syncMeasurements = useCallback(() => {
        if (typeof window === 'undefined') return;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        setViewport({ vw, vh });
        setTargetRect(measureTargetRect(step.targetSelector));
        if (cardRef.current) {
            const h = Math.ceil(cardRef.current.getBoundingClientRect().height);
            if (h > 0) setMeasuredCardHeight(h);
        }
    }, [step.targetSelector]);

    // Measure live DOM target + tour card height on step change, resize, scroll, or post-navigation mount
    useLayoutEffect(() => {
        if (!open) return undefined;
        syncMeasurements();

        let raf1 = 0;
        let raf2 = 0;
        const retryTimer = window.setTimeout(syncMeasurements, 220);
        raf1 = window.requestAnimationFrame(() => {
            syncMeasurements();
            raf2 = window.requestAnimationFrame(syncMeasurements);
        });

        window.addEventListener('resize', syncMeasurements);
        window.addEventListener('scroll', syncMeasurements, true);

        let ro = null;
        if (typeof ResizeObserver !== 'undefined') {
            ro = new ResizeObserver(syncMeasurements);
            if (step.targetSelector) {
                const el = document.querySelector(step.targetSelector);
                if (el) ro.observe(el);
            }
            if (cardRef.current) {
                ro.observe(cardRef.current);
            }
        }

        return () => {
            window.cancelAnimationFrame(raf1);
            window.cancelAnimationFrame(raf2);
            window.clearTimeout(retryTimer);
            window.removeEventListener('resize', syncMeasurements);
            window.removeEventListener('scroll', syncMeasurements, true);
            ro?.disconnect();
        };
    }, [open, stepIndex, step.targetSelector, location.pathname, syncMeasurements]);

    const handleNext = useCallback(() => {
        if (isLast) {
            onClose?.();
        } else {
            setStepIndex((i) => Math.min(TOUR_STEPS.length - 1, i + 1));
        }
    }, [isLast, onClose]);

    const handleBack = useCallback(() => {
        setStepIndex((i) => Math.max(0, i - 1));
    }, []);

    // Keyboard navigation: Left / Right / Esc
    useEffect(() => {
        if (!open) return undefined;
        const onKeyDown = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                onClose?.();
            } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                handleNext();
            } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                handleBack();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [open, onClose, handleNext, handleBack]);

    if (typeof document === 'undefined') return null;

    const spotlightRect = targetRect || getFallbackCenterSpotlight(viewport.vw, viewport.vh);
    const hasExactTarget = Boolean(targetRect);
    const fallbackHeight = isFirst ? 316 : 244;
    const cardPos = computeCardPosition(
        hasExactTarget ? spotlightRect : null,
        hasExactTarget ? step.placement : 'center',
        viewport.vw,
        viewport.vh,
        measuredCardHeight || fallbackHeight
    );

    const springTransition = prefersReducedMotion
        ? { duration: 0.01 }
        : { type: 'spring', stiffness: 320, damping: 32, mass: 0.85 };

    const scrimFill = theme === 'light' ? 'rgba(15, 23, 42, 0.50)' : 'rgba(5, 9, 20, 0.72)';
    const StepIcon = step.icon;

    const overlay = (
        <AnimatePresence>
            {open && (
                <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: prefersReducedMotion ? 0.01 : 0.2 }}
                    role="dialog"
                    aria-modal="true"
                    aria-label={`SkyPilot Preflight Tour: ${step.title}`}
                    className="fixed inset-0 z-[6500] overflow-hidden"
                >
                    {/* Animated SVG Spotlight Mask */}
                    <svg
                        width={viewport.vw}
                        height={viewport.vh}
                        viewBox={`0 0 ${viewport.vw} ${viewport.vh}`}
                        className="fixed inset-0 w-full h-full cursor-pointer"
                        onClick={() => onClose?.()}
                        aria-hidden="true"
                    >
                        <defs>
                            <mask id={maskId}>
                                <rect
                                    x="0"
                                    y="0"
                                    width={viewport.vw}
                                    height={viewport.vh}
                                    fill="white"
                                />
                                {hasExactTarget ? (
                                    <motion.rect
                                        initial={false}
                                        animate={{
                                            x: spotlightRect.x,
                                            y: spotlightRect.y,
                                            width: spotlightRect.width,
                                            height: spotlightRect.height,
                                        }}
                                        transition={springTransition}
                                        rx={18}
                                        ry={18}
                                        fill="black"
                                    />
                                ) : (
                                    <motion.rect
                                        initial={false}
                                        animate={{
                                            x: Math.round(viewport.vw * 0.06),
                                            y: Math.round(viewport.vh * 0.12),
                                            width: Math.round(viewport.vw * 0.88),
                                            height: Math.round(viewport.vh * 0.76),
                                        }}
                                        transition={springTransition}
                                        rx={28}
                                        ry={28}
                                        fill="black"
                                        fillOpacity="0.52"
                                    />
                                )}
                            </mask>
                        </defs>
                        <rect
                            x="0"
                            y="0"
                            width={viewport.vw}
                            height={viewport.vh}
                            fill={scrimFill}
                            mask={`url(#${maskId})`}
                        />
                    </svg>

                    {/* Luminous Aurora Focus Ring around Spotlighted Control */}
                    {hasExactTarget && (
                        <motion.div
                            initial={false}
                            animate={{
                                x: spotlightRect.x,
                                y: spotlightRect.y,
                                width: spotlightRect.width,
                                height: spotlightRect.height,
                            }}
                            transition={springTransition}
                            className="fixed top-0 left-0 rounded-[18px] pointer-events-none"
                            style={{
                                border: '1.5px solid var(--accent)',
                                boxShadow:
                                    '0 0 0 3px var(--accent-soft), 0 0 28px rgba(56, 189, 248, 0.35)',
                            }}
                            aria-hidden="true"
                        />
                    )}

                    {/* Floating Glass Tour Card */}
                    <motion.div
                        ref={cardRef}
                        initial={false}
                        animate={{
                            x: cardPos.left,
                            y: cardPos.top,
                            width: cardPos.width,
                        }}
                        transition={springTransition}
                        className="fixed top-0 left-0 sp-glass rounded-2xl overflow-hidden max-h-[calc(100dvh-24px)]"
                        style={{
                            border: '1px solid var(--border-strong)',
                            boxShadow: 'var(--shadow-float)',
                        }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        {/* Aurora Top Accent Bar */}
                        <div
                            className="h-[2.5px] w-full"
                            style={{
                                background: 'linear-gradient(90deg, var(--accent), #818cf8, var(--go))',
                            }}
                            aria-hidden="true"
                        />

                        <div className="p-4 sm:p-5 space-y-3">
                            {/* Top Row: Brand/Step Eyebrow + Close */}
                            <div className="flex items-center justify-between gap-2">
                                <div className="inline-flex items-center gap-2 min-w-0">
                                    {isFirst ? (
                                        <SkyPilotLogo size={28} animated className="shrink-0" />
                                    ) : (
                                        <div
                                            className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                                            style={{
                                                background: 'var(--accent-soft)',
                                                border: '1px solid var(--accent-border)',
                                                color: 'var(--accent)',
                                            }}
                                        >
                                            <StepIcon size={14} strokeWidth={2.2} />
                                        </div>
                                    )}
                                    <span
                                        className="font-mono-tab text-[10.5px] font-semibold uppercase tracking-wider truncate"
                                        style={{ color: 'var(--accent)' }}
                                    >
                                        {step.eyebrow}
                                    </span>
                                </div>
                                <button
                                    type="button"
                                    onClick={onClose}
                                    aria-label="Skip tour"
                                    className="press w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                                    style={{
                                        background: 'var(--bg-subtle)',
                                        border: '1px solid var(--border-hairline)',
                                        color: 'var(--text-muted)',
                                    }}
                                >
                                    <X size={13} />
                                </button>
                            </div>

                            {/* Step Content */}
                            <AnimatePresence mode="wait">
                                <motion.div
                                    key={step.id}
                                    initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                                    transition={{ duration: prefersReducedMotion ? 0.01 : 0.16 }}
                                    className="space-y-2.5"
                                >
                                    <div className="space-y-1.5">
                                        <h2
                                            className="font-display text-base sm:text-[17px] font-semibold tracking-tight leading-snug"
                                            style={{ color: 'var(--text-primary)' }}
                                        >
                                            {step.title}
                                        </h2>
                                        <p
                                            className="text-xs sm:text-[13px] leading-relaxed"
                                            style={{ color: 'var(--text-secondary)' }}
                                        >
                                            {step.description}
                                        </p>
                                    </div>

                                    {/* Step 1 Crisp Micro-Badges */}
                                    {Array.isArray(step.badges) && step.badges.length > 0 && (
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            {step.badges.map((badge, idx) => (
                                                <span
                                                    key={badge}
                                                    className="font-mono-tab text-[10.5px] font-semibold px-2 py-0.5 rounded-full"
                                                    style={{
                                                        background: idx === 2 ? 'var(--go-soft)' : 'var(--accent-soft)',
                                                        border: `1px solid ${idx === 2 ? 'var(--go-border)' : 'var(--accent-border)'}`,
                                                        color: idx === 2 ? 'var(--go)' : 'var(--accent)',
                                                    }}
                                                >
                                                    {badge}
                                                </span>
                                            ))}
                                        </div>
                                    )}

                                    {/* Step 1 Subtle 1-Line Aviation Safety Reminder */}
                                    {step.safetyNote && (
                                        <div
                                            className="flex items-start gap-1.5 text-[11px] leading-snug pt-0.5"
                                            style={{ color: 'var(--text-muted)' }}
                                        >
                                            <ShieldAlert size={12} className="shrink-0 mt-0.5" style={{ color: 'var(--marg)' }} aria-hidden="true" />
                                            <span>{step.safetyNote}</span>
                                        </div>
                                    )}
                                </motion.div>
                            </AnimatePresence>

                            {/* Progress Dots & Controls */}
                            <div
                                className="pt-2.5 border-t flex items-center justify-between gap-2"
                                style={{ borderColor: 'var(--border-hairline)' }}
                            >
                                {/* Interactive Progress Dots */}
                                <div className="flex items-center gap-2">
                                    <div className="flex items-center gap-1.5" role="tablist" aria-label="Tour steps">
                                        {TOUR_STEPS.map((s, idx) => {
                                            const active = idx === stepIndex;
                                            return (
                                                <button
                                                    key={s.id}
                                                    type="button"
                                                    role="tab"
                                                    aria-selected={active}
                                                    aria-label={`Go to step ${idx + 1}: ${s.title}`}
                                                    onClick={() => setStepIndex(idx)}
                                                    className="h-2 rounded-full transition-all cursor-pointer"
                                                    style={{
                                                        width: active ? '18px' : '7px',
                                                        background: active ? 'var(--accent)' : 'var(--border-strong)',
                                                    }}
                                                />
                                            );
                                        })}
                                    </div>
                                    <span
                                        className="font-mono-tab text-[11px] hidden sm:inline"
                                        style={{ color: 'var(--text-muted)' }}
                                    >
                                        {stepIndex + 1} / {TOUR_STEPS.length}
                                    </span>
                                </div>

                                {/* Navigation Buttons */}
                                <div className="flex items-center gap-1.5 shrink-0">
                                    {isFirst ? (
                                        <button
                                            type="button"
                                            onClick={onClose}
                                            className="press px-2.5 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap"
                                            style={{ color: 'var(--text-secondary)' }}
                                        >
                                            Skip &amp; Explore
                                        </button>
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={handleBack}
                                            className="press sp-elevated inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium"
                                            style={{ color: 'var(--text-primary)' }}
                                        >
                                            <ArrowLeft size={12} />
                                            <span>Back</span>
                                        </button>
                                    )}

                                    <button
                                        type="button"
                                        onClick={handleNext}
                                        className="press inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap"
                                        style={{
                                            background: isLast ? 'var(--go)' : 'var(--accent-solid)',
                                            color: '#ffffff',
                                        }}
                                    >
                                        {isLast ? (
                                            <>
                                                <span>Let&apos;s Fly</span>
                                                <Sparkles size={12} />
                                            </>
                                        ) : isFirst ? (
                                            <>
                                                <span>Start 20s Tour</span>
                                                <ArrowRight size={12} />
                                            </>
                                        ) : (
                                            <>
                                                <span>Next</span>
                                                <ArrowRight size={12} />
                                            </>
                                        )}
                                    </button>
                                </div>
                            </div>
                        </div>
                    </motion.div>
                </motion.div>
            )}
        </AnimatePresence>
    );

    return createPortal(overlay, document.body);
}
