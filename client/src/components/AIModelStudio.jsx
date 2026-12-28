import { useState, useEffect } from 'react';
import {
    Cloud, Cpu, Key, ExternalLink, Check,
    Loader2, AlertTriangle, Trash2, Eye, EyeOff, Sparkles, ShieldCheck
} from 'lucide-react';
import {
    CLOUD_PROVIDERS,
    PROVIDER_MODELS,
    getAIProvider,
    setAIProviderAndModel,
    saveLiveModels,
    clearLiveModelsCache,
} from '../utils/aiHeaders.jsx';
import { detectWebAiCapabilities } from '../services/webAiCapabilities.js';
import { subscribeWebAiState, ensureModelLoaded } from '../services/webAiEngine.js';

const WEBAI_MODELS = PROVIDER_MODELS.webai || [];

/**
 * Streamlined AI Setup component used by both `SettingsModal` and `OnboardingStepper`.
 *
 * Users simply pick a provider and paste their API key — SkyPilot automatically
 * selects the fastest, most reliable model for that key (with smart fallback)
 * instead of exposing confusing model ID lists.
 */
export default function AIModelStudio({
    variant = 'settings', // 'settings' | 'onboarding'
    initialTab = null,    // null -> auto ('cloud' default, or 'local' if user already chose webai in settings)
    onSuccess,
}) {
    const isOnboarding = variant === 'onboarding';

    // Default to Cloud AI; only open on Chrome AI in Settings if user's active engine is already webai
    const [activeTab, setActiveTab] = useState(() => {
        if (initialTab) return initialTab;
        if (!isOnboarding && getAIProvider() === 'webai') return 'local';
        return 'cloud';
    });

    const [selectedProviderId, setSelectedProviderId] = useState(() => {
        const current = getAIProvider();
        return CLOUD_PROVIDERS.some((p) => p.id === current) ? current : 'gemini';
    });

    const [keyValues, setKeyValues] = useState(() => {
        const map = {};
        CLOUD_PROVIDERS.forEach((p) => {
            map[p.id] = localStorage.getItem(p.storageKey) || '';
        });
        return map;
    });

    const [savedKeys, setSavedKeys] = useState(() => {
        const map = {};
        CLOUD_PROVIDERS.forEach((p) => {
            map[p.id] = (localStorage.getItem(p.storageKey) || '').trim();
        });
        return map;
    });

    const [showKey, setShowKey] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [errorMsg, setErrorMsg] = useState('');
    const [savedFeedback, setSavedFeedback] = useState(false);

    // Chrome Built-in AI (Gemini Nano) capabilities & state
    const [capabilities, setCapabilities] = useState(null);
    const [webAiState, setWebAiState] = useState({ status: 'idle', progress: 0, progressText: '', error: null });

    useEffect(() => {
        const unsub = subscribeWebAiState(setWebAiState);
        return unsub;
    }, []);

    useEffect(() => {
        detectWebAiCapabilities({ forceRefresh: !isOnboarding }).then((caps) => {
            setCapabilities(caps);
        });
    }, [isOnboarding]);

    const selectedProvider = CLOUD_PROVIDERS.find((p) => p.id === selectedProviderId) || CLOUD_PROVIDERS[0];
    const currentKeyInput = keyValues[selectedProviderId] || '';
    const trimmedKeyInput = currentKeyInput.trim();
    const hasSavedKeyForProvider = Boolean(savedKeys[selectedProviderId]);
    const keyIsUnchangedAndSaved = hasSavedKeyForProvider && trimmedKeyInput === savedKeys[selectedProviderId];
    const localModel = WEBAI_MODELS[0] || { id: 'gemini-nano', name: 'Chrome Gemini Nano', downloadSizeLabel: 'Built-in (0 MB app)' };

    const handleRemoveKey = () => {
        localStorage.removeItem(selectedProvider.storageKey);
        localStorage.removeItem(selectedProvider.modelStorageKey);
        clearLiveModelsCache(selectedProviderId);
        setKeyValues((prev) => ({ ...prev, [selectedProviderId]: '' }));
        setSavedKeys((prev) => ({ ...prev, [selectedProviderId]: '' }));
        if (getAIProvider() === selectedProviderId) {
            setAIProviderAndModel('gemini', CLOUD_PROVIDERS[0].defaultModel);
        }
        setErrorMsg('');
    };

    const handleActivateCloud = async () => {
        const keyToSave = trimmedKeyInput;
        if (!keyToSave) {
            setErrorMsg(`Enter your ${selectedProvider.company} API key to activate.`);
            return;
        }

        // Fast-path: key already validated & unchanged — activate provider with its auto-selected best model
        if (keyIsUnchangedAndSaved) {
            setAIProviderAndModel(selectedProviderId, selectedProvider.defaultModel);
            setSavedFeedback(true);
            setTimeout(() => {
                setSavedFeedback(false);
                onSuccess?.();
            }, isOnboarding ? 350 : 750);
            return;
        }

        setIsSubmitting(true);
        setErrorMsg('');
        try {
            const res = await fetch('/api/validate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    provider: selectedProviderId,
                    apiKey: keyToSave,
                }),
            });
            const data = await res.json();

            if (!data.valid) {
                setErrorMsg(data.error || 'Invalid API key');
                return;
            }

            localStorage.setItem(selectedProvider.storageKey, keyToSave);
            setSavedKeys((prev) => ({ ...prev, [selectedProviderId]: keyToSave }));

            // Silently pick the top recommended model available on the user's key
            let bestModel = selectedProvider.defaultModel;
            if (Array.isArray(data.models) && data.models.length > 0) {
                if (data.source === 'live') {
                    saveLiveModels(selectedProviderId, data.models, {
                        source: 'live',
                        fetchedAt: data.fetchedAt || Date.now(),
                    });
                }
                const recommended = data.models.find((m) => m.recommended) || data.models[0];
                if (recommended?.id) bestModel = recommended.id;
            }

            setAIProviderAndModel(selectedProviderId, bestModel);
            setSavedFeedback(true);
            setTimeout(() => {
                setSavedFeedback(false);
                onSuccess?.();
            }, isOnboarding ? 450 : 850);
        } catch {
            setErrorMsg('Connection failed. Could not validate key.');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleActivateLocal = () => {
        setErrorMsg('');
        setAIProviderAndModel('webai', localModel.id);
        if (!isOnboarding) {
            ensureModelLoaded(localModel.id).catch(() => {
                // Surface errors/progress via subscribeWebAiState
            });
        }
        setSavedFeedback(true);
        setTimeout(() => {
            setSavedFeedback(false);
            onSuccess?.();
        }, isOnboarding ? 350 : 800);
    };

    return (
        <div className="ai-studio">
            {/* Primary Track Switcher — Cloud AI (Default) vs Chrome AI (FREE) */}
            <div className="ai-studio-tabs" role="tablist" aria-label="AI execution mode">
                <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'cloud'}
                    className={`ai-studio-tab ${activeTab === 'cloud' ? 'is-active is-cloud' : ''}`}
                    onClick={() => { setActiveTab('cloud'); setErrorMsg(''); }}
                >
                    <Cloud size={15} />
                    <span>Cloud AI</span>
                    <span className="ai-studio-pill ai-studio-pill-sky">Best Quality</span>
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'local'}
                    className={`ai-studio-tab ${activeTab === 'local' ? 'is-active is-local' : ''}`}
                    onClick={() => { setActiveTab('local'); setErrorMsg(''); }}
                >
                    <Cpu size={15} />
                    <span>Chrome AI</span>
                    <span className="ai-studio-pill ai-studio-pill-free">FREE</span>
                </button>
            </div>

            {/* ── TAB 1: CLOUD AI (JUST PASTE KEY — AUTO-SELECTS BEST MODEL) ── */}
            {activeTab === 'cloud' && (
                <div className="ai-studio-panel">
                    {/* Provider Dock */}
                    <div className="ai-provider-dock" role="radiogroup" aria-label="Cloud AI provider">
                        {CLOUD_PROVIDERS.map((provider) => {
                            const selected = selectedProviderId === provider.id;
                            const connected = Boolean(savedKeys[provider.id]);
                            return (
                                <button
                                    key={provider.id}
                                    type="button"
                                    role="radio"
                                    aria-checked={selected}
                                    className={`ai-provider-tile ${selected ? 'is-selected' : ''}`}
                                    style={{ '--provider-accent': provider.accentColor }}
                                    onClick={() => {
                                        setSelectedProviderId(provider.id);
                                        setShowKey(false);
                                        setErrorMsg('');
                                    }}
                                >
                                    {connected && <span className="ai-provider-dot" title="API key saved" />}
                                    <span className="ai-provider-icon">{provider.icon}</span>
                                    <span className="ai-provider-name">{provider.name}</span>
                                    <span className="ai-provider-sub">
                                        {provider.id === 'gemini' ? 'Free tier' : provider.company}
                                    </span>
                                </button>
                            );
                        })}
                    </div>

                    {/* API Key Input Bar */}
                    <div className="ai-key-box">
                        <div className="ai-key-header">
                            <label htmlFor="ai-studio-key-input" className="ai-section-label">
                                {selectedProvider.company} API Key
                                {keyIsUnchangedAndSaved && (
                                    <span className="ai-status-connected">
                                        <Check size={11} strokeWidth={3} /> Connected
                                    </span>
                                )}
                            </label>
                            <a
                                href={selectedProvider.keyUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="ai-key-link"
                                style={{ color: selectedProvider.accentColor }}
                            >
                                Get key <ExternalLink size={11} />
                            </a>
                        </div>

                        <div className="ai-key-input-wrap">
                            <Key size={14} className="ai-key-leading-icon" />
                            <input
                                id="ai-studio-key-input"
                                type={showKey ? 'text' : 'password'}
                                value={currentKeyInput}
                                onChange={(e) => {
                                    setKeyValues((prev) => ({ ...prev, [selectedProviderId]: e.target.value }));
                                    setErrorMsg('');
                                }}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter' && trimmedKeyInput && !isSubmitting) {
                                        handleActivateCloud();
                                    }
                                }}
                                placeholder={selectedProvider.placeholder}
                                className="ai-key-input"
                                autoComplete="off"
                                spellCheck="false"
                            />
                            <button
                                type="button"
                                className="ai-key-icon-btn"
                                onClick={() => setShowKey((s) => !s)}
                                aria-label={showKey ? 'Hide API key' : 'Show API key'}
                            >
                                {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                            </button>
                            {hasSavedKeyForProvider && (
                                <button
                                    type="button"
                                    className="ai-key-icon-btn is-danger"
                                    onClick={handleRemoveKey}
                                    title="Remove saved API key"
                                    aria-label="Remove saved API key"
                                >
                                    <Trash2 size={14} />
                                </button>
                            )}
                        </div>

                        <p className="ai-key-privacy">
                            <ShieldCheck size={12} />
                            <span>Stored strictly in your browser&apos;s local storage. Never saved on our server.</span>
                        </p>
                    </div>

                    {/* Automatic Model Optimization Summary (No confusing model picker!) */}
                    <p className="ai-fallback-hint">
                        <Sparkles size={12} />
                        <span>
                            <strong>Auto-optimized:</strong> SkyPilot automatically selects the fastest, most reliable {selectedProvider.name} model for your key and seamlessly handles fallbacks if rate-limited.
                        </span>
                    </p>

                    {errorMsg && (
                        <div className="ai-studio-error" role="alert">
                            <AlertTriangle size={14} />
                            <span>{errorMsg}</span>
                        </div>
                    )}

                    <button
                        type="button"
                        className={`ai-studio-cta ${savedFeedback ? 'is-saved' : ''}`}
                        style={!savedFeedback && trimmedKeyInput ? { background: selectedProvider.gradient } : undefined}
                        disabled={isSubmitting || !trimmedKeyInput}
                        onClick={handleActivateCloud}
                    >
                        {isSubmitting ? (
                            <><Loader2 size={16} className="ai-spin" /> Connecting {selectedProvider.name}…</>
                        ) : savedFeedback ? (
                            <><Check size={17} strokeWidth={3} /> Activated!</>
                        ) : keyIsUnchangedAndSaved ? (
                            <><Sparkles size={15} /> Use {selectedProvider.label}</>
                        ) : (
                            <>Connect &amp; Activate {selectedProvider.name}</>
                        )}
                    </button>
                </div>
            )}

            {/* ── TAB 2: CHROME BUILT-IN AI (GEMINI NANO — FREE ON-DEVICE) ── */}
            {activeTab === 'local' && (
                <div className="ai-studio-panel">
                    <div className="ai-local-banner">
                        <div className="ai-local-banner-top">
                            <span className="ai-local-title">
                                <Cpu size={14} /> Built into Chrome · Zero Tab Freeze
                            </span>
                            <span className={`ai-hw-chip ${capabilities?.supported ? 'is-ok' : 'is-warn'}`}>
                                {capabilities?.availability === 'available'
                                    ? '✓ Gemini Nano Ready'
                                    : capabilities?.supported
                                        ? '↓ Ready to Enable'
                                        : '✕ Chrome Desktop Only'}
                            </span>
                        </div>
                        <p className="ai-local-copy">
                            Uses Google Chrome&apos;s native out-of-process <strong>Gemini Nano</strong> engine — no API key, no multi-GB app download, and zero browser hangs. Best on Chrome Desktop (138+); on iPhone/Safari/Firefox, use Cloud AI or the built-in Instant Weather Brief.
                        </p>
                    </div>

                    {webAiState.status === 'loading' && (
                        <div className="ai-local-progress">
                            <div className="ai-local-progress-top">
                                <span>Preparing Chrome Gemini Nano…</span>
                                <span>{Math.round((webAiState.progress || 0) * 100)}%</span>
                            </div>
                            <div className="ai-local-progress-track">
                                <div
                                    className="ai-local-progress-bar"
                                    style={{ width: `${Math.max(4, Math.round((webAiState.progress || 0) * 100))}%` }}
                                />
                            </div>
                            <div className="ai-local-progress-text">{webAiState.progressText}</div>
                        </div>
                    )}

                    <div className="ai-local-cards" role="radiogroup" aria-label="Chrome Built-in AI model">
                        <div role="radio" aria-checked="true" tabIndex={0} className="ai-local-card is-selected">
                            <div className="ai-local-card-top">
                                <div className="ai-local-card-title-row">
                                    <span className="ai-model-name">{localModel.name}</span>
                                    <span className="ai-tier-pill is-rec">★ Built-in</span>
                                    {capabilities?.availability === 'available' && <span className="ai-cached-chip">✓ Instant</span>}
                                </div>
                                <div className="ai-local-card-meta">
                                    <span className="ai-size-chip">{localModel.downloadSizeLabel}</span>
                                    <span className="ai-check-circle is-local is-checked">
                                        <Check size={12} strokeWidth={3} />
                                    </span>
                                </div>
                            </div>
                            <p className="ai-local-card-desc">{localModel.description}</p>
                        </div>
                    </div>

                    {capabilities && !capabilities.supported && (
                        <div className="ai-studio-error" role="alert">
                            <AlertTriangle size={14} />
                            <span>{capabilities.recommendationReason}</span>
                        </div>
                    )}

                    <button
                        type="button"
                        className={`ai-studio-cta is-local-cta ${savedFeedback ? 'is-saved' : ''}`}
                        disabled={Boolean(capabilities && !capabilities.supported)}
                        onClick={handleActivateLocal}
                    >
                        {savedFeedback ? (
                            <><Check size={17} strokeWidth={3} /> Chrome AI Activated!</>
                        ) : (
                            <>Use {localModel.name} · FREE</>
                        )}
                    </button>
                </div>
            )}
        </div>
    );
}
