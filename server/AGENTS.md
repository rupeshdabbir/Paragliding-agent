# server/AGENTS.md — Backend Guardrails

Localized rules for all edits inside `server/`.

1. **Express 4 Async Safety**: Express 4 does not catch rejected promises. Every `async (req, res)` handler in `server/routes/*.js` MUST wrap its body in `try { ... } catch (err) { ... }` and return a clean JSON error.
2. **Coordinate & Query Validation**: Every route accepting `lat`/`lng` (`weather.js`, `sites.js`, `forecast.js`, `brief.js`) MUST validate via `parseCoordinates()` and clamp numeric parameters via `parseBoundedNumber()` from `server/utils/validation.js`.
3. **Site-Local Dates Only**: Open-Meteo returns local timestamps when queried with `timezone: 'auto'`. Always derive `today` from `weather.current?.time?.slice(0, 10)` (falling back to `hourly.times[0]?.slice(0, 10)`), NEVER `new Date().toISOString().slice(0, 10)`.
4. **Units & Safety**:
   - Open-Meteo is queried with `wind_speed_unit: 'mph'`. Never return or label wind speeds as `km/h`.
   - Use `getBatchWeather()` in `server/tools/getWeather.js` when fetching weather for multiple sites so each launch receives its own local forecast in one batched request.
   - Deterministic flyability scoring MUST go through `server/utils/windUtils.js` (`getSiteWindScore`, `isWindSpeedFlyable`, `computeWindShear`, `computeCloudbaseFt`, `computeThermalQuality`, `scoreFlyingConditions`) — including in `buildRuleBasedRegionalBrief()`.
5. **AI SDKs & Streaming**:
   - Google Gemini uses the official `@google/genai` SDK (`new GoogleGenAI({ apiKey })` in `server/utils/geminiClient.js`). Do not re-introduce the deprecated `@google/generative-ai` package.
   - `POST /api/chat/stream` emits SSE `status`, `chunk`, `done`, and `error` events and must keep `POST /api/chat` intact for JSON callers.
6. **Bounded Caching**: Never use unbounded global `new Map()` caches. Use `NodeCache` with explicit `stdTTL` and `maxKeys` (`server/services/cache.js`, `server/services/aiVerdict.js`, `server/services/modelDiscovery.js`).
7. **Single-Source Catalogs**: Import AI models from `server/config/aiCatalog.js` (which re-exports `shared/aiCatalog.js`) and pilot profile helpers from `shared/pilotProfile.js`.
8. **Test Isolation**: Keep `app.listen()` guarded by `process.env.NODE_ENV !== 'production' && process.env.NODE_ENV !== 'test'` in `server/index.js` so `server/test/skypilot.test.js` can bind ephemeral ports cleanly.
