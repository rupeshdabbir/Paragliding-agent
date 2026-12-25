---
name: pr-documentation
description: Validates and updates documentation (README.md, AGENTS.md, CLAUDE.md, and all three package.json versions) ensuring project docs stay accurate whenever features or architectural changes are made.
---

# PR Documentation Validator Skill

Whenever you complete a feature, bug fix, or architectural update, follow these steps:

## 1. Review Code Changes
Check modified files via `git status` and `git diff --stat`.

## 2. Update Documentation Files
- **`README.md`**: Ensure setup instructions, supported AI models (`shared/aiCatalog.js`), architecture diagrams, and feature lists match the codebase.
- **`AGENTS.md`, `server/AGENTS.md`, `client/AGENTS.md`, & `CLAUDE.md`**: Update if new routes, shared modules, skills, hooks, or guardrails were added.

## 3. Keep All Three Package Versions Synchronized
Update the `version` field identically across ALL THREE manifests (`npm run check` enforces parity):
- `package.json` (root)
- `server/package.json`
- `client/package.json` (displayed in the UI as `v{__APP_VERSION__}` inside SettingsDropdown)

Use semver:
- **Patch bump (`x.y.Z`)**: Bug fixes or minor UI tweaks.
- **Minor bump (`x.Y.0`)**: New features, new AI models/providers, guardrails, or architectural upgrades.

## 4. Verify
Run `npm run verify` to confirm version parity, guardrails, tests, and build all pass.
