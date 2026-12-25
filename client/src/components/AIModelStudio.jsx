import { useState, useEffect, useRef, useMemo } from 'react';
import {
    Cloud, Cpu, Key, ExternalLink, Check, RefreshCw, Search,
    Loader2, AlertTriangle, Trash2, Eye, EyeOff, Plus, Sparkles, ShieldCheck
} from 'lucide-react';
import {
    CLOUD_PROVIDERS,
    PROVIDERS,
    PROVIDER_MODELS,
    getAIProvider,
    getAIModel,
    setAIProviderAndModel,
    getCachedLiveModels,
    saveLiveModels,
    clearLiveModelsCache,
    fetchProviderModels,
    getModelMeta,
    isSafeModelId,
} from '../utils/aiHeaders.jsx';
import { detectWebAiCapabilities } from '../services/webAiCapabilities.js';
import { subscribeWebAiState, ensureModelLoaded, deleteCachedModel } from '../services/webAiEngine.js';

const WEBAI_MODELS = PROVIDER_MODELS.webai || [];

/**
 * Shared, modern AI Model Studio used by both `SettingsModal` and `OnboardingStepper`.
 *
 * Defaults to the Cloud AI tab (with live provider model discovery so newer models
 * appear automatically), with Local Browser AI (badged FREE, curated to 2 capable
 * models) cleanly positioned as the zero-key fallback tab.
 */
export default function AIModelStudio({
    variant = 'settings', // 'settings' | 'onboarding'
    initialTab = null,    // null -> auto ('cloud' default, or 'local' if user already chose webai in settings)
    onSuccess,
}) {
    const isOnboarding = variant === 'onboarding';

    // Default to Cloud AI; only open on Local AI in Settings if user's active engine is already webai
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

    const [selectedModels, setSelectedModels] = useState(() => {
        const map = {};
        PROVIDERS.forEach((p) => {
            map[p.id] = getAIModel(p.id);
        });
        return map;
    });

    // Live discovered models per cloud provider: { [providerId]: { models, source, fetchedAt } }
    const [discoveredByProvider, setDiscoveredByProvider] = useState(() => {
        const map = {};
        CLOUD_PROVIDERS.forEach((p) => {
            const cached = getCachedLiveModels(p.id);
            if (cached?.models?.length) {
                map[p.id] = cached;
            }
        });
        return map;
    });

    const [discovering, setDiscovering] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [showCustomInput, setShowCustomInput] = useState(false);
    const [customModelDraft, setCustomModelDraft] = useState('');

    const [showKey, setShowKey] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [errorMsg, setErrorMsg] = useState('');
    const [savedFeedback, setSavedFeedback] = useState(false);

    // Local WebAI capabilities & state
    const [capabilities, setCapabilities] = useState(null);
    const [webAiState, setWebAiState] = useState({ status: 'idle', progress: 0, progressText: '', error: null });
    const [deletingModelId, setDeletingModelId] = useState(null);

    const discoverAbortRef = useRef(null);

    useEffect(() => {
        const unsub = subscribeWebAiState(setWebAiState);
        return unsub;
    }, []);

    useEffect(() => {
        detectWebAiCapabilities({ forceRefresh: !isOnboarding }).then((caps) => {
            setCapabilities(caps);
        });
    }, [isOnboarding]);

    // Auto-sync live models in the background when viewing a cloud provider with a saved key
    useEffect(() => {
        if (activeTab !== 'cloud') return;
        const savedKey = savedKeys[selectedProviderId];
        if (!savedKey) return;

        const existing = discoveredByProvider[selectedProviderId];
        if (existing && !existing.isStale && existing.source === 'live') return;

        if (discoverAbortRef.current) discoverAbortRef.current.abort();
        const controller = new AbortController();
        discoverAbortRef.current = controller;

        setDiscovering(true);
        fetchProviderModels(selectedProviderId, savedKey, { signal: controller.signal })
            .then((data) => {
                if (controller.signal.aborted) return;
                if (Array.isArray(data.models) && data.models.length > 0) {
                    setDiscoveredByProvider((prev) => ({
                        ...prev,
                        [selectedProviderId]: {
                            models: data.models,
                            source: data.source || 'live',
                            fetchedAt: data.fetchedAt || Date.now(),
                            isStale: false,
                        },
                    }));
                }
            })
            .catch(() => {
                // Non-fatal: keep curated defaults
            })
            .finally(() => {
                if (discoverAbortRef.current === controller) setDiscovering(false);
            });

        return () => controller.abort();
    }, [activeTab, selectedProviderId, savedKeys]); // eslint-disable-line react-hooks/exhaustive-deps

    const selectedProvider = CLOUD_PROVIDERS.find((p) => p.id === selectedProviderId) || CLOUD_PROVIDERS[0];
    const currentKeyInput = keyValues[selectedProviderId] || '';
    const trimmedKeyInput = currentKeyInput.trim();
    const hasSavedKeyForProvider = Boolean(savedKeys[selectedProviderId]);
    const keyIsUnchangedAndSaved = hasSavedKeyForProvider && trimmedKeyInput === savedKeys[selectedProviderId];

    const liveEntry = discoveredByProvider[selectedProviderId];
    const isLiveList = liveEntry?.source === 'live' && liveEntry?.models?.length > 0;
    const rawCloudModels = isLiveList ? liveEntry.models : (PROVIDER_MODELS[selectedProviderId] || []);

    const currentCloudModelId = selectedModels[selectedProviderId] || selectedProvider.defaultModel;
    const currentLocalModelId = selectedModels.webai || WEBAI_MODELS[0]?.id || 'Qwen3-4B-q4f16_1-MLC';

    // Ensure currently selected custom/live model always appears in the visible list
    const cloudModelsWithSelected = useMemo(() => {
        const list = [...rawCloudModels];
        if (currentCloudModelId && !list.some((m) => m.id === currentCloudModelId)) {
            const meta = getModelMeta(selectedProviderId, currentCloudModelId);
            list.unshift({
                ...meta,
                id: currentCloudModelId,
                badge: meta?.badge || 'Custom',
                description: meta?.description || 'Selected model ID',
            });
        }
        return list;
    }, [rawCloudModels, currentCloudModelId, selectedProviderId]);

    const filteredCloudModels = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        if (!q) return cloudModelsWithSelected;
        return cloudModelsWithSelected.filter(
            (m) =>
                (m.name || '').toLowerCase().includes(q) ||
                (m.id || '').toLowerCase().includes(q) ||
                (m.tier || '').toLowerCase().includes(q)
        );
    }, [cloudModelsWithSelected, searchQuery]);

    const handleRefreshLiveModels = async () => {
        const keyToUse = trimmedKeyInput || savedKeys[selectedProviderId];
        if (!keyToUse) {
            setErrorMsg('Enter an API key first to fetch live models from this provider.');
            return;
        }
        setErrorMsg('');
        setDiscovering(true);
        try {
            const data = await fetchProviderModels(selectedProviderId, keyToUse, { forceRefresh: true });
            if (Array.isArray(data.models) && data.models.length > 0) {
                setDiscoveredByProvider((prev) => ({
                    ...prev,
                    [selectedProviderId]: {
                        models: data.models,
                        source: data.source || 'live',
                        fetchedAt: data.fetchedAt || Date.now(),
                        isStale: false,
                    },
                }));
                // If user hadn't picked a model in the live list, auto-select the top live recommendation
                if (!data.models.some((m) => m.id === currentCloudModelId)) {
                    setSelectedModels((prev) => ({ ...prev, [selectedProviderId]: data.models[0].id }));
                }
            }
        } catch (err) {
            setErrorMsg(err.message || 'Could not sync models from provider.');
        } finally {
            setDiscovering(false);
        }
    };

    const handleApplyCustomModel = () => {
        const clean = customModelDraft.trim();
        if (!isSafeModelId(clean)) {
            setErrorMsg('Model ID may only contain letters, numbers, dots, hyphens, colons, or slashes.');
            return;
        }
        setSelectedModels((prev) => ({ ...prev, [selectedProviderId]: clean }));
        setCustomModelDraft('');
        setShowCustomInput(false);
        setErrorMsg('');
    };

    const handleRemoveKey = () => {
        localStorage.removeItem(selectedProvider.storageKey);
        clearLiveModelsCache(selectedProviderId);
        setKeyValues((prev) => ({ ...prev, [selectedProviderId]: '' }));
        setSavedKeys((prev) => ({ ...prev, [selectedProviderId]: '' }));
        setDiscoveredByProvider((prev) => {
            const next = { ...prev };
            delete next[selectedProviderId];
            return next;
        });
        if (getAIProvider() === selectedProviderId) {
            setAIProviderAndModel('gemini', getAIModel('gemini'));
        }
        setErrorMsg('');
    };

    const handleActivateCloud = async () => {
        const keyToSave = trimmedKeyInput;
        if (!keyToSave) {
            setErrorMsg(`Enter your ${selectedProvider.company} API key to activate.`);
            return;
        }

        // Fast-path: key already validated & unchanged — switch provider/model immediately
        if (keyIsUnchangedAndSaved) {
            setAIProviderAndModel(selectedProviderId, currentCloudModelId);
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

            let modelToActivate = currentCloudModelId;
            if (Array.isArray(data.models) && data.models.length > 0) {
                if (data.source === 'live') {
                    saveLiveModels(selectedProviderId, data.models, {
                        source: 'live',
                        fetchedAt: data.fetchedAt || Date.now(),
                    });
                }
                setDiscoveredByProvider((prev) => ({
                    ...prev,
                    [selectedProviderId]: {
                        models: data.models,
                        source: data.source || 'live',
                        fetchedAt: data.fetchedAt || Date.now(),
                        isStale: false,
                    },
                }));
                if (!data.models.some((m) => m.id === modelToActivate)) {
                    modelToActivate = data.models[0].id;
                    setSelectedModels((prev) => ({ ...prev, [selectedProviderId]: modelToActivate }));
                }
            }

            setAIProviderAndModel(selectedProviderId, modelToActivate);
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
        setAIProviderAndModel('webai', currentLocalModelId);
        if (!isOnboarding) {
            ensureModelLoaded(currentLocalModelId).catch(() => {
                // Surface errors/progress via subscribeWebAiState
            });
        }
        setSavedFeedback(true);
        setTimeout(() => {
            setSavedFeedback(false);
            onSuccess?.();
        }, isOnboarding ? 350 : 800);
    };

    const handleDeleteCachedModel = async (e, modelId) => {
        e.stopPropagation();
        setDeletingModelId(modelId);
        try {
            const updatedCaps = await deleteCachedModel(modelId);
            setCapabilities(updatedCaps);
        } finally {
            setDeletingModelId(null);
        }
    };

    const activeCloudMeta = getModelMeta(selectedProviderId, currentCloudModelId);
    const activeLocalMeta = getModelMeta('webai', currentLocalModelId);

    return (
        <div className="ai-studio">
            {/* Primary Track Switcher — Cloud AI (Default) vs Local AI (FREE Fallback) */}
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
                    <span>Local AI</span>
                    <span className="ai-studio-pill ai-studio-pill-free">FREE</span>
                </button>
            </div>

            {/* ── TAB 1: CLOUD AI (DEFAULT) ── */}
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
                                        setSearchQuery('');
                                        setShowCustomInput(false);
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
                                    if (e.key === 'Enter') handleActivateCloud();
                                }}
                                placeholder={selectedProvider.placeholder}
                                autoComplete="off"
                                spellCheck={false}
                                className="ai-key-input"
                            />
                            <div className="ai-key-actions">
                                <button
                                    type="button"
                                    className="ai-icon-btn"
                                    onClick={() => setShowKey((v) => !v)}
                                    aria-label={showKey ? 'Hide API key' : 'Show API key'}
                                    title={showKey ? 'Hide' : 'Show'}
                                >
                                    {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                                </button>
                                {(currentKeyInput || hasSavedKeyForProvider) && (
                                    <button
                                        type="button"
                                        className="ai-icon-btn is-danger"
                                        onClick={handleRemoveKey}
                                        aria-label="Remove saved API key"
                                        title="Remove key"
                                    >
                                        <Trash2 size={13} />
                                    </button>
                                )}
                            </div>
                        </div>
                        <p className="ai-key-footnote">
                            <ShieldCheck size={12} /> Stored strictly in your browser&apos;s local storage. Never saved on our server.
                        </p>
                    </div>

                    {/* Smart Auto-Synced Model Selector */}
                    <div className="ai-model-section">
                        <div className="ai-model-header">
                            <div className="ai-model-header-left">
                                <span className="ai-section-label">Model</span>
                                <span className={`ai-sync-badge ${isLiveList ? 'is-live' : ''}`}>
                                    <span className="ai-sync-dot" />
                                    {discovering
                                        ? 'Syncing live…'
                                        : isLiveList
                                            ? `Live · ${rawCloudModels.length} models`
                                            : 'Auto-syncs with key'}
                                </span>
                            </div>
                            <button
                                type="button"
                                className="ai-refresh-btn"
                                onClick={handleRefreshLiveModels}
                                disabled={discovering || !trimmedKeyInput}
                                title={trimmedKeyInput ? 'Fetch latest models from provider API' : 'Enter an API key to sync live models'}
                            >
                                <RefreshCw size={12} className={discovering ? 'ai-spin' : ''} />
                                <span>Refresh</span>
                            </button>
                        </div>

                        {/* Quick filter when live provider returns many models */}
                        {cloudModelsWithSelected.length > 5 && (
                            <div className="ai-model-search-wrap">
                                <Search size={13} className="ai-model-search-icon" />
                                <input
                                    type="search"
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    placeholder={`Filter ${selectedProvider.name} models…`}
                                    className="ai-model-search"
                                    aria-label="Filter models"
                                />
                            </div>
                        )}

                        <div
                            className={`ai-model-list ${isOnboarding ? 'is-compact' : ''}`}
                            role="listbox"
                            aria-label={`${selectedProvider.name} models`}
                        >
                            {filteredCloudModels.map((m) => {
                                const selected = currentCloudModelId === m.id;
                                return (
                                    <button
                                        key={m.id}
                                        type="button"
                                        role="option"
                                        aria-selected={selected}
                                        className={`ai-model-row ${selected ? 'is-selected' : ''}`}
                                        style={{ '--provider-accent': selectedProvider.accentColor }}
                                        onClick={() => {
                                            setSelectedModels((prev) => ({ ...prev, [selectedProviderId]: m.id }));
                                            setErrorMsg('');
                                        }}
                                    >
                                        <div className="ai-model-row-main">
                                            <div className="ai-model-row-top">
                                                <span className="ai-model-name">{m.name}</span>
                                                {(m.recommended || m.tier) && (
                                                    <span className={`ai-tier-pill ${m.recommended ? 'is-rec' : ''}`}>
                                                        {m.recommended ? '★ Recommended' : m.tier}
                                                    </span>
                                                )}
                                                {selectedProviderId === 'gemini' && m.freeTier === true && (
                                                    <span className="ai-tier-pill is-free">Free Tier</span>
                                                )}
                                            </div>
                                            <div className="ai-model-row-sub">
                                                <span className="ai-model-desc">{m.description}</span>
                                                <span className="ai-model-id">{m.id}</span>
                                            </div>
                                        </div>
                                        <span className={`ai-check-circle ${selected ? 'is-checked' : ''}`}>
                                            {selected && <Check size={12} strokeWidth={3} />}
                                        </span>
                                    </button>
                                );
                            })}

                            {filteredCloudModels.length === 0 && (
                                <div className="ai-model-empty">
                                    No models match &ldquo;{searchQuery}&rdquo;
                                </div>
                            )}
                        </div>

                        {selectedProviderId === 'gemini' && (
                            <p className="ai-fallback-hint">
                                <Sparkles size={11} />
                                <span>
                                    Smart fallback active: <strong>Helium → Neon → Flash-Lite</strong> (auto-skips rate-limited or paid-only models on free keys).
                                </span>
                            </p>
                        )}

                        {/* Escape hatch for brand-new / preview / fine-tuned model IDs */}
                        {!showCustomInput ? (
                            <button
                                type="button"
                                className="ai-custom-toggle"
                                onClick={() => setShowCustomInput(true)}
                            >
                                <Plus size={12} /> Use a custom or preview model ID
                            </button>
                        ) : (
                            <div className="ai-custom-row">
                                <input
                                    type="text"
                                    value={customModelDraft}
                                    onChange={(e) => setCustomModelDraft(e.target.value)}
                                    onKeyDown={(e) => { if (e.key === 'Enter') handleApplyCustomModel(); }}
                                    placeholder={`e.g. ${selectedProvider.modelHint}`}
                                    className="ai-custom-input"
                                    autoFocus
                                />
                                <button type="button" className="ai-custom-apply" onClick={handleApplyCustomModel}>
                                    Apply
                                </button>
                            </div>
                        )}
                    </div>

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
                            <><Loader2 size={16} className="ai-spin" /> Validating & syncing models…</>
                        ) : savedFeedback ? (
                            <><Check size={17} strokeWidth={3} /> Activated!</>
                        ) : keyIsUnchangedAndSaved ? (
                            <><Sparkles size={15} /> Use {activeCloudMeta?.shortLabel || currentCloudModelId}</>
                        ) : (
                            <>Connect & Activate {selectedProvider.name}</>
                        )}
                    </button>
                </div>
            )}

            {/* ── TAB 2: LOCAL BROWSER AI (FREE FALLBACK — MAX 2 CAPABLE MODELS) ── */}
            {activeTab === 'local' && (
                <div className="ai-studio-panel">
                    <div className="ai-local-banner">
                        <div className="ai-local-banner-top">
                            <span className="ai-local-title">
                                <Cpu size={14} /> Free Fallback · Runs on Your GPU
                            </span>
                            <span className={`ai-hw-chip ${capabilities?.webGpuSupported ? 'is-ok' : 'is-warn'}`}>
                                {capabilities?.webGpuSupported ? '✓ WebGPU Ready' : '✕ No WebGPU'}
                            </span>
                        </div>
                        <p className="ai-local-copy">
                            No API key or subscription required. Curated to <strong>2 high-capability models</strong> so safety decisions stay reliable — weights download once and cache offline.
                        </p>
                    </div>

                    {webAiState.status === 'loading' && (
                        <div className="ai-local-progress">
                            <div className="ai-local-progress-top">
                                <span>Downloading & warming model…</span>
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

                    <div className="ai-local-cards" role="radiogroup" aria-label="Local AI model">
                        {WEBAI_MODELS.slice(0, 2).map((m) => {
                            const selected = currentLocalModelId === m.id;
                            const isCached = Boolean(capabilities?.cachedModels?.[m.id]);
                            return (
                                <div
                                    key={m.id}
                                    role="radio"
                                    aria-checked={selected}
                                    tabIndex={0}
                                    className={`ai-local-card ${selected ? 'is-selected' : ''}`}
                                    onClick={() => setSelectedModels((prev) => ({ ...prev, webai: m.id }))}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === ' ') {
                                            e.preventDefault();
                                            setSelectedModels((prev) => ({ ...prev, webai: m.id }));
                                        }
                                    }}
                                >
                                    <div className="ai-local-card-top">
                                        <div className="ai-local-card-title-row">
                                            <span className="ai-model-name">{m.name}</span>
                                            <span className={`ai-tier-pill ${m.recommended ? 'is-rec' : ''}`}>
                                                {m.recommended ? '★ Recommended' : 'Pro GPU'}
                                            </span>
                                            {isCached && <span className="ai-cached-chip">✓ Ready Offline</span>}
                                        </div>
                                        <div className="ai-local-card-meta">
                                            <span className="ai-size-chip">{m.downloadSizeLabel}</span>
                                            {isCached && (
                                                <button
                                                    type="button"
                                                    className="ai-free-cache-btn"
                                                    disabled={deletingModelId === m.id}
                                                    onClick={(e) => handleDeleteCachedModel(e, m.id)}
                                                    title="Delete cached model weights"
                                                >
                                                    <Trash2 size={11} />
                                                    {deletingModelId === m.id ? '…' : 'Free'}
                                                </button>
                                            )}
                                            <span className={`ai-check-circle is-local ${selected ? 'is-checked' : ''}`}>
                                                {selected && <Check size={12} strokeWidth={3} />}
                                            </span>
                                        </div>
                                    </div>
                                    <p className="ai-local-card-desc">{m.description}</p>
                                </div>
                            );
                        })}
                    </div>

                    {capabilities && !capabilities.webGpuSupported && (
                        <div className="ai-studio-error" role="alert">
                            <AlertTriangle size={14} />
                            <span>
                                WebGPU isn&apos;t available in this browser. Switch to the <strong>Cloud AI</strong> tab and use Google Gemini&apos;s free tier instead.
                            </span>
                        </div>
                    )}

                    <button
                        type="button"
                        className={`ai-studio-cta is-local-cta ${savedFeedback ? 'is-saved' : ''}`}
                        disabled={Boolean(capabilities && !capabilities.webGpuSupported)}
                        onClick={handleActivateLocal}
                    >
                        {savedFeedback ? (
                            <><Check size={17} strokeWidth={3} /> Local AI Activated!</>
                        ) : (
                            <>Use {activeLocalMeta?.name || 'Qwen 3 4B'} · FREE</>
                        )}
                    </button>
                </div>
            )}
        </div>
    );
}
