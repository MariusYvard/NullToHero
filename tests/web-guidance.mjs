import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { guide, guidanceFor, readGuide, routes, search } from "../null-to-hero/tools/web/guidance.mjs";
import { buildSiteAudit, remediationMap } from "../null-to-hero/tools/audit/lib/site-audit.mjs";
import { ruleChecks } from "../null-to-hero/tools/audit/lib/rules-bridge.mjs";
import { scoreFromChecks } from "../null-to-hero/tools/audit/lib/checks.mjs";

const tools = new URL("../null-to-hero/tools/", import.meta.url);
const { revision, guides } = JSON.parse(readFileSync(new URL("web/catalog.json", tools)));

test("the web snapshot has unique, addressable guides and real remediation targets", () => {
  assert.equal(guides.length, 217);
  assert.equal(new Set(guides.map(g => g.category)).size, 17);
  assert.equal(new Set(guides.map(g => g.id)).size, guides.length);
  assert.match(revision, /^[a-f0-9]{40}$/);
  for (const { id, category, blob } of guides) {
    assert.match(blob, /^[a-f0-9]{40}$/);
    assert.ok(guide(id).verify?.length, category);
    assert.equal(search(id)[0].url, `https://github.com/GoogleChrome/modern-web-guidance/blob/${revision}/skills/modern-web-guidance/guides/${category}/${id}.md`);
  }
  const checks = Object.values(routes).flat();
  assert.equal(new Set(checks).size, checks.length);
  for (const [id, ids] of Object.entries(routes)) {
    for (const check of ids) {
      assert.ok(remediationMap()[check], check);
      assert.deepEqual(guidanceFor({ id: check, verdict: "WARN" }), guide(id));
    }
  }
});

test("common implementation queries work offline, including selected French terms", () => {
  for (const [q, id] of [
    ["modal dialog", "dialog"], ["boîte modale", "dialog"], ["image LCP", "optimize-image-priority"],
    ["container queries", "size-aware-styling"], ["erreur formulaire", "accessible-error-announcement"],
    [":user-invalid", "validate-input-after-interaction"], ["focus clavier", "accessibility"],
    ["mouvement réduit", "motion"], ["INP", "identify-inp-causes"],
  ]) assert.equal(search(q)[0]?.id, id, q);
  assert.deepEqual(search("zzznomatch"), []);
  const cli = fileURLToPath(new URL("web-guide.mjs", tools));
  assert.equal(JSON.parse(execFileSync(process.execPath, [cli, "search", "tableau responsive"]))[0].id, "responsive-table");
});

test("read rejects unknown IDs, redirects and unexpected guide content", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response("wrong guide"));
  await assert.rejects(readGuide("../../secret"), /Unknown/);
  assert.equal(fetch.mock.callCount(), 0);
  await assert.rejects(readGuide("dialog"), /differs/);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, `https://raw.githubusercontent.com/GoogleChrome/modern-web-guidance/${revision}/skills/modern-web-guidance/guides/ui-components/dialog.md`);
  assert.equal(options.redirect, "error");
});

test("audit attaches advice after scoring and clears it on a passing recheck", () => {
  const checks = ruleChecks({ html: "<button>Go</button>", css: "*:focus { outline: none; }", js: "" });
  const audit = buildSiteAudit({ fetchResult: {}, checks });
  const hit = audit.checks.find(c => c.id === "rule-2");
  assert.equal(hit.verdict, "FAIL");
  assert.equal(hit.webGuide.id, "accessibility");
  assert.equal(hit.fixWith.command, "/siteasy audit");
  assert.deepEqual(hit.fixWith, remediationMap()[hit.id]);
  assert.equal(audit.deterministic.score, scoreFromChecks(checks).score);
  assert.ok(checks.every(c => !("webGuide" in c)));
  for (const verdict of ["PASS", "NOT_MEASURED"]) {
    const rerun = buildSiteAudit({ fetchResult: {}, checks: [{ ...hit, verdict }] });
    assert.ok(!("webGuide" in rerun.checks[0]));
  }
  assert.equal(guidanceFor({ id: "robots-disallow", verdict: "FAIL" }), null);
});
