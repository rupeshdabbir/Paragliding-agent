---
name: ai-provider-integration
description: Step-by-step guide for adding or updating Cloud LLM models (Gemini, Claude, OpenAI, Grok) or client-side WebAI models (WebLLM / Chrome Built-in Gemini Nano) in SkyPilot.
---

# AI Provider & Model Integration Skill

SkyPilot uses a **Single-Source Declarative AI Catalog (`shared/aiCatalog.js`) + Dual-Track Adapter Architecture**:
- **Track A (Cloud BYOK)**: Server-side execution via user-supplied API keys (`x-ai-provider`, `x-ai-model`, `x-ai-api-key`) with automatic fallback chains across all cloud providers (`server/utils/aiClient.js`, `server/services/aiVerdict.js`, `server/services/gemini.js`).
- **Track B (Client-Side WebAI)**: 100% in-browser execution via `@mlc-ai/web-llm` (WebGPU WebWorker) or Chrome's Built-in AI (`self.LanguageModel` — Gemini Nano).

## 1. Single Source of Truth

**NEVER duplicate model definitions across server and client.**
All models, providers, defaults, and fallback chains live ONLY in:
- **`shared/aiCatalog.js`** (`AI_MODELS`, `AI_PROVIDERS`, `PROVIDER_MODELS`, `getProviderFallbackChain`, `resolveProviderModel`, `isFallbackEligibleError`)

`server/config/aiCatalog.js` re-exports it for the backend, and `client/src/utils/aiHeaders.jsx` attaches JSX provider icons for the frontend.

## 2. Adding a New Cloud Model (e.g., Gemini 4.0 Flash)

1. Add the model entry to `AI_MODELS` in `shared/aiCatalog.js` with `executionTarget: 'server-cloud'`, `providerId`, `name`, `shortLabel`, `creator`, `badge`, `badgeColor`, `description`, `speedRating`, `reasoningRating`, and `costTier`.
2. Add its ID to `AI_PROVIDERS.<provider>.fallbackChain` (and update `defaultModel` if making it default).
3. No changes are required in `SettingsModal.jsx`, `OnboardingStepper.jsx`, `server/services/gemini.js`, `server/utils/aiClient.js`, or `server/services/aiVerdict.js`.
4. Run `npm run verify` — `scripts/guardrails.mjs` validates schema parity automatically.

## 3. Adding a New Client-Side WebAI Model (WebLLM)

1. Verify the exact model ID exists in `@mlc-ai/web-llm`'s `prebuiltAppConfig.model_list`.
2. Add the model entry to `AI_MODELS` in `shared/aiCatalog.js` with:
   - `providerId: 'webai'`
   - `executionTarget: 'client-webgpu'` (NEVER `executionMode`!)
   - `downloadSizeLabel`: e.g., `'~1.8 GB'` (NEVER `downloadSize`!)
   - `downloadSizeMB`: numeric MB (e.g., `1800`)
   - `vramRequiredMB`: numeric minimum recommended VRAM (e.g., `2505`)
3. `SettingsModal.jsx`, `OnboardingStepper.jsx`, `webAiCapabilities.js`, and `webAiEngine.js` will automatically render the card, inspect IndexedDB cache status, and allow downloading/freeing its weights.
4. Run `npm run verify` to validate schema and build.
