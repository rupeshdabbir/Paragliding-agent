---
name: frontend-ui-architecture
description: Reference for SkyPilot's React/Vite frontend architecture, CSS design tokens, dark/light theme contract, Leaflet map/portal z-index layers, analytics wrapper, and PWA/WebLLM chunk isolation. Use when building or editing frontend components, pages, or styles.
---

# SkyPilot Frontend UI & Architecture Guide

Use this skill when modifying `client/src/` components, pages, CSS tokens, or Vite/PWA configuration.

## 1. Design Tokens & Dual Theme (`client/src/index.css`)
- All UI colors, surfaces (`--color-surface-1` through `--color-surface-4`, `--color-surface-overlay`), elevations (`--color-elevation-sm/md/lg`), and status tokens (`--color-go`, `--color-marginal`, `--color-no-go`) are defined in `client/src/index.css` for both `:root` (dark) and `:root[data-theme="light"]`.
- **Rule**: Every `var(--...)` token you use MUST exist in `client/src/index.css` (`npm run check` fails on undefined CSS variables).
- Keep `color-scheme: dark` on `:root`, `color-scheme: light` on `:root[data-theme="light"]`, and `<meta name="color-scheme" content="dark light" />` in `client/index.html` so native controls and scrollbars stay themed.
- Fonts (`Inter`, `Space Grotesk`) are loaded once via `<link>` in `client/index.html` — never add duplicate `@import url(...)` in `index.css`.

## 2. Routing, Portals & Z-Index Layering
- **Navigation**: Always use React Router (`useNavigate()`, `<NavLink>`), never `window.location.href = '/...'`. Deep-linking to a site on the map uses `/?search=<siteName>`, handled in `MapView.jsx`.
- **Navbar Search Portal**: `Navbar.jsx` renders `#navbar-portal-target`; `MapView.jsx` portals `SiteSearch` and radius controls into it.
- **Z-Index Stack**:
  - Map overlays / chips: `1000–1400`
  - Desktop Forecast panel: `2000`
  - Desktop Chat drawer: `2500`
  - Dropdowns / Desktop Chat tab: `3000`
  - Mobile FAB / Bottom sheet: `3500–4100`
  - Fixed Navbar: `5000`
  - Mobile full-screen Chat drawer: `6000`
  - Modals (`SettingsModal`, `PilotProfileModal`, `OnboardingStepper`): `9999–99999` (rendered via `createPortal(..., document.body)`).

## 3. Analytics & Crash Resilience
- Track PostHog events via `trackEvent(name, props)` from `client/src/utils/analytics.js` (never mix static + dynamic `import('posthog-js')`).
- Keep all routes wrapped in `<ErrorBoundary>` (`client/src/components/ErrorBoundary.jsx`) inside `App.jsx`.

## 4. WebAI & PWA Bundle Isolation (`client/vite.config.js`)
- `@mlc-ai/web-llm` (~6 MB) MUST stay dynamically imported inside `webAiEngine.js` / `webAiCapabilities.js` and isolated into the `web-llm` + `webLlmWorker` chunks.
- Keep `globIgnores: ['**/webLlmWorker*.js', '**/web-llm*.js']` in Workbox config so first-visit PWA precaching remains `< 1 MB`.
