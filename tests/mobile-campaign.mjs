import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../null-to-hero/skills/siteasy/scripts/mobile-campaign.mjs", import.meta.url));
const campaign = {
  schemaVersion: 1,
  id: "onboarding",
  build: "qa-build-42",
  maxParallel: 2,
  jobs: [
    { id: "first-run", persona: "First-time user", runtime: "android-emulator", device: "Pixel 7 AVD", osVersion: "Android 15", settings: ["large text"], goal: "Create a first task", expected: "Task appears in the list" },
    { id: "dark-mode", persona: "Evening user", runtime: "ios-simulator", device: "iPhone SE simulator", osVersion: "iOS 18.5", settings: ["dark mode"], goal: "Open the task list", expected: "Title stays readable" },
    { id: "compact-web", persona: "User on a compact screen", runtime: "desktop-webkit-mobile-emulation", device: "390x844", osVersion: "Windows 11", settings: [], goal: "Read the list", expected: "No horizontal scroll" },
  ],
};

function fixture(t, manifest = campaign) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nth-mobile-campaign-"));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const file = path.join(root, "campaign.json");
  fs.writeFileSync(file, JSON.stringify(manifest));
  return {
    root,
    run: (...args) => spawnSync(process.execPath, [cli, args[0], file, ...args.slice(1)], { encoding: "utf8", timeout: 8000 }),
  };
}

function receipt(root, job, overrides = {}) {
  const dir = path.join(root, job.id);
  fs.mkdirSync(dir, { recursive: true });
  const record = {
    schemaVersion: 1, campaignId: campaign.id, build: campaign.build, jobId: job.id,
    runtime: job.runtime, device: job.device, osVersion: job.osVersion, settings: job.settings,
    persona: job.persona, goal: job.goal, expected: job.expected,
    result: "pass", steps: ["Open the app", "Follow the scenario"], observed: job.expected, artifacts: ["screen.png"],
    ...overrides,
  };
  fs.writeFileSync(path.join(dir, "receipt.json"), JSON.stringify(record));
  if (record.artifacts.includes("screen.png")) fs.writeFileSync(path.join(dir, "screen.png"), "opaque test artifact");
}

test("plan emits bounded ordered batches without starting devices", (t) => {
  const f = fixture(t);
  const result = f.run("plan");
  assert.equal(result.status, 0, result.stderr);
  const plan = JSON.parse(result.stdout);
  assert.deepEqual(plan.batches.map((batch) => batch.map((job) => job.id)), [["first-run", "dark-mode"], ["compact-web"]]);
  assert.deepEqual(plan.batches.flat(), campaign.jobs);
  assert.deepEqual(fs.readdirSync(f.root), ["campaign.json"]);
});

test("rejects duplicated job IDs, invalid identifiers and unbounded concurrency", (t) => {
  for (const [manifest, error] of [
    [{ ...campaign, jobs: [campaign.jobs[0], campaign.jobs[0]] }, /duplicate job id/i],
    [{ ...campaign, jobs: [{ ...campaign.jobs[0], id: "../other" }] }, /job.*id/i],
    [{ ...campaign, maxParallel: 100 }, /maxParallel/],
  ]) {
    const result = fixture(t, manifest).run("plan");
    assert.equal(result.status, 2);
    assert.match(result.stderr, error);
  }
});

test("an incomplete campaign cannot pass, including after a tester reports a blocker", (t) => {
  const f = fixture(t);
  receipt(f.root, campaign.jobs[0]);
  receipt(f.root, campaign.jobs[1], { result: "blocked", steps: [], observed: "Simulator could not boot", artifacts: [] });
  const result = f.run("report", f.root);
  assert.equal(result.status, 3, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.status, "incomplete");
  assert.deepEqual(report.counts, { pass: 1, fail: 0, blocked: 1, "not-tested": 1 });
  assert.deepEqual(report.jobs.map((job) => job.result), ["pass", "blocked", "not-tested"]);
  assert.equal(report.jobs[2].observed, "Missing receipt");
});

test("a confirmed failure fails the gate without hiding missing jobs", (t) => {
  const f = fixture(t);
  receipt(f.root, campaign.jobs[0], { result: "fail", observed: "Task was absent" });
  const result = f.run("report", f.root);
  assert.equal(result.status, 1, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.status, "fail");
  assert.deepEqual(report.counts, { pass: 0, fail: 1, blocked: 0, "not-tested": 2 });
  assert.equal(report.jobs[0].expected, "Task appears in the list");
});

test("evidence is scoped to the planned build, runtime, device, OS and settings", (t) => {
  const f = fixture(t);
  for (const mismatch of [{ build: "old-build" }, { runtime: "physical-ios" }, { device: "another" }, { osVersion: "iOS 17" }, { settings: [] }]) {
    receipt(f.root, campaign.jobs[1], mismatch);
    const result = f.run("report", f.root);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /does not match/);
    assert.equal(result.stdout, "");
  }
});

test("a changed scenario cannot reuse a receipt for the same job ID and build", (t) => {
  const manifest = structuredClone(campaign);
  manifest.jobs[0].expected = "A confirmation opens";
  const f = fixture(t, manifest);
  receipt(f.root, campaign.jobs[0]);
  const result = f.run("report", f.root);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /expected does not match/i);
});

test("completed receipts require existing screenshots and cannot reference other folders", (t) => {
  const f = fixture(t);
  for (const [artifacts, error] of [[[], /artifacts/], [["missing.png"], /missing/], [["../screen.png"], /filename/], [["..\\screen.png"], /filename/]]) {
    receipt(f.root, campaign.jobs[0], { artifacts });
    const result = f.run("report", f.root);
    assert.equal(result.status, 2);
    assert.match(result.stderr, error);
  }
  receipt(f.root, campaign.jobs[0]);
  fs.renameSync(path.join(f.root, "first-run"), path.join(f.root, "elsewhere"));
  fs.symlinkSync(path.join(f.root, "elsewhere"), path.join(f.root, "first-run"), process.platform === "win32" ? "junction" : "dir");
  const result = f.run("report", f.root);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /local directory/);
});

test("all-pass report preserves evidence layers and relative artifact paths", (t) => {
  const f = fixture(t);
  for (const job of campaign.jobs) receipt(f.root, job);
  const result = f.run("report", f.root);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.status, "pass");
  assert.deepEqual(report.jobs.map((job) => job.layer), ["android-emulator", "ios-simulator", "desktop-proxy"]);
  assert.deepEqual(report.jobs[2].artifacts, ["compact-web/screen.png"]);
  assert.deepEqual(report.counts, { pass: 3, fail: 0, blocked: 0, "not-tested": 0 });
});

test("screenshot names must match the directory entries exactly, including case", (t) => {
  const f = fixture(t);
  const job = campaign.jobs[0];
  receipt(f.root, job, { artifacts: ["Screen.png"] });
  fs.writeFileSync(path.join(f.root, job.id, "screen.png"), "opaque test artifact");
  const result = f.run("report", f.root);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Screen\.png: missing/);
});

test("run dispatches one isolated directory per worker in bounded batches and saves replayable receipts", (t) => {
  const f = fixture(t);
  const dir = path.join(f.root, "evidence");
  const worker = path.join(f.root, "worker.mjs");
  fs.writeFileSync(worker, `
    import fs from "node:fs";
    import path from "node:path";
    import assert from "node:assert/strict";
    import { setTimeout } from "node:timers/promises";
    const task = JSON.parse(fs.readFileSync(0, "utf8"));
    assert.equal(path.basename(process.cwd()), task.jobId);
    fs.writeFileSync("started", "ok");
    if (task.jobId === "first-run" || task.jobId === "dark-mode") {
      const peer = task.jobId === "first-run" ? "dark-mode" : "first-run";
      for (let i = 0; i < 80 && !fs.existsSync(path.join("..", peer, "started")); i++) await setTimeout(25);
      assert.ok(fs.existsSync(path.join("..", peer, "started")), "batch workers overlap");
    } else {
      assert.ok(fs.existsSync(path.join("..", "first-run", "receipt.json")));
      assert.ok(fs.existsSync(path.join("..", "dark-mode", "receipt.json")));
    }
    fs.writeFileSync("screen.png", "opaque test artifact");
    console.log(JSON.stringify({ ...task, result: "pass", steps: ["Verify the fixture"], observed: task.expected, artifacts: ["screen.png"] }));
  `);
  const result = f.run("run", dir, worker);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const reread = f.run("report", dir);
  assert.equal(reread.status, 0, reread.stderr);
  assert.deepEqual(JSON.parse(reread.stdout), JSON.parse(result.stdout));
  const repeated = f.run("run", dir, worker);
  assert.equal(repeated.status, 2);
  assert.match(repeated.stderr, /new evidence directory/i);
});

test("failed, timed out and malformed workers leave blocked rather than passing receipts", (t) => {
  const f = fixture(t);
  const dir = path.join(f.root, "evidence");
  const worker = path.join(f.root, "worker.mjs");
  fs.writeFileSync(worker, `
    import fs from "node:fs";
    const task = JSON.parse(fs.readFileSync(0, "utf8"));
    if (task.jobId === "first-run") { console.error("private fixture log"); process.exit(9); }
    if (task.jobId === "dark-mode") setInterval(() => {}, 1000);
    if (task.jobId === "compact-web") console.log("not json");
  `);
  const result = f.run("run", dir, worker, "--timeout", "1500");
  assert.equal(result.status, 3, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.counts.blocked, 3);
  assert.match(report.jobs[0].observed, /exit 9/);
  assert.match(report.jobs[1].observed, /timed out/);
  assert.match(report.jobs[2].observed, /invalid receipt/);
  assert.doesNotMatch(result.stdout + result.stderr, /private fixture log/);
  assert.equal(f.run("report", dir).stdout, result.stdout);
});

test("a valid receipt near the Unicode field limits works in both run and report", (t) => {
  const steps = Array(50).fill("界".repeat(2048));
  const manifest = { ...campaign, jobs: [campaign.jobs[0]] };
  const f = fixture(t, manifest);
  receipt(f.root, manifest.jobs[0], { steps });
  const saved = f.run("report", f.root);
  assert.equal(saved.status, 0, saved.stderr);
  const worker = path.join(f.root, "worker.mjs");
  fs.writeFileSync(worker, `
    import fs from "node:fs";
    const task = JSON.parse(fs.readFileSync(0, "utf8"));
    fs.writeFileSync("screen.png", "opaque test artifact");
    console.log(JSON.stringify({ ...task, result: "pass", steps: Array(50).fill("界".repeat(2048)), observed: task.expected, artifacts: ["screen.png"] }));
  `);
  const result = f.run("run", path.join(f.root, "evidence"), worker);
  assert.equal(result.status, 0, result.stderr || JSON.parse(result.stdout).jobs[0].observed);
  assert.equal(result.stdout, saved.stdout);
});

test("a worker trapping termination cannot hang or pass after its deadline", (t) => {
  const manifest = { ...campaign, jobs: campaign.jobs.slice(0, 2) };
  const f = fixture(t, manifest);
  const dir = path.join(f.root, "evidence");
  const worker = path.join(f.root, "worker.mjs");
  fs.writeFileSync(worker, `
    import fs from "node:fs";
    const task = JSON.parse(fs.readFileSync(0, "utf8"));
    process.on("SIGTERM", () => { if (task.jobId === "first-run") process.exit(0); });
    fs.writeFileSync("screen.png", "opaque test artifact");
    console.log(JSON.stringify({ ...task, result: "pass", steps: ["Verify the fixture"], observed: task.expected, artifacts: ["screen.png"] }));
    setTimeout(() => process.exit(0), 3000);
  `);
  const result = f.run("run", dir, worker, "--timeout", "1000");
  assert.equal(result.status, 3, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.counts.blocked, 2);
  for (const job of report.jobs) assert.match(job.observed, /timed out/);
});
