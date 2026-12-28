# 🪂 SkyPilot — AI Paragliding Assistant

SkyPilot is a full-stack AI-powered paragliding conditions advisor. It helps pilots evaluate whether conditions are safe to fly at paragliding sites near them. By combining real-time multi-altitude weather data from Open-Meteo, resilient 3-tier launch site discovery, and your choice of **Cloud BYOK LLMs (Gemini Helium default with smart Neon & Flash-Lite fallback, Claude, GPT, Grok)** or **100% Free On-Device Browser AI (WebGPU Qwen 3)**, SkyPilot provides clear **GO / MARGINAL / NO-GO** assessments, interactive maps, and conversational advice.

## 📸 Screenshots & Walkthrough

| Map View & Controls | Forecast & Model Selection |
|----------|----------------------------|
| <img src="docs/assets/map.png" alt="Map View" width="400"/> | <img src="docs/assets/demo.webp" alt="Forecast Selection" width="400"/> |
| **Site Lookup & Detailed Forecast** | **Conversational Agent** |
| <img src="docs/assets/forecast_demo.webp" alt="Site Lookup" width="400"/> | <img src="docs/assets/chat.png" alt="Chat Interface" width="400"/> |

---

## 🚀 Key Features

- **Resilient 3-Tier Site Discovery:** Automatically discovers free-flight launches via ParaglidingEarth, OpenStreetMap Overpass API (`sport=free_flying`), and a curated global launch catalog (`server/data/fallbackSites.json`) so the map never fails even if an upstream directory is under maintenance.
- **Modern AI Model Studio (Cloud-First with Live Model Discovery + Free Local AI Fallback):**
  - **☁️ Cloud AI (Default · Auto-Synced Models):** Connect your own API key for Google Gemini (Free Tier), Anthropic Claude, OpenAI GPT, or xAI Grok. SkyPilot queries each provider's live `/models` endpoint (`POST /api/models`) so newly released models show up automatically with zero redeploys, plus a custom model ID option and automatic fallback chains. Keys stay strictly in your browser's `localStorage`.
  - **🟢 Local Browser AI (FREE Fallback):** Zero-key, private GPU inference via `@mlc-ai/web-llm`, intentionally curated to **2 high-capability models** (**`Qwen 3 4B`** for most laptops and **`Qwen 3 8B`** for Apple Silicon / discrete GPUs) so safety verdicts stay reliable without confusing choices.
- **Per-Site Batched Weather & Soaring Meteorology:** Queries Open-Meteo in a single batched coordinate request (`getBatchWeather`) so every map pin gets true site-local wind, gusts, direction, and shear risk. Detailed forecasts surface **vertical wind shear** (surface vs 262ft/591ft AGL speed delta & directional shift), **LCL cloudbase** (with fog risk alerts), **thermal ceiling (boundary layer height)**, and **CAPE overdevelopment risk**, alongside an interactive hourly timeline and 7-day heatmap.
- **Favorites & Morning Brief:** Star your favorite paragliding sites and receive a regional morning briefing ranking nearby sites for the day.
- **Real-Time Streaming AI Chat (`POST /api/chat/stream`):** Ask questions like *"Can I fly Mussel Rock today?"* or *"When is the best window this week?"* with live tool-step status updates and SSE token streaming powered by the official `@google/genai` SDK, Anthropic Claude, OpenAI GPT, xAI Grok, or on-device WebGPU.

---

## 🤖 Supported AI Models

| Track | Provider | Models | Cost / Key |
| :--- | :--- | :--- | :--- |
| **Gemini Live Voice** | **Google Gemini Live (`v1beta` WebRTC)** | `gemini-live-1` (Stable default, 20 free sessions/day) + `gemini-live-duplex-1` (Preview) with 60 FPS Muse reactive avatar & live tool calling | Free Tier / BYOK |
| **Cloud AI (Default)** | **Google Gemini** | **Auto-synced live** (recommended: `gemini-3.5-flash-lite`, smart fallback: `gemini-3.8-flash` → `gemini-helium` → `gemini-3.1-flash-lite` → `gemini-2.5-flash`) | Free Tier / BYOK |
| **Cloud AI** | **Anthropic Claude** | **Auto-synced live** (defaults: `claude-sonnet-5-6`, `claude-haiku-5-5`, `claude-opus-5-6`) | BYOK |
| **Cloud AI** | **OpenAI GPT** | **Auto-synced live** (defaults: `gpt-6.2-sol`, `gpt-6.1-terra`, `gpt-6.3-astra`) | BYOK |
| **Cloud AI** | **xAI Grok** | **Auto-synced live** (defaults: `grok-4.7`, `grok-4.20-0309-reasoning`) | BYOK |
| **Local AI (Fallback)** | **WebLLM (WebGPU)** | Curated to 2 capable models: `Qwen 3 4B` (★ Recommended), `Qwen 3 8B` (Pro GPU) | **FREE · Cached Locally · No Key** |

---

## 🛠️ Developer Setup

This project uses a monorepo structure with a **React (Vite + PWA)** frontend and a **Node.js (Express)** backend.

### Prerequisites
- Node.js (v18+)
- Modern browser (Chrome/Edge 113+ recommended for WebGPU / Built-in AI)

### 1. Install Dependencies

```bash
npm install
cd server && npm install
cd ../client && npm install
```

### 2. Run the Development Servers

From the project root:

```bash
npm run dev
```

- **Frontend Application:** `http://localhost:5173`
- **Backend API:** `http://localhost:3001`

### 3. Run Guardrails, TypeScript, Tests & E2E Verification

```bash
npm run check     # Runs 10 static & contract guardrails (catalog, CSS tokens, safety, SSE, styles, versions)
npm run typecheck # Runs TypeScript compiler checks (tsc --noEmit) across shared/, core server, & e2e/
npm test          # Runs Node.js unit, Zod schema, safety & live HTTP route contract tests
npm run test:e2e  # Runs Playwright headless Chromium E2E regression tests (map, forecast, SSE chat, resize, AI Studio)
npm run verify    # Runs guardrails + typecheck + tests + builds production Vite/PWA bundle
```

---

## 🏗️ Architecture Overview

```mermaid
flowchart TD
    UI["React UI (MapView / SiteForecast / ChatDrawer / BriefPage)"]
    Studio["SettingsModal: AI Model Studio"]
    Studio --> UI

    UI -->|Track A: Cloud BYOK Headers & SSE| Express["Express Backend (/api/forecast, /api/chat/stream, /api/brief, /api/models)"]
    UI -->|Track B: Provider = webai| Orchestrator["Client AI Orchestrator (aiOrchestrator.js)"]

    Express --> Catalog["Single-Source AI Catalog (shared/aiCatalog.js)"]
    Catalog --> Gemini["@google/genai (Gemini Helium + Smart Neon / Flash-Lite Fallback)"]
    Catalog --> OtherCloud["Claude / OpenAI GPT / xAI Grok + Live /models"]

    Orchestrator --> Engine["WebAI Engine (webAiEngine.js)"]
    Engine -->|WebGPU Worker| WebLLM["@mlc-ai/web-llm (Qwen 3 4B / Qwen 3 8B)"]
```

### Local-First 3-Tier Site Discovery & Site Dossiers (`server/services/siteCatalog.js` & `server/tools/getSites.js`)
1. **Tier 1 — Local Verified Launch Catalog & Site Guides (`server/data/sitesCatalog.json` + lazy-loaded `server/data/siteGuides.json`, ~1–2 ms):** 2,360+ wind-verified launches with granular sub-launches (e.g., Ed Levin `300` / `600` / `1750`, Mussel Rock `Walker's` / `Lemmings` / `Tomcat`), 16-point compass wind arcs + explicit `favorableDirections`, elevations, nearest LZ vertical drop, radio frequencies, access types, XC site records, and full cleaned local pilot guides. Extendable anytime via `npm run import:kmz -- <file.kmz>` and AI-enrichable for structured `hazards[]`, `airspace[]`, `minRating`, and `windNuances` via `npm run enrich:sites -- --min-flights=10 --limit=200`.
2. **Tier 2 — ParaglidingEarth GeoJSON API (Backup):** Automatically queried for uncovered regions whenever online (with fast timeout & circuit breaker).
3. **Tier 3 — OpenStreetMap Overpass API (Backup):** Queries `sport=free_flying` launches for regions outside the local catalog without fabricating wind directions (`windDirectionsKnown: false` capped at `MARGINAL`).
