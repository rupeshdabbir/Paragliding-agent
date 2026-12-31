import { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import {
    getAIProvider,
    getAIModel,
    hasActiveKey,
    isWebAIActive,
    getProviderLabel,
    getModelMeta,
} from '../utils/aiHeaders.jsx';
import { CURRENT_VERSION, hasUnseenRelease } from '../../../shared/changelog.js';
import { toast } from '../components/UpdateToast.jsx';

const LAST_SEEN_VERSION_KEY = 'skypilot_last_seen_version';
const TOUR_COMPLETED_KEY = 'skypilot_tour_completed';

const AppConfigContext = createContext(null);

function readLastSeenVersion() {
    try {
        return localStorage.getItem(LAST_SEEN_VERSION_KEY) || null;
    } catch {
        return null;
    }
}

function readAiSnapshot() {
    const provider = getAIProvider();
    const model = getAIModel(provider);
    const meta = getModelMeta(provider, model);
    return {
        provider,
        model,
        hasKey: hasActiveKey(),
        isWebAI: isWebAIActive(),
        activeEngineLabel: meta?.shortLabel || getProviderLabel(provider),
    };
}

function readFavorites() {
    try {
        const parsed = JSON.parse(localStorage.getItem('skypilot_favorites') || '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

/**
 * Single source of client-side app state (`aiConfig`, `favorites`, and global modals).
 * Centralizes `localStorage` and legacy `window` event listeners in ONE place so
 * components never drift out of sync.
 */
export function AppConfigProvider({ children }) {
    const [aiState, setAiState] = useState(readAiSnapshot);
    const [serverFreeTier, setServerFreeTier] = useState({ enabled: false, dailyLimit: 12, model: 'gemini-3.5-flash-lite' });
    const [configVersion, setConfigVersion] = useState(0);
    const [favorites, setFavorites] = useState(readFavorites);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [settingsIntent, setSettingsIntent] = useState(null);
    const [profileOpen, setProfileOpen] = useState(false);
    const [lastSeenVersion, setLastSeenVersion] = useState(readLastSeenVersion);
    const [whatsNewOpen, setWhatsNewOpen] = useState(false);
    const [tourOpen, setTourOpen] = useState(false);
    const [aiUpsellOpen, setAiUpsellOpen] = useState(false);
    const [aiUpsellContext, setAiUpsellContext] = useState(null);

    useEffect(() => {
        try {
            localStorage.setItem('skypilot_favorites', JSON.stringify(favorites));
        } catch {
            // Ignore storage quota errors
        }
    }, [favorites]);

    useEffect(() => {
        // Discover once on startup if server-sponsored Free Tier (Plan B) is enabled
        const controller = new AbortController();
        fetch('/api/health', { signal: controller.signal })
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
                if (controller.signal.aborted || !data) return;
                if (data.freeTierEnabled) {
                    setServerFreeTier({
                        enabled: true,
                        dailyLimit: data.freeTierDailyLimit || 12,
                        model: data.freeTierModel || 'gemini-3.5-flash-lite',
                    });
                }
            })
            .catch(() => { /* ignore */ });
        return () => controller.abort();
    }, []);

    const markChangelogSeen = useCallback(() => {
        toast.dismiss('skypilot-whats-new-toast');
        try {
            localStorage.setItem(LAST_SEEN_VERSION_KEY, CURRENT_VERSION);
        } catch {
            // Ignore storage errors
        }
        setLastSeenVersion(CURRENT_VERSION);
    }, []);

    const openWhatsNew = useCallback(() => {
        toast.dismiss('skypilot-whats-new-toast');
        markChangelogSeen();
        setWhatsNewOpen(true);
    }, [markChangelogSeen]);

    const closeWhatsNew = useCallback(() => setWhatsNewOpen(false), []);

    const startTour = useCallback(() => {
        toast.dismiss('skypilot-whats-new-toast');
        setWhatsNewOpen(false);
        setSettingsOpen(false);
        setProfileOpen(false);
        setTourOpen(true);
    }, []);

    const closeTour = useCallback(() => {
        try {
            localStorage.setItem(TOUR_COMPLETED_KEY, 'true');
            localStorage.setItem('skypilot_disclaimer_accepted', 'true');
        } catch {
            // Ignore storage errors
        }
        markChangelogSeen();
        setTourOpen(false);
    }, [markChangelogSeen]);

    const openAiUpsell = useCallback((context = {}) => {
        setAiUpsellContext(context || {});
        setAiUpsellOpen(true);
    }, []);

    const closeAiUpsell = useCallback(() => {
        setAiUpsellOpen(false);
        setAiUpsellContext(null);
    }, []);

    const openSettings = useCallback((options = null) => {
        const isValidIntent = Boolean(
            options
            && typeof options === 'object'
            && !('nativeEvent' in options)
            && !('preventDefault' in options)
        );
        setSettingsIntent(isValidIntent ? options : null);
        setSettingsOpen(true);
    }, []);

    const closeSettings = useCallback(() => {
        setSettingsOpen(false);
        setSettingsIntent(null);
    }, []);

    useEffect(() => {
        const syncAi = () => {
            setAiState(readAiSnapshot());
            setConfigVersion((v) => v + 1);
        };
        const syncStorage = (e) => {
            syncAi();
            if (!e?.key || e.key === 'skypilot_favorites') {
                setFavorites(readFavorites());
            }
            if (!e?.key || e.key === LAST_SEEN_VERSION_KEY) {
                setLastSeenVersion(readLastSeenVersion());
            }
        };
        const handleOpenSettings = (e) => openSettings(e?.detail || null);
        const handleOpenProfile = () => setProfileOpen(true);
        const handleOpenWhatsNew = () => openWhatsNew();
        const handleStartTour = () => startTour();
        const handleOpenAiUpsell = (e) => openAiUpsell(e?.detail || {});

        window.addEventListener('ai-config-changed', syncAi);
        window.addEventListener('storage', syncStorage);
        window.addEventListener('open-settings', handleOpenSettings);
        window.addEventListener('open-pilot-profile', handleOpenProfile);
        window.addEventListener('open-whats-new', handleOpenWhatsNew);
        window.addEventListener('start-cockpit-tour', handleStartTour);
        window.addEventListener('open-ai-upsell', handleOpenAiUpsell);

        return () => {
            window.removeEventListener('ai-config-changed', syncAi);
            window.removeEventListener('storage', syncStorage);
            window.removeEventListener('open-settings', handleOpenSettings);
            window.removeEventListener('open-pilot-profile', handleOpenProfile);
            window.removeEventListener('open-whats-new', handleOpenWhatsNew);
            window.removeEventListener('start-cockpit-tour', handleStartTour);
            window.removeEventListener('open-ai-upsell', handleOpenAiUpsell);
        };
    }, [openSettings, openWhatsNew, startTour, openAiUpsell]);

    const toggleFavorite = useCallback((site) => {
        if (!site) return;
        setFavorites((prev) => {
            const exists = prev.some((f) => (f.id && site.id && f.id === site.id) || (f.lat === site.lat && f.lng === site.lng));
            if (exists) {
                return prev.filter((f) => !((f.id && site.id && f.id === site.id) || (f.lat === site.lat && f.lng === site.lng)));
            }
            return [...prev, site];
        });
    }, []);

    const isFavorite = useCallback(
        (site) => Boolean(site && favorites.some((f) => (f.id && site.id && f.id === site.id) || (f.lat === site.lat && f.lng === site.lng))),
        [favorites]
    );

    const openProfile = useCallback(() => setProfileOpen(true), []);
    const closeProfile = useCallback(() => setProfileOpen(false), []);

    const hasUnseenChangelog = hasUnseenRelease(lastSeenVersion);

    const value = useMemo(
        () => ({
            ...aiState,
            serverFreeTier,
            hasServerOrUserAi: aiState.hasKey || serverFreeTier.enabled,
            configVersion,
            favorites,
            toggleFavorite,
            isFavorite,
            settingsOpen,
            settingsIntent,
            openSettings,
            closeSettings,
            profileOpen,
            openProfile,
            closeProfile,
            lastSeenVersion,
            hasUnseenChangelog,
            whatsNewOpen,
            openWhatsNew,
            closeWhatsNew,
            markChangelogSeen,
            tourOpen,
            startTour,
            closeTour,
            aiUpsellOpen,
            aiUpsellContext,
            openAiUpsell,
            closeAiUpsell,
        }),
        [
            aiState,
            serverFreeTier,
            configVersion,
            favorites,
            toggleFavorite,
            isFavorite,
            settingsOpen,
            settingsIntent,
            openSettings,
            closeSettings,
            profileOpen,
            openProfile,
            closeProfile,
            lastSeenVersion,
            hasUnseenChangelog,
            whatsNewOpen,
            openWhatsNew,
            closeWhatsNew,
            markChangelogSeen,
            tourOpen,
            startTour,
            closeTour,
            aiUpsellOpen,
            aiUpsellContext,
            openAiUpsell,
            closeAiUpsell,
        ]
    );

    return (
        <AppConfigContext.Provider value={value}>
            {children}
        </AppConfigContext.Provider>
    );
}

export function useAppConfig() {
    const ctx = useContext(AppConfigContext);
    if (!ctx) {
        throw new Error('useAppConfig must be used inside <AppConfigProvider>');
    }
    return ctx;
}
