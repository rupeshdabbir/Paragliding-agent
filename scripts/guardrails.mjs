#!/usr/bin/env node
/**
 * SkyPilot Automated Vibe-Coding Guardrails (`npm run check`)
 *
 * Fast, deterministic static & contract checks that prevent silent drift,
 * safety regressions, broken CSS tokens, and bundle/route footguns.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AI_MODELS, AI_PROVIDERS, PROVIDER_MODELS } from '../shared/aiCatalog.js';
import { formatSupportedWindDirections } from '../shared/pilotProfile.js';
import { CURRENT_VERSION, CHANGELOG } from '../shared/changelog.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const failures = [];
const warnings = [];

function fail(check, message) {
    failures.push(`[FAIL] ${check}: ${message}`);
}

function warn(check, message) {
    warnings.push(`[WARN] ${check}: ${message}`);
}

function walkFiles(dir, exts) {
    const out = [];
    if (!fs.existsSync(dir)) return out;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'dev-dist') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            out.push(...walkFiles(full, exts));
        } else if (exts.some((ext) => entry.name.endsWith(ext))) {
            out.push(full);
        }
    }
    return out;
}

function rel(filePath) {
    return path.relative(ROOT, filePath);
}

// 1. Shared AI Catalog Schema Integrity
(() => {
    const check = 'AI Catalog Schema';
    for (const [id, model] of Object.entries(AI_MODELS)) {
        if (model.id !== id) fail(check, `Model key "${id}" does not match model.id "${model.id}"`);
        if (!AI_PROVIDERS[model.providerId]) fail(check, `Model "${id}" references unknown providerId "${model.providerId}"`);
        if (!['server-cloud', 'client-webgpu', 'client-builtin'].includes(model.executionTarget)) {
            fail(check, `Model "${id}" has invalid executionTarget "${model.executionTarget}"`);
        }
        if (!model.name || !model.description) {
            fail(check, `Model "${id}" is missing required name or description`);
        }
        if (model.executionTarget === 'client-webgpu') {
            if (!model.downloadSizeLabel || typeof model.downloadSizeMB !== 'number' || typeof model.vramRequiredMB !== 'number') {
                fail(check, `WebGPU model "${id}" must define downloadSizeLabel, downloadSizeMB, and vramRequiredMB`);
            }
        }
    }

    for (const [providerId, provider] of Object.entries(AI_PROVIDERS)) {
        if (!AI_MODELS[provider.defaultModel]) {
            fail(check, `Provider "${providerId}" defaultModel "${provider.defaultModel}" is not in AI_MODELS`);
        }
        for (const mId of provider.fallbackChain || []) {
            if (!AI_MODELS[mId]) {
                fail(check, `Provider "${providerId}" fallbackChain entry "${mId}" is not in AI_MODELS`);
            }
        }
        if (!PROVIDER_MODELS[providerId] || PROVIDER_MODELS[providerId].length === 0) {
            fail(check, `Provider "${providerId}" has no visible picker models in PROVIDER_MODELS`);
        }
    }

    // Product UX guardrail: keep Local WebAI curated to <= 2 high-capability models
    if ((PROVIDER_MODELS.webai || []).length > 2) {
        fail(check, `PROVIDER_MODELS.webai must contain at most 2 curated local models (found ${PROVIDER_MODELS.webai.length})`);
    }
})();

// 2. Single Source of Truth & Known Drift Regressions
(() => {
    const check = 'Client/Server Drift Guard';
    const serverCatalogSrc = fs.readFileSync(path.join(ROOT, 'server/config/aiCatalog.js'), 'utf-8');
    const clientCatalogSrc = fs.readFileSync(path.join(ROOT, 'client/src/utils/aiHeaders.jsx'), 'utf-8');

    if (!serverCatalogSrc.includes('shared/aiCatalog.js')) {
        fail(check, 'server/config/aiCatalog.js must re-export from shared/aiCatalog.js');
    }
    if (!clientCatalogSrc.includes('shared/aiCatalog.js')) {
        fail(check, 'client/src/utils/aiHeaders.jsx must import from shared/aiCatalog.js');
    }

    const clientFiles = walkFiles(path.join(ROOT, 'client/src'), ['.js', '.jsx']);
    for (const file of clientFiles) {
        const src = fs.readFileSync(file, 'utf-8');
        if (src.includes('.executionMode')) {
            fail(check, `${rel(file)} references ".executionMode" — canonical field in shared/aiCatalog.js is ".executionTarget"`);
        }
        if (/\bm\.downloadSize\b/.test(src)) {
            fail(check, `${rel(file)} references "m.downloadSize" — canonical field in shared/aiCatalog.js is "m.downloadSizeLabel" or "m.downloadSizeMB"`);
        }
    }
})();

// 3. Paragliding Safety Guard (Never Send Score-0 Rotor Wind Directions as Ideal)
(() => {
    const check = 'Paragliding Safety Guard';
    const sample = formatSupportedWindDirections({ N: 0, E: 0, W: 2, SW: 1 });
    if (sample.includes('N') || sample.includes('E') || !sample.includes('W (ideal)') || !sample.includes('SW (marginal)')) {
        fail(check, `formatSupportedWindDirections leaked unworkable directions: "${sample}"`);
    }

    const orchPath = path.join(ROOT, 'client/src/services/aiOrchestrator.js');
    const orchSrc = fs.readFileSync(orchPath, 'utf-8');
    if (/Object\.keys\([^)]*windDirections/.test(orchSrc)) {
        fail(check, 'client/src/services/aiOrchestrator.js must use formatSupportedWindDirections() instead of raw Object.keys(windDirections)');
    }
})();

// 4. Forbidden Frontend Patterns
(() => {
    const check = 'Frontend Hygiene';
    const clientFiles = walkFiles(path.join(ROOT, 'client/src'), ['.js', '.jsx']);
    for (const file of clientFiles) {
        const src = fs.readFileSync(file, 'utf-8');
        if (/from\s+['"]axios['"]|import\(['"]axios['"]\)/.test(src)) {
            fail(check, `${rel(file)} imports axios — client must use native fetch()`);
        }
        if (/\bprocess\.env\b/.test(src)) {
            fail(check, `${rel(file)} references process.env — Vite client code must use import.meta.env`);
        }
        if (/window\.location\.href\s*=\s*[`'"]\//.test(src)) {
            fail(check, `${rel(file)} mutates window.location.href for internal navigation — use React Router useNavigate()`);
        }
    }
})();

// 5. CSS Design Token Parity
(() => {
    const check = 'CSS Token Parity';
    const cssPath = path.join(ROOT, 'client/src/index.css');
    const cssSrc = fs.readFileSync(cssPath, 'utf-8');
    const definedTokens = new Set([...cssSrc.matchAll(/(--[a-zA-Z0-9-_]+)\s*:/g)].map((m) => m[1]));

    const filesToCheck = [
        cssPath,
        ...walkFiles(path.join(ROOT, 'client/src'), ['.js', '.jsx']),
    ];

    for (const file of filesToCheck) {
        const src = fs.readFileSync(file, 'utf-8');
        const matches = src.matchAll(/var\(\s*(--[a-zA-Z0-9-_]+)\s*(?:,|\))/g);
        for (const m of matches) {
            const token = m[1];
            if (!definedTokens.has(token)) {
                fail(check, `${rel(file)} uses undefined CSS custom property "${token}" (not declared in client/src/index.css)`);
            }
        }
    }
})();

// 6. Monorepo & Changelog Version Parity
(() => {
    const check = 'Version Parity';
    const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'));
    const serverPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'server/package.json'), 'utf-8'));
    const clientPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'client/package.json'), 'utf-8'));

    if (rootPkg.version !== serverPkg.version || rootPkg.version !== clientPkg.version) {
        fail(
            check,
            `Version mismatch: root=${rootPkg.version}, server=${serverPkg.version}, client=${clientPkg.version}`
        );
    }
    if (CURRENT_VERSION !== rootPkg.version) {
        fail(
            check,
            `shared/changelog.js CURRENT_VERSION (${CURRENT_VERSION}) does not match root package.json version (${rootPkg.version})`
        );
    }
    if (!Array.isArray(CHANGELOG) || CHANGELOG.length === 0 || CHANGELOG[0]?.version !== rootPkg.version) {
        fail(
            check,
            `shared/changelog.js CHANGELOG[0].version (${CHANGELOG?.[0]?.version}) does not match root package.json version (${rootPkg.version})`
        );
    }
})();

// 7. Express Route Safety Guard
(() => {
    const check = 'Express Route Safety';
    const routeFiles = walkFiles(path.join(ROOT, 'server/routes'), ['.js']);
    const coordRoutes = new Set(['weather.js', 'sites.js', 'forecast.js', 'brief.js']);

    for (const file of routeFiles) {
        const src = fs.readFileSync(file, 'utf-8');
        const base = path.basename(file);
        if (src.includes('async (req, res)') && !src.includes('try {')) {
            fail(check, `${rel(file)} has an async Express 4 handler without try/catch`);
        }
        if (coordRoutes.has(base) && !src.includes('parseCoordinates')) {
            fail(check, `${rel(file)} must validate lat/lng using parseCoordinates() from server/utils/validation.js`);
        }
    }
})();

// 8. Public Assets & PWA Config Integrity
(() => {
    const check = 'Public Assets & PWA Guard';
    const requiredPublic = ['paraglider.svg', 'pwa-192x192.png', 'pwa-512x512.png'];
    for (const asset of requiredPublic) {
        if (!fs.existsSync(path.join(ROOT, 'client/public', asset))) {
            fail(check, `Missing required public asset client/public/${asset}`);
        }
    }
    const clientPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'client/package.json'), 'utf-8'));
    if (clientPkg.dependencies?.['@mlc-ai/web-llm']) {
        warn(check, 'Heavy @mlc-ai/web-llm dependency is present — prefer Chrome Built-in AI (gemini-nano) to avoid multi-GB downloads & tab hangs');
    }
})();

// 9. React Inline Style Shorthand/Longhand Collision Guard
(() => {
    const check = 'React Style Safety';
    const clientFiles = walkFiles(path.join(ROOT, 'client/src'), ['.js', '.jsx']);
    // Mixing `inset` shorthand with `top`/`right`/`bottom`/`left` longhands in the same React
    // style object causes style wiping when switching styles on resize (e.g., opening/closing DevTools).
    const insetWithLonghand = /\binset\s*:\s*[^,}\n]+,\s*(?:top|right|bottom|left)\s*:/;
    for (const file of clientFiles) {
        const src = fs.readFileSync(file, 'utf-8');
        if (insetWithLonghand.test(src)) {
            fail(check, `${rel(file)} mixes CSS shorthand "inset" with longhand top/right/bottom/left in an inline style — use explicit longhands or a CSS class`);
        }
    }
})();

// 10. SSE & Gemini Streaming Safety Guard
(() => {
    const check = 'Streaming Safety Guard';
    const chatRoute = fs.readFileSync(path.join(ROOT, 'server/routes/chat.js'), 'utf-8');
    if (chatRoute.includes("req.on('close'") && chatRoute.includes('/stream')) {
        fail(check, "server/routes/chat.js must listen to res.on('close') guarded by !res.writableEnded — in Node 18+ POST req.on('close') fires after body read and silently drops SSE events");
    }
    if (!chatRoute.includes(': keepalive')) {
        fail(check, 'server/routes/chat.js SSE endpoint must emit periodic ": keepalive" heartbeats so proxies do not drop long turns');
    }

    const geminiSvc = fs.readFileSync(path.join(ROOT, 'server/services/gemini.js'), 'utf-8');
    const thoughtIdx = geminiSvc.indexOf('if (part.thought)');
    const textIdx = geminiSvc.indexOf('else if (part.text)');
    if (thoughtIdx === -1 || textIdx === -1 || thoughtIdx > textIdx) {
        fail(check, 'server/services/gemini.js must check part.thought BEFORE part.text so Gemini thinking tokens never leak into streamed replies');
    }

    const useChatHook = fs.readFileSync(path.join(ROOT, 'client/src/hooks/useChat.js'), 'utf-8');
    if (!useChatHook.includes('STREAM_IDLE_TIMEOUT_MS')) {
        fail(check, 'client/src/hooks/useChat.js must enforce an SSE stream inactivity watchdog timeout');
    }
})();

// 11. v12 Design System & Anti-Slop Guard
(() => {
    const check = 'v12 Design System & Anti-Slop';

    // Ensure dead Open-Meteo model `ecmwf_ifs04` (which returns all nulls) never reappears in runtime code.
    // Legacy alias normalization in shared/weatherModels.js and assertions in server/test/ are intentionally excluded.
    const runtimeDirs = [
        path.join(ROOT, 'client/src'),
        path.join(ROOT, 'server/routes'),
        path.join(ROOT, 'server/tools'),
        path.join(ROOT, 'server/services'),
    ];
    for (const dir of runtimeDirs) {
        for (const file of walkFiles(dir, ['.js', '.jsx', '.ts', '.tsx'])) {
            const src = fs.readFileSync(file, 'utf-8');
            // Strip comments so explanatory comments never false-positive while catching any code/string literal usage
            const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
            if (codeOnly.includes('ecmwf_ifs04')) {
                fail(check, `${rel(file)} references broken model "ecmwf_ifs04" — use "ecmwf_ifs025" via shared/weatherModels.js`);
            }
        }
    }

    // Verify Tailwind v4 + Stratosphere Dusk / Alpine Horizon tokens & self-hosted fonts in client/src/index.css
    const cssPath = path.join(ROOT, 'client/src/index.css');
    const cssSrc = fs.readFileSync(cssPath, 'utf-8');
    if (!cssSrc.includes('@import "tailwindcss";')) {
        fail(check, 'client/src/index.css must include @import "tailwindcss"; for Tailwind v4');
    }
    if (/^\s*@import\s+url\(/m.test(cssSrc)) {
        fail(check, 'client/src/index.css must not use @import url(...) for external fonts — fonts are self-hosted via @fontsource-variable/*');
    }
    for (const requiredToken of ['--bg-canvas', '--ai-grad', '--th-stable']) {
        if (!cssSrc.includes(`${requiredToken}:`)) {
            fail(check, `client/src/index.css is missing required v12 token "${requiredToken}"`);
        }
    }
})();

// Print summary
if (warnings.length > 0) {
    console.warn(warnings.join('\n'));
}

if (failures.length > 0) {
    console.error('\n❌ SkyPilot Guardrails FAILED:\n');
    console.error(failures.join('\n'));
    console.error(`\nTotal failures: ${failures.length}`);
    process.exit(1);
}

console.log('✅ All 11 SkyPilot Guardrail checks passed!');
