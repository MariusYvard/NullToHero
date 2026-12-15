import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { criticalReport } from "./eval/fixtures/critical-report.mjs";

const gate = fileURLToPath(new URL("../null-to-hero/tools/audit/gate.mjs", import.meta.url));

test("audit gate blocks robots-disallow only when the critical policy applies", t => {
  const dir = mkdtempSync(join(tmpdir(), "nth-gate-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "report.json");
  const report = criticalReport();
  const run = (...args) => spawnSync(process.execPath, [gate, "--report", file, ...args], { encoding: "utf8" });
  writeFileSync(file, JSON.stringify(report));
  const blocked = run();
  assert.equal(blocked.status, 1, blocked.stderr || blocked.stdout);
  assert.match(blocked.stdout, /1 critical check FAIL: robots-disallow/);
  const allowed = run("--no-fail-on-critical");
  assert.equal(allowed.status, 0, allowed.stderr || allowed.stdout);

  for (const field of ["pluginVersion", "generatedAt"]) {
    writeFileSync(file, JSON.stringify({ ...report, [field]: undefined }));
    const invalid = run();
    assert.equal(invalid.status, 2, invalid.stderr || invalid.stdout);
    assert.ok(invalid.stderr.includes("missing " + field));
  }
});

test("audit gate rejects a low score with a verdict, not a usage error", () => {
  const file = fileURLToPath(new URL("./eval/fixtures/contrast-fail-grey.html", import.meta.url));
  const result = spawnSync(process.execPath, [gate, file, "--min-score", "90"], { encoding: "utf8" });
  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.match(result.stdout, /deterministic score \d+ < min 90/);
});
