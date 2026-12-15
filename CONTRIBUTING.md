# Contributing to NullToHero

Thank you for your interest in contributing. NullToHero is a Claude Cowork plugin — contributions take the form of new reference documents, improved skill logic, or new commands.

---

## What makes a good contribution

### New SEO or design reference file

A reference file teaches Claude a specific domain. Good reference files are:

- **Accurate** — all facts, statistics, and technical details are correct and dated
- **Actionable** — Claude can follow the file to produce a real, useful output
- **Complete** — covers the topic end-to-end without requiring lookup elsewhere
- **Structured** — uses tables and headed sections so Claude can navigate them efficiently
- **Maintained** — SEO changes fast. A file with outdated information is worse than no file

### New command

A new command should:
- Address a distinct, non-overlapping need from existing commands
- Have a clear input (`[url]`, `[keyword]`, `generate`) and a defined output format
- Reference a corresponding file in `null-to-hero/skills/seo/references/` or `null-to-hero/skills/siteasy/references/`

### Bug fix or improvement

- Incorrect information in a reference file
- A command that produces inconsistent or wrong output
- A missing cross-skill reference that should be there

---

## How to contribute

### 1. Open an issue first

Before writing, open a GitHub issue describing:
- What you want to add or fix
- Why it improves NullToHero for users
- Any sources or references you plan to use

This prevents duplicate work and gets early feedback.

### 2. Fork the repository

```bash
git clone https://github.com/MariusYvard/NullToHero.git
cd NullToHero
npm install --include=dev
npx playwright install chromium webkit
git checkout -b feature/your-contribution-name
```

`--include=dev` is not decoration. A machine that carries `NODE_ENV=production`
makes npm derive `omit=dev`, so a plain `npm install` skips every
devDependency without printing anything. The visible consequence is thirteen
rules reported as skipped by `tests/rendered-rules.mjs` and a red
`check-review-numbers.mjs`, on a repository that declares playwright correctly.
Chromium is what the three probes open a laid-out page in; `npm test` refuses to
report a pass over rules it did not verify.

On Windows, run `npm test`, `npm run test:mobile` or `npm run test:rendered`.
The runner starts Chromium on loopback, gives each client isolated browser
contexts and waits for shutdown after the worker finishes. WebKit runs
separately. Leave `NTH_TEST_CHROMIUM_WS` unset. The runner manages that address.

Use `node --test tests/audit-gate.mjs` to reproduce the audit self-test.
A policy violation exits 1. An incomplete report exits 2 and fails the verdict
test. Run `bash tests/verify-hosts.sh` separately to verify that both hosts
discover `nth-audit`, `nth-cms`, `nth-seo` and `nth-siteasy`.

### 3. Write the reference file

Follow the frontmatter format:

```markdown
---
name: seo-yourcommand
description: >
  One to three lines describing when Claude should use this. Include the key
  trigger phrases in natural language.
version: 1.0.0
---

# Title

[Content]

## Output

[What Claude should produce]

## Error Handling

| Scenario | Action |
|----------|--------|
| [case] | [what to do] |

## CROSS-SKILL REFERENCES

| Need | Skill |
|------|-------|
| [related need] | `/skill command` |
```

### 4. Update SKILL.md

Add your command to the commands table in `null-to-hero/skills/seo/SKILL.md` (or `null-to-hero/skills/siteasy/SKILL.md` for design commands).

### 5. Update CHANGELOG.md

Add a line under the `[Unreleased]` section describing what you added.

### 6. Run the validator

```bash
node tests/validate.js
```

All checks must pass before submitting.

### 7. Open a pull request

Include in your PR description:
- What the new reference covers
- Sources used (URLs, papers, official documentation)
- Any testing you did (running the command on real URLs and reviewing output quality)

---

## Quality standards for reference files

### Statistics and data points

- Every statistic must have a source and date
- Use the format: `[number] ([Source, Year])`
- Prefer primary sources (official docs, peer-reviewed research, company announcements)
- If a statistic cannot be verified, remove it rather than keep an unverified claim

### Deprecated information

SEO changes constantly. Flag when information may become outdated:
```
> **Note (Feb 2026):** This behavior may change as AI search evolves rapidly.
```

### Code examples

- All code examples must be syntactically correct
- HTML examples should be valid and accessible
- JSON-LD examples must be valid JSON

### Cross-skill references

Every reference file must end with a `CROSS-SKILL REFERENCES` table pointing to related commands. This helps Claude navigate the plugin efficiently.

---

## Scope: what NullToHero covers

NullToHero focuses on:
- **SEO** — on-page, technical, content, AI search, local, international
- **Design** — UX, visual design, motion, accessibility, performance
- **Inspect** — anti-pattern detection, browser preview, code review

NullToHero does NOT include:
- Paid API integrations (DataForSEO, Google Ads, etc.) — these require separate MCP setup
- Content writing / blog post generation — out of scope
- Analytics / tracking — out of scope
- E-mail marketing — out of scope

If you want to add something outside this scope, open an issue first to discuss.

---

## Code of conduct

Be respectful. Contributions are reviewed on their technical merit. Disagreements are resolved through discussion, not dismissal. If you have concerns, reach out via GitHub Issues.

---

## License

By contributing, you agree that your contribution will be licensed under Apache 2.0, the same license as the rest of the project.

---

## Large files

NullToHero imposes a **500 KB** per-file soft limit tracked by `tests/validate.js` (Check 13). A warning fires for any file in `null-to-hero/tools/` that exceeds this threshold.

If you need to add a large dataset:

1. Open an issue explaining the use case and size.
2. Consider a `null-to-hero/tools/download-*.mjs` script that fetches the file from a GitHub release asset on demand instead of committing it.
3. Do not commit files over 5 MB — GitHub will reject them and the PR will be stuck.

`node tests/validate.js` warns on files above 500 KB but does not fail CI. Treat the warning as a prompt to discuss before merging.

## Releasing

Releases are tag-driven. To cut version X.Y.Z:

1. Bump the version in every source the validator checks (Check 12): `null-to-hero/.claude-plugin/plugin.json`, `package.json`, the four `null-to-hero/skills/*/SKILL.md` frontmatters, `install.sh` and `install.ps1`. All must match.
2. Add a dated `## [X.Y.Z]` section to `CHANGELOG.md`.
3. Run `npm test` (build-index, `validate.js`, `unit.mjs`, the Python suite) and confirm zero errors.
4. Commit, then `git tag vX.Y.Z && git push --tags`. The `release.yml` workflow re-runs the suite, extracts the matching `CHANGELOG` section, and publishes the GitHub Release.
