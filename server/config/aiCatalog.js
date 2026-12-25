/**
 * Central Declarative AI Provider & Model Registry (Server Entry)
 *
 * Re-exports the single source of truth from `shared/aiCatalog.js`.
 * Never duplicate model definitions here — edit `shared/aiCatalog.js` instead.
 */

export {
    AI_MODELS,
    AI_PROVIDERS,
    PROVIDER_MODELS,
    isSafeModelId,
    getProviderFallbackChain,
    resolveProviderModel,
    isFallbackEligibleError,
} from '../../shared/aiCatalog.js';
