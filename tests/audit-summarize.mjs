import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { criticalReport } from "./eval/fixtures/critical-report.mjs";
import { summarizeAudit } from "../null-to-hero/tools/audit/summarize.mjs";

const local = relative => fileURLToPath(new URL(relative, import.meta.url));
const cli = local("../null-to-hero/tools/audit/summarize.mjs");
const analyze = local("../null-to-hero/tools/audit/analyze.mjs");
const fixture = name => local(`./eval/fixtures/${name}`);
const reportFor = checks => ({
  schemaVersion: "1.0", tool: "NullToHero /audit", mode: "checks",
  target: { url: "https://example.test/", pagesFetched: 2 },
  checks,
});
const finding = (id, verdict, fields = {}) => ({
  id, method: "static", verdict, detail: `Observed ${id}`, ...fields,
});

function assertEvidence(report, summary) {
  for (const priority of summary.priorities) {
    assert.ok(priority.findings.length > 0);
    for (const evidence of priority.findings) {
      const pointer = evidence.pointer.match(/^\/checks\/(\d+)$/);
      assert.ok(pointer, evidence.pointer);
      const original = report.checks[Number(pointer[1])];
      assert.equal(evidence.id, original.id);
      assert.equal(evidence.verdict, original.verdict);
      assert.equal(evidence.detail, original.detail);
      assert.equal(evidence.method, original.method);
      assert.equal(evidence.critical, original.critical === true);
    }
  }
}

test("three priorities rank failures first and group evidence by remediation command", () => {
  const report = reportFor([
    finding("title-tag", "WARN"),
    finding("rule-24", "WARN", { source: "rules" }),
    finding("contrast-ratio", "FAIL", { method: "computed" }),
    finding("security-headers", "WARN"),
    finding("robots-disallow", "FAIL", { critical: true }),
    finding("title-tag", "FAIL", { value: { perPage: [
      { url: "https://example.test/a", verdict: "FAIL" },
      { url: "https://example.test/b", verdict: "WARN" },
    ] } }),
    finding("agent-only", "FAIL", { critical: true, source: "agent", method: "agent" }),
    finding("css-only", "NOT_MEASURED", { method: "not-measured" }),
    finding("missing-proof", "FAIL", { detail: "" }),
    finding("redirect", "PASS"),
  ]);
  const original = structuredClone(report);
  const summary = summarizeAudit(report);
  assert.deepEqual(report, original);
  assert.deepEqual(summary.priorities.map(p => p.level), ["critical", "high", "high"]);
  assert.deepEqual(summary.priorities.map(p => p.findings.map(f => f.id)), [
    ["robots-disallow", "security-headers"], ["title-tag"], ["contrast-ratio"],
  ]);
  assert.deepEqual(summary.priorities[1].findings[0].affectedPages, ["https://example.test/a"]);
  assert.equal(summary.availablePriorities, 4);
  assert.equal(summary.coverage.notMeasured, 1);
  assert.equal(summary.coverage.agentFindings, 1);
  assertEvidence(report, summary);
});

test("real analyzer output has traceable priorities and can have fewer than three", () => {
  for (const [file, expected] of [
    ["contrast-fail-grey.html", ["contrast-ratio", "rule-11", "head-meta"]],
    ["minimal-head.html", ["head-meta"]],
  ]) {
    const report = JSON.parse(execFileSync(process.execPath, [analyze, fixture(file)], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
    const summary = summarizeAudit(report);
    assert.deepEqual(summary.priorities.map(priority => priority.findings[0].id), expected);
    assertEvidence(report, summary);
  }
  assert.deepEqual(summarizeAudit(reportFor([finding("title-tag", "PASS")])).priorities, []);
});

test("probe evidence is measured and unknown checks cannot inherit a route", () => {
  const summary = summarizeAudit(reportFor([
    finding("https-redirect", "FAIL", { method: "probe" }),
    finding("constructor", "WARN"),
  ]));
  assert.equal(summary.priorities[0].findings[0].method, "probe");
  assert.ok(summary.priorities[0].action.command);
  assert.equal(summary.priorities[1].action, null);
});

test("one blanket robots.txt block does not crowd out independent priorities", () => {
  const report = reportFor([
    finding("robots-disallow", "FAIL", { critical: true, value: { disallows: ["/"] } }),
    finding("ai-crawler-robots", "FAIL", { critical: true, value: { blanketBlock: true } }),
    finding("contrast-ratio", "FAIL"),
    finding("rule-11", "FAIL", { source: "rules" }),
  ]);
  const summary = summarizeAudit(report);
  assert.deepEqual(summary.priorities.map(p => p.findings.map(f => f.id)), [
    ["robots-disallow", "ai-crawler-robots"], ["contrast-ratio"], ["rule-11"],
  ]);
  assertEvidence(report, summary);

  report.checks[1].value.blanketBlock = false;
  assert.equal(summarizeAudit(report).priorities[1].findings[0].id, "ai-crawler-robots");
});

test("CLI prints the summary without changing the report and rejects invalid input", t => {
  const root = mkdtempSync(join(tmpdir(), "nth-audit-summary-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, "SITE-AUDIT.json");
  const input = Buffer.from(JSON.stringify(criticalReport()));
  writeFileSync(path, input);
  const summary = JSON.parse(execFileSync(process.execPath, [cli, path], { encoding: "utf8" }));
  assert.equal(summary.priorities.length, 1);
  assert.equal(summary.priorities[0].action.command, "/seo technical");
  assertEvidence(JSON.parse(input), summary);
  const text = execFileSync(process.execPath, [cli, path, "--text"], { encoding: "utf8" });
  assert.match(text, /\[critical\].*crawlability/);
  assert.deepEqual(readFileSync(path), input);

  writeFileSync(path, JSON.stringify({ checks: [] }));
  const invalid = spawnSync(process.execPath, [cli, path], { encoding: "utf8" });
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /Expected a NullToHero SITE-AUDIT.json report/);
  assert.equal(invalid.stdout, "");
});
