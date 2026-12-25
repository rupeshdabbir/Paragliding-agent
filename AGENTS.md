# AGENTS.md — SkyPilot Agentic Engineering Guide

This repository is engineered for autonomous AI coding agents (Google Antigravity, Claude Code, Codex, Cursor). Follow these rules and contracts on every edit so vibe-coding changes never silently break production.

## 1. Quick Commands

```bash
# Run both frontend (:5173) and backend (:3001) in watch mode
npm run dev

# Run static & contract guardrails (<1s: catalog schema, CSS tokens, safety rules, versions)
npm run check

# Run backend unit, domain safety, & live HTTP route contract tests
npm test

# MANDATORY before finishing any task: guardrails + tests + production Vite/PWA build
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
5. **Version Parity**: Root `package.json`, `server/package.json`, and `client/package.json` MUST share the exact same version string.
6. **Zero Secrets in Git**: Never read, print, or modify `.env`, `.env.local`, or `server/.env` (only edit `.env.example`).

## 3. Project Architecture Map

- **`shared/` (Zero-Dependency ESM Contracts — imported by both `server/` & `client/`)**
  - `aiCatalog.js`: Canonical registry of all AI providers (`webai`, `gemini`, `anthropic`, `openai`, `grok`), models (`gemini-3.5-flash-lite`, `gemini-3.8-flash`, `Qwen2.5-3B-Instruct-q4f16_1-MLC`, `chrome-built-in`, etc.), and fallback chains.
  - `pilotProfile.js`: Canonical pilot profile schema, prompt calibration blocks, cache keys, and `formatSupportedWindDirections()`.
- **`server/` (Express Backend, port `3001` — see [`server/AGENTS.md`](./server/AGENTS.md))**
  - `routes/`: `sites.js`, `forecast.js`, `brief.js`, `weather.js`, `search.js`, `chat.js`, `validate.js`.
  - `tools/`: `getSites.js` (3-tier resilient site discovery), `getWeather.js` (Open-Meteo multi-altitude `mph`), `analyzeFlyingConditions.js`.
  - `services/`: `aiVerdict.js` (bounded `NodeCache` 7-day verdicts + regional brief), `gemini.js`, `cache.js`.
  - `utils/`: `windUtils.js` (deterministic flyability + gust spread engine), `aiClient.js` (multi-provider tool-calling + fallback chains), `validation.js`.
  - `test/skypilot.test.js`: Automated unit, domain safety, and live HTTP route contract suite.
- **`client/` (React + Vite + PWA Frontend, port `5173` — see [`client/AGENTS.md`](./client/AGENTS.md))**
  - `src/utils/aiHeaders.jsx` & `src/utils/analytics.js`: Client AI catalog wrapper, `localStorage` helpers, and unified PostHog wrapper.
  - `src/services/`: `webAiCapabilities.js`, `webAiEngine.js`, `aiOrchestrator.js`.
  - `src/workers/webLlmWorker.js`: Off-main-thread WebGPU worker (`@mlc-ai/web-llm`, excluded from initial PWA precache).
  - `src/components/ErrorBoundary.jsx`: Top-level crash guard wrapping all routes.
- **`scripts/guardrails.mjs` & `.github/workflows/ci.yml`**: Automated guardrail suite run on every `npm run verify` and every PR.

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
