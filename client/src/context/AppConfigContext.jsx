import { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import {
    getAIProvider,
    getAIModel,
    hasActiveKey,
    isWebAIActive,
    getProviderLabel,
    getModelMeta,
} from '../utils/aiHeaders.jsx';

const AppConfigContext = createContext(null);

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
    const [profileOpen, setProfileOpen] = useState(false);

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
        };
        const handleOpenSettings = () => setSettingsOpen(true);
        const handleOpenProfile = () => setProfileOpen(true);

        window.addEventListener('ai-config-changed', syncAi);
        window.addEventListener('storage', syncStorage);
        window.addEventListener('open-settings', handleOpenSettings);
        window.addEventListener('open-pilot-profile', handleOpenProfile);

        return () => {
            window.removeEventListener('ai-config-changed', syncAi);
            window.removeEventListener('storage', syncStorage);
            window.removeEventListener('open-settings', handleOpenSettings);
            window.removeEventListener('open-pilot-profile', handleOpenProfile);
        };
    }, []);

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

    const openSettings = useCallback(() => setSettingsOpen(true), []);
    const closeSettings = useCallback(() => setSettingsOpen(false), []);
    const openProfile = useCallback(() => setProfileOpen(true), []);
    const closeProfile = useCallback(() => setProfileOpen(false), []);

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
            openSettings,
            closeSettings,
            profileOpen,
            openProfile,
            closeProfile,
        }),
        [aiState, serverFreeTier, configVersion, favorites, toggleFavorite, isFavorite, settingsOpen, openSettings, closeSettings, profileOpen, openProfile, closeProfile]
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
