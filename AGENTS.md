# AGENTS.md — SkyPilot Agentic Engineering Guide

This repository is engineered for autonomous AI coding agents (Google Antigravity, Claude Code, Codex, Cursor). Follow these rules and contracts on every edit so vibe-coding changes never silently break production.

## 1. Quick Commands

```bash
# Run both frontend (:5173) and backend (:3001) in watch mode
npm run dev

# Run static & contract guardrails (<1s: catalog schema, CSS tokens, safety rules, versions, SSE/style checks)
npm run check

# Run TypeScript type-checking across shared/, core server contracts, and E2E tests
npm run typecheck

# Run backend unit, domain safety, Zod contract, & live HTTP route tests
npm test

# Run headless Chromium Playwright E2E regression tests (map, forecast, SSE chat, DevTools resize, AI Studio)
npm run test:e2e

# MANDATORY before finishing any task: guardrails + typecheck + tests + production Vite/PWA build
npm run verify
```

## 2. Hard Invariants (NEVER Break These)

1. **Single Source of Truth (`shared/`)**:
   - All AI providers, models, fallback chains, and WebAI specs live ONLY in `shared/aiCatalog.js` (re-exported by `server/config/aiCatalog.js` and `client/src/utils/aiHeaders.jsx`).
   - All pilot profile options, labels, threshold guidance, and `formatSupportedWindDirections()` live ONLY in `shared/pilotProfile.js`.
2. **Paragliding Safety First**:
   - NEVER pass raw `Object.keys(site.windDirections)` to an LLM — `0` means unworkable / lee-side rotor. Always use `formatSupportedWindDirections()`.
   - All wind speeds are normalized to **mph** (Open-Meteo `wind_speed_unit: 'mph'`). Never label mph values as `km/h`.
   - Always derive "today" from Open-Meteo's site-local `current.time.slice(0, 10)` (never server UTC `new Date().toISOString().slice(0, 10)`).
3. **Express 4 Safety**: Every `async (req, res)` route handler MUST wrap its body in `try/catch` and validate coordinates via `parseCoordinates()` in `server/utils/validation.js`.
4. **Frontend Discipline**: No `axios`, no `process.env`, no `window.location.href = '/...'` internal reloads, and every `var(--...)` CSS token MUST be declared in `client/src/index.css`.
5. **Version Parity & Mandatory Changelog Bumps**: Root `package.json`, `server/package.json`, `client/package.json`, AND `shared/changelog.js` (`CURRENT_VERSION` + `CHANGELOG[0].version`) MUST share the exact same version string (enforced by Guardrail #6). **Every user-facing change MUST bump the version** (`minor` for incremental features/polish, `major` for big overhauls) via `npm run release:bump -- minor|major` AND prepend a matching public release entry to `CHANGELOG` in `shared/changelog.js`. Note: `hasUnseenRelease()` triggers the `"What's New"` popup toast and unseen top-bar pill strictly on **major** public bumps (`12.x → 13.0.0`), while minor releases remain cleanly recorded and browsable in `Settings` & `⌘K`. For internal/security patches that must stay hidden from public UI, pass `--silent` / `--private` (`npm run release:bump -- patch --silent`) to auto-prepend a `public: false` entry excluded from `getPublicChangelog()` & `hasUnseenRelease()`.
6. **Zero Secrets in Git**: Never read, print, or modify `.env`, `.env.local`, or `server/.env` (only edit `.env.example`).

## 3. Project Architecture Map

- **`shared/` (Zero-Dependency ESM Contracts — imported by both `server/` & `client/`)**
  - `aiCatalog.js`: Canonical registry of all AI providers (`gemini`, `anthropic`, `openai`, `grok`, `webai`), curated defaults (`gemini-3.5-flash-lite` default)/fallbacks, live-discovered model resolution, and Chrome Built-in AI (`gemini-nano`).
  - `weatherModels.js`: Single source of truth for verified Open-Meteo weather models (`auto` → `best_match`, `hrrr` → `gfs_hrrr`, `ecmwf` → `ecmwf_ifs025`, `gfs` → `gfs_global`, `icon` → `icon_seamless`), pressure-level definitions (9-level full + 4-level ECMWF), and legacy `ecmwf_ifs04` auto-migration.
  - `deterministicBrief.js`: Zero-dependency Instant Weather Brief generator (0 ms, offline-safe, pilot-calibrated fallback across all devices).
  - `changelog.js`: Canonical release notes & version contract (`CURRENT_VERSION`, `CHANGELOG`, `getPublicChangelog()`, `getLatestPublicRelease()`, `formatShortVersion()`, `hasUnseenRelease()`, plus `public: false` silent/security override), bumped via `npm run release:bump -- minor|major [--silent]`.
  - `pilotProfile.js`: Canonical pilot profile schema, prompt calibration blocks, cache keys, and `formatSupportedWindDirections()`.
  - `types.d.ts`: Canonical shared TypeScript interfaces (`tsc --noEmit` via root `tsconfig.json`), including `WeatherModelSpec`, `ObservationReport`, `VerticalProfile`, and `ModelConsensus`.
- **`server/` (Express Backend, port `3001` — see [`server/AGENTS.md`](./server/AGENTS.md))**
  - `schemas/contracts.js`: Runtime Zod schemas validating AI JSON verdicts, regional briefs, observations, vertical profiles, model consensus, and chat payloads.
  - `routes/`: `sites.js` (per-site batched weather + O(1) `GET /api/sites/:id` for shareable `/spot/:id` links), `forecast.js` (instant `?skipAi=1` multi-day meteogram, 9-level `verticalProfile`, parallel multi-model `consensus`, + decoupled async `POST /api/forecast/verdict`), `observations.js` (`GET /api/observations` live NOAA METAR ground-truth), `brief.js` (batched weather + cached regional brief), `weather.js`, `search.js`, `chat.js` (`POST /api/chat` + SSE `POST /api/chat/stream`), `live.js` (Gemini Live `v1beta` WebRTC ephemeral tokens `POST /api/live/session` + whitelisted tool bridge `POST /api/live/tool`), `validate.js`, `models.js` (live cloud model discovery).
  - `tools/`: `getSites.js` (Local-First 3-tier site discovery: instant verified `sitesCatalog.json` → ParaglidingEarth / OSM backup for uncovered regions), `getWeather.js` (Open-Meteo multi-altitude `mph`, 9-level pressure-level `getVerticalProfile`, 4-model `getModelConsensus`, & `getBatchWeather`), `analyzeFlyingConditions.js` (fast deterministic batched soaring/shear tool — never spawns nested LLM calls).
  - `services/`: `siteCatalog.js` (in-memory spatial + O(1) `getSiteById()` + multi-launch tokenized search over `server/data/sitesCatalog.json` + lazy-loaded `server/data/siteGuides.json`, extendable via `npm run import:kmz -- <file.kmz>` & `npm run enrich:sites`), `observations.js` (free keyless NOAA Aviation Weather METAR fetcher w/ 5-min cache, kt-to-mph conversion, and model-vs-actual delta), `freeTier.js` (optional server-sponsored `gemini-3.5-flash-lite` daily IP quota + shared cache), `aiVerdict.js` (bounded `NodeCache` 7-day verdicts + 2h regional brief cache, 10s per-model timeout), `modelDiscovery.js` (live `/models` discovery + ranking across all cloud providers), `gemini.js` (`@google/genai` SDK), `cache.js`.
  - `utils/`: `windUtils.js` (deterministic flyability, gust spread, vertical wind shear, LCL cloudbase, & CAPE/thermal engine), `aiClient.js` (unified `runWithSmartFallback`, `executeToolCall`, & multi-provider streaming adapters), `modelHealth.js` (per-key smart cooldown & free-tier adaptive fallback circuit breaker), `telemetry.js` (`x-request-id` + structured JSON logs), `geminiClient.js`, `validation.js`.
  - `test/skypilot.test.js`: Automated unit, domain safety, Zod contract, and live HTTP route suite.
- **`e2e/skypilot.spec.ts` & `playwright.config.mjs`**: Headless Chromium Playwright E2E regression tests (map + spot cockpit, dashboard, SSE chat, DevTools resize, ⌘K palette, 3-tab Settings `<dialog>`, zero console/page errors).
- **`client/` (React + Vite + Tailwind v4 + PWA Frontend, port `5173` — see [`client/AGENTS.md`](./client/AGENTS.md))**
  - **v12 Design System (`client/src/index.css`)**: Tailwind CSS v4 (`@tailwindcss/vite`), **Stratosphere Dusk** (Dark default) & **Alpine Horizon** (Light) 3-layer CSS tokens, self-hosted variable typography (`Plus Jakarta Sans`, `Inter`, `JetBrains Mono` via `@fontsource-variable/*`), Framer Motion (`motion/react`) spring choreography, Radix UI primitives, Vaul drawers, and Sonner live PWA update toasts.
  - `src/pages/`: `MapView.jsx` (`/` full-bleed map w/ directional launch compass pins, Time-Travel Scrubber, URL sync `/?site=:id`, and desktop/Vaul mobile `QuickLookFlightCard`), `SpotPage.jsx` (`/spot/:id?day=&model=` canonical flight cockpit), `DashboardPage.jsx` (`/dashboard` & `/brief` morning flight desk w/ Top Pick Hero, live NOAA METAR pulse, & 5-day outlook matrix), `ChatPage.jsx` (`/chat` affectUI co-pilot + Live Voice stage), `WelcomePage.jsx` (`/welcome` editorial product page).
  - `src/context/`: `ThemeContext.jsx` (dark default), `AppConfigContext.jsx` (unified client state for AI provider/model, favorites, & global modals).
  - `src/utils/aiHeaders.jsx` & `src/utils/analytics.js`: Client AI catalog wrapper, live model cache, `localStorage` helpers, and unified PostHog wrapper.
  - `src/services/`: `webAiCapabilities.js` (Chrome Built-in `LanguageModel` detection), `webAiEngine.js` (Chrome Gemini Nano Prompt API runner), `aiOrchestrator.js`.
  - `src/components/`: `TopCommandDock.jsx` (floating `layoutId` spring nav dock), `CommandPalette.jsx` (global `⌘K` search & jump palette), `UpdateToast.jsx` (Sonner live PWA update engine checked on visibility/focus/online/3-min), `SettingsModal.jsx` (adaptive 2-pane 4-tab Radix Tabs inside native `<dialog>`: Pilot Profile, AI Engine, Voice Co-Pilot, Display & Updates), `AiUpsellModal.jsx` (context-aware AI unlock modal with 1-click Chrome Gemini Nano detection + Cloud BYOK), `WhatsNewModal.jsx` (dynamic release notes showcase driven by `shared/changelog.js`), `CockpitTour.jsx` (dismissible welcome & 4-stop SVG spotlight tour), `AIModelStudio.jsx`, `PilotProfileModal.jsx`, `SkyPilotLogo.jsx`, `SkyPilotLoader.jsx`, `ChatPanel.jsx` (affectUI tool traces + Generative Flight Cards), `ErrorBoundary.jsx`, `spot/` (`AiCommandBrief`, `WindyMeteogram`, `TacticalCompass`, `VerticalProfile`, `SiteLiveHub`), `live/` (`SkyPilotAvatar` 60 FPS multi-state paragliding canvas, `LiveVoiceStage` WebRTC voice cockpit + floating telemetry card), `map/` (`MapHelpers`, `QuickLookFlightCard`, `ChatDrawer`, `RadiusFilterControl`), and `forecast/` (`SiteGuideCard`).
- **`scripts/guardrails.mjs` & `.github/workflows/ci.yml`**: 11 automated guardrails (including v12 design-system & `ecmwf_ifs04` anti-slop checks) run on every `npm run verify` and every PR.

## 4. Vibe-Coding Workflow

1. **Check relevant skills** in `.agents/skills/` before editing a domain area:
   - `vibe-coding-safety` — Safe change protocol & anti-regression rules.
   - `dev-and-verify` — Verification commands & smoke checks.
   - `ai-provider-integration` — Adding Cloud or WebAI models in 1 file (`shared/aiCatalog.js`).
   - `paragliding-domain-rules` — Exact wind/gust/spread thresholds & caching conventions.
   - `frontend-ui-architecture` — CSS tokens, themes, Leaflet map/portal rules, PWA chunking.
   - `pr-documentation` — Keeping docs and monorepo package versions synced.
2. **Edit contracts first** (`shared/`), then implement backend/frontend changes.
3. **Add or update tests** in `server/test/skypilot.test.js` for any new rule, route, or bug fix.
4. **Run `npm run verify`** and confirm 0 guardrail failures, 0 test failures, and a clean Vite build before finishing.
