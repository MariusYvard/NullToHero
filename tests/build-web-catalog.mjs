// Maintainer tool. Read committed blobs, independent of local edits and autocrlf.
// node tests/build-web-catalog.mjs ../modern-web-guidance [--check]
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";

const checkout = process.argv[2];
if (!checkout) throw new Error("Provide a local checkout of GoogleChrome/modern-web-guidance");
const git = (...args) => execFileSync("git", ["-C", checkout, ...args], { encoding: "utf8" });
const revision = git("rev-parse", "HEAD").trim();
const root = "skills/modern-web-guidance/guides/";
const files = git("ls-tree", "-r", revision, "--", root).trim().split("\n");
const ids = new Set();
const guides = [];
for (const line of files) {
  const [meta, path] = line.split("\t");
  if (!path?.endsWith(".md")) continue;
  const match = /^([a-z0-9-]+)\/([a-z0-9-]+)\.md$/.exec(path.slice(root.length));
  assert.ok(match, `Unexpected guide path: ${path}`);
  const [, category, id] = match;
  assert.ok(!ids.has(id), `Ambiguous guide: ${id}`);
  ids.add(id);
  const blob = meta.split(" ")[2];
  const body = git("cat-file", "blob", blob);
  const title = body.match(/^# (.+)$/m)?.[1].trim();
  assert.ok(title, `Missing title: ${path}`);
  const features = [...new Set(Array.from(body.matchAll(/^Baseline status for (.+?): /gm), m => m[1]))];
  guides.push({ category, id, title, features, blob });
}
assert.ok(guides.length, "Empty catalog");
const target = new URL("../null-to-hero/tools/web/catalog.json", import.meta.url);
const json = JSON.stringify({ revision, guides }, null, 2) + "\n";
if (process.argv.includes("--check")) assert.equal(readFileSync(target, "utf8"), json);
else writeFileSync(target, json);
console.log(`${guides.length} guides at ${revision}`);
