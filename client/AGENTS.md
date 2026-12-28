# client/AGENTS.md — Frontend Guardrails

Localized rules for all edits inside `client/`.

1. **Native `fetch()` Only**: Never import `axios` in `client/src/` (it is only installed in `server/`). Always wire `AbortController` cleanup into `useEffect` fetch hooks (`SpotPage.jsx`, `DashboardPage.jsx`, `MapView.jsx`) to stay React 19 StrictMode-safe.
2. **Vite Env & Routing**:
   - Use `import.meta.env.VITE_*`, never `process.env`.
   - Use React Router `useNavigate()` / `<NavLink>`, never `window.location.href = '/...'` for internal routes.
   - Use `trackEvent()` from `src/utils/analytics.js` instead of importing `posthog-js` directly in components.
3. **Shared AI & Pilot Contracts**:
   - Import model metadata from `src/utils/aiHeaders.jsx` (backed by `shared/aiCatalog.js`). Canonical fields are `executionTarget` (`'client-webgpu' | 'client-builtin' | 'server-cloud'`), `downloadSizeLabel`, `downloadSizeMB`, and `vramRequiredMB`.
   - Import pilot profile and wind direction helpers from `shared/pilotProfile.js` (`formatSupportedWindDirections()`, `formatCompactPilotLabel()`, `getPilotThresholdGuidance()`).
4. **Design Tokens & Dark/Light Mode**:
   - Every `var(--...)` token referenced in JSX or CSS MUST be declared in `client/src/index.css` for BOTH `:root` (dark) and `:root[data-theme="light"]`.
   - Keep `color-scheme: dark` on `:root` and `color-scheme: light` on `:root[data-theme="light"]` so native controls and scrollbars match the active theme.
5. **Modular UI Components**:
   - Keep `MapView.jsx`, `SpotPage.jsx`, and `DashboardPage.jsx` as thin orchestrators delegating focused UI concerns to `src/components/map/*` (`MapHelpers`, `QuickLookFlightCard`, `ChatDrawer`, `RadiusFilterControl`), `src/components/spot/*` (`AiCommandBrief`, `WindyMeteogram`, `TacticalCompass`, `VerticalProfile`, `SiteLiveHub`), `src/components/live/*` (`SkyPilotAvatar`, `LiveVoiceStage`), and `src/components/forecast/SiteGuideCard.jsx`.
   - Keep `SettingsModal.jsx`, `AiUpsellModal.jsx`, and `WhatsNewModal.jsx` on the native `<dialog>` element (`showModal()` / `closedby="any"` + Escape/backdrop fallback), `CockpitTour.jsx` as the dismissible first-visit welcome/spotlight tour, and `AIModelStudio.jsx` as the unified key-only provider setup.
6. **PWA Bundle Hygiene**:
   - Keep `@mlc-ai/web-llm` isolated in its own async chunk (`web-llm`) and `webLlmWorker.js`, excluded from Workbox initial precache (`globIgnores` in `client/vite.config.js`), so first-visit downloads stay lean (<1 MB).
7. **Crash Resilience**: Keep routes wrapped in `ErrorBoundary.jsx` in `src/App.jsx`.
