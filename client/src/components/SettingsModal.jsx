import { useEffect, useRef, useState } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import {
    X,
    Sparkles,
    User,
    Cpu,
    SlidersHorizontal,
    Sun,
    Moon,
    Map,
    LayoutDashboard,
    RefreshCw,
    Check,
    Radio,
    Volume2,
    Loader2,
    Compass,
    ArrowRight,
} from 'lucide-react';
import { CURRENT_VERSION, formatShortVersion, getLatestPublicRelease } from '../../../shared/changelog.js';
import {
    getAIProvider,
    PROVIDERS,
} from '../utils/aiHeaders.jsx';
import AIModelStudio from './AIModelStudio.jsx';
import SkyPilotLogo from './SkyPilotLogo.jsx';
import { useTheme } from '../context/ThemeContext.jsx';
import { useAppConfig } from '../context/AppConfigContext.jsx';
import { usePilotProfile, PROFILE_OPTIONS } from '../hooks/usePilotProfile.js';
import { checkForPwaUpdate, toast } from './UpdateToast.jsx';
import { LIVE_VOICE_PRESETS } from '../hooks/useGeminiLive.js';
import {
    LIVE_VOICE_KEY,
    getStoredLiveEngine,
    setStoredLiveEngine,
    markVoiceConfigured,
    previewVoice,
    stopVoicePreview,
} from '../utils/voicePreview.js';

const HOME_VIEW_KEY = 'skypilot_home_view';

const PILOT_LEVEL_CARDS = [
    {
        certValue: 'student',
        code: 'P1',
        title: 'Student',
        steady: '11 mph',
        gust: '14 mph',
        spread: '4 mph',
        compactLimit: '11G14 mph',
        defaultWing: 'a',
    },
    {
        certValue: 'p2',
        code: 'P2',
        title: 'Novice',
        steady: '14 mph',
        gust: '18 mph',
        spread: '5 mph',
        compactLimit: '14G18 mph',
        defaultWing: 'a',
    },
    {
        certValue: 'p3',
        code: 'P3',
        title: 'Intermediate',
        steady: '18 mph',
        gust: '23 mph',
        spread: '7 mph',
        compactLimit: '18G23 mph',
        defaultWing: 'b',
    },
    {
        certValue: 'p4',
        code: 'P4',
        title: 'Advanced',
        steady: '22 mph',
        gust: '28 mph',
        spread: '9 mph',
        compactLimit: '22G28 mph',
        defaultWing: 'c',
    },
];

const WING_CARDS = [
    { value: 'a', code: 'EN-A', subtitle: 'Beginner', emoji: '🟢' },
    { value: 'b', code: 'EN-B', subtitle: 'Intermediate', emoji: '🟡' },
    { value: 'c', code: 'EN-C/D', subtitle: 'Advanced', emoji: '🔴' },
];

const VOICE_ENGINES = [
    {
        id: 'live-1',
        label: 'Live 1',
        badge: 'Recommended',
        desc: 'Stable voice + instant text barge-in',
    },
    {
        id: 'duplex-1',
        label: 'Duplex 1',
        badge: 'Preview',
        desc: 'Overlapping natural backchannels',
    },
];

const TAB_META = {
    pilot: {
        title: 'Pilot Profile',
        subtitle: 'Calibrate wind limits, gust spread, wing class & flight style',
    },
    ai: {
        title: 'AI Engine',
        subtitle: 'Bring your own cloud API key or run Chrome Built-in Gemini Nano',
    },
    voice: {
        title: 'Voice Co-Pilot',
        subtitle: 'Choose your real-time briefing voice and conversation engine',
    },
    display: {
        title: 'Display & Updates',
        subtitle: 'Cockpit appearance, startup screen, release notes & guided tour',
    },
};

const VALID_TABS = ['pilot', 'ai', 'voice', 'display'];

function readHomeView() {
    try {
        return localStorage.getItem(HOME_VIEW_KEY) === 'dashboard' ? 'dashboard' : 'map';
    } catch {
        return 'map';
    }
}

/**
 * SkyPilot v12 Adaptive 2-Pane Settings Modal (Radix Tabs inside native `<dialog>`).
 *  - Desktop/Tablet (>= 768px): 860×640 fixed-height 2-pane layout (left rail + pinned pane header + scrollable body)
 *  - Mobile (< 768px): full-width 90dvh cockpit with pinned header, 4-tab compact bar (zero truncation), & scrollable pane
 *  - 4 dedicated tabs: Pilot Profile, AI Engine, Voice Co-Pilot, Display & Updates
 */
export default function SettingsModal({ open, onClose, initialTab = null, settingsIntent = null }) {
    const dialogRef = useRef(null);
    const { theme, setTheme } = useTheme();
    const { hasUnseenChangelog, openWhatsNew, startTour } = useAppConfig();
    const latestPublicRelease = getLatestPublicRelease();
    const { profile, saveProfile } = usePilotProfile();

    const [activeTab, setActiveTab] = useState(() => {
        const target = settingsIntent?.tab || initialTab;
        return target && VALID_TABS.includes(target) ? target : 'ai';
    });
    const [localProfile, setLocalProfile] = useState(() => ({ ...profile }));
    const [homeView, setHomeView] = useState(readHomeView);
    const [checkingUpdate, setCheckingUpdate] = useState(false);
    const [liveEngine, setLiveEngine] = useState(getStoredLiveEngine);
    const [defaultVoice, setDefaultVoice] = useState(() => {
        try {
            return localStorage.getItem(LIVE_VOICE_KEY) || 'Fola';
        } catch {
            return 'Fola';
        }
    });
    const [previewState, setPreviewState] = useState({ voice: null, phase: 'idle' });

    // Sync requested tab from `open-settings` custom event
    useEffect(() => {
        const onOpenSettingsEvent = (e) => {
            const requested = e?.detail?.tab;
            if (requested && VALID_TABS.includes(requested)) {
                setActiveTab(requested);
            }
        };
        window.addEventListener('open-settings', onOpenSettingsEvent);
        return () => window.removeEventListener('open-settings', onOpenSettingsEvent);
    }, []);

    useEffect(() => {
        if (open) {
            const requestedTab = settingsIntent?.tab || initialTab;
            if (requestedTab && VALID_TABS.includes(requestedTab)) {
                setActiveTab(requestedTab);
            }
            setLocalProfile({ ...profile });
            setHomeView(readHomeView());
            setLiveEngine(getStoredLiveEngine());
            try {
                setDefaultVoice(localStorage.getItem(LIVE_VOICE_KEY) || 'Fola');
            } catch { /* ignore */ }
        } else {
            stopVoicePreview();
            setPreviewState({ voice: null, phase: 'idle' });
        }
    }, [open, initialTab, settingsIntent, profile]);

    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;

        if (open) {
            if (!dialog.open) {
                try {
                    dialog.showModal();
                } catch {
                    dialog.setAttribute('open', '');
                }
            }
        } else if (dialog.open) {
            dialog.close();
        }
    }, [open]);

    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;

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
        };
    }, [onClose]);

    const effectiveCert = localProfile.certification || 'p3';
    const selectedLevel =
        PILOT_LEVEL_CARDS.find((c) => c.certValue === effectiveCert) || PILOT_LEVEL_CARDS[2];
    const effectiveWing = localProfile.wingType || selectedLevel.defaultWing;
    const selectedWingCard = WING_CARDS.find((w) => w.value === effectiveWing) || WING_CARDS[1];

    const activeProviderId = getAIProvider();
    const activeProvider = PROVIDERS.find((p) => p.id === activeProviderId);
    const activeAiSubLabel = activeProviderId === 'webai'
        ? 'Chrome AI'
        : (activeProvider?.name || 'Gemini');

    const engineShortLabel = liveEngine === 'duplex-1' ? 'Duplex 1' : 'Live 1';
    const appVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : CURRENT_VERSION;
    const shortVersionLabel = formatShortVersion(appVersion);

    const persistProfile = (next) => {
        setLocalProfile(next);
        saveProfile(next);
        window.dispatchEvent(new CustomEvent('pilot-profile-changed', { detail: next }));
    };

    const handleSelectPilotLevel = (card) => {
        const next = {
            ...localProfile,
            certification: card.certValue,
            wingType: localProfile.wingType || card.defaultWing,
            experience:
                localProfile.experience ||
                (card.code === 'P1' ? 'lt50' : card.code === 'P2' ? 'lt50' : card.code === 'P3' ? '50_200' : '200_500'),
        };
        persistProfile(next);
        toast.success(`Safety envelope calibrated to ${card.code} · ${card.title}`);
    };

    const handleSelectWing = (wingVal) => {
        const next = {
            ...localProfile,
            certification: effectiveCert,
            wingType: wingVal,
        };
        persistProfile(next);
    };

    const handleToggleStyle = (styleVal) => {
        const prev = Array.isArray(localProfile.flyingStyle) ? localProfile.flyingStyle : [];
        const nextStyles = prev.includes(styleVal)
            ? prev.filter((s) => s !== styleVal)
            : [...prev, styleVal];
        persistProfile({
            ...localProfile,
            certification: effectiveCert,
            wingType: effectiveWing,
            flyingStyle: nextStyles,
        });
    };

    const handleSelectHomeView = (view) => {
        setHomeView(view);
        try {
            localStorage.setItem(HOME_VIEW_KEY, view);
        } catch {
            // Ignore storage errors
        }
        toast.success(
            view === 'dashboard'
                ? 'Startup screen set to Pilot Dashboard (/dashboard)'
                : 'Startup screen set to Live Map (/)'
        );
    };

    const handleManualUpdateCheck = async () => {
        setCheckingUpdate(true);
        try {
            await checkForPwaUpdate({ showFeedback: true });
        } finally {
            setCheckingUpdate(false);
        }
    };

    const handleSelectVoice = (voiceId) => {
        setDefaultVoice(voiceId);
        try { localStorage.setItem(LIVE_VOICE_KEY, voiceId); } catch { /* ignore */ }
        markVoiceConfigured();
        window.dispatchEvent(new CustomEvent('live-voice-changed', { detail: { voice: voiceId } }));
        previewVoice(voiceId, {
            onLoading: (id) => setPreviewState({ voice: id, phase: 'loading' }),
            onPlaying: (id) => setPreviewState({ voice: id, phase: 'playing' }),
            onEnd: () => setPreviewState({ voice: null, phase: 'idle' }),
        });
    };

    const navTabs = [
        {
            value: 'pilot',
            label: 'Pilot Profile',
            shortLabel: 'Pilot',
            subLabel: `${selectedLevel.code} · ${selectedWingCard.code}`,
            icon: User,
        },
        {
            value: 'ai',
            label: 'AI Engine',
            shortLabel: 'AI',
            subLabel: activeAiSubLabel,
            icon: Cpu,
        },
        {
            value: 'voice',
            label: 'Voice Co-Pilot',
            shortLabel: 'Voice',
            subLabel: `${defaultVoice} · ${engineShortLabel}`,
            icon: Radio,
        },
        {
            value: 'display',
            label: 'Display & Updates',
            shortLabel: 'Display',
            subLabel: `${theme === 'dark' ? 'Dark' : 'Light'} · ${shortVersionLabel}`,
            icon: SlidersHorizontal,
        },
    ];

    const currentPaneMeta = TAB_META[activeTab] || TAB_META.ai;

    return (
        <dialog
            ref={dialogRef}
            className="skypilot-dialog skypilot-dialog--settings"
            aria-labelledby="skypilot-settings-dialog-title"
            {...({ closedby: 'any' })}
        >
            {open && (
                <div
                    className="flex flex-col h-full w-full overflow-hidden"
                    style={{
                        background: 'var(--bg-surface)',
                        color: 'var(--text-primary)',
                    }}
                >
                    {/* Top 2.5px Stratosphere Aurora Hairline */}
                    <div
                        className="h-[2.5px] w-full shrink-0"
                        style={{
                            background: 'linear-gradient(90deg, var(--accent), #818cf8, var(--go))',
                        }}
                        aria-hidden="true"
                    />

                    {/* Adaptive 2-Pane Container (Mobile stacked -> md+ Left Sidebar + Right Main Stage) */}
                    <Tabs.Root
                        value={activeTab}
                        onValueChange={setActiveTab}
                        className="flex flex-col md:flex-row flex-1 min-h-0 overflow-hidden"
                    >
                        {/* Left Sidebar (Desktop/Tablet) / Pinned Top Header + Tab Bar (Mobile) */}
                        <aside
                            className="shrink-0 md:w-[228px] flex flex-col border-b md:border-b-0 md:border-r"
                            style={{
                                background: 'var(--bg-subtle)',
                                borderColor: 'var(--border-hairline)',
                            }}
                        >
                            {/* Brand Row */}
                            <div className="px-4 pt-3.5 pb-2.5 md:px-4 md:pt-5 md:pb-4 flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2.5 min-w-0">
                                    <SkyPilotLogo size={30} className="shrink-0" />
                                    <div className="min-w-0 flex items-center md:flex-col md:items-start gap-2 md:gap-0.5">
                                        <h1
                                            id="skypilot-settings-dialog-title"
                                            className="font-display text-[15px] font-semibold leading-tight tracking-tight"
                                            style={{ color: 'var(--text-primary)' }}
                                        >
                                            Settings
                                        </h1>
                                        <span
                                            className="font-mono-tab text-[10.5px] px-1.5 py-0.5 rounded-md leading-none"
                                            style={{
                                                background: 'var(--bg-surface)',
                                                border: '1px solid var(--border-hairline)',
                                                color: 'var(--text-muted)',
                                            }}
                                        >
                                            v{appVersion}
                                        </span>
                                    </div>
                                </div>

                                {/* Mobile Close Button (wrapped so unlayered .skypilot-dialog-close never overrides md:hidden) */}
                                <div className="md:hidden shrink-0">
                                    <button
                                        type="button"
                                        className="skypilot-dialog-close press"
                                        onClick={onClose}
                                        aria-label="Close Settings"
                                    >
                                        <X size={16} />
                                    </button>
                                </div>
                            </div>

                            {/* Unified Responsive Radix Tabs.List (4-col compact bar on mobile, vertical rail on md+) */}
                            <div className="px-3 pb-3 md:px-3 md:pb-4 md:flex-1">
                                <Tabs.List
                                    aria-label="Settings sections"
                                    className="grid grid-cols-4 md:flex md:flex-col gap-1 p-1 md:p-0 rounded-xl md:rounded-none bg-[var(--bg-canvas)] md:bg-transparent border border-[var(--border-hairline)] md:border-transparent"
                                >
                                    {navTabs.map((tab) => {
                                        const Icon = tab.icon;
                                        const isSel = activeTab === tab.value;
                                        return (
                                            <Tabs.Trigger
                                                key={tab.value}
                                                value={tab.value}
                                                aria-label={tab.label}
                                                className="press flex flex-col md:flex-row items-center md:items-center justify-center md:justify-start gap-1 md:gap-3 px-1.5 py-2 md:px-3 md:py-2.5 rounded-lg md:rounded-xl text-left outline-none min-h-[44px] md:min-h-[48px] transition-colors"
                                                style={{
                                                    background: isSel ? 'var(--bg-surface)' : 'transparent',
                                                    border: isSel
                                                        ? '1px solid var(--border-strong)'
                                                        : '1px solid transparent',
                                                    color: isSel ? 'var(--text-primary)' : 'var(--text-secondary)',
                                                    boxShadow: isSel ? '0 2px 8px rgba(0, 0, 0, 0.12)' : 'none',
                                                }}
                                            >
                                                <div
                                                    className="w-6 h-6 md:w-8 md:h-8 rounded-lg flex items-center justify-center shrink-0"
                                                    style={{
                                                        background: isSel ? 'var(--accent-soft)' : 'transparent',
                                                        color: isSel ? 'var(--accent)' : 'var(--text-muted)',
                                                    }}
                                                >
                                                    <Icon size={15} strokeWidth={2.1} />
                                                </div>
                                                <span className="md:hidden text-[11px] font-semibold leading-none whitespace-nowrap">
                                                    {tab.shortLabel}
                                                </span>
                                                <div className="hidden md:flex flex-col min-w-0">
                                                    <span
                                                        className="text-[13px] leading-tight truncate"
                                                        style={{ fontWeight: isSel ? 600 : 500 }}
                                                    >
                                                        {tab.label}
                                                    </span>
                                                    <span
                                                        className="text-[11px] font-mono-tab truncate mt-0.5"
                                                        style={{ color: 'var(--text-muted)' }}
                                                    >
                                                        {tab.subLabel}
                                                    </span>
                                                </div>
                                            </Tabs.Trigger>
                                        );
                                    })}
                                </Tabs.List>
                            </div>

                            {/* Quiet Desktop Sidebar Footer */}
                            <div
                                className="hidden md:flex items-center gap-2 px-4 py-3.5 border-t text-[11px]"
                                style={{
                                    borderColor: 'var(--border-hairline)',
                                    color: 'var(--text-muted)',
                                }}
                            >
                                <span
                                    className="w-1.5 h-1.5 rounded-full shrink-0"
                                    style={{ background: 'var(--go)' }}
                                    aria-hidden="true"
                                />
                                <span>Changes save automatically</span>
                            </div>
                        </aside>

                        {/* Right Main Stage */}
                        <div className="flex-1 min-w-0 flex flex-col min-h-0">
                            {/* Pinned Pane Header (Desktop/Tablet) */}
                            <div
                                className="hidden md:flex items-center justify-between gap-4 px-6 pt-5 pb-4 border-b shrink-0"
                                style={{ borderColor: 'var(--border-hairline)' }}
                            >
                                <div className="min-w-0">
                                    <h2
                                        className="font-display text-lg font-semibold leading-tight tracking-tight"
                                        style={{ color: 'var(--text-primary)' }}
                                    >
                                        {currentPaneMeta.title}
                                    </h2>
                                    <p
                                        className="text-xs mt-1 truncate"
                                        style={{ color: 'var(--text-secondary)' }}
                                    >
                                        {currentPaneMeta.subtitle}
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    className="skypilot-dialog-close press"
                                    onClick={onClose}
                                    aria-label="Close Settings"
                                >
                                    <X size={16} />
                                </button>
                            </div>

                            {/* Generously Padded Scroll Body */}
                            <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 md:px-6 md:py-5">
                                {/* ── TAB 1: PILOT PROFILE ── */}
                                <Tabs.Content value="pilot" className="space-y-6 outline-none">
                                    {/* USHPA / Rating Calibration */}
                                    <section className="space-y-2.5">
                                        <div
                                            className="text-[11px] font-semibold uppercase tracking-wider"
                                            style={{ color: 'var(--text-muted)' }}
                                        >
                                            USHPA / Rating Calibration
                                        </div>
                                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                                            {PILOT_LEVEL_CARDS.map((card) => {
                                                const isSelected = effectiveCert === card.certValue;
                                                return (
                                                    <button
                                                        key={card.code}
                                                        type="button"
                                                        aria-label={`${card.code} · ${card.title}`}
                                                        aria-pressed={isSelected}
                                                        onClick={() => handleSelectPilotLevel(card)}
                                                        className="press rounded-xl p-3 text-left flex flex-col gap-1 transition-colors"
                                                        style={{
                                                            background: isSelected ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                                                            border: `1.5px solid ${isSelected ? 'var(--accent)' : 'var(--border-hairline)'}`,
                                                        }}
                                                    >
                                                        <div className="flex items-center justify-between gap-1">
                                                            <span
                                                                className="font-display text-sm font-bold leading-none"
                                                                style={{ color: isSelected ? 'var(--accent)' : 'var(--text-primary)' }}
                                                            >
                                                                {card.code}
                                                            </span>
                                                            {isSelected && (
                                                                <span
                                                                    className="w-4 h-4 rounded-full flex items-center justify-center shrink-0"
                                                                    style={{ background: 'var(--accent)', color: '#ffffff' }}
                                                                    aria-hidden="true"
                                                                >
                                                                    <Check size={10} strokeWidth={3} />
                                                                </span>
                                                            )}
                                                        </div>
                                                        <div
                                                            className="text-xs font-medium whitespace-nowrap"
                                                            style={{ color: isSelected ? 'var(--text-primary)' : 'var(--text-secondary)' }}
                                                        >
                                                            {card.title}
                                                        </div>
                                                        <div
                                                            className="text-[11px] font-mono-tab mt-0.5"
                                                            style={{ color: 'var(--text-muted)' }}
                                                        >
                                                            {card.compactLimit}
                                                        </div>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </section>

                                    {/* Live Safety Envelope */}
                                    <section
                                        className="rounded-2xl p-4 space-y-3"
                                        style={{
                                            background: 'var(--bg-subtle)',
                                            border: '1px solid var(--border-hairline)',
                                        }}
                                    >
                                        <div className="flex items-center justify-between gap-2">
                                            <span
                                                className="text-[11px] font-semibold uppercase tracking-wider"
                                                style={{ color: 'var(--text-muted)' }}
                                            >
                                                Live Safety Envelope
                                            </span>
                                            <span
                                                className="px-2.5 py-0.5 rounded-full text-[11px] font-mono-tab font-semibold whitespace-nowrap shrink-0"
                                                style={{
                                                    background: 'var(--accent-soft)',
                                                    border: '1px solid var(--accent-border)',
                                                    color: 'var(--accent)',
                                                }}
                                            >
                                                {selectedLevel.code} · {selectedLevel.title}
                                            </span>
                                        </div>
                                        <div className="grid grid-cols-3 gap-2.5 text-center font-mono-tab">
                                            <div className="sp-card rounded-xl py-3 px-2.5">
                                                <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                                    Max Steady
                                                </div>
                                                <div className="text-base font-semibold mt-1" style={{ color: 'var(--text-primary)' }}>
                                                    {selectedLevel.steady}
                                                </div>
                                            </div>
                                            <div className="sp-card rounded-xl py-3 px-2.5">
                                                <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                                    Max Gust
                                                </div>
                                                <div className="text-base font-semibold mt-1" style={{ color: 'var(--text-primary)' }}>
                                                    {selectedLevel.gust}
                                                </div>
                                            </div>
                                            <div className="sp-card rounded-xl py-3 px-2.5">
                                                <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                                    Max Spread
                                                </div>
                                                <div className="text-base font-semibold mt-1" style={{ color: 'var(--text-primary)' }}>
                                                    {selectedLevel.spread}
                                                </div>
                                            </div>
                                        </div>
                                    </section>

                                    {/* Wing Class (Clean 2-Line Stacked Tiles) */}
                                    <section className="space-y-2.5">
                                        <div
                                            className="text-[11px] font-semibold uppercase tracking-wider"
                                            style={{ color: 'var(--text-muted)' }}
                                        >
                                            Wing Class
                                        </div>
                                        <div className="grid grid-cols-3 gap-2.5">
                                            {WING_CARDS.map((w) => {
                                                const isSelected = effectiveWing === w.value;
                                                return (
                                                    <button
                                                        key={w.value}
                                                        type="button"
                                                        aria-pressed={isSelected}
                                                        onClick={() => handleSelectWing(w.value)}
                                                        className="press rounded-xl px-3 py-2.5 text-left flex flex-col gap-0.5 min-h-[56px] justify-center"
                                                        style={{
                                                            background: isSelected ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                                                            border: `1.5px solid ${isSelected ? 'var(--accent)' : 'var(--border-hairline)'}`,
                                                        }}
                                                    >
                                                        <div className="flex items-center gap-1.5">
                                                            <span className="text-xs leading-none" aria-hidden="true">{w.emoji}</span>
                                                            <span
                                                                className="font-mono-tab text-xs font-bold whitespace-nowrap"
                                                                style={{ color: isSelected ? 'var(--accent)' : 'var(--text-primary)' }}
                                                            >
                                                                {w.code}
                                                            </span>
                                                        </div>
                                                        <span
                                                            className="text-[11px] whitespace-nowrap"
                                                            style={{ color: 'var(--text-muted)' }}
                                                        >
                                                            {w.subtitle}
                                                        </span>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </section>

                                    {/* Primary Flight Style (Equal 2x2 / 4-col Grid) */}
                                    <section className="space-y-2.5">
                                        <div
                                            className="text-[11px] font-semibold uppercase tracking-wider"
                                            style={{ color: 'var(--text-muted)' }}
                                        >
                                            Primary Flight Style
                                        </div>
                                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                                            {PROFILE_OPTIONS.flyingStyle.map((st) => {
                                                const selected =
                                                    Array.isArray(localProfile.flyingStyle) &&
                                                    localProfile.flyingStyle.includes(st.value);
                                                return (
                                                    <button
                                                        key={st.value}
                                                        type="button"
                                                        aria-pressed={selected}
                                                        onClick={() => handleToggleStyle(st.value)}
                                                        className="press rounded-xl px-3 py-2.5 min-h-[44px] text-xs font-medium flex items-center justify-center gap-1.5 text-center"
                                                        style={{
                                                            background: selected ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                                                            border: `1.5px solid ${selected ? 'var(--accent)' : 'var(--border-hairline)'}`,
                                                            color: selected ? 'var(--accent)' : 'var(--text-secondary)',
                                                        }}
                                                    >
                                                        <span aria-hidden="true">{st.emoji}</span>
                                                        <span className="whitespace-nowrap">{st.label}</span>
                                                        {selected && <Check size={12} className="shrink-0" />}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </section>
                                </Tabs.Content>

                                {/* ── TAB 2: AI ENGINE (Clean, Zero Unwanted Banners, Fits Above Fold) ── */}
                                <Tabs.Content value="ai" className="outline-none">
                                    <AIModelStudio
                                        variant="settings"
                                        initialTab={settingsIntent?.aiTab || null}
                                        initialProvider={settingsIntent?.aiProvider || null}
                                        contextHint={settingsIntent?.aiHint || null}
                                        onSuccess={() => {
                                            const cb = settingsIntent?.onAiSuccess;
                                            onClose?.();
                                            if (typeof cb === 'function') {
                                                window.setTimeout(cb, 60);
                                            }
                                        }}
                                    />
                                </Tabs.Content>

                                {/* ── TAB 3: VOICE CO-PILOT (Dedicated Spacious Audio Cockpit) ── */}
                                <Tabs.Content value="voice" className="space-y-6 outline-none">
                                    {/* Co-Pilot Voice Grid */}
                                    <section className="space-y-3">
                                        <div className="flex items-center justify-between gap-2">
                                            <span
                                                className="text-[11px] font-semibold uppercase tracking-wider inline-flex items-center gap-1.5"
                                                style={{ color: 'var(--text-muted)' }}
                                            >
                                                <Volume2 size={12} style={{ color: 'var(--accent)' }} />
                                                <span>Co-Pilot Voice</span>
                                            </span>
                                            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                                Tap any voice to audition
                                            </span>
                                        </div>
                                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5" role="radiogroup" aria-label="Co-Pilot Voice">
                                            {LIVE_VOICE_PRESETS.map((v) => {
                                                const active = defaultVoice === v.id;
                                                const isLoading = previewState.voice === v.id && previewState.phase === 'loading';
                                                const isPlaying = previewState.voice === v.id && previewState.phase === 'playing';
                                                return (
                                                    <button
                                                        key={v.id}
                                                        type="button"
                                                        role="radio"
                                                        aria-checked={active}
                                                        onClick={() => handleSelectVoice(v.id)}
                                                        className="press rounded-xl px-3.5 py-3 min-h-[64px] text-left flex items-center justify-between gap-2 transition-colors"
                                                        style={{
                                                            background: active ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                                                            border: `1.5px solid ${active ? 'var(--accent)' : 'var(--border-hairline)'}`,
                                                        }}
                                                    >
                                                        <div className="min-w-0">
                                                            <div
                                                                className="font-display text-sm font-semibold truncate"
                                                                style={{ color: active ? 'var(--accent)' : 'var(--text-primary)' }}
                                                            >
                                                                {v.label}
                                                            </div>
                                                            <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--text-muted)' }}>
                                                                {v.style}
                                                            </div>
                                                        </div>
                                                        <div className="shrink-0">
                                                            {isLoading ? (
                                                                <Loader2 size={15} className="animate-spin" style={{ color: 'var(--accent)' }} />
                                                            ) : isPlaying ? (
                                                                <Volume2 size={15} className="animate-pulse" style={{ color: 'var(--go)' }} />
                                                            ) : active ? (
                                                                <span
                                                                    className="w-5 h-5 rounded-full flex items-center justify-center"
                                                                    style={{ background: 'var(--accent)', color: '#ffffff' }}
                                                                >
                                                                    <Check size={11} strokeWidth={3} />
                                                                </span>
                                                            ) : (
                                                                <Volume2 size={14} style={{ color: 'var(--text-muted)', opacity: 0.65 }} />
                                                            )}
                                                        </div>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </section>

                                    {/* Conversation Engine */}
                                    <section className="space-y-3">
                                        <div
                                            className="text-[11px] font-semibold uppercase tracking-wider"
                                            style={{ color: 'var(--text-muted)' }}
                                        >
                                            Conversation Engine
                                        </div>
                                        <div
                                            className="grid grid-cols-1 sm:grid-cols-2 gap-3"
                                            role="radiogroup"
                                            aria-label="Voice conversation engine"
                                        >
                                            {VOICE_ENGINES.map((eng) => {
                                                const selected = liveEngine === eng.id;
                                                return (
                                                    <button
                                                        key={eng.id}
                                                        type="button"
                                                        role="radio"
                                                        aria-checked={selected}
                                                        onClick={() => {
                                                            const saved = setStoredLiveEngine(eng.id);
                                                            setLiveEngine(saved);
                                                            toast.success(`Voice engine set to ${eng.label}`);
                                                        }}
                                                        className="press rounded-xl p-4 text-left space-y-1.5"
                                                        style={{
                                                            background: selected ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                                                            border: `1.5px solid ${selected ? 'var(--accent)' : 'var(--border-hairline)'}`,
                                                        }}
                                                    >
                                                        <div className="flex items-center justify-between gap-2">
                                                            <span
                                                                className="font-display text-sm font-semibold"
                                                                style={{ color: selected ? 'var(--accent)' : 'var(--text-primary)' }}
                                                            >
                                                                {eng.label}
                                                            </span>
                                                            <span
                                                                className={`text-[10.5px] font-mono-tab font-semibold px-2 py-0.5 rounded-full ${
                                                                    eng.id === 'live-1' ? 'badge-go' : 'badge-accent'
                                                                }`}
                                                            >
                                                                {eng.badge}
                                                            </span>
                                                        </div>
                                                        <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                                                            {eng.desc}
                                                        </p>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </section>
                                </Tabs.Content>

                                {/* ── TAB 4: DISPLAY & UPDATES ── */}
                                <Tabs.Content value="display" className="space-y-6 outline-none">
                                    {/* Cockpit Appearance */}
                                    <section className="space-y-2.5">
                                        <div
                                            className="text-[11px] font-semibold uppercase tracking-wider"
                                            style={{ color: 'var(--text-muted)' }}
                                        >
                                            Cockpit Appearance
                                        </div>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                            <button
                                                type="button"
                                                aria-pressed={theme === 'dark'}
                                                onClick={() => {
                                                    setTheme('dark');
                                                    toast('Stratosphere Dusk (Night Cockpit)');
                                                }}
                                                className="press rounded-xl p-3.5 text-left flex items-center justify-between gap-3"
                                                style={{
                                                    background: theme === 'dark' ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                                                    border: `1.5px solid ${theme === 'dark' ? 'var(--accent)' : 'var(--border-hairline)'}`,
                                                }}
                                            >
                                                <div className="flex items-center gap-3 min-w-0">
                                                    <div
                                                        className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                                                        style={{
                                                            background: '#070b16',
                                                            color: '#38bdf8',
                                                            border: '1px solid rgba(148,175,224,0.22)',
                                                        }}
                                                    >
                                                        <Moon size={16} />
                                                    </div>
                                                    <div className="min-w-0">
                                                        <div className="text-xs font-semibold font-display">Stratosphere Dusk</div>
                                                        <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                                                            Dark twilight cockpit
                                                        </div>
                                                    </div>
                                                </div>
                                                {theme === 'dark' && (
                                                    <span
                                                        className="w-5 h-5 rounded-full flex items-center justify-center shrink-0"
                                                        style={{ background: 'var(--accent)', color: '#ffffff' }}
                                                    >
                                                        <Check size={11} strokeWidth={3} />
                                                    </span>
                                                )}
                                            </button>

                                            <button
                                                type="button"
                                                aria-pressed={theme === 'light'}
                                                onClick={() => {
                                                    setTheme('light');
                                                    toast('Alpine Horizon (Sunlight Light)');
                                                }}
                                                className="press rounded-xl p-3.5 text-left flex items-center justify-between gap-3"
                                                style={{
                                                    background: theme === 'light' ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                                                    border: `1.5px solid ${theme === 'light' ? 'var(--accent)' : 'var(--border-hairline)'}`,
                                                }}
                                            >
                                                <div className="flex items-center gap-3 min-w-0">
                                                    <div
                                                        className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                                                        style={{
                                                            background: '#f2f5fb',
                                                            color: '#0284c7',
                                                            border: '1px solid rgba(15,31,61,0.14)',
                                                        }}
                                                    >
                                                        <Sun size={16} />
                                                    </div>
                                                    <div className="min-w-0">
                                                        <div className="text-xs font-semibold font-display">Alpine Horizon</div>
                                                        <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                                                            High-contrast sunlight
                                                        </div>
                                                    </div>
                                                </div>
                                                {theme === 'light' && (
                                                    <span
                                                        className="w-5 h-5 rounded-full flex items-center justify-center shrink-0"
                                                        style={{ background: 'var(--accent)', color: '#ffffff' }}
                                                    >
                                                        <Check size={11} strokeWidth={3} />
                                                    </span>
                                                )}
                                            </button>
                                        </div>
                                    </section>

                                    {/* Default Startup Screen */}
                                    <section className="space-y-2.5">
                                        <div
                                            className="text-[11px] font-semibold uppercase tracking-wider"
                                            style={{ color: 'var(--text-muted)' }}
                                        >
                                            Default Startup Screen
                                        </div>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                            <button
                                                type="button"
                                                aria-pressed={homeView === 'map'}
                                                onClick={() => handleSelectHomeView('map')}
                                                className="press rounded-xl p-3.5 text-left flex items-center justify-between gap-3"
                                                style={{
                                                    background: homeView === 'map' ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                                                    border: `1.5px solid ${homeView === 'map' ? 'var(--accent)' : 'var(--border-hairline)'}`,
                                                }}
                                            >
                                                <div className="flex items-center gap-3 min-w-0">
                                                    <Map size={16} style={{ color: homeView === 'map' ? 'var(--accent)' : 'var(--text-muted)' }} />
                                                    <div className="min-w-0">
                                                        <div className="text-xs font-semibold font-display">Live Map View</div>
                                                        <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                                                            Interactive wind map
                                                        </div>
                                                    </div>
                                                </div>
                                                {homeView === 'map' && (
                                                    <Check size={14} style={{ color: 'var(--accent)' }} className="shrink-0" />
                                                )}
                                            </button>

                                            <button
                                                type="button"
                                                aria-pressed={homeView === 'dashboard'}
                                                onClick={() => handleSelectHomeView('dashboard')}
                                                className="press rounded-xl p-3.5 text-left flex items-center justify-between gap-3"
                                                style={{
                                                    background: homeView === 'dashboard' ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                                                    border: `1.5px solid ${homeView === 'dashboard' ? 'var(--accent)' : 'var(--border-hairline)'}`,
                                                }}
                                            >
                                                <div className="flex items-center gap-3 min-w-0">
                                                    <LayoutDashboard size={16} style={{ color: homeView === 'dashboard' ? 'var(--accent)' : 'var(--text-muted)' }} />
                                                    <div className="min-w-0">
                                                        <div className="text-xs font-semibold font-display">Pilot Dashboard</div>
                                                        <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                                                            Morning flight desk
                                                        </div>
                                                    </div>
                                                </div>
                                                {homeView === 'dashboard' && (
                                                    <Check size={14} style={{ color: 'var(--accent)' }} className="shrink-0" />
                                                )}
                                            </button>
                                        </div>
                                    </section>

                                    {/* Live PWA Update Engine */}
                                    <section className="sp-elevated rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                        <div className="space-y-0.5 min-w-0 flex-1">
                                            <div className="flex items-center gap-2 flex-wrap">
                                                <span className="text-xs font-semibold font-display whitespace-nowrap">Live PWA Update Engine</span>
                                                <span className="badge-accent px-2 py-0.5 rounded-full text-[10.5px] font-mono-tab font-semibold shrink-0">
                                                    v{appVersion}
                                                </span>
                                            </div>
                                            <p className="text-[11.5px] leading-snug" style={{ color: 'var(--text-secondary)' }}>
                                                Auto-checks on tab focus, wake &amp; every 3 min.
                                            </p>
                                        </div>

                                        <button
                                            type="button"
                                            disabled={checkingUpdate}
                                            onClick={handleManualUpdateCheck}
                                            className="press self-start sm:self-center inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold shrink-0"
                                            style={{
                                                background: 'var(--accent-solid)',
                                                color: '#ffffff',
                                            }}
                                        >
                                            <RefreshCw size={12} className={checkingUpdate ? 'animate-spin' : ''} />
                                            <span>{checkingUpdate ? 'Checking…' : 'Check for Updates'}</span>
                                        </button>
                                    </section>

                                    {/* What's New & Guided Tour */}
                                    <section className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                        <div className="sp-elevated rounded-xl p-4 flex flex-col justify-between gap-3">
                                            <div className="space-y-1">
                                                <div className="flex items-center justify-between gap-2">
                                                    <div className="inline-flex items-center gap-1.5 text-xs font-semibold font-display">
                                                        <Sparkles size={13} style={{ color: 'var(--accent)' }} />
                                                        <span>What&apos;s New · v{latestPublicRelease?.version || CURRENT_VERSION}</span>
                                                    </div>
                                                    {hasUnseenChangelog && (
                                                        <span
                                                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-mono-tab font-semibold"
                                                            style={{
                                                                background: 'var(--go-soft)',
                                                                border: '1px solid var(--go-border)',
                                                                color: 'var(--go)',
                                                            }}
                                                        >
                                                            <span
                                                                className="w-1.5 h-1.5 rounded-full live-dot"
                                                                style={{ background: 'var(--go)' }}
                                                                aria-hidden="true"
                                                            />
                                                            New
                                                        </span>
                                                    )}
                                                </div>
                                                <p className="text-[11.5px] leading-snug" style={{ color: 'var(--text-secondary)' }}>
                                                    {latestPublicRelease?.codename || 'Stratosphere Cockpit'} release highlights.
                                                </p>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    onClose?.();
                                                    openWhatsNew();
                                                }}
                                                className="press self-start inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold"
                                                style={{
                                                    background: 'var(--bg-surface)',
                                                    border: '1px solid var(--border-hairline)',
                                                    color: 'var(--accent)',
                                                }}
                                            >
                                                <span>Release Notes</span>
                                                <ArrowRight size={12} />
                                            </button>
                                        </div>

                                        <div className="sp-elevated rounded-xl p-4 flex flex-col justify-between gap-3">
                                            <div className="space-y-1">
                                                <div className="inline-flex items-center gap-1.5 text-xs font-semibold font-display">
                                                    <Compass size={13} style={{ color: 'var(--go)' }} />
                                                    <span>Guided Cockpit Tour</span>
                                                </div>
                                                <p className="text-[11.5px] leading-snug" style={{ color: 'var(--text-secondary)' }}>
                                                    25-second spotlight across Map, Forecast Dock &amp; ⌘K.
                                                </p>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    onClose?.();
                                                    startTour();
                                                }}
                                                className="press self-start inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold"
                                                style={{
                                                    background: 'var(--bg-surface)',
                                                    border: '1px solid var(--border-hairline)',
                                                    color: 'var(--text-primary)',
                                                }}
                                            >
                                                <span>Replay Tour</span>
                                                <ArrowRight size={12} style={{ color: 'var(--accent)' }} />
                                            </button>
                                        </div>
                                    </section>
                                </Tabs.Content>
                            </div>
                        </div>
                    </Tabs.Root>
                </div>
            )}
        </dialog>
    );
}
