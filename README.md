# 🪂 SkyPilot v12 — AI Paragliding Flight Cockpit

SkyPilot is a full-stack AI-powered paragliding decision platform built with the **Stratosphere Dusk** (dark default) and **Alpine Horizon** (sunlight light) aviation design system. It combines multi-model Open-Meteo forecasts (`HRRR 3km`, `ECMWF 9km`, `GFS 13km`, `ICON`), 9-level pressure-altitude Windgrams & Emagrams, live NOAA METAR ground-truth observations, resilient 3-tier launch discovery (2,360+ verified launches), and **Cloud BYOK / Chrome Built-in Gemini Nano / Gemini Live WebRTC Voice** to deliver instant **GO / MARGINAL / NO-GO** flight calls.

## 📸 Screenshots & Walkthrough

| Map View & Controls | Forecast & Model Selection |
|----------|----------------------------|
| <img src="docs/assets/map.png" alt="Map View" width="400"/> | <img src="docs/assets/demo.webp" alt="Forecast Selection" width="400"/> |
| **Site Lookup & Detailed Forecast** | **Conversational Agent** |
| <img src="docs/assets/forecast_demo.webp" alt="Site Lookup" width="400"/> | <img src="docs/assets/chat.png" alt="Chat Interface" width="400"/> |

---

## 🚀 Key v12 Features

- **Canonical Spot Flight Cockpit (`/spot/:id?day=&model=`):** Shareable per-launch URLs (`GET /api/sites/:id`) featuring a **Top-Hero AI Command Brief + Inline Ask SkyPilot** bar, **Windy-Style Multi-Day Meteogram** (`mph`, `°F`, dashed gust envelope, gliding reticle & `▶ Play Timeline`), **360° Tactical Wind Compass**, **9-Level Interactive Windgram (`Thermals | Wind`) + Live Emagram Sounding**, Multi-Model Consensus (`HRRR`, `ECMWF IFS 0.25°`, `GFS`, `ICON`), and a **Live NOAA METAR Reality Pill** (`GET /api/observations`).
- **Live Map View (`/`) & Pilot Dashboard (`/dashboard` · `/brief`):** Full-bleed interactive map with **Directional Launch Compass Pins**, a floating **Time-Travel Scrubber** (`Now` → `Day 4`), `/?site=:id` URL sync, desktop floating & mobile **Vaul** swipeable `QuickLookFlightCard`, plus a 6:30 AM **Pilot Dashboard** with Top Pick Hero, regional NOAA METAR pulse, and a clickable 5-Day Outlook Matrix.
- **Floating Command Dock & `⌘K` Command Palette:** Spring-animated `TopCommandDock` (`motion/react` `layoutId`), instant `⌘K` launch search & quick jumps, and an editorial `/welcome` showcase.
- **SkyPilot AI Co-Pilot & 60 FPS Live Voice (`/chat`):** `affectUI` ergonomics with collapsible Tool Execution Trace pills, Generative UI Inline Flight Cards (`Open Cockpit →`), and real-time **Gemini Live WebRTC Voice** (`LiveVoiceStage` + 60 FPS Muse reactive FFT orb + Floating Live Telemetry Card).
- **Streamlined 3-Tab Settings & Live PWA Updates:** Native `<dialog>` with Radix Tabs (**Pilot Profile** P1–P4 safety envelope, **Key-Only AI Engine** with automatic model routing + Chrome Gemini Nano, and **Display & Updates** with Stratosphere Dusk / Alpine Horizon switcher, startup screen preference, and live Sonner PWA update detection on tab focus, wake, online, and every 3 min).
- **Self-Hosted Aviation Typography:** Zero-latency offline-ready variable fonts (`Plus Jakarta Sans`, `Inter`, `JetBrains Mono` with `tabular-nums slashed-zero`) bundled directly in the PWA.

---

## 🤖 Supported AI Models

| Track | Provider | Models | Cost / Key |
| :--- | :--- | :--- | :--- |
| **Gemini Live Voice** | **Google Gemini Live (`v1beta` WebRTC)** | `gemini-live-1` (Stable default, 20 free sessions/day) + `gemini-live-duplex-1` (Preview) with 60 FPS Muse reactive avatar & live tool calling | Free Tier / BYOK |
| **Cloud AI (Default)** | **Google Gemini** | **Auto-routed** (`gemini-3.5-flash-lite` default + smart fallback chain) | Free Tier / BYOK |
| **Cloud AI** | **Anthropic Claude** | **Auto-routed** (`claude-sonnet-5-6`, `claude-haiku-5-5`, `claude-opus-5-6`) | BYOK |
| **Cloud AI** | **OpenAI GPT** | **Auto-routed** (`gpt-6.2-sol`, `gpt-6.1-terra`, `gpt-6.3-astra`) | BYOK |
| **Cloud AI** | **xAI Grok** | **Auto-routed** (`grok-4.7`, `grok-4.20-0309-reasoning`) | BYOK |
| **Local AI (FREE)** | **Chrome Built-in AI** | `gemini-nano` (Chrome Desktop native out-of-process Prompt API) | **FREE · Built-in · No Key** |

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
npm run check     # Runs 11 static & contract guardrails (catalog, CSS tokens, safety, SSE, styles, versions, v12 anti-slop)
npm run typecheck # Runs TypeScript compiler checks (tsc --noEmit) across shared/, core server, & e2e/
npm test          # Runs Node.js unit, Zod schema, safety & live HTTP route contract tests
npm run test:e2e  # Runs Playwright headless Chromium E2E regression tests (map, spot cockpit, dashboard, SSE chat, ⌘K, Settings)
npm run verify    # Runs guardrails + typecheck + tests + builds production Vite/PWA bundle
```

---

## 🏗️ Architecture Overview

```mermaid
flowchart TD
    UI["React v12 Cockpit (TopCommandDock / MapView / SpotPage / DashboardPage / ChatPage / WelcomePage)"]
    Shell["CommandPalette (⌘K) · 3-Tab SettingsModal · UpdateToast (Sonner)"]
    Shell --> UI

    UI -->|REST + SSE + WebRTC Live| Express["Express Backend (/api/sites/:id, /api/forecast, /api/observations, /api/chat/stream, /api/live)"]
    UI -->|Provider = webai| Orchestrator["Client AI Orchestrator (aiOrchestrator.js)"]

    Express --> Shared["Shared Contracts (shared/aiCatalog.js · weatherModels.js · pilotProfile.js)"]
    Express --> Weather["Open-Meteo (HRRR / ECMWF IFS 0.25° / GFS / ICON + 9-Level Sounding) & NOAA METAR"]
    Shared --> CloudAI["@google/genai · Anthropic Claude · OpenAI GPT · xAI Grok"]

    Orchestrator --> Nano["Chrome Built-in AI (Gemini Nano Prompt API)"]
```

### Local-First 3-Tier Site Discovery & Site Dossiers (`server/services/siteCatalog.js` & `server/tools/getSites.js`)
1. **Tier 1 — Local Verified Launch Catalog & Site Guides (`server/data/sitesCatalog.json` + lazy-loaded `server/data/siteGuides.json`, ~1–2 ms):** 2,360+ wind-verified launches with granular sub-launches (e.g., Ed Levin `300` / `600` / `1750`, Mussel Rock `Walker's` / `Lemmings` / `Tomcat`), 16-point compass wind arcs + explicit `favorableDirections`, elevations, nearest LZ vertical drop, radio frequencies, access types, XC site records, and full cleaned local pilot guides. Extendable anytime via `npm run import:kmz -- <file.kmz>` and AI-enrichable for structured `hazards[]`, `airspace[]`, `minRating`, and `windNuances` via `npm run enrich:sites -- --min-flights=10 --limit=200`.
2. **Tier 2 — ParaglidingEarth GeoJSON API (Backup):** Automatically queried for uncovered regions whenever online (with fast timeout & circuit breaker).
3. **Tier 3 — OpenStreetMap Overpass API (Backup):** Queries `sport=free_flying` launches for regions outside the local catalog without fabricating wind directions (`windDirectionsKnown: false` capped at `MARGINAL`).
