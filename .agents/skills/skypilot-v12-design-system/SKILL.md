---
name: skypilot-v12-design-system
description: SkyPilot v12 aviation design system, Stratosphere Dusk & Alpine Horizon color tokens, self-hosted variable typography, Tailwind v4 rules, Framer Motion spring choreography, and anti-slop guardrails.
---

# SkyPilot v12 Design System & Anti-Slop Guide

Use this skill whenever building or styling UI components, pages, charts, or overlays in SkyPilot v12.

## 1. Visual Identity — Stratosphere Dusk (Dark Default) & Alpine Horizon (Light)

- **Default Theme**: `'dark'` (**Stratosphere Dusk** — twilight indigo-navy `#070b16 / #0e1526 / #152038`), toggled 1-click to `'light'` (**Alpine Horizon** — crisp porcelain `#f2f5fb / #ffffff / #edf2f9`).
- **Always use 3-layer semantic CSS tokens** declared in `client/src/index.css` (and verified by `npm run check` Guardrail #5):
  - Surfaces: `--bg-canvas`, `--bg-surface`, `--bg-elevated`, `--bg-subtle`, `--bg-glass`
  - Borders: `--border-hairline`, `--border-strong`
  - Ink: `--text-primary`, `--text-secondary`, `--text-muted`
  - Brand & AI: `--accent`, `--accent-solid`, `--accent-soft`, `--accent-border`, `--ai-grad`
  - Flyability Status: `--go` / `--go-soft` / `--go-border`, `--marg` / `--marg-soft` / `--marg-border`, `--nogo` / `--nogo-soft` / `--nogo-border`
  - Windgram Thermal Ramp: `--th-stable`, `--th-neutral`, `--th-weak`, `--th-mod`, `--th-strong`
- **Aurora AI Accent Discipline**: Reserve `--ai-grad` (`linear-gradient(135deg, #38bdf8, #6366f1, #a855f7)`) for the tasteful 3px top hairline on `.ai-hero-card`, `✦` AI badges, and the Live Voice orb — never flood whole cards or pages with generic purple neon gradients.

## 2. Self-Hosted Pro Typography (0ms Offline PWA Load)

Imported once in `client/src/main.jsx` via `@fontsource-variable/*` — **never** add `@import url(...)` CDN font imports in `index.css`:
- **Display & Headings (`.font-display`)**: `'Plus Jakarta Sans Variable'` (`letter-spacing: -0.025em`)
- **Body & Briefs**: `'Inter Variable'` (`font-feature-settings: "cv02", "cv03", "cv04", "cv11"`, line-height `1.55`)
- **Aviation Telemetry & Charts (`.font-mono-tab`)**: `'JetBrains Mono Variable'` (`font-variant-numeric: tabular-nums slashed-zero`) — use on ALL speeds (`mph`), gusts, headings (`248°`), altitudes (`4,200 ft`), METAR codes, and Meteogram/Windgram columns.

## 3. Tailwind v4 & Surface Primitives

- `client/src/index.css` loads `@import "tailwindcss";` + `@theme` mappings.
- **CRITICAL CASCADE RULE**: Keep global resets (`*`, `html`, `body`, `h1..h6`) strictly inside `@layer base { ... }` — never write an unlayered `* { margin: 0; padding: 0; }`, which would override all Tailwind v4 `@layer utilities` (`p-*`, `m-*`, `mx-auto`, `space-y-*`).
- Reuse core surface primitives: `.sp-card`, `.sp-card-hover`, `.sp-elevated`, `.sp-glass`, `.ai-hero-card`, `.press` (`active:scale-[0.972]`).

## 4. Motion Choreography & Shared Shell Primitives

- Use `motion/react` (`motion.span` with `layoutId` spring pills, `AnimatePresence` modal transitions) and GPU-composited transforms only.
- Respect `prefers-reduced-motion: reduce` (globally enforced in `index.css`).
- **Floating Shell**: `TopCommandDock` (`client/src/components/TopCommandDock.jsx`, `z-[5000]`) + `CommandPalette` (`client/src/components/CommandPalette.jsx`, `⌘K` / `Ctrl+K`, `z-[9999]`, navigates to `/spot/:id`).
- **Live PWA Updates & Toasts**: `UpdateToast` (`client/src/components/UpdateToast.jsx`) mounts Sonner `<Toaster position="bottom-right" />`, synced with `data-theme`, and exports `checkForPwaUpdate()` and `toast`.
- **Interactive Primitives**: Use Radix UI (`@radix-ui/react-tabs`, `react-tooltip`, `react-popover`, `react-switch`) and `vaul` for mobile bottom sheets rather than hand-rolled accessible popovers/drawers.

## 5. Anti-Slop Checklist (Enforced by `npm run check`)

1. **No broken models**: NEVER reference dead `ecmwf_ifs04` in runtime client or server code — use `ecmwf_ifs025` / `shared/weatherModels.js`.
2. **No undefined CSS variables**: Every `var(--...)` in `client/src/` MUST be declared in `client/src/index.css`.
3. **No raw wind directions**: Always format workable directions via `formatSupportedWindDirections()` from `shared/pilotProfile.js` (score `0` = lee-side rotor).
4. **Canonical units**: Wind speeds are ALWAYS `mph` (never label mph as `km/h`).
5. **Frontend hygiene**: No `axios`, no `process.env`, no `window.location.href = '/...'` internal reloads, no mixing `inset` shorthand with `top`/`right`/`bottom`/`left` in React inline styles.
6. **Responsive 375px–1440px**: Every floating bar, dock, and chart container must fit cleanly on 375px viewports with zero horizontal page overflow.
