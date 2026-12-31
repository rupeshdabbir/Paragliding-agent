import { useState, useEffect, useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import { Search, Sun, Moon, Settings, Sparkles } from 'lucide-react';
import { useTheme } from '../context/ThemeContext.jsx';
import { useAppConfig } from '../context/AppConfigContext.jsx';
import SkyPilotLogo from './SkyPilotLogo.jsx';
import { prefetchRoute } from '../utils/routePrefetch.js';
import { PROFILE_OPTIONS } from '../../../shared/pilotProfile.js';
import { CURRENT_VERSION, formatShortVersion, getLatestPublicRelease } from '../../../shared/changelog.js';

const NAV_ITEMS = [
    { id: 'map', label: 'Map', to: '/' },
    { id: 'dashboard', label: 'Dashboard', to: '/dashboard' },
    { id: 'chat', label: 'Ask AI', to: '/chat', spark: true },
];

const WING_SHORT = {
    a: 'EN-A',
    b: 'EN-B',
    c: 'EN-C/D',
};

function readCompactPilotBadge() {
    try {
        const raw = localStorage.getItem('skypilot_pilot_profile');
        if (!raw) return 'P3 · EN-B';
        const profile = JSON.parse(raw);
        if (!profile || (!profile.certification && !profile.wingType)) return 'P3 · EN-B';
        const certObj = PROFILE_OPTIONS.certification.find((c) => c.value === profile.certification);
        const cert = certObj ? certObj.label : (profile.certification ? String(profile.certification).toUpperCase() : 'P3');
        const wing = WING_SHORT[profile.wingType] || 'EN-B';
        return `${cert} · ${wing}`;
    } catch {
        return 'P3 · EN-B';
    }
}

function resolveActiveNav(pathname) {
    if (pathname === '/dashboard' || pathname === '/brief') return 'dashboard';
    if (pathname.startsWith('/chat')) return 'chat';
    if (pathname === '/' || pathname.startsWith('/spot/')) return 'map';
    return null;
}

/**
 * Floating v12 Top Command Dock
 * - Framer Motion `layoutId` spring-sliding segmented pill (`Map`, `Dashboard`, `Ask AI`)
 * - Global `⌘K` Command Palette trigger
 * - Pilot Rating badge (`P3 · EN-B`, clicking opens Settings)
 * - Stratosphere Dusk / Alpine Horizon theme toggle
 * - Settings gear
 *
 * All props are optional; when omitted, defaults wire cleanly to AppConfigContext,
 * ThemeContext, React Router, and the `'open-command-palette'` custom event.
 */
export default function TopCommandDock({
    onOpenCommandPalette,
    onOpenSettings,
    onOpenProfile,
    className = '',
}) {
    const location = useLocation();
    const navigate = useNavigate();
    const { theme, toggleTheme } = useTheme();
    const { openSettings, hasUnseenChangelog, openWhatsNew } = useAppConfig();
    const [pilotBadge, setPilotBadge] = useState(readCompactPilotBadge);
    const [brandHovered, setBrandHovered] = useState(false);

    useEffect(() => {
        const syncProfile = () => setPilotBadge(readCompactPilotBadge());
        window.addEventListener('storage', syncProfile);
        window.addEventListener('pilot-profile-changed', syncProfile);
        return () => {
            window.removeEventListener('storage', syncProfile);
            window.removeEventListener('pilot-profile-changed', syncProfile);
        };
    }, []);

    const activeNav = resolveActiveNav(location.pathname);
    const latestPublic = getLatestPublicRelease();
    const shortVersionLabel = formatShortVersion(latestPublic?.version || CURRENT_VERSION);

    const handleOpenSearch = useCallback(() => {
        if (typeof onOpenCommandPalette === 'function') {
            onOpenCommandPalette();
        } else {
            window.dispatchEvent(new CustomEvent('open-command-palette'));
        }
    }, [onOpenCommandPalette]);

    const handleOpenSettings = useCallback(() => {
        if (typeof onOpenSettings === 'function') {
            onOpenSettings();
        } else {
            openSettings();
        }
    }, [onOpenSettings, openSettings]);

    const handleOpenPilotBadge = useCallback(() => {
        if (typeof onOpenProfile === 'function') {
            onOpenProfile();
        } else if (typeof onOpenSettings === 'function') {
            window.dispatchEvent(new CustomEvent('open-settings', { detail: { tab: 'pilot' } }));
            onOpenSettings();
        } else {
            openSettings({ tab: 'pilot' });
        }
    }, [onOpenProfile, onOpenSettings, openSettings]);

    return (
        <header
            className={`fixed top-0 left-0 right-0 z-[5000] px-2 sm:px-5 pt-2.5 pb-1.5 pointer-events-none ${className}`}
        >
            <div className="max-w-[1400px] mx-auto sp-glass rounded-2xl px-2 sm:px-3 py-1.5 sm:py-2 flex items-center justify-between gap-1 sm:gap-2 pointer-events-auto">
                    {/* Brand Mark with Spring Thermal Hover Choreography */}
                    <motion.button
                        type="button"
                        onClick={() => navigate('/')}
                        onMouseEnter={() => {
                            setBrandHovered(true);
                            prefetchRoute('/');
                        }}
                        onMouseLeave={() => setBrandHovered(false)}
                        onFocus={() => {
                            setBrandHovered(true);
                            prefetchRoute('/');
                        }}
                        onBlur={() => setBrandHovered(false)}
                        whileTap={{ scale: 0.95 }}
                        transition={{ type: 'spring', stiffness: 450, damping: 24 }}
                        aria-label="SkyPilot Home"
                        className="cursor-pointer select-none flex items-center gap-2 pl-0.5 pr-1 sm:pr-2 py-0.5 sm:py-1 rounded-xl shrink-0"
                    >
                        <SkyPilotLogo
                            size={32}
                            animated
                            hovered={brandHovered}
                            className="w-7 h-7 sm:w-8 sm:h-8"
                        />
                        <span
                            className="text-[15px] font-semibold font-display hidden sm:inline transition-colors duration-200"
                            style={{ color: brandHovered ? 'var(--accent)' : 'var(--text-primary)' }}
                        >
                            SkyPilot
                        </span>
                    </motion.button>

                {/* Spring-Sliding Primary Navigation */}
                <nav
                    aria-label="Primary navigation"
                    data-tour="nav-dock"
                    className="relative inline-flex items-center p-[2px] sm:p-[3px] rounded-xl min-w-0 shrink"
                    style={{
                        background: 'var(--bg-subtle)',
                        border: '1px solid var(--border-hairline)',
                    }}
                >
                    {NAV_ITEMS.map((item) => {
                        const isActive = activeNav === item.id;
                        return (
                            <button
                                key={item.id}
                                type="button"
                                onClick={() => navigate(item.to)}
                                onMouseEnter={() => prefetchRoute(item.to)}
                                onFocus={() => prefetchRoute(item.to)}
                                aria-current={isActive ? 'page' : undefined}
                                className="press relative z-10 px-2 sm:px-3.5 py-1 sm:py-1.5 text-[11.5px] sm:text-[13px] rounded-[9px] whitespace-nowrap inline-flex items-center gap-1"
                                style={{
                                    color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
                                    fontWeight: isActive ? 600 : 500,
                                }}
                            >
                                {isActive && (
                                    <motion.span
                                        layoutId="top-command-dock-pill"
                                        transition={{
                                            type: 'spring',
                                            stiffness: 420,
                                            damping: 32,
                                            mass: 0.8,
                                        }}
                                        className="absolute inset-0 rounded-[9px] -z-10"
                                        style={{
                                            background: 'var(--bg-surface)',
                                            border: '1px solid var(--border-hairline)',
                                            boxShadow: '0 2px 6px rgba(0, 0, 0, 0.14)',
                                        }}
                                    />
                                )}
                                {item.spark && (
                                    <Sparkles
                                        size={12}
                                        className="hidden sm:inline-block shrink-0"
                                        style={{ color: isActive ? 'var(--accent)' : 'var(--text-muted)' }}
                                        aria-hidden="true"
                                    />
                                )}
                                <span>{item.label}</span>
                            </button>
                        );
                    })}
                </nav>

                {/* Right Command Controls */}
                <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                    {/* ⌘K Search Trigger — desktop full pill, mobile icon button */}
                    <button
                        type="button"
                        onClick={handleOpenSearch}
                        data-tour="cmdk"
                        aria-label="Open Command Palette (Command K)"
                        className="press hidden md:inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs"
                        style={{
                            background: 'var(--bg-subtle)',
                            border: '1px solid var(--border-hairline)',
                            color: 'var(--text-secondary)',
                        }}
                    >
                        <Search size={13} strokeWidth={2.2} aria-hidden="true" />
                        <span>Jump to launch...</span>
                        <kbd
                            className="font-mono-tab text-[11px] px-1.5 py-0.5 rounded-md"
                            style={{
                                background: 'var(--bg-surface)',
                                border: '1px solid var(--border-hairline)',
                                color: 'var(--text-muted)',
                            }}
                        >
                            ⌘K
                        </kbd>
                    </button>

                    <button
                        type="button"
                        onClick={handleOpenSearch}
                        data-tour="cmdk"
                        aria-label="Search launches"
                        title="Search launches (⌘K)"
                        className="press md:hidden w-7 h-7 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl flex items-center justify-center"
                        style={{
                            background: 'var(--bg-subtle)',
                            border: '1px solid var(--border-hairline)',
                            color: 'var(--text-primary)',
                        }}
                    >
                        <Search size={14} strokeWidth={2.2} />
                    </button>

                    {/* Pilot Profile, Theme, Unseen Release Pill & Settings Cluster */}
                    <div data-tour="pilot-controls" className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                        {/* Pilot Rating Badge (clicking opens Settings) */}
                        <button
                            type="button"
                            onClick={handleOpenPilotBadge}
                            title="Pilot rating & safety thresholds"
                            className="press hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium"
                            style={{
                                background: 'var(--bg-subtle)',
                                border: '1px solid var(--border-hairline)',
                                color: 'var(--text-primary)',
                            }}
                        >
                            <span
                                className="w-1.5 h-1.5 rounded-full"
                                style={{ background: 'var(--go)' }}
                                aria-hidden="true"
                            />
                            <span className="font-mono-tab">{pilotBadge}</span>
                        </button>

                        {/* Theme Toggle (Stratosphere Dusk <-> Alpine Horizon) */}
                        <button
                            type="button"
                            onClick={toggleTheme}
                            aria-label={theme === 'dark' ? 'Switch to Alpine Horizon (Light)' : 'Switch to Stratosphere Dusk (Dark)'}
                            title={theme === 'dark' ? 'Switch to Alpine Horizon (Light)' : 'Switch to Stratosphere Dusk (Dark)'}
                            className="press w-7 h-7 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl flex items-center justify-center"
                            style={{
                                background: 'var(--bg-subtle)',
                                border: '1px solid var(--border-hairline)',
                                color: 'var(--text-primary)',
                            }}
                        >
                            {theme === 'dark' ? (
                                <Sun size={14} strokeWidth={2.2} />
                            ) : (
                                <Moon size={14} strokeWidth={2.2} />
                            )}
                        </button>

                        {/* Unseen Release Notes Aurora Pill (sm+ only; auto-hides once viewed or on silent builds) */}
                        {hasUnseenChangelog && latestPublic && (
                            <button
                                type="button"
                                onClick={openWhatsNew}
                                aria-label={`What's new in SkyPilot ${shortVersionLabel}`}
                                title={`What's new in SkyPilot ${shortVersionLabel}`}
                                className="press hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-mono-tab font-semibold"
                                style={{
                                    background: 'var(--accent-soft)',
                                    border: '1px solid var(--accent-border)',
                                    color: 'var(--accent)',
                                }}
                            >
                                <Sparkles size={11} aria-hidden="true" />
                                <span>{shortVersionLabel}</span>
                                <span
                                    className="w-1.5 h-1.5 rounded-full live-dot"
                                    style={{ background: 'var(--go)' }}
                                    aria-hidden="true"
                                />
                            </button>
                        )}

                        {/* Settings Gear (shows subtle glowing dot on mobile when changelog unseen) */}
                        <button
                            type="button"
                            onClick={handleOpenSettings}
                            aria-label="Open Settings"
                            title="Settings & Pilot Profile"
                            className="press relative w-7 h-7 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl flex items-center justify-center"
                            style={{
                                background: 'var(--bg-subtle)',
                                border: '1px solid var(--border-hairline)',
                                color: 'var(--text-primary)',
                            }}
                        >
                            <Settings size={14} strokeWidth={2.2} />
                            {hasUnseenChangelog && (
                                <span
                                    className="sm:hidden absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full live-dot"
                                    style={{
                                        background: 'var(--go)',
                                        boxShadow: '0 0 0 2px var(--bg-surface)',
                                    }}
                                    aria-hidden="true"
                                />
                            )}
                        </button>
                    </div>
                </div>
            </div>
        </header>
    );
}
