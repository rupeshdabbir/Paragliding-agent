---
name: ai-provider-integration
description: Step-by-step guide for adding or updating Cloud LLM models (Gemini, Claude, OpenAI, Grok), live provider model discovery, or curated Local WebAI models in SkyPilot.
---

# AI Provider & Model Integration Skill

SkyPilot uses a **Live Provider Model Discovery + Single-Source Curated Catalog (`shared/aiCatalog.js`) Architecture**:
- **Track A (Cloud BYOK — Default)**: Server-side execution via user-supplied API keys (`x-ai-provider`, `x-ai-model`, `x-ai-api-key`) with **live automatic model discovery** (`POST /api/models` + `server/services/modelDiscovery.js`) so newly released Gemini, Claude, GPT, and Grok models show up automatically without redeploys.
- **Track B (Local Browser AI — FREE Fallback)**: Strictly curated to **at most 2 high-capability WebGPU models** (`Qwen3-4B-q4f16_1-MLC` and `Qwen3-8B-q4f16_1-MLC`) via `@mlc-ai/web-llm` so flight safety decisions stay reliable and users aren't overwhelmed.

## 1. Zero-Maintenance Cloud Model Updates (Live Discovery)

When Google, Anthropic, OpenAI, or xAI releases a new model:
- Users with an API key get the new model automatically via `POST /api/models` (cached 30 minutes) and during key validation (`POST /api/validate`).
- `getProviderFallbackChain()` in `shared/aiCatalog.js` honors ANY safe live-discovered or custom cloud model ID first, backed by the curated fallback chain.
- `server/utils/modelHealth.js` wraps every cloud call in a **per-key smart adaptive fallback circuit breaker**: Gemini defaults to `gemini-helium` (Best Free Tier) and smartly cascades across `gemini-4-neon` → `gemini-3.5-flash-lite` → `gemini-3.8-flash` → `gemini-3.1-flash-lite` → `gemini-2.5-flash`, cooling down rate-limited models (2 min) and deprioritizing paid-only models (`403` / `limit: 0` / billing, 30 min) on free-tier keys without affecting paid keys.
- `AIModelStudio.jsx` renders live models, search filtering, a 1-click Refresh button, and a `+ Use a custom or preview model ID` escape hatch.

## 2. Updating Pre-Key Curated Defaults (`shared/aiCatalog.js`)

Only edit **`shared/aiCatalog.js`** (re-exported by `server/config/aiCatalog.js` and `client/src/utils/aiHeaders.jsx`):
1. Update `AI_MODELS` and `AI_PROVIDERS.<provider>.defaultModel` / `fallbackChain`.
2. Keep older stable models with `hiddenInPicker: true` inside `fallbackChain` so existing users never break.
3. Run `npm run verify` to validate schema parity and discovery parsers.

## 3. Curated Local WebAI Roster Rules (Max 2 Models)

1. `PROVIDER_MODELS.webai` MUST stay `<= 2` capable models (enforced by `scripts/guardrails.mjs`).
2. Verify exact model IDs exist in `@mlc-ai/web-llm`'s `prebuiltAppConfig.model_list` and avoid models with `max_history_size: 1` for multi-turn chat.
3. Define `executionTarget: 'client-webgpu'`, `downloadSizeLabel`, `downloadSizeMB`, and `vramRequiredMB`.
4. For Qwen 3 models, `webAiEngine.js` passes `extra_body: { enable_thinking: false }` and strips any `<think>` blocks defensively.
