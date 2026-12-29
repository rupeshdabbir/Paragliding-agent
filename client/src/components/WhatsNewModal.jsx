import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
    X,
    Compass,
    Wind,
    Mic,
    Radio,
    Zap,
    Sparkles,
    Layers,
    ShieldCheck,
    ArrowRight,
    Play,
} from 'lucide-react';
import SkyPilotLogo from './SkyPilotLogo.jsx';
import { useAppConfig } from '../context/AppConfigContext.jsx';
import {
    CURRENT_VERSION,
    getPublicChangelog,
    getLatestPublicRelease,
} from '../../../shared/changelog.js';

const ICON_MAP = {
    compass: Compass,
    wind: Wind,
    mic: Mic,
    radio: Radio,
    zap: Zap,
    sparkles: Sparkles,
    layers: Layers,
    shield: ShieldCheck,
    'shield-check': ShieldCheck,
};

function getToneStyle(iconKey) {
    if (iconKey === 'radio' || iconKey === 'compass') {
        return {
            bg: 'var(--go-soft)',
            border: 'var(--go-border)',
            color: 'var(--go)',
        };
    }
    if (iconKey === 'zap') {
        return {
            bg: 'var(--marg-soft)',
            border: 'var(--marg-border)',
            color: 'var(--marg)',
        };
    }
    return {
        bg: 'var(--accent-soft)',
        border: 'var(--accent-border)',
        color: 'var(--accent)',
    };
}

/**
 * SkyPilot v12 Smart Version Changelog Showcase ("What's New").
 * Native `<dialog>` with Stratosphere Aurora hairline accent, spring-sliding
 * version switcher, interactive "Try it ->" feature cards, and 25s tour trigger.
 */
export default function WhatsNewModal({ open, onClose }) {
    const navigate = useNavigate();
    const { startTour } = useAppConfig();
    const dialogRef = useRef(null);
    const publicChangelog = getPublicChangelog();
    const latest = getLatestPublicRelease() || publicChangelog[0];
    const [selectedVersion, setSelectedVersion] = useState(latest?.version || CURRENT_VERSION);

    useEffect(() => {
        if (open) {
            setSelectedVersion(latest?.version || CURRENT_VERSION);
        }
    }, [open, latest?.version]);

    useEffect(() => {
        if (!open) return undefined;
        const dialog = dialogRef.current;
        if (!dialog) return undefined;

        if (!dialog.open) {
            try {
                dialog.showModal();
            } catch {
                dialog.setAttribute('open', '');
            }
        }

        const handleClose = () => onClose?.();
        const handleCancel = (e) => {
            e.preventDefault();
            onClose?.();
        };
        const handleBackdropClick = (e) => {
            if (e.target === dialog) onClose?.();
        };

        dialog.addEventListener('close', handleClose);
        dialog.addEventListener('cancel', handleCancel);
        dialog.addEventListener('click', handleBackdropClick);
        return () => {
            dialog.removeEventListener('close', handleClose);
            dialog.removeEventListener('cancel', handleCancel);
            dialog.removeEventListener('click', handleBackdropClick);
            if (dialog.open) dialog.close();
        };
    }, [open, onClose]);

    const activeRelease =
        publicChangelog.find((r) => r.version === selectedVersion) || latest || publicChangelog[0];
    const changes = Array.isArray(activeRelease?.changes) ? activeRelease.changes : [];

    if (!open || !activeRelease) return null;

    const handleItemAction = (action) => {
        if (!action) return;
        onClose?.();
        if (action.event === 'start-cockpit-tour') {
            startTour();
            return;
        }
        if (action.event) {
            window.dispatchEvent(new CustomEvent(action.event));
            return;
        }
        if (action.to) {
            navigate(action.to);
        }
    };

    const handleLaunchTour = () => {
        onClose?.();
        startTour();
    };

    return (
        <dialog
            ref={dialogRef}
            className="skypilot-dialog"
            style={{
                width: 'min(740px, calc(100vw - 24px))',
                maxWidth: '740px',
                maxHeight: 'min(86dvh, 760px)',
                overflow: 'hidden',
            }}
            aria-labelledby="skypilot-whats-new-title"
            {...({ closedby: 'any' })}
        >
            <div
                className="relative flex flex-col max-h-[min(86dvh,760px)] overflow-hidden"
                style={{
                    background: 'var(--bg-surface)',
                    color: 'var(--text-primary)',
                }}
            >
                {/* Stratosphere Aurora Hairline Top Accent */}
                <div
                    className="h-[2.5px] w-full shrink-0"
                    style={{
                        background: 'linear-gradient(90deg, var(--accent), #818cf8, var(--go))',
                    }}
                    aria-hidden="true"
                />

                {/* Subtle Atmospheric Header Glow */}
                <div
                    className="pointer-events-none absolute top-0 left-0 right-0 h-32 opacity-55"
                    style={{
                        background:
                            'radial-gradient(65% 100% at 50% 0%, var(--accent-soft), transparent 72%)',
                    }}
                    aria-hidden="true"
                />

                {/* Pinned Header + Spring Version Switcher */}
                <div
                    className="relative shrink-0 px-5 sm:px-6 pt-4 sm:pt-5 pb-3.5 space-y-3.5 border-b"
                    style={{ borderColor: 'var(--border-hairline)' }}
                >
                    <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                            <SkyPilotLogo size={40} animated className="shrink-0 mt-0.5" />
                            <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <span
                                        className="font-mono-tab text-[11px] font-semibold px-2 py-0.5 rounded-full"
                                        style={{
                                            background: 'var(--accent-soft)',
                                            border: '1px solid var(--accent-border)',
                                            color: 'var(--accent)',
                                        }}
                                    >
                                        v{activeRelease.version}
                                    </span>
                                    {activeRelease.badge && (
                                        <span
                                            className="text-[10.5px] font-semibold px-2 py-0.5 rounded-full"
                                            style={{
                                                background: 'var(--go-soft)',
                                                border: '1px solid var(--go-border)',
                                                color: 'var(--go)',
                                            }}
                                        >
                                            {activeRelease.badge}
                                        </span>
                                    )}
                                    {activeRelease.date && (
                                        <span
                                            className="text-[11px] font-mono-tab"
                                            style={{ color: 'var(--text-muted)' }}
                                        >
                                            {activeRelease.date}
                                        </span>
                                    )}
                                </div>
                                <h1
                                    id="skypilot-whats-new-title"
                                    className="font-display text-lg sm:text-xl font-semibold tracking-tight leading-snug"
                                    style={{ color: 'var(--text-primary)' }}
                                >
                                    {activeRelease.codename}
                                </h1>
                                <p
                                    className="text-xs sm:text-[13px] leading-snug"
                                    style={{ color: 'var(--text-secondary)' }}
                                >
                                    {activeRelease.headline}
                                </p>
                            </div>
                        </div>

                        <button
                            type="button"
                            className="skypilot-dialog-close press shrink-0"
                            onClick={onClose}
                            aria-label="Close What's New"
                        >
                            <X size={16} />
                        </button>
                    </div>

                    {/* Spring-Sliding Version Switcher (Public Releases Only) */}
                    {publicChangelog.length > 1 && (
                        <div
                            role="tablist"
                            aria-label="Release versions"
                            className="inline-flex items-center p-1 rounded-xl gap-0.5"
                            style={{
                                background: 'var(--bg-subtle)',
                                border: '1px solid var(--border-hairline)',
                            }}
                        >
                            {publicChangelog.map((rel) => {
                                const active = rel.version === activeRelease.version;
                                return (
                                    <button
                                        key={rel.version}
                                        type="button"
                                        role="tab"
                                        aria-selected={active}
                                        onClick={() => setSelectedVersion(rel.version)}
                                        className="press relative z-10 px-3 py-1 rounded-lg text-xs font-mono-tab transition-colors"
                                        style={{
                                            color: active ? 'var(--text-primary)' : 'var(--text-muted)',
                                            fontWeight: active ? 600 : 500,
                                        }}
                                    >
                                        {active && (
                                            <motion.span
                                                layoutId="whats-new-version-pill"
                                                transition={{
                                                    type: 'spring',
                                                    stiffness: 420,
                                                    damping: 32,
                                                    mass: 0.8,
                                                }}
                                                className="absolute inset-0 rounded-lg -z-10"
                                                style={{
                                                    background: 'var(--bg-surface)',
                                                    border: '1px solid var(--border-hairline)',
                                                    boxShadow: '0 2px 6px rgba(0, 0, 0, 0.14)',
                                                }}
                                            />
                                        )}
                                        v{rel.version}
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>

                {/* Scrollable Middle Feature Cards */}
                <div className="relative flex-1 min-h-0 overflow-y-auto px-5 sm:px-6 py-4">
                    <AnimatePresence mode="wait">
                        <motion.div
                            key={activeRelease.version}
                            initial={{ opacity: 0, y: 8 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -6 }}
                            transition={{ duration: 0.18 }}
                            className="grid grid-cols-1 sm:grid-cols-2 gap-3"
                        >
                            {changes.map((item, idx) => {
                                const Icon = ICON_MAP[item.icon] || Sparkles;
                                const tone = getToneStyle(item.icon);
                                const spanFull = changes.length % 2 === 1 && idx === changes.length - 1;

                                return (
                                    <div
                                        key={item.id || `${activeRelease.version}-${idx}`}
                                        className={`sp-elevated rounded-xl p-3.5 flex flex-col justify-between gap-2.5 ${spanFull ? 'sm:col-span-2' : ''}`}
                                    >
                                        <div className="space-y-2">
                                            <div className="flex items-center gap-2">
                                                <div
                                                    className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                                                    style={{
                                                        background: tone.bg,
                                                        border: `1px solid ${tone.border}`,
                                                        color: tone.color,
                                                    }}
                                                >
                                                    <Icon size={14} strokeWidth={2.2} />
                                                </div>
                                                <span
                                                    className="font-mono-tab text-[10.5px] font-semibold uppercase tracking-wider"
                                                    style={{ color: 'var(--text-muted)' }}
                                                >
                                                    {item.category}
                                                </span>
                                            </div>

                                            <div className="space-y-1">
                                                <h2
                                                    className="font-display text-[13.5px] font-semibold leading-snug"
                                                    style={{ color: 'var(--text-primary)' }}
                                                >
                                                    {item.title}
                                                </h2>
                                                <p
                                                    className="text-xs leading-relaxed"
                                                    style={{ color: 'var(--text-secondary)' }}
                                                >
                                                    {item.description}
                                                </p>
                                            </div>
                                        </div>

                                        {item.action && (
                                            <div className="pt-1 mt-auto flex items-center">
                                                <button
                                                    type="button"
                                                    onClick={() => handleItemAction(item.action)}
                                                    className="press inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold"
                                                    style={{
                                                        background: 'var(--bg-surface)',
                                                        border: '1px solid var(--border-hairline)',
                                                        color: 'var(--accent)',
                                                    }}
                                                >
                                                    <span>{item.action.label || 'Try it'}</span>
                                                    <ArrowRight size={11} />
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </motion.div>
                    </AnimatePresence>
                </div>

                {/* Pinned Footer (Always Visible Above the Fold on Desktop & Mobile) */}
                <div
                    className="relative shrink-0 px-5 sm:px-6 py-3.5 border-t flex flex-wrap items-center justify-between gap-2.5"
                    style={{
                        borderColor: 'var(--border-hairline)',
                        background: 'var(--bg-surface)',
                    }}
                >
                    <div
                        className="inline-flex items-center gap-2 text-[11px] font-mono-tab"
                        style={{ color: 'var(--text-muted)' }}
                    >
                        <span
                            className="w-1.5 h-1.5 rounded-full live-dot shrink-0"
                            style={{ background: 'var(--go)' }}
                            aria-hidden="true"
                        />
                        <span>Running v{CURRENT_VERSION} · Live PWA updates active</span>
                    </div>

                    <div className="flex items-center gap-2 ml-auto">
                        <button
                            type="button"
                            onClick={handleLaunchTour}
                            className="press sp-elevated inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium"
                            style={{ color: 'var(--text-primary)' }}
                        >
                            <Play size={12} style={{ color: 'var(--accent)' }} />
                            <span>Take 25s Cockpit Tour</span>
                        </button>
                        <button
                            type="button"
                            onClick={onClose}
                            className="press inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold"
                            style={{
                                background: 'var(--accent-solid)',
                                color: '#ffffff',
                            }}
                        >
                            <span>Start Flying</span>
                            <ArrowRight size={13} />
                        </button>
                    </div>
                </div>
            </div>
        </dialog>
    );
}
