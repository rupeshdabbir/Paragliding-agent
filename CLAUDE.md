# CLAUDE.md

This file provides guidance to AI coding agents (Claude Code, Google Antigravity, Codex, Cursor) when working in this repository. Also see [`AGENTS.md`](./AGENTS.md), [`server/AGENTS.md`](./server/AGENTS.md), [`client/AGENTS.md`](./client/AGENTS.md), and `.agents/skills/`.

## Commands

**Development (runs both frontend and backend concurrently):**
```bash
npm run dev
```

**Individual services:**
```bash
npm run dev:server    # Backend on :3001 (node --watch for hot reload)
npm run dev:client    # Frontend on :5173
```

**Guardrails, Testing & Full Verification:**
```bash
npm run check         # Static & contract guardrails (scripts/guardrails.mjs)
npm test              # Backend unit, domain safety & live HTTP route tests (node --test)
npm run verify        # Mandatory gate: npm run check + npm test + production Vite/PWA build
```

**Production:**
```bash
npm run build         # Builds client to client/dist/
npm run start         # Starts backend server only
```

**Install dependencies:**
```bash
npm install && cd server && npm install && cd ../client && npm install
```

## Architecture

This is a monorepo with **shared zero-dependency contracts** (`/shared`), a **React + Vite + PWA frontend** (`/client`, port 5173), and a **Node.js + Express backend** (`/server`, port 3001). In development, Vite proxies `/api/*` requests to the backend.

### Single Source of Truth (`shared/`)

- **`shared/aiCatalog.js`**: Canonical registry of all providers, models, defaults, and fallback chains (re-exported by `server/config/aiCatalog.js` and `client/src/utils/aiHeaders.jsx`).
- **`shared/pilotProfile.js`**: Canonical pilot profile schema, threshold guidance, cache keys, and `formatSupportedWindDirections()` (filters `score >= 1` so score-`0` rotor directions are never passed as flyable).

Supported providers & models:
- **Free On-Device WebAI (`webai`)**:
  - `Qwen2.5-3B-Instruct-q4f16_1-MLC` (Recommended open-source WebGPU model)
  - `chrome-built-in` (Chrome Built-in Gemini Nano via `self.LanguageModel` — 0 MB download)
  - `Hermes-3-Llama-3.2-3B-q4f16_1-MLC` (Agentic / tool-tuned 3B)
  - `Qwen2.5-1.5B-Instruct-q4f16_1-MLC` (Ultra-lite <1 GB)
  - `Phi-3.5-mini-instruct-q4f16_1-MLC` (Deep reasoning 3.8B)
- **Google Gemini (`gemini`)**: `gemini-3.5-flash-lite` (default) → `gemini-3.8-flash` → `gemini-3.7-flash` → `gemini-2.5-flash`
- **Anthropic Claude (`anthropic`)**: `claude-haiku-4-5-20251001` → `claude-sonnet-4-5-20250929`
- **OpenAI (`openai`)**: `gpt-4.1-mini` → `gpt-4.1`
- **xAI Grok (`grok`)**: `grok-3-mini` → `grok-3`

### Data Flow & Hard Invariants

1. **Site Discovery (`GET /api/sites`)**: Validated via `parseCoordinates()` → 3-tier site discovery (`ParaglidingEarth` → `OpenStreetMap Overpass API` → `server/data/fallbackSites.json`) → site-local daylight flyability analysis (`server/utils/windUtils.js`, including gust spread turbulence checks) → color-coded map markers (`GO` / `MARGINAL` / `NO_GO`).
2. **Site Forecast (`GET /api/forecast`)**: Open-Meteo 7-day hourly weather (`mph`, `timezone: 'auto'`) → site-local date indexing + either Track A (Cloud BYOK with fallback chains) or Track B (Client-Side WebAI via `aiOrchestrator.js`).
3. **Morning Brief (`GET /api/brief`)**: Regional site comparison using wind-direction-aware deterministic scoring (`buildRuleBasedRegionalBrief`) enhanced by Cloud BYOK or Client WebAI, deep-linking to `/?search=<siteName>` on the map.
4. **Conversational Flight Advisor**: Track A (`POST /api/chat` multi-provider tool-calling loop with fallback chains) or Track B (`runLocalChatAgent` streaming from browser WebGPU/Built-in AI).

### Caching

- Sites (`server/services/cache.js`): **1 hour**
- Weather (`server/services/cache.js`, keyed by `lat,lng,models,forecastDays`): **10 minutes**
- AI weekly verdicts (`server/services/aiVerdict.js`, bounded `NodeCache`, `maxKeys: 500`): **6 hours** (plus client `localStorage` for WebAI)
