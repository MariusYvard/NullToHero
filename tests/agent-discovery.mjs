import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { promises as dns } from "node:dns";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { fetchTarget } from "../null-to-hero/tools/audit/fetch.mjs";
import { discoveryReport, inspectResponse, readSample } from "../null-to-hero/tools/audit/lib/discovery.mjs";
import { checkAiFiles, checkLlmsTxt, checkMarkdownNegotiation } from "../null-to-hero/tools/audit/lib/ai-access.mjs";

const page = "https://example.test/docs";
const card = { name: "Guide", description: "PRIVATE_FIXTURE", version: "1",
  skills: [{ id: "find", name: "Search" }],
  supportedInterfaces: [{ url: "https://external.test/rpc", protocolBinding: "JSONRPC", protocolVersion: "1.0" }] };
const catalog = { linkset: [{ "service-desc": [{ href: "https://external.test/openapi.json" }] }] };
const json = value => ({ status: 200, contentType: "application/json", body: JSON.stringify(value) });
const cli = (script, ...args) => execFileSync(process.execPath, [
  fileURLToPath(new URL("../null-to-hero/tools/audit/" + script + ".mjs", import.meta.url)), ...args,
], { encoding: "utf8", stdio: "pipe" });

test("the byte cap cancels a streaming response and preserves split UTF-8 characters", async () => {
  let cancelled = false;
  const stream = new ReadableStream({
    start(c) { c.enqueue(Uint8Array.of(195)); c.enqueue(Uint8Array.of(169, 97, 98)); },
    cancel() { cancelled = true; },
  });
  assert.deepEqual(await readSample(new Response(stream), 3), { body: "éa", truncated: true });
  assert.equal(cancelled, true);
  assert.deepEqual(await readSample(new Response("abc"), 3), { body: "abc", truncated: false });
});

test("classifies missing, restricted, partial, HTML, and failed responses separately", () => {
  for (const [probe, expected] of [
    [undefined, "not-measured"], [{ error: "timeout" }, "unavailable"], [{ status: 500 }, "unavailable"],
    [{ status: 403 }, "restricted"], [{ status: 404 }, "absent"], [{ status: 410 }, "absent"],
    [{ status: 302 }, "redirect"], [{ status: 204 }, "empty"], [{ status: 206 }, "partial"],
    [{ ...json(card), truncated: true }, "partial"], [{ ...json(card), body: "  <html>" }, "html"],
    [{ ...json(card), contentType: "text/html; charset=UTF-8" }, "html"],
    [{ ...json(card), body: "{" }, "invalid-json"], [json({}), "incomplete"],
  ]) assert.equal(inspectResponse("card", probe).state, expected);
});

test("card and catalog checks require usable structure without returning supplied text", () => {
  const observed = inspectResponse("card", json(card));
  assert.equal(observed.state, "observed");
  assert.equal(observed.interfaces, 1);
  assert.equal(observed.skills, 1);
  assert.doesNotMatch(JSON.stringify(observed), /PRIVATE_FIXTURE|external/);
  assert.equal(inspectResponse("card", json({ ...card, skills: [null] })).state, "incomplete");
  assert.equal(inspectResponse("card", json({ ...card, supportedInterfaces: [{ url: "invalid" }] })).state, "incomplete");
  assert.equal(inspectResponse("card", json({ ...card, supportedInterfaces: undefined, url: page })).state, "legacy");
  assert.equal(inspectResponse("catalog", json({ linkset: [{}] })).state, "incomplete");
  assert.match(inspectResponse("catalog", json(catalog)).hint, /linkset\+json/);
});

test("matching catalog declarations get specific advice, other locations remain unverified", () => {
  const args = { url: page, probes: { catalog: { state: "absent" } },
    rawHtml: '<base href="https://elsewhere.test/"><link rel="api-catalog" href="/.well-known/api-catalog">' };
  assert.equal(discoveryReport(args).catalog.hint, undefined);
  const linked = discoveryReport({ ...args, headers: { link: '</.well-known/api-catalog>; rel="service-doc API-catalog"' } });
  assert.match(linked.catalog.hint, /advertises/);
  assert.deepEqual(linked.relations, ["api-catalog", "service-doc"]);
});

test("a cache hint requires observed Markdown without a matching Vary header", () => {
  const markdown = { status: 200, contentType: "text/markdown", body: "# Guide" };
  assert.equal(inspectResponse("markdown", { ...markdown, vary: "Origin, ACCEPT" }).hint, undefined);
  assert.equal(inspectResponse("markdown", { ...markdown, body: "<!doctype html>" }).state, "html");
  assert.equal(inspectResponse("markdown", { ...markdown, body: " " }).state, "empty");
  assert.equal(inspectResponse("text", { ...markdown, contentType: "image/png" }).state, "other");
  assert.equal(inspectResponse("text", { ...markdown, contentType: "text/plain" }).state, "observed");
});

test("HTML fallbacks and old status-only snapshots cannot prove AI file presence", () => {
  const probes = { aiFiles: {
    "/llms.txt": { tested: true, status: 200, body: "<!doctype html><html>" },
    "/llms-full.txt": { status: 200 }, "/ai.txt": { status: 404 },
    "/.well-known/ai-plugin.json": { status: 200, state: "invalid-json" },
  } };
  assert.deepEqual(checkAiFiles(probes).value.present, []);
  assert.equal(checkAiFiles(probes).value.unconfirmed.length, 3);
  assert.equal(checkLlmsTxt(probes).value.present, null);
  probes.aiFiles["/llms.txt"] = { tested: true, status: 403, state: "restricted" };
  assert.equal(checkLlmsTxt(probes).verdict, "ADVISORY");
  assert.equal(checkLlmsTxt(probes).value.present, null);
  probes.aiFiles["/llms.txt"] = { tested: true, error: "timeout" };
  assert.equal(checkLlmsTxt(probes).verdict, "NOT_MEASURED");
  assert.doesNotMatch(checkMarkdownNegotiation({ markdownNegotiation: {
    tested: true, status: 404, markdown: true } }).detail, /Server answers/);
});

function mockSite(t, redirect = false) {
  const requests = [];
  t.mock.method(dns, "lookup", async () => [{ address: "93.184.216.34", family: 4 }]);
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const accept = init.headers.accept;
    requests.push({ url, accept, method: init.method || "GET", redirect: init.redirect });
    const respond = (body, type) => new Response(body, { headers: { "content-type": type } });
    if (accept === "text/markdown") return respond("# Example", "text/markdown; charset=utf-8");
    if (accept === "application/linkset+json") return respond(JSON.stringify(catalog), accept);
    if (accept === "application/json") return redirect ? Response.redirect("https://external.test/") : respond(JSON.stringify(card), accept);
    return respond('<link rel="search" href="https://external.test/search"><h1>Example</h1>', "text/html");
  });
  return requests;
}

const options = { target: page, assets: false, renderOpts: { pages: 1 } };
test("opt-in adds only three GETs, does not follow redirects or declared links", async t => {
  const requests = mockSite(t, true);
  assert.equal((await fetchTarget(options)).probes.discovery, undefined);
  assert.equal(requests.length, 1);
  requests.length = 0;
  const result = await fetchTarget({ ...options, agents: true });
  assert.deepEqual(requests.map(r => r.url).sort(), [page, page,
    "https://example.test/.well-known/api-catalog", "https://example.test/.well-known/agent-card.json"].sort());
  assert.ok(requests.every(r => r.method === "GET" && r.redirect === "manual"));
  assert.equal(result.probes.discovery.card.state, "redirect");
  assert.equal(result.probes.discovery.catalog.entries, 1);
  assert.match(result.probes.discovery.markdown.hint, /Vary/);
});

test("robots and discovery share one Markdown request and ignore SPA fallbacks", async t => {
  const requests = mockSite(t);
  const result = await fetchTarget({ ...options, agents: true, robots: true });
  assert.equal(requests.filter(r => r.accept === "text/markdown").length, 1);
  assert.deepEqual(checkAiFiles(result.probes).value.present, []);
  assert.equal(checkLlmsTxt(result.probes).verdict, "ADVISORY");
});

test("saved probes replay offline, summarize and compare without score changes", async t => {
  mockSite(t);
  const dir = mkdtempSync(join(tmpdir(), "nth-discovery-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const snapshot = join(dir, "snapshot.json"), a = join(dir, "a.json"), b = join(dir, "b.json");
  const fetched = await fetchTarget({ ...options, agents: true });
  assert.doesNotMatch(JSON.stringify(fetched.probes), /PRIVATE_FIXTURE|external/);
  writeFileSync(snapshot, JSON.stringify(fetched));
  const after = cli("analyze", "--from", snapshot);
  writeFileSync(b, after);
  const report = JSON.parse(after);
  assert.equal(report.agentDiscovery.card.state, "observed");
  assert.deepEqual(report.agentDiscovery.relations, ["search"]);
  assert.match(cli("summarize", b, "--text"), /A2A card: observed/);
  fetched.probes.discovery.card = { status: 404, state: "absent" };
  writeFileSync(snapshot, JSON.stringify(fetched));
  const before = cli("analyze", "--from", snapshot);
  writeFileSync(a, before);
  assert.deepEqual(JSON.parse(before).deterministic, report.deterministic);
  const diff = JSON.parse(cli("compare", a, b));
  assert.deepEqual(diff.discoveryChanges, [{ key: "card", from: "absent", to: "observed" }]);
  assert.equal(diff.counts.improvements, 0);
  assert.match(cli("compare", a, b, "--md"), /card: absent → observed/);
  report.agentDiscovery.card.skills = 3;
  writeFileSync(a, JSON.stringify(report));
  assert.deepEqual(JSON.parse(cli("compare", a, b)).discoveryChanges, [{ key: "card.skills", from: 3, to: 1 }]);
});

test("local files expose declarations only and default output stays unchanged", () => {
  const file = fileURLToPath(new URL("./eval/fixtures/clean-pass.html", import.meta.url));
  const normal = JSON.parse(cli("analyze", file));
  const extended = JSON.parse(cli("analyze", file, "--agents"));
  assert.equal(normal.agentDiscovery, undefined);
  assert.equal(extended.agentDiscovery.catalog.state, "not-measured");
  assert.deepEqual(normal.deterministic, extended.deterministic);
});
