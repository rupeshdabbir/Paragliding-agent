---
name: dev-and-verify
description: Runs automated guardrails, unit & live route contract tests, API smoke tests, and production Vite builds to verify SkyPilot changes end-to-end. Use whenever modifying shared contracts, backend tools/routes, AI adapters, or frontend components.
---

# SkyPilot Development & Verification Skill

Use this skill to verify ANY code change in the SkyPilot monorepo before completing a task or opening a PR.

## 1. Mandatory Full Verification Command

From the repository root, run:

```bash
npm run verify
```

This runs three sequential gates:
1. **`npm run check`** (`scripts/guardrails.mjs`): Validates AI catalog schema, client/server single-source parity, paragliding safety rules, forbidden frontend patterns, CSS design token parity, monorepo version parity, Express 4 route `try/catch` + coordinate validation, and public PWA assets.
2. **`npm test`** (`server/test/skypilot.test.js`): Runs Node.js unit tests, domain safety tests (gust spread, rotor rejection, pilot profile helpers), validation tests, 3-tier site discovery tests, and live Express HTTP route contract tests on an ephemeral port.
3. **`npm run build`** (`client` Vite + PWA build): Verifies all ESM/JSX imports, WebWorkers, manual chunks, and Workbox precache output (confirming `web-llm` stays excluded from initial precache).

## 2. Fast Feedback Loop During Editing

- Run `npm run check` (< 1s) after editing `shared/`, `server/routes/`, `client/src/index.css`, or `package.json`.
- Run `npm test` (~2.5s) after editing backend tools, wind rules, or routes.

## 3. Live API Smoke Verification (Optional Extended Check)

When modifying external API integrations (`getSites.js`, `getWeather.js`, `search.js`), you can run a live smoke check:

```bash
PORT=3099 node server/index.js &
SERVER_PID=$!
sleep 2

curl -sf http://localhost:3099/api/health
curl -sf "http://localhost:3099/api/sites?lat=37.66&lng=-122.49&distance=50" | head -c 400
curl -sf "http://localhost:3099/api/forecast?lat=37.6669&lng=-122.4939&siteName=Mussel%20Rock" | head -c 400
curl -sf "http://localhost:3099/api/brief?lat=37.66&lng=-122.49" | head -c 400

kill $SERVER_PID
```
