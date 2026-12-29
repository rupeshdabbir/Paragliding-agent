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

## 3. Mandatory Version Bump & Changelog Sync
**Every user-facing change MUST bump the version** AND add a matching release notes entry to `shared/changelog.js` so returning pilots automatically see the unseen version pill and "What's New" release toast!

Run the atomic bumper CLI:
```bash
npm run release:bump -- minor            # small/incremental features & polish (e.g. 12.1.0 -> 12.2.0)
npm run release:bump -- major            # huge architectural overhauls (e.g. 12.1.0 -> 13.0.0)
npm run release:bump -- patch --silent   # internal/security patch hidden from public UI (`public: false`)
```

This keeps all four sources synchronized (enforced by Guardrail #6 in `npm run check`):
- `package.json` (root)
- `server/package.json`
- `client/package.json`
- `shared/changelog.js` (`CURRENT_VERSION` AND `CHANGELOG[0].version`)

For default public releases, immediately prepend the matching release object (`version`, `codename`, `date`, `badge`, `headline`, `changes[]`) at the top of `CHANGELOG` in `shared/changelog.js`.
For silent/private security or internal releases, pass `--silent` (or `--private` / `--no-public`): `bump-version.mjs` automatically prepends a `public: false` entry that passes Guardrail #6 while staying hidden from `getPublicChangelog()`, `WhatsNewModal`, the unseen top-bar pill, and the release toast.

## 4. Verify
Run `npm run verify` to confirm version parity, changelog sync, guardrails, tests, and build all pass.
