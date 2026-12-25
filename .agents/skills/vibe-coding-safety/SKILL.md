---
name: vibe-coding-safety
description: Safety-first engineering workflow for vibe-coding changes in SkyPilot without introducing silent regressions, client/server contract drift, or safety bugs. Activate before starting any non-trivial feature, refactor, or UI/API change.
---

# SkyPilot Vibe-Coding Safety Playbook

Follow this checklist whenever vibe-coding features or refactors so the app stays rock-solid and nothing breaks silently.

## 1. Contract-First Edits
- **Never duplicate schemas or registries.** If a feature touches AI models, providers, pilot profiles, or wind direction formatting, edit `shared/aiCatalog.js` or `shared/pilotProfile.js` first so both `server/` and `client/` inherit the exact same types and property names.
- **Check exact field names** before reading properties across boundaries (`executionTarget`, `downloadSizeLabel`, `distanceFromSearch` in km, `windSpeedMph`, `gustsMph`, `certification`, `flyingStyle`, `wingType`, `experience`).

## 2. Safety & Reliability Non-Negotiables
- **Paragliding Safety**: Any LLM prompt (Cloud or WebAI) or rule-based engine MUST respect `windDirections` (`score >= 1` via `formatSupportedWindDirections()`), gust spread turbulence limits, and pilot certification level.
- **No Unhandled Express 4 Rejections**: Every `async (req, res)` route handler needs `try/catch` and `parseCoordinates()` / `parseBoundedNumber()` validation.
- **Site-Local Time**: Never use server/browser UTC dates (`new Date().toISOString().slice(0, 10)`) to index Open-Meteo local-timezone forecasts.
- **React Lifecycle Hygiene**: Always pair `useEffect` fetches with `AbortController` cleanup and avoid stale closures in debounced callbacks (`SiteSearch.jsx` pattern).

## 3. Regression Tests & Guardrails
- For every bug fixed or invariant added, add a unit or live-route test in `server/test/skypilot.test.js` (and if it's a static/structural invariant, add a check to `scripts/guardrails.mjs`).
- Run `npm run verify` before concluding. Never skip failing guardrail checks — fix the root cause.
