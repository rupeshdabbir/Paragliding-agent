import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
    Search,
    Map,
    LayoutDashboard,
    Sparkles,
    Mic,
    Settings,
    Star,
    MapPin,
    Loader2,
    CornerDownLeft,
    Compass,
    Gift,
} from 'lucide-react';
import { useAppConfig } from '../context/AppConfigContext.jsx';
import { formatSupportedWindDirections } from '../../../shared/pilotProfile.js';
import { CURRENT_VERSION, formatShortVersion, getLatestPublicRelease } from '../../../shared/changelog.js';

function slugifySiteId(site) {
    if (site?.id) return String(site.id);
    return String(site?.name || 'spot')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '');
}

function buildQuickJumps(navigate, openSettings, openWhatsNew, startTour) {
    return [
        {
            id: 'jump-map',
            kind: 'jump',
            title: 'Open Map',
            subtitle: 'Explore launches & live wind layers',
            icon: Map,
            keywords: 'map home launches explore',
            action: () => navigate('/'),
        },
        {
            id: 'jump-dashboard',
            kind: 'jump',
            title: 'Pilot Dashboard',
            subtitle: '5-day regional outlook & morning flight desk',
            icon: LayoutDashboard,
            keywords: 'dashboard brief morning desk matrix',
            action: () => navigate('/dashboard'),
        },
        {
            id: 'jump-ai',
            kind: 'jump',
            title: 'Ask SkyPilot AI',
            subtitle: 'Co-pilot briefings, soundings & site comparisons',
            icon: Sparkles,
            keywords: 'ask ai chat copilot briefing',
            action: () => navigate('/chat'),
        },
        {
            id: 'jump-voice',
            kind: 'jump',
            title: 'Start Live Voice',
            subtitle: 'Hands-free real-time voice flight co-pilot',
            icon: Mic,
            keywords: 'voice live mic audio webrtc gemini',
            action: () => navigate('/chat?mode=voice'),
        },
        {
            id: 'jump-whats-new',
            kind: 'jump',
            title: `What's New in ${formatShortVersion(getLatestPublicRelease()?.version || CURRENT_VERSION)} — Release Notes`,
            subtitle: `${getLatestPublicRelease()?.codename || 'SkyPilot'} changelog & interactive highlights`,
            icon: Gift,
            keywords: `whats new changelog release notes version ${formatShortVersion(getLatestPublicRelease()?.version || CURRENT_VERSION)} ${getLatestPublicRelease()?.version || CURRENT_VERSION} updates`,
            action: () => openWhatsNew(),
        },
        {
            id: 'jump-tour',
            kind: 'jump',
            title: 'Start Interactive Cockpit Tour',
            subtitle: '25-second spotlight walkthrough of Map, Forecast & ⌘K',
            icon: Compass,
            keywords: 'tour walkthrough guide tutorial spotlight onboarding',
            action: () => startTour(),
        },
        {
            id: 'jump-settings',
            kind: 'jump',
            title: 'Settings',
            subtitle: 'Pilot rating, AI engine, theme & live PWA updates',
            icon: Settings,
            keywords: 'settings pilot profile api key theme updates',
            action: () => openSettings(),
        },
    ];
}

/**
 * Global `⌘K` / `Ctrl+K` Command Palette
 * - Searches `/api/search` (200ms debounced, native `fetch` + `AbortController`)
 * - Surfaces saved Favorites + Quick Jumps
 * - Navigates directly to `/spot/:id` when a launch is selected
 * - Supports keyboard navigation (ArrowUp/ArrowDown/Enter/Escape)
 *
 * Works both controlled (`open` + `onOpenChange`) and uncontrolled (listens to
 * `⌘K` / `Ctrl+K` and `'open-command-palette'` custom event).
 */
export default function CommandPalette({ open: controlledOpen, onOpenChange, onOpenSettings }) {
    const navigate = useNavigate();
    const { favorites, openSettings: ctxOpenSettings, openWhatsNew, startTour } = useAppConfig();

    const [internalOpen, setInternalOpen] = useState(false);
    const isControlled = typeof controlledOpen === 'boolean';
    const isOpen = isControlled ? controlledOpen : internalOpen;

    const setOpen = useCallback(
        (next) => {
            const val = typeof next === 'function' ? next(isOpen) : next;
            if (!isControlled) setInternalOpen(val);
            if (typeof onOpenChange === 'function') onOpenChange(val);
        },
        [isControlled, isOpen, onOpenChange]
    );

    const [query, setQuery] = useState('');
    const [results, setResults] = useState([]);
    const [loading, setLoading] = useState(false);
    const [activeIndex, setActiveIndex] = useState(0);
    const inputRef = useRef(null);

    const handleOpenSettings = useCallback(() => {
        if (typeof onOpenSettings === 'function') onOpenSettings();
        else ctxOpenSettings();
    }, [onOpenSettings, ctxOpenSettings]);

    // Global ⌘K / Ctrl+K shortcut + custom event from TopCommandDock
    useEffect(() => {
        const onKeyDown = (e) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                setOpen((prev) => !prev);
            } else if (e.key === 'Escape' && isOpen) {
                e.preventDefault();
                setOpen(false);
            }
        };
        const onCustomOpen = () => setOpen(true);

        window.addEventListener('keydown', onKeyDown);
        window.addEventListener('open-command-palette', onCustomOpen);
        return () => {
            window.removeEventListener('keydown', onKeyDown);
            window.removeEventListener('open-command-palette', onCustomOpen);
        };
    }, [isOpen, setOpen]);

    // Reset & autofocus on open
    useEffect(() => {
        if (isOpen) {
            setQuery('');
            setResults([]);
            setActiveIndex(0);
            const timer = window.setTimeout(() => inputRef.current?.focus(), 20);
            return () => window.clearTimeout(timer);
        }
        return undefined;
    }, [isOpen]);

    // Debounced live `/api/search`
    useEffect(() => {
        if (!isOpen) return undefined;
        const trimmed = query.trim();
        if (trimmed.length < 2) {
            setResults([]);
            setLoading(false);
            return undefined;
        }

        const controller = new AbortController();
        setLoading(true);

        const debounceId = window.setTimeout(async () => {
            try {
                const res = await fetch(
                    `/api/search?q=${encodeURIComponent(trimmed)}&limit=8`,
                    { signal: controller.signal }
                );
                if (!res.ok) {
                    setResults([]);
                    return;
                }
                const data = await res.json();
                if (!controller.signal.aborted) {
                    setResults(Array.isArray(data?.results) ? data.results : []);
                    setActiveIndex(0);
                }
            } catch (err) {
                if (err?.name !== 'AbortError') {
                    setResults([]);
                }
            } finally {
                if (!controller.signal.aborted) {
                    setLoading(false);
                }
            }
        }, 200);

        return () => {
            window.clearTimeout(debounceId);
            controller.abort();
        };
    }, [query, isOpen]);

    const goToSite = useCallback(
        (site) => {
            const spotId = slugifySiteId(site);
            setOpen(false);
            navigate(`/spot/${encodeURIComponent(spotId)}`, { state: { site } });
        },
        [navigate, setOpen]
    );

    const goToSiteOnMap = useCallback(
        (site) => {
            const spotId = slugifySiteId(site);
            setOpen(false);
            navigate(`/?site=${encodeURIComponent(spotId)}`, { state: { site } });
        },
        [navigate, setOpen]
    );

    const quickJumps = useMemo(
        () => buildQuickJumps(navigate, handleOpenSettings, openWhatsNew, startTour),
        [navigate, handleOpenSettings, openWhatsNew, startTour]
    );

    const filteredFavorites = useMemo(() => {
        const q = query.trim().toLowerCase();
        const list = Array.isArray(favorites) ? favorites : [];
        if (!q) return list.slice(0, 6);
        return list
            .filter(
                (f) =>
                    String(f.name || '').toLowerCase().includes(q) ||
                    String(f.region || '').toLowerCase().includes(q)
            )
            .slice(0, 4);
    }, [favorites, query]);

    const filteredJumps = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return quickJumps;
        return quickJumps.filter(
            (j) =>
                j.title.toLowerCase().includes(q) ||
                j.subtitle.toLowerCase().includes(q) ||
                j.keywords.includes(q)
        );
    }, [quickJumps, query]);

    // Unified flat list for keyboard navigation
    const selectableItems = useMemo(() => {
        const items = [];
        for (const site of results) {
            items.push({ key: `site-${slugifySiteId(site)}`, kind: 'site', site });
        }
        for (const fav of filteredFavorites) {
            const favKey = `fav-${slugifySiteId(fav)}`;
            if (!results.some((r) => slugifySiteId(r) === slugifySiteId(fav))) {
                items.push({ key: favKey, kind: 'favorite', site: fav });
            }
        }
        for (const jump of filteredJumps) {
            items.push({ key: jump.id, kind: 'jump', jump });
        }
        return items;
    }, [results, filteredFavorites, filteredJumps]);

    useEffect(() => {
        setActiveIndex((idx) => (selectableItems.length === 0 ? 0 : Math.min(idx, selectableItems.length - 1)));
    }, [selectableItems.length]);

    const executeItem = useCallback(
        (item) => {
            if (!item) return;
            if (item.kind === 'site' || item.kind === 'favorite') {
                goToSite(item.site);
            } else if (item.kind === 'jump') {
                setOpen(false);
                item.jump.action();
            }
        },
        [goToSite, setOpen]
    );

    const handleInputKeyDown = (e) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (selectableItems.length > 0) {
                setActiveIndex((i) => (i + 1) % selectableItems.length);
            }
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (selectableItems.length > 0) {
                setActiveIndex((i) => (i - 1 + selectableItems.length) % selectableItems.length);
            }
        } else if (e.key === 'Enter') {
            e.preventDefault();
            executeItem(selectableItems[activeIndex]);
        }
    };

    const siteItems = selectableItems.filter((it) => it.kind === 'site');
    const favItems = selectableItems.filter((it) => it.kind === 'favorite');
    const jumpItems = selectableItems.filter((it) => it.kind === 'jump');

    const getFlatIndex = (key) => selectableItems.findIndex((it) => it.key === key);

    const renderSiteRow = (item, isFav = false) => {
        const idx = getFlatIndex(item.key);
        const active = idx === activeIndex;
        const site = item.site;
        const windText = site?.windDirections ? formatSupportedWindDirections(site.windDirections) : null;
        const metaParts = [
            site?.region,
            site?.altitude ? `${Math.round(site.altitude).toLocaleString()} ft` : null,
            windText && windText !== 'Unknown' ? `Faces ${windText}` : null,
        ].filter(Boolean);

        return (
            <div
                key={item.key}
                role="option"
                aria-selected={active}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => executeItem(item)}
                className="press w-full px-3 py-2.5 rounded-xl flex items-center justify-between gap-2.5 text-left"
                style={{
                    background: active ? 'var(--bg-elevated)' : 'transparent',
                    border: active ? '1px solid var(--border-strong)' : '1px solid transparent',
                }}
            >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div
                        className="w-8 h-8 rounded-lg shrink-0 flex items-center justify-center"
                        style={{
                            background: isFav ? 'var(--marg-soft)' : 'var(--accent-soft)',
                            color: isFav ? 'var(--marg)' : 'var(--accent)',
                        }}
                    >
                        {isFav ? <Star size={14} strokeWidth={2.2} /> : <MapPin size={14} strokeWidth={2.2} />}
                    </div>
                    <div className="min-w-0">
                        <div
                            className="text-sm font-medium truncate"
                            style={{ color: 'var(--text-primary)' }}
                        >
                            {site?.name || 'Unnamed Launch'}
                        </div>
                        {metaParts.length > 0 && (
                            <div
                                className="text-xs truncate"
                                style={{ color: 'var(--text-muted)' }}
                            >
                                {metaParts.join(' · ')}
                            </div>
                        )}
                    </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                    <button
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation();
                            goToSiteOnMap(site);
                        }}
                        title="Focus launch on live Map"
                        aria-label={`Show ${site?.name || 'launch'} on Map`}
                        className="press inline-flex items-center gap-1 font-mono-tab text-[11px] px-2 py-1 rounded-md"
                        style={{
                            background: 'var(--bg-surface)',
                            border: '1px solid var(--border-hairline)',
                            color: 'var(--text-secondary)',
                        }}
                    >
                        <Map size={11} />
                        <span>Map</span>
                    </button>
                    <span
                        className="font-mono-tab text-[11px] px-2 py-1 rounded-md"
                        style={{
                            background: active ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                            color: active ? 'var(--accent)' : 'var(--text-muted)',
                        }}
                    >
                        {active ? '↵ Cockpit' : 'Cockpit'}
                    </span>
                </div>
            </div>
        );
    };

    const modalContent = (
        <AnimatePresence>
            {isOpen && (
                <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.16 }}
                    role="dialog"
                    aria-modal="true"
                    aria-label="SkyPilot Command Palette"
                    className="fixed inset-0 z-[9999] flex items-start justify-center pt-16 sm:pt-24 px-3 sm:px-4"
                    style={{
                        background: 'rgba(2, 6, 23, 0.58)',
                        backdropFilter: 'blur(6px)',
                        WebkitBackdropFilter: 'blur(6px)',
                    }}
                    onClick={(e) => {
                        if (e.target === e.currentTarget) setOpen(false);
                    }}
                >
                    <motion.div
                        initial={{ opacity: 0, y: -12, scale: 0.97 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -8, scale: 0.98 }}
                        transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                        className="w-full max-w-lg sp-card rounded-2xl overflow-hidden"
                        style={{ boxShadow: 'var(--shadow-float)' }}
                    >
                        {/* Search Input Row */}
                        <div
                            className="px-3.5 py-3 flex items-center gap-2.5 border-b"
                            style={{ borderColor: 'var(--border-hairline)' }}
                        >
                            {loading ? (
                                <Loader2
                                    size={16}
                                    className="animate-spin shrink-0"
                                    style={{ color: 'var(--accent)' }}
                                />
                            ) : (
                                <Search
                                    size={16}
                                    className="shrink-0"
                                    style={{ color: 'var(--text-muted)' }}
                                />
                            )}
                            <input
                                ref={inputRef}
                                type="text"
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                onKeyDown={handleInputKeyDown}
                                placeholder="Jump to launch (Ed Levin, Mussel Rock...) or action..."
                                className="flex-1 bg-transparent text-sm outline-none"
                                style={{ color: 'var(--text-primary)' }}
                            />
                            <button
                                type="button"
                                onClick={() => setOpen(false)}
                                className="press font-mono-tab text-[11px] px-2 py-1 rounded-md sp-elevated"
                                style={{ color: 'var(--text-muted)' }}
                            >
                                ESC
                            </button>
                        </div>

                        {/* Results List */}
                        <div
                            role="listbox"
                            aria-label="Launches and quick actions"
                            className="p-2 max-h-[60vh] overflow-y-auto space-y-3"
                        >
                            {siteItems.length > 0 && (
                                <div className="space-y-1">
                                    <div
                                        className="px-2.5 pt-1 text-[11px] font-semibold uppercase tracking-wider"
                                        style={{ color: 'var(--text-muted)' }}
                                    >
                                        Launches
                                    </div>
                                    {siteItems.map((item) => renderSiteRow(item, false))}
                                </div>
                            )}

                            {favItems.length > 0 && (
                                <div className="space-y-1">
                                    <div
                                        className="px-2.5 pt-1 text-[11px] font-semibold uppercase tracking-wider"
                                        style={{ color: 'var(--text-muted)' }}
                                    >
                                        Saved Launches
                                    </div>
                                    {favItems.map((item) => renderSiteRow(item, true))}
                                </div>
                            )}

                            {jumpItems.length > 0 && (
                                <div className="space-y-1">
                                    <div
                                        className="px-2.5 pt-1 text-[11px] font-semibold uppercase tracking-wider"
                                        style={{ color: 'var(--text-muted)' }}
                                    >
                                        Quick Jumps
                                    </div>
                                    {jumpItems.map((item) => {
                                        const idx = getFlatIndex(item.key);
                                        const active = idx === activeIndex;
                                        const Icon = item.jump.icon;
                                        return (
                                            <button
                                                key={item.key}
                                                type="button"
                                                onMouseEnter={() => setActiveIndex(idx)}
                                                onClick={() => executeItem(item)}
                                                className="press w-full px-3 py-2 rounded-xl flex items-center justify-between gap-3 text-left"
                                                style={{
                                                    background: active ? 'var(--bg-elevated)' : 'transparent',
                                                    border: active
                                                        ? '1px solid var(--border-strong)'
                                                        : '1px solid transparent',
                                                }}
                                            >
                                                <div className="flex items-center gap-2.5 min-w-0">
                                                    <div
                                                        className="w-8 h-8 rounded-lg shrink-0 flex items-center justify-center"
                                                        style={{
                                                            background: 'var(--bg-subtle)',
                                                            color: active
                                                                ? 'var(--accent)'
                                                                : 'var(--text-secondary)',
                                                        }}
                                                    >
                                                        <Icon size={15} strokeWidth={2.1} />
                                                    </div>
                                                    <div className="min-w-0">
                                                        <div
                                                            className="text-sm font-medium truncate"
                                                            style={{ color: 'var(--text-primary)' }}
                                                        >
                                                            {item.jump.title}
                                                        </div>
                                                        <div
                                                            className="text-xs truncate"
                                                            style={{ color: 'var(--text-muted)' }}
                                                        >
                                                            {item.jump.subtitle}
                                                        </div>
                                                    </div>
                                                </div>
                                                {active && (
                                                    <CornerDownLeft
                                                        size={13}
                                                        style={{ color: 'var(--accent)' }}
                                                        className="shrink-0"
                                                    />
                                                )}
                                            </button>
                                        );
                                    })}
                                </div>
                            )}

                            {!loading && selectableItems.length === 0 && (
                                <div
                                    className="py-8 text-center text-xs"
                                    style={{ color: 'var(--text-muted)' }}
                                >
                                    No launches or actions matching &ldquo;{query}&rdquo;
                                </div>
                            )}
                        </div>

                        {/* Footer Hint Bar */}
                        <div
                            className="px-3.5 py-2 border-t flex items-center justify-between text-[11px] font-mono-tab"
                            style={{
                                borderColor: 'var(--border-hairline)',
                                background: 'var(--bg-subtle)',
                                color: 'var(--text-muted)',
                            }}
                        >
                            <span>↑↓ navigate · ↵ Cockpit · Map button for /?site=</span>
                            <span>Esc close</span>
                        </div>
                    </motion.div>
                </motion.div>
            )}
        </AnimatePresence>
    );

    if (typeof document === 'undefined') return null;
    return createPortal(modalContent, document.body);
}
