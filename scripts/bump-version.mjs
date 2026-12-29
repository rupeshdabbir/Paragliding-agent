#!/usr/bin/env node
/**
 * SkyPilot Release Version Bumper (`npm run release:bump -- minor|major|patch|X.Y.Z [--silent]`)
 *
 * Atomically updates version parity across:
 *   1. `package.json`
 *   2. `server/package.json`
 *   3. `client/package.json`
 *   4. `shared/changelog.js` (`CURRENT_VERSION`, and prepends a `public: false` entry when `--silent` / `--private` is passed)
 *
 * Usage:
 *   npm run release:bump -- minor             # 12.1.0 -> 12.2.0 (public feature/polish release)
 *   npm run release:bump -- major             # 12.1.0 -> 13.0.0 (major architectural overhaul)
 *   npm run release:bump -- patch --silent    # 12.1.0 -> 12.1.1 (silent security/internal release, hidden from UI)
 *   npm run release:bump -- minor --private   # alias for --silent (`--no-public` also supported)
 *   npm run release:bump -- 12.3.0            # explicit semver
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const PKG_PATHS = [
    path.join(ROOT, 'package.json'),
    path.join(ROOT, 'server/package.json'),
    path.join(ROOT, 'client/package.json'),
];
const CHANGELOG_PATH = path.join(ROOT, 'shared/changelog.js');
const SILENT_FLAGS = new Set(['--silent', '--private', '--no-public']);

function parseSemver(str) {
    const clean = String(str || '').trim().replace(/^v/i, '');
    const m = clean.match(/^(\d+)\.(\d+)\.(\d+)$/);
    if (!m) return null;
    return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function parseCliArgs(argv) {
    let bumpTarget = '';
    let silent = false;
    for (const token of argv) {
        const clean = String(token || '').trim();
        if (!clean) continue;
        if (SILENT_FLAGS.has(clean.toLowerCase())) {
            silent = true;
        } else if (!clean.startsWith('-') && !bumpTarget) {
            bumpTarget = clean;
        } else if (clean.startsWith('-')) {
            throw new Error(`Unknown flag "${clean}". Supported flags: --silent, --private, --no-public`);
        }
    }
    return { bumpTarget, silent };
}

function computeNextVersion(currentStr, arg) {
    const cur = parseSemver(currentStr);
    if (!cur) {
        throw new Error(`Invalid current version in package.json: "${currentStr}"`);
    }
    const [major, minor, patch] = cur;
    const cmd = String(arg || '').trim().toLowerCase();

    if (cmd === 'major') return `${major + 1}.0.0`;
    if (cmd === 'minor') return `${major}.${minor + 1}.0`;
    if (cmd === 'patch') return `${major}.${minor}.${patch + 1}`;

    const explicit = parseSemver(cmd);
    if (explicit) return explicit.join('.');

    throw new Error(
        `Invalid bump target "${arg || ''}". Use: major | minor | patch | X.Y.Z [--silent]\n` +
        'Examples:\n' +
        '  npm run release:bump -- minor\n' +
        '  npm run release:bump -- major\n' +
        '  npm run release:bump -- patch --silent\n' +
        '  npm run release:bump -- 12.2.0'
    );
}

function updatePackageJson(filePath, nextVersion) {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const updated = raw.replace(
        /("version"\s*:\s*")([^"]+)(")/,
        `$1${nextVersion}$3`
    );
    if (updated === raw) {
        const parsed = JSON.parse(raw);
        if (parsed.version !== nextVersion) {
            throw new Error(`Failed to update "version" in ${path.relative(ROOT, filePath)}`);
        }
    }
    fs.writeFileSync(filePath, updated, 'utf-8');
}

function formatCurrentMonthYear() {
    return new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

function updateChangelog(filePath, nextVersion, { silent = false } = {}) {
    const raw = fs.readFileSync(filePath, 'utf-8');
    let updated = raw.replace(
        /(export\s+const\s+CURRENT_VERSION\s*=\s*['"])([^'"]+)(['"];?)/,
        `$1${nextVersion}$3`
    );
    if (updated === raw && !raw.includes(`CURRENT_VERSION = '${nextVersion}'`)) {
        throw new Error(`Failed to locate export const CURRENT_VERSION in ${path.relative(ROOT, filePath)}`);
    }

    if (silent) {
        const marker = 'export const CHANGELOG = [\n';
        const markerIdx = updated.indexOf(marker);
        if (markerIdx === -1) {
            throw new Error(`Failed to locate "export const CHANGELOG = [" in ${path.relative(ROOT, filePath)}`);
        }
        const silentEntry =
`    {
        version: '${nextVersion}',
        codename: 'Security & Maintenance',
        date: '${formatCurrentMonthYear()}',
        badge: 'Internal',
        public: false,
        headline: 'Internal security and stability maintenance.',
        changes: [],
    },
`;
        const insertAt = markerIdx + marker.length;
        updated = updated.slice(0, insertAt) + silentEntry + updated.slice(insertAt);
    }

    fs.writeFileSync(filePath, updated, 'utf-8');
}

function main() {
    const { bumpTarget, silent } = parseCliArgs(process.argv.slice(2));
    const rootPkg = JSON.parse(fs.readFileSync(PKG_PATHS[0], 'utf-8'));
    const currentVersion = rootPkg.version;
    const nextVersion = computeNextVersion(currentVersion, bumpTarget);

    for (const pkgPath of PKG_PATHS) {
        updatePackageJson(pkgPath, nextVersion);
    }
    updateChangelog(CHANGELOG_PATH, nextVersion, { silent });

    console.log(`\n✅ Bumped SkyPilot version: ${currentVersion} -> ${nextVersion}${silent ? ' (SILENT / public: false)' : ''}\n`);
    console.log('Updated files:');
    for (const pkgPath of PKG_PATHS) {
        console.log(`  - ${path.relative(ROOT, pkgPath)}`);
    }
    console.log(`  - ${path.relative(ROOT, CHANGELOG_PATH)} (${silent ? 'CURRENT_VERSION + silent public:false entry' : 'CURRENT_VERSION'})`);

    if (silent) {
        console.log(
            `\n🔒 Silent / Private release configured (\`public: false\`):\n` +
            `   Hidden from What's New UI, unseen version pill, and release toast.\n` +
            `   Run \`npm run verify\` to confirm Guardrail #6 and all checks pass!\n`
        );
    } else {
        console.log(
            `\n📝 NEXT STEP (Required before \`npm run verify\`):\n` +
            `   Prepend a matching release object with \`version: '${nextVersion}'\` at the top of \`CHANGELOG\`\n` +
            `   in \`shared/changelog.js\` (Guardrail #6 enforces \`CHANGELOG[0].version === '${nextVersion}'\`),\n` +
            `   then run \`npm run verify\`!\n`
        );
    }
}

try {
    main();
} catch (err) {
    console.error(`\n❌ release:bump failed: ${err.message}\n`);
    process.exit(1);
}
