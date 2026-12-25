#!/usr/bin/env node
/**
 * Antigravity PreToolUse Hook:
 * - Denies accidental edits to real .env secret files (.env, .env.local, server/.env).
 * - Requires confirmation before destructive git commands (force push, hard reset).
 */

import fs from 'node:fs';
import path from 'node:path';

let payload = {};
try {
    const raw = fs.readFileSync(0, 'utf-8');
    payload = raw ? JSON.parse(raw) : {};
} catch {
    process.stdout.write('{}');
    process.exit(0);
}

const toolName = payload?.toolCall?.name || '';
const args = payload?.toolCall?.args || {};

if (toolName === 'edit_file' || toolName === 'write_file') {
    const targetPath = String(args.Path || args.path || '');
    const base = path.basename(targetPath);
    if ((base === '.env' || base.startsWith('.env.')) && base !== '.env.example') {
        process.stdout.write(JSON.stringify({
            decision: 'deny',
            reason: `Blocked editing secret file "${base}". Edit ".env.example" instead.`,
        }));
        process.exit(0);
    }
}

if (toolName === 'run_command') {
    const cmd = String(args.CommandLine || args.command || '');
    if (/\bgit\s+push\s+.*(--force|-f)\b|\bgit\s+reset\s+--hard\b|\brm\s+-rf\s+\/(\s|$)/.test(cmd)) {
        process.stdout.write(JSON.stringify({
            decision: 'ask',
            reason: 'Destructive git or filesystem command detected — please confirm before executing.',
        }));
        process.exit(0);
    }
}

process.stdout.write(JSON.stringify({ decision: 'allow' }));
