import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useSearchParams, useLocation, useNavigate } from 'react-router-dom';
import ChatPanel from '../components/ChatPanel.jsx';
import LiveVoiceStage from '../components/live/LiveVoiceStage.jsx';
import { useChat } from '../hooks/useChat.js';
import { useGeminiLive } from '../hooks/useGeminiLive.js';
import {
    useGeolocation,
    readCachedLastLocation,
    fetchEdgeLocation,
} from '../hooks/useGeolocation.js';
import { usePilotProfile } from '../hooks/usePilotProfile.js';
import { useAppConfig } from '../context/AppConfigContext.jsx';
import {
    getStoredLiveEngine,
    engineToGeminiModel,
    markVoiceConfigured,
    stopVoicePreview,
} from '../utils/voicePreview.js';

/**
 * SkyPilot v12 Full-Page AI Co-Pilot Cockpit (`/chat`)
 * Supports query params & Spot Cockpit handoff state:
 *  - `?mode=voice` -> opens directly in Live Voice mode
 *  - `?q=<question>` -> pre-fills and auto-sends once on mount (skipped if already seeded)
 *  - `?site=<siteId>` (or router `state.site`) -> hydrates launch context via `GET /api/sites/:id`
 *  - `location.state.seedMessages` -> pre-populates conversation from Spot Cockpit's inline AI Q&A
 *  - `location.state.returnTo` / `returnLabel` -> 1-click `← Back to <Site>` return pill
 */
export default function ChatPage() {
    const [searchParams, setSearchParams] = useSearchParams();
    const routerLocation = useLocation();
    const navigate = useNavigate();

    const modeParam = searchParams.get('mode');
    const autostartParam = searchParams.get('autostart') === '1';
    const qParam = searchParams.get('q');
    const siteParam = searchParams.get('site');

    const incomingSeedMessages = useMemo(
        () => (Array.isArray(routerLocation.state?.seedMessages) ? routerLocation.state.seedMessages : []),
        [routerLocation.state?.seedMessages]
    );
    const returnToState = routerLocation.state?.returnTo || null;
    const returnLabelState = routerLocation.state?.returnLabel || null;
    const briefContextState = routerLocation.state?.briefContext || null;
    const autoStartVoice = Boolean(autostartParam || routerLocation.state?.autoStart);

    const {
        messages,
        loading,
        thinkingStep,
        sendMessage,
        retryMessage,
        seedMessages,
        stopStreaming,
        clearMessages,
        appendLiveTranscripts,
    } = useChat({ initialMessages: incomingSeedMessages });

    const [input, setInput] = useState('');
    const [shareLocation, setShareLocation] = useState(true);
    const [liveMode, setLiveMode] = useState(modeParam === 'voice');
    const [contextSite, setContextSite] = useState(routerLocation.state?.site || null);
    const [edgeLocation, setEdgeLocation] = useState(null);
    const [cachedLastLocation] = useState(readCachedLastLocation);
    const [viewportBox, setViewportBox] = useState(null);

    const { location, loading: locLoading, requestLocation } = useGeolocation();
    const { hasProfile, summary: profileSummary } = usePilotProfile();
    const { hasServerOrUserAi, activeEngineLabel, openSettings, openProfile, openAiUpsell } = useAppConfig();

    const autoSentQueryRef = useRef(false);

    const dismissMobileKeyboard = useCallback(() => {
        if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
        }
        if (typeof window !== 'undefined') {
            window.scrollTo(0, 0);
        }
    }, []);

    // Sync fixed full-viewport shell to visualViewport (handles iOS Safari & Android Chrome virtual keyboards cleanly)
    useEffect(() => {
        if (typeof window === 'undefined') return undefined;
        const vv = window.visualViewport;
        if (!vv) return undefined;

        const syncViewport = () => {
            const height = Math.round(vv.height);
            const offsetTop = Math.max(0, Math.round(vv.offsetTop));
            setViewportBox((prev) =>
                prev && prev.height === height && prev.offsetTop === offsetTop
                    ? prev
                    : { height, offsetTop }
            );
        };

        syncViewport();
        vv.addEventListener('resize', syncViewport);
        vv.addEventListener('scroll', syncViewport);
        window.addEventListener('resize', syncViewport);
        return () => {
            vv.removeEventListener('resize', syncViewport);
            vv.removeEventListener('scroll', syncViewport);
            window.removeEventListener('resize', syncViewport);
        };
    }, []);

    // Ensure keyboard never stays stuck open when entering or mounting Live Voice mode
    useEffect(() => {
        if (liveMode) {
            dismissMobileKeyboard();
        }
    }, [liveMode, dismissMobileKeyboard]);

    // Seed messages if navigated into an already-mounted ChatPage with handoff turns
    useEffect(() => {
        if (incomingSeedMessages.length > 0) {
            seedMessages(incomingSeedMessages);
        }
    }, [incomingSeedMessages, seedMessages]);

    // Sync router state site if updated
    useEffect(() => {
        if (routerLocation.state?.site) {
            setContextSite(routerLocation.state.site);
            setShareLocation(true);
        }
    }, [routerLocation.state?.site]);

    // Sync `?mode=voice` param changes cleanly
    useEffect(() => {
        if (modeParam === 'voice') setLiveMode(true);
    }, [modeParam]);

    // Hydrate `?site=<id>` if navigated via URL query without router state
    useEffect(() => {
        if (!siteParam) return undefined;
        if (contextSite && (contextSite.id === siteParam || contextSite.name === siteParam)) {
            return undefined;
        }
        const controller = new AbortController();
        fetch(`/api/sites/${encodeURIComponent(siteParam)}`, { signal: controller.signal })
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
                if (!controller.signal.aborted && data?.site) {
                    setContextSite(data.site);
                    setShareLocation(true);
                }
            })
            .catch(() => { /* non-fatal */ });
        return () => controller.abort();
    }, [siteParam, contextSite]);

    // Hydrate zero-permission location on mount: passive GPS (if already granted) + Vercel Edge Geo fallback
    useEffect(() => {
        if (contextSite || location) return undefined;
        requestLocation({ passive: true });
        const controller = new AbortController();
        fetchEdgeLocation({ timeoutMs: 2500, signal: controller.signal }).then((loc) => {
            if (!controller.signal.aborted && loc) {
                setEdgeLocation(loc);
            }
        });
        return () => controller.abort();
    }, [contextSite, location, requestLocation]);

    const effectiveLocation = contextSite || location || edgeLocation || cachedLastLocation || null;

    const live = useGeminiLive({
        location: shareLocation && effectiveLocation ? effectiveLocation : null,
        history: messages,
        onTranscriptCommit: appendLiveTranscripts,
    });

    // Auto-send `?q=...` prompt once when entering from another screen (skip if seeded Q&A already populated)
    useEffect(() => {
        const trimmed = String(qParam || '').trim();
        if (!trimmed || autoSentQueryRef.current || !hasServerOrUserAi || liveMode || incomingSeedMessages.length > 0) return;
        // Wait briefly if site hydration is still in flight
        if (siteParam && !contextSite) return;

        autoSentQueryRef.current = true;
        sendMessage(trimmed, effectiveLocation);
    }, [qParam, hasServerOrUserAi, liveMode, siteParam, contextSite, effectiveLocation, sendMessage, incomingSeedMessages.length]);

    const backTarget = returnToState
        || (contextSite?.id ? `/spot/${encodeURIComponent(contextSite.id)}` : siteParam ? `/spot/${encodeURIComponent(siteParam)}` : null);
    const backLabel = returnLabelState || contextSite?.name || (siteParam ? 'Spot Cockpit' : null);

    const handleBackToSpot = () => {
        if (!backTarget) return;
        navigate(backTarget, { state: contextSite ? { site: contextSite } : undefined });
    };

    const handleSendPrompt = async (promptText) => {
        const text = String(promptText || '').trim();
        if (!text || loading) return;
        await sendMessage(text, shareLocation && effectiveLocation ? effectiveLocation : null);
    };

    const handleSend = async () => {
        if (!input.trim() || loading) return;
        const text = input.trim();
        setInput('');
        await handleSendPrompt(text);
    };

    const handleLocationToggle = () => {
        if (!shareLocation && !location && !contextSite) requestLocation();
        setShareLocation((v) => !v);
    };

    const startDirectLiveCall = useCallback(() => {
        stopVoicePreview();
        markVoiceConfigured();
        if (!live.isActive && live.status !== 'connecting') {
            live.startSession({
                overrideVoice: live.voice,
                overrideModel: engineToGeminiModel(getStoredLiveEngine()),
            });
        }
    }, [live]);

    const handleEnterLive = (options = {}) => {
        const { autoStart = false } = options && typeof options === 'object' ? options : {};
        dismissMobileKeyboard();
        if (autoStart && !hasServerOrUserAi) {
            openAiUpsell({
                feature: 'live-voice',
                siteName: contextSite?.name || briefContextState?.topPickName || undefined,
                onConnected: () => {
                    setLiveMode(true);
                    const next = new URLSearchParams(searchParams);
                    next.set('mode', 'voice');
                    setSearchParams(next, { replace: true });
                    startDirectLiveCall();
                },
            });
            return;
        }
        setLiveMode(true);
        const next = new URLSearchParams(searchParams);
        next.set('mode', 'voice');
        setSearchParams(next, { replace: true });
        if (autoStart) {
            startDirectLiveCall();
        }
    };

    const handleExitLive = async () => {
        dismissMobileKeyboard();
        if (live.isActive) await live.stopSession('switch_to_text');
        setLiveMode(false);
        const next = new URLSearchParams(searchParams);
        next.delete('mode');
        next.delete('autostart');
        setSearchParams(next, { replace: true });
    };

    const isDesktopFinePointer =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(pointer: fine)')?.matches &&
        window.innerWidth >= 768;

    return (
        <div
            className="fixed left-0 right-0 flex flex-col w-full pt-[60px] sm:pt-[78px] overflow-hidden"
            style={{
                top: viewportBox ? `${viewportBox.offsetTop}px` : 0,
                height: viewportBox ? `${viewportBox.height}px` : '100dvh',
                background: 'var(--bg-canvas)',
                color: 'var(--text-primary)',
            }}
        >
            <ChatPanel
                variant="page"
                messages={messages}
                loading={loading}
                thinkingStep={thinkingStep}
                input={input}
                setInput={setInput}
                onSend={handleSend}
                onSendPrompt={handleSendPrompt}
                onRetry={retryMessage}
                onStop={stopStreaming}
                onClear={clearMessages}
                hasKey={hasServerOrUserAi}
                onOpenSettings={openSettings}
                onOpenUpsell={openAiUpsell}
                shareLocation={shareLocation}
                onToggleLocation={handleLocationToggle}
                locationLoading={locLoading}
                effectiveLocation={effectiveLocation}
                contextSite={contextSite}
                backLabel={backLabel}
                onBack={backTarget ? handleBackToSpot : null}
                hasProfile={hasProfile}
                profileSummary={profileSummary}
                onOpenProfile={openProfile}
                activeEngineLabel={activeEngineLabel}
                autoFocus={!liveMode && isDesktopFinePointer}
                liveMode={liveMode}
                liveActive={live.isActive}
                onEnterLive={handleEnterLive}
                onExitLive={handleExitLive}
                liveStageNode={
                    <LiveVoiceStage
                        live={live}
                        contextSite={contextSite}
                        userLocation={shareLocation ? effectiveLocation : null}
                        variant="page"
                        hideTextToggle
                        autoStart={autoStartVoice}
                        briefContext={briefContextState}
                        onExitToText={handleExitLive}
                        onOpenSettings={openSettings}
                    />
                }
            />
        </div>
    );
}
