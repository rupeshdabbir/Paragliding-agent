#!/usr/bin/env node
/**
 * Antigravity PostToolUse Hook:
 * Runs fast contract guardrails (`scripts/guardrails.mjs`) automatically
 * whenever high-impact contract files are edited, surfacing regressions immediately.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');

let payload = {};
try {
    const raw = fs.readFileSync(0, 'utf-8');
    payload = raw ? JSON.parse(raw) : {};
} catch {
    process.stdout.write('{}');
    process.exit(0);
}

const args = payload?.toolCall?.args || {};
const targetPath = String(args.Path || args.path || '');

const WATCHED_PATTERNS = [
    /shared\//,
    /server\/routes\//,
    /server\/config\/aiCatalog\.js$/,
    /client\/src\/utils\/aiHeaders\.jsx$/,
    /client\/src\/services\/(aiOrchestrator|webAiCapabilities)\.js$/,
    /client\/src\/index\.css$/,
    /package\.json$/,
];

if (!targetPath || !WATCHED_PATTERNS.some((re) => re.test(targetPath))) {
    process.stdout.write('{}');
    process.exit(0);
}

try {
    execFileSync(process.execPath, [path.join(ROOT, 'scripts/guardrails.mjs')], {
        cwd: ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 10000,
    });
    process.stdout.write('{}');
} catch (err) {
    const stderr = (err?.stderr || '').toString().trim();
    const stdout = (err?.stdout || '').toString().trim();
    const details = stderr || stdout || err.message;
    process.stdout.write(JSON.stringify({
        overwriteResult: `Edit applied, BUT SkyPilot Guardrails detected a contract violation:\n${details}\nFix the violation before continuing.`,
    }));
}
