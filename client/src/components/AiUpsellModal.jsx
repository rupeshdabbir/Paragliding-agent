import { useEffect, useRef, useState } from 'react';
import { X, Cpu, ArrowRight, Lock, Sparkles } from 'lucide-react';
import SkyPilotLogo from './SkyPilotLogo.jsx';
import AIModelStudio from './AIModelStudio.jsx';
import { setAIProviderAndModel } from '../utils/aiHeaders.jsx';
import { detectWebAiCapabilities } from '../services/webAiCapabilities.js';
import { ensureModelLoaded } from '../services/webAiEngine.js';
import { toast } from './UpdateToast.jsx';

function resolveUpsellTitle(context) {
    const feature = context?.feature;
    const siteName = context?.siteName;
    if (feature === 'spot-brief') {
        return `Unlock AI Verdicts${siteName ? ` for ${siteName}` : ''}`;
    }
    if (feature === 'ask-ai') {
        return 'Unlock Ask SkyPilot Co-Pilot';
    }
    if (feature === 'live-voice') {
        return 'Unlock 60 FPS Live Voice Briefings';
    }
    if (feature === 'dashboard') {
        return 'Unlock Daily AI Flight Desk Briefs';
    }
    return 'Connect Your AI Engine';
}

/**
 * SkyPilot v12 Smart Contextual AI Upsell Modal.
 * - Mounted ONLY when `open` (native `<dialog>` with `closedby="any"` + Safari click-outside fallback)
 * - Adapts headline to the exact feature the pilot clicked (`spot-brief`, `ask-ai`, `live-voice`, `dashboard`)
 * - Auto-detects Chrome Built-in Gemini Nano for 1-click zero-key activation on supported browsers
 * - Fires `context.onConnected?.()` immediately after connecting so the pilot's original action completes seamlessly
 */
export default function AiUpsellModal({ open, context = null, onClose }) {
    const dialogRef = useRef(null);
    const [capabilities, setCapabilities] = useState(null);
    const [activatingChromeAi, setActivatingChromeAi] = useState(false);

    useEffect(() => {
        if (!open) return undefined;
        let cancelled = false;
        detectWebAiCapabilities().then((caps) => {
            if (!cancelled) setCapabilities(caps);
        });
        return () => {
            cancelled = true;
        };
    }, [open]);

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

    if (!open) return null;

    const isLiveVoiceUpsell = context?.feature === 'live-voice';
    const title = resolveUpsellTitle(context);

    const handleConnected = () => {
        const callback = context?.onConnected;
        onClose?.();
        if (typeof callback === 'function') {
            window.setTimeout(() => callback(), 60);
        }
    };

    const handleQuickEnableChromeAi = () => {
        setActivatingChromeAi(true);
        setAIProviderAndModel('webai', 'gemini-nano');
        ensureModelLoaded('gemini-nano').catch(() => {
            // Non-blocking warm-up; status surfaced if needed
        });
        toast.success('Chrome Gemini Nano activated — free on-device AI ready');
        setActivatingChromeAi(false);
        handleConnected();
    };

    return (
        <dialog
            ref={dialogRef}
            className="skypilot-dialog skypilot-dialog--upsell"
            aria-labelledby="skypilot-ai-upsell-title"
            {...({ closedby: 'any' })}
        >
            <div
                className="relative flex flex-col max-h-[min(90dvh,740px)] overflow-hidden"
                style={{
                    background: 'var(--bg-surface)',
                    color: 'var(--text-primary)',
                }}
            >
                {/* Stratosphere Aurora 2.5px Hairline Top Bar */}
                <div
                    className="h-[2.5px] w-full shrink-0"
                    style={{
                        background: 'linear-gradient(90deg, var(--accent), #818cf8, var(--go))',
                    }}
                    aria-hidden="true"
                />

                {/* Pinned Context-Aware Header */}
                <div
                    className="relative shrink-0 px-5 sm:px-6 pt-4 sm:pt-5 pb-3.5 border-b flex items-start justify-between gap-3"
                    style={{ borderColor: 'var(--border-hairline)' }}
                >
                    <div className="flex items-start gap-3 min-w-0">
                        <SkyPilotLogo size={38} animated className="shrink-0 mt-0.5" />
                        <div className="min-w-0 space-y-1">
                            <h1
                                id="skypilot-ai-upsell-title"
                                className="font-display text-base sm:text-lg font-semibold leading-snug tracking-tight"
                                style={{ color: 'var(--text-primary)' }}
                            >
                                {title}
                            </h1>
                            <p
                                className="text-xs leading-relaxed"
                                style={{ color: 'var(--text-secondary)' }}
                            >
                                {isLiveVoiceUpsell
                                    ? 'Gemini Live Voice requires a free Google AI Studio API key (20 free sessions/day) — works on mobile, tablet & desktop.'
                                    : 'Maps, 5 weather models, Windgrams & METAR are free forever. Connect a key in 15s or use Free Chrome AI.'}
                            </p>
                        </div>
                    </div>

                    <button
                        type="button"
                        className="skypilot-dialog-close press shrink-0"
                        onClick={onClose}
                        aria-label="Close AI Unlock"
                    >
                        <X size={16} />
                    </button>
                </div>

                {/* Scrollable Body */}
                <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-6 py-4 space-y-3.5">
                    {/* Smart Browser Capability Banner: 1-Click Free Chrome Gemini Nano if supported (omitted for Live Voice since Gemini Nano cannot power WebRTC voice) */}
                    {!isLiveVoiceUpsell && capabilities?.supported && (
                        <div
                            className="rounded-xl px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                            style={{
                                background: 'var(--go-soft)',
                                border: '1px solid var(--go-border)',
                            }}
                        >
                            <div className="flex items-start sm:items-center gap-2.5 min-w-0">
                                <div
                                    className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                                    style={{
                                        background: 'var(--bg-surface)',
                                        border: '1px solid var(--go-border)',
                                        color: 'var(--go)',
                                    }}
                                >
                                    <Cpu size={14} />
                                </div>
                                <p className="text-xs leading-snug" style={{ color: 'var(--text-primary)' }}>
                                    <span className="font-semibold">✨ Free Chrome Gemini Nano available</span> on this browser — zero API key required.
                                </p>
                            </div>
                            <button
                                type="button"
                                disabled={activatingChromeAi}
                                onClick={handleQuickEnableChromeAi}
                                className="press self-start sm:self-center inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold shrink-0"
                                style={{
                                    background: 'var(--go)',
                                    color: '#ffffff',
                                }}
                            >
                                <span>Use Free Chrome AI</span>
                                <ArrowRight size={12} />
                            </button>
                        </div>
                    )}

                    {/* Helpful Tip on Mobile / Safari / Firefox */}
                    {!isLiveVoiceUpsell && capabilities && !capabilities.supported && (
                        <div
                            className="rounded-xl px-3.5 py-2.5 flex items-start gap-2 text-xs leading-snug"
                            style={{
                                background: 'var(--bg-subtle)',
                                border: '1px solid var(--border-hairline)',
                                color: 'var(--text-secondary)',
                            }}
                        >
                            <Sparkles size={13} className="shrink-0 mt-0.5" style={{ color: 'var(--accent)' }} />
                            <span>
                                Tip: Gemini offers a free API key in 30s — works on mobile, Safari &amp; desktop (Chrome Built-in AI requires Chrome Desktop).
                            </span>
                        </div>
                    )}

                    {/* Unified Key-Only Cloud BYOK + Chrome AI Studio */}
                    <AIModelStudio
                        variant="onboarding"
                        initialTab={isLiveVoiceUpsell ? 'cloud' : null}
                        initialProvider={isLiveVoiceUpsell ? 'gemini' : null}
                        contextHint={null}
                        onSuccess={handleConnected}
                    />
                </div>

                {/* Pinned Quiet Footer */}
                <div
                    className="shrink-0 px-5 sm:px-6 py-3 border-t flex flex-wrap items-center justify-between gap-2"
                    style={{
                        borderColor: 'var(--border-hairline)',
                        background: 'var(--bg-subtle)',
                    }}
                >
                    <div
                        className="inline-flex items-center gap-1.5 text-[11px]"
                        style={{ color: 'var(--text-muted)' }}
                    >
                        <Lock size={11} style={{ color: 'var(--go)' }} aria-hidden="true" />
                        <span>Keys stay strictly in your browser</span>
                    </div>

                    <button
                        type="button"
                        onClick={onClose}
                        className="press text-xs font-medium px-2.5 py-1 rounded-lg ml-auto"
                        style={{ color: 'var(--text-secondary)' }}
                    >
                        Continue without AI
                    </button>
                </div>
            </div>
        </dialog>
    );
}
