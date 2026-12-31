import { useEffect, useRef, lazy, Suspense } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import TopCommandDock from './components/TopCommandDock.jsx';
import CommandPalette from './components/CommandPalette.jsx';
import SettingsModal from './components/SettingsModal.jsx';
import PilotProfileModal from './components/PilotProfileModal.jsx';
import WhatsNewModal from './components/WhatsNewModal.jsx';
import CockpitTour from './components/CockpitTour.jsx';
import AiUpsellModal from './components/AiUpsellModal.jsx';
import SkyPilotLoader from './components/SkyPilotLoader.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import { toast } from './components/UpdateToast.jsx';
import { Sparkles, ArrowRight, X } from 'lucide-react';
import { CURRENT_VERSION, formatShortVersion, getLatestPublicRelease } from '../../shared/changelog.js';
import { ThemeProvider } from './context/ThemeContext.jsx';
import { AppConfigProvider, useAppConfig } from './context/AppConfigContext.jsx';
import {
    loadMapView,
    loadDashboardPage,
    loadBriefPage,
    loadSpotPage,
    loadChatPage,
    loadWelcomePage,
} from './utils/routePrefetch.js';

const MapView = lazy(loadMapView);
const DashboardPage = lazy(loadDashboardPage);
const BriefPage = lazy(loadBriefPage);
const SpotPage = lazy(loadSpotPage);
const ChatPage = lazy(loadChatPage);
const WelcomePage = lazy(loadWelcomePage);

function RouteFallback() {
    return (
        <div
            className="min-h-screen w-full flex items-center justify-center pt-20 px-4"
            style={{ background: 'var(--bg-canvas)', color: 'var(--text-secondary)' }}
        >
            <SkyPilotLoader size="md" label="Preparing your flight cockpit…" />
        </div>
    );
}

function HomeRoute() {
    const location = useLocation();
    let preferDashboard = false;
    try {
        preferDashboard =
            !location.search &&
            localStorage.getItem('skypilot_home_view') === 'dashboard';
    } catch {
        preferDashboard = false;
    }

    if (preferDashboard) {
        return <Navigate to="/dashboard" replace />;
    }

    return <MapView hideCommandDock />;
}

function AppShell() {
    const location = useLocation();
    const {
        settingsOpen,
        settingsIntent,
        closeSettings,
        profileOpen,
        closeProfile,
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
        closeAiUpsell,
    } = useAppConfig();

    const didAutoTourRef = useRef(false);

    // Zero-Friction First-Time Visitor Flow: land straight on live Map, then gently open the dismissible Welcome Tour
    useEffect(() => {
        if (didAutoTourRef.current || location.pathname !== '/') return undefined;
        try {
            const tourDone = localStorage.getItem('skypilot_tour_completed') === 'true';
            const returningUser = localStorage.getItem('skypilot_disclaimer_accepted') === 'true';
            if (tourDone || returningUser) return undefined;
        } catch {
            return undefined;
        }

        const timer = window.setTimeout(() => {
            if (didAutoTourRef.current) return;
            didAutoTourRef.current = true;
            startTour();
        }, 650);
        return () => window.clearTimeout(timer);
    }, [location.pathname, startTour]);

    // Returning users with an unseen PUBLIC release get ONE crisp non-blocking Sonner toast per session
    useEffect(() => {
        if (!hasUnseenChangelog || location.pathname === '/welcome') return;
        const latestPublic = getLatestPublicRelease();
        if (!latestPublic) return;
        try {
            if (localStorage.getItem('skypilot_disclaimer_accepted') !== 'true') return;
            if (sessionStorage.getItem('skypilot_whats_new_toasted') === latestPublic.version) return;
            sessionStorage.setItem('skypilot_whats_new_toasted', latestPublic.version);
        } catch {
            return;
        }

        const shortVerLabel = formatShortVersion(latestPublic.version || CURRENT_VERSION);
        const codename = latestPublic.codename || 'Stratosphere Cockpit';

        toast.custom(
            (t) => (
                <div
                    className="sp-glass rounded-2xl p-3.5 flex items-center gap-3 max-w-sm"
                    style={{
                        border: '1px solid var(--accent-border)',
                        boxShadow: 'var(--shadow-float)',
                        color: 'var(--text-primary)',
                    }}
                >
                    <div
                        className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
                        style={{
                            background: 'var(--accent-soft)',
                            border: '1px solid var(--accent-border)',
                            color: 'var(--accent)',
                        }}
                    >
                        <Sparkles size={15} />
                    </div>
                    <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold font-display truncate">
                            Updated to SkyPilot {shortVerLabel}
                        </div>
                        <div className="text-[11px] truncate" style={{ color: 'var(--text-secondary)' }}>
                            {codename}
                        </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                        <button
                            type="button"
                            onClick={() => {
                                toast.dismiss(t);
                                openWhatsNew();
                            }}
                            className="press inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold"
                            style={{
                                background: 'var(--accent-solid)',
                                color: '#ffffff',
                            }}
                        >
                            <span>What&apos;s New</span>
                            <ArrowRight size={11} />
                        </button>
                        <button
                            type="button"
                            onClick={() => {
                                toast.dismiss(t);
                                markChangelogSeen();
                            }}
                            aria-label="Dismiss release notice"
                            className="press w-6 h-6 rounded-lg flex items-center justify-center"
                            style={{ color: 'var(--text-muted)' }}
                        >
                            <X size={13} />
                        </button>
                    </div>
                </div>
            ),
            { id: 'skypilot-whats-new-toast', duration: 9000 }
        );
    }, [hasUnseenChangelog, location.pathname, openWhatsNew, markChangelogSeen]);

    return (
        <>
            <TopCommandDock />
            <Suspense fallback={<RouteFallback />}>
                <Routes>
                    <Route path="/" element={<HomeRoute />} />
                    <Route path="/dashboard" element={<DashboardPage hideCommandDock />} />
                    <Route path="/brief" element={<BriefPage hideCommandDock />} />
                    <Route path="/spot/:id" element={<SpotPage hideDock />} />
                    <Route path="/chat" element={<ChatPage />} />
                    <Route path="/welcome" element={<WelcomePage />} />
                    <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
            </Suspense>

            {/* Global Command Palette & Modals (UpdateToast + Sonner Toaster mounted once at root in main.jsx) */}
            <CommandPalette />
            <SettingsModal open={settingsOpen} onClose={closeSettings} settingsIntent={settingsIntent} />
            <PilotProfileModal open={profileOpen} onClose={closeProfile} />
            <WhatsNewModal open={whatsNewOpen} onClose={closeWhatsNew} />
            <AiUpsellModal open={aiUpsellOpen} context={aiUpsellContext} onClose={closeAiUpsell} />
            <CockpitTour open={tourOpen} onClose={closeTour} />
        </>
    );
}

export default function App() {
    return (
        <ThemeProvider>
            <AppConfigProvider>
                <ErrorBoundary>
                    <AppShell />
                </ErrorBoundary>
            </AppConfigProvider>
        </ThemeProvider>
    );
}
