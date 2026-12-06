# NullToHero repository instructions

- Edit canonical skills in `null-to-hero/skills/` and tools in `null-to-hero/tools/`. Do not hand-edit `dist/` or `hermes-agent/`; regenerate them with `npm run build:dist` and check them with `npm run check:dist`.
- Read `CONTRIBUTING.md` before adding a reference, command or rule. Route a new capability through the existing skill that owns it. Update its tests, documentation and `CHANGELOG.md` in the same change.
- Use Node.js 20+ and the locked dependencies (`npm ci --include=dev`). Install the Playwright engines for browser tests (`npx playwright install chromium webkit`). Run `npm test` before claiming the full suite passes.
- Read the target project's own instructions before testing it. Use only approved test builds, devices and synthetic accounts. Never publish evidence or run tests against production without the owner's explicit approval.
- Mobile evidence is scoped to the build, scenario and actual runtime. Desktop Chromium and WebKit are desktop proxies, not Mobile Safari or native devices. A missing result is not tested, not a pass. Keep screenshots private until reviewed.
