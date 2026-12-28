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

**Guardrails, TypeScript, Testing & Full Verification:**
```bash
npm run check         # Static & contract guardrails (scripts/guardrails.mjs)
npm run typecheck     # TypeScript checking across shared/, core server contracts, & e2e/ (tsc --noEmit)
npm test              # Backend unit, Zod schema, domain safety & live HTTP route tests (node --test)
npm run test:e2e      # Headless Chromium Playwright E2E regression tests (e2e/skypilot.spec.ts)
npm run verify        # Mandatory gate: npm run check + npm run typecheck + npm test + production Vite/PWA build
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

Supported providers & live model discovery (`POST /api/models`):
- **Cloud AI (Default — Auto-Discovers Live Models with BYOK Key)**:
  - **Google Gemini (`gemini`)**: recommended `gemini-3.5-flash-lite` (Fastest Free Tier) with per-key smart adaptive fallback (`server/utils/modelHealth.js`) → `gemini-3.8-flash` → `gemini-helium` → `gemini-3.1-flash-lite` → `gemini-2.5-flash` → `gemini-4-neon`
  - **Anthropic Claude (`anthropic`)**: defaults `claude-sonnet-5-6` → `claude-haiku-5-5` → `claude-opus-5-6` (+ 4.5 fallbacks)
  - **OpenAI (`openai`)**: defaults `gpt-6.2-sol` → `gpt-6.1-terra` → `gpt-6.3-astra` (+ 4.1 fallbacks)
  - **xAI Grok (`grok`)**: defaults `grok-4.7` → `grok-4.20-0309-reasoning` (+ Grok 3 fallbacks)
- **Chrome Built-in AI (`webai` — FREE On-Device Fallback, Zero App Download)**:
  - `gemini-nano` (Chrome Desktop Built-in Prompt API `LanguageModel` — out-of-process, zero tab hangs)
- **Server-Sponsored Free Tier (`server/services/freeTier.js`) & Instant Deterministic Brief (`shared/deterministicBrief.js`)**:
  - When `GEMINI_API_KEY` is configured on the server, zero-key visitors automatically get shared-cached `gemini-3.5-flash-lite` AI verdicts & chat (per-IP daily limit, unlimited with BYOK), backed by an instant 0 ms deterministic pilot brief on every device.

### Data Flow & Hard Invariants

1. **Site Discovery (`GET /api/sites` & `GET /api/search`)**: Validated via `parseCoordinates()` → Local-First 3-tier site discovery (`server/services/siteCatalog.js` over 2,360+ wind-verified launches in `server/data/sitesCatalog.json` imported via `npm run import:kmz -- <file.kmz>` → `ParaglidingEarth` / `OpenStreetMap Overpass` backup for uncovered regions) → single-request Open-Meteo multi-site weather batching (`getBatchWeather`) → site-local daylight flyability, gust spread, & wind shear analysis (`server/utils/windUtils.js`) → color-coded map markers (`GO` / `MARGINAL` / `NO_GO`).
2. **Site Forecast (`GET /api/forecast`)**: Open-Meteo 7-day hourly weather (`mph`, `timezone: 'auto'`, plus dewpoint, boundary layer height, CAPE, lifted index, & shortwave radiation) → per-hour/per-day soaring metrics (wind shear, LCL cloudbase, thermal top, CAPE) + site-local date indexing + either Track A (Cloud BYOK via `@google/genai` / Anthropic / OpenAI / Grok with fallback chains) or Track B (Client-Side WebAI via `aiOrchestrator.js`).
3. **Morning Brief (`GET /api/brief`)**: Regional site comparison using wind-direction-aware deterministic scoring (`buildRuleBasedRegionalBrief`) enhanced by Cloud BYOK or Client WebAI, deep-linking to `/?search=<siteName>` on the map.
4. **Conversational Flight Advisor & Gemini Live Voice**:
   - **Text Chat**: Track A (`POST /api/chat/stream` SSE real-time tool status + token streaming and `POST /api/chat` JSON fallback across all cloud providers) or Track B (`runLocalChatAgent` via Chrome Built-in Gemini Nano).
   - **Gemini Live Voice (`POST /api/live/session` + `POST /api/live/tool`)**: Real-time bidirectional WebRTC voice co-pilot (`gemini-live-1` default + `gemini-live-duplex-1` preview) using `v1beta` interaction-scoped ephemeral `auth_tokens`, live SkyPilot tool calling over the DataChannel, 60 FPS Web Audio FFT Muse reactive avatar (`SkyPilotAvatar.jsx`), rolling 3-row captions, and `mode: "immediate"` text barge-in.

### Caching

- Sites (`server/services/cache.js`): **1 hour**
- Weather (`server/services/cache.js`, keyed by `lat,lng,models,forecastDays`): **10 minutes**
- AI weekly verdicts (`server/services/aiVerdict.js`, bounded `NodeCache`, `maxKeys: 500`): **6 hours** (plus client `localStorage` for WebAI)
