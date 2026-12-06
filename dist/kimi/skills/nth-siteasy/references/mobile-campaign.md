---
name: mobile-campaign
description: "Run persona-driven mobile QA in bounded batches and verify per-scenario evidence."
version: 1.0.0
---

# Mobile QA campaigns

Use this for several user journeys, device profiles or personas. For a single responsive layout pass, use the existing desktop validator in [Mobile and iOS Validation](mobile-ios-validation.md). A campaign complements those checks; it does not change their evidence or release gates.

## 1. Scope the run

- Use an approved test build or deployment. Record an immutable version, SHA or artifact digest in `build` and check that each isolated worker uses it. Set the test environment, accounts and permitted state changes before dispatch.
- Create a job for each planned persona, device/runtime and observable outcome. Prefer risk-driven combinations to a full Cartesian grid: small screens, large text, light/dark, RTL, denied permissions, offline recovery and keyboard when the journey warrants them.
- Assign one fresh emulator, simulator or browser context per concurrent tester; do not share fixture accounts or devices across jobs. Follow each tool's explicit device selector. Run physical-device jobs manually unless a controlled adapter can identify and reserve the actual hardware.
- Keep reports, screenshots and test accounts private by default. No real credentials, production data, purchases or outbound messages. Do not silently provision runners, grant permissions or publish findings. Set a per-tester time and action budget.

## 2. Write and plan the campaign

`campaign.json` (example only; verify the profile and replace the build with your QA artifact):

```json
{
  "schemaVersion": 1,
  "id": "first-run",
  "build": "qa-build-42",
  "maxParallel": 2,
  "jobs": [
    {
      "id": "large-text",
      "persona": "First-time user who uses large text",
      "runtime": "android-emulator",
      "device": "Pixel 7 AVD",
      "osVersion": "Android 15",
      "settings": ["200% font size", "dark mode"],
      "goal": "Create a first task from the empty list",
      "expected": "The task appears and the primary action remains reachable"
    }
  ]
}
```

Supported runtime labels: `desktop-chromium-mobile-emulation`, `desktop-webkit-mobile-emulation`, `android-emulator`, `ios-simulator`, `physical-android` and `physical-ios`. A runtime label must describe where the application actually ran, not the shape or user agent of its viewport. Record browser versus standalone PWA as separate jobs. Include browser version, orientation, locale, font scale, theme and surface in `settings` when relevant. Use the actual host OS version for desktop proxies.

From the NullToHero checkout:

```bash
npm run mobile:campaign -- plan campaign.json
```

For an installed skill, use `node` with its bundled `scripts/mobile-campaign.mjs` directly. The planner emits JSON work orders in order, at most `maxParallel` per batch (1 to 8, up to 48 jobs total). It starts nothing. Dispatch a batch through the host's available tester tools or execute manually; wait for its receipts before starting the next batch. If delegation is unavailable, run serially rather than fabricating parallel execution.

## 3. Test, capture, report

Give each tester one work order and these instructions. They can be used as a temporary `AGENTS.md` in a dedicated tester workspace; never overwrite the tested project's instructions.

1. Verify the app/build, allocated device or context, OS and planned settings. If any required precondition is missing or differs, record `blocked` and explain why. Do not substitute a different runtime.
2. Follow the goal as the persona. Record actions in order. Inspect the screen after meaningful transitions and capture the outcome or failure. Stop at the agreed budget or before any action outside scope. Never assume a screenshot alone proves behavior.
3. Return only what happened versus the expected result. A test failure is a reproducible mismatch; tooling, access or budget limits are `blocked`. Use `not-tested` for a deliberately unrun job. Do not fix the app while gathering baseline evidence.
4. Store one `receipt.json` and the screenshots in `<evidence-directory>/<job-id>/`. Review visual evidence and reproduce high-impact findings on a clean context before filing. Promote a confirmed issue to a deterministic Playwright, Maestro or platform test when it has a stable selector and observable assertion; running `report` is not replaying a gesture trace.

Example `receipt.json` shape (illustrative, not a test result):

```json
{
  "schemaVersion": 1,
  "campaignId": "first-run",
  "build": "qa-build-42",
  "jobId": "large-text",
  "persona": "First-time user who uses large text",
  "runtime": "android-emulator",
  "device": "Pixel 7 AVD",
  "osVersion": "Android 15",
  "settings": ["200% font size", "dark mode"],
  "goal": "Create a first task from the empty list",
  "expected": "The task appears and the primary action remains reachable",
  "result": "fail",
  "steps": ["Open the empty list", "Tap Add", "Enter a task and save"],
  "observed": "The keyboard hides Save and the form does not scroll",
  "artifacts": ["03-save-obscured.png"]
}
```

`pass` and `fail` require steps and a non-empty local screenshot file. Use simple screenshot filenames, not paths or links. Match the filename case exactly, including on Windows. The UTF-8 receipt JSON is limited to 2 MiB. A missing receipt is `not-tested`; malformed or stale receipts are input errors. The validator checks reported context and artifact presence, not the image contents, device identity or correctness of the tester's interpretation.

```bash
npm run --silent mobile:campaign -- report campaign.json ./private-evidence > campaign-report.json
```

| Exit | Result | Meaning |
|---|---|---|
| `0` | `pass` | Every planned journey passed on its declared layer. No broader release claim follows. |
| `1` | `fail` | At least one journey failed. Missing and blocked journeys remain visible. |
| `2` | invalid input | Fix the manifest or receipts. No valid aggregate is emitted. |
| `3` | `incomplete` | No reported product failure, but some work is blocked or not tested. |

## Optional: use a local adapter

```bash
npm run --silent mobile:campaign -- run campaign.json ./new-evidence ./trusted-adapter.mjs --timeout 120000 > campaign-report.json
```

Supply code you trust. NullToHero starts one Node process per work order, in its own new results directory, without a shell. The adapter receives the receipt identity fields as one JSON value on stdin. It verifies its assigned environment, captures screenshots in its current directory and returns a single receipt JSON on stdout; the controller owns `receipt.json`. A failing or malformed adapter records `blocked` without copying its logs. At the deadline the controller forcibly stops the adapter and records `blocked`, even if it already emitted a passing receipt. Re-running `report` on the saved receipts gives the same aggregation. Different result directories are not a security sandbox: adapters inherit your environment and permissions, must clean up their own subprocesses and must not share devices. The timeout covers the adapter process, not device or model-provider cleanup. There is no bundled native device provisioner, LLM login, artifact upload or CI dispatch. Use host tools or a project-specific adapter for those integrations.

Prior work: [mobile-agent-testers by Pierre Raffalli (MIT)](https://github.com/pierridotite/mobile-agent-testers/tree/67d5d60fd38543943592c2d45bb9b15c45afb416), which pairs personas with dedicated runtimes and screenshot-backed findings. This implementation uses a separate receipt format and does not import the upstream runner, build scripts or assets.
