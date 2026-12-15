import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { handle, signSession } from "../null-to-hero/tools/cms/bridge.mjs";
import { accountStore } from "../null-to-hero/tools/cms/accounts-store.mjs";
import { hashPassword } from "../null-to-hero/tools/cms/cms-account.mjs";
import { cookiesFrom } from "../null-to-hero/tools/cms/cms-diagnose.mjs";
import { apply, artefacts, checkPagesOutput, deploymentFor, plan, policyFrom } from "../null-to-hero/tools/cms/cms-scaffold.mjs";
import { readProject } from "../null-to-hero/tools/cms/cms-lint.mjs";

const PASSWORD = "test-only-cms-password";
const NEW_PASSWORD = "test-only-cms-password-reset";
const SECRET = "test-only-cms-session-secret".repeat(2);
const OWNER = "owner@example.test";
const EDITOR = "editor@example.test";
const NOW = Date.parse("2026-11-30T10:00:00Z");
const HASH = hashPassword(PASSWORD);
const jarFrom = headers => Object.fromEntries(cookiesFrom(headers));
const ENV = {
  NTH_CMS_SESSION_SECRET: SECRET,
  NTH_CMS_ACCOUNTS_URL: "https://database.example.test/rest/v1",
  NTH_CMS_ACCOUNTS_TOKEN: "sb_secret_fixture",
  NTH_CMS_ACCOUNTS_SITE: "fixture-test",
  NTH_CMS_ACCOUNTS: JSON.stringify([
    { email: OWNER, password: HASH, roles: ["admin", "editor"] },
    { email: EDITOR, password: HASH, roles: ["editor"] },
  ]),
};
const DEFINITION = {
  accounts: "managed", locale: "fr", branch: "content", roles: ["editor", "manager"], quota: [],
  media: { folder: "static/uploads", public: "/uploads", max_width: 1200, quality: 0.8 },
  collections: [{ name: "copy", label: "Copy", file: "content/home.json", fields: [{ name: "title", widget: "string" }] }],
};

test("the session endpoint limits request bodies and accepts same-origin clients", async () => {
  const url = "https://cms.example.test/api/cms/session";
  const post = (body, headers) => handle(new Request(url, { method: "POST", body, headers }), ENV);
  const response = await post(JSON.stringify({ email: OWNER, password: PASSWORD }), {
    origin: new URL(url).origin, "sec-fetch-site": "same-origin",
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("cross-origin-resource-policy"), "same-origin");
  assert.equal((await post("{}", { "sec-fetch-site": "same-site" })).status, 403);
  assert.equal((await post("{}", { origin: "null" })).status, 403);
  assert.equal((await post("{}", { "content-length": "16385" })).status, 413);
  assert.equal((await post(" ".repeat(16385))).status, 413);
  assert.equal((await post("{}")).status, 400);
});

test("Pages preflight checks the actual public directory without rewriting routes", t => {
  const root = mkdtempSync(join(tmpdir(), "nth-cms-pages-output-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cli = fileURLToPath(new URL("../null-to-hero/tools/cms/cms-scaffold.mjs", import.meta.url));
  const checkOutput = (...args) => spawnSync(process.execPath, [cli, "check-pages", ...args], { encoding: "utf8" });
  assert.equal(checkOutput().status, 2);
  const declared = { ...DEFINITION, host: "cloudflare-pages" };
  assert.match(checkPagesOutput(root).join("\n"), /Missing admin\/index\.html/);
  const files = plan(root, declared).filter(file => file.path.startsWith("admin/") || file.path === "_headers");
  apply(root, files);
  const editor = readFileSync(join(root, "admin/index.html"), "utf8");
  const bundle = editor.match(/src="[^"]*(decap-cms-[^/]+)\/decap-cms\.js"/)[1];
  mkdirSync(join(root, "admin", bundle));
  writeFileSync(join(root, "admin", bundle, "decap-cms.js"), "");
  writeFileSync(join(root, "_headers"), "/admin/*\n  Content-Security-Policy: \n  X-Robots-Tag: noindex\n");
  const incomplete = checkPagesOutput(root).join("\n");
  assert.match(incomplete, /decap-cms\.js/);
  assert.match(incomplete, /Content-Security-Policy/);
  writeFileSync(join(root, "admin", bundle, "decap-cms.js"), "// Build fixture");
  const headers = files.find(file => file.path === "_headers");
  writeFileSync(join(root, "_headers"), headers.body.replaceAll("\n", "\r\n"));
  assert.deepEqual(checkPagesOutput(root), []);

  const routesPath = join(root, "_routes.json");
  const validRoutes = JSON.stringify({ version: 1, include: ["/api/*", "/other"], exclude: ["/api/*.json"] });
  writeFileSync(routesPath, validRoutes);
  assert.deepEqual(checkPagesOutput(root), []);
  assert.equal(checkOutput(root).status, 0);
  assert.equal(readFileSync(routesPath, "utf8"), validRoutes);
  writeFileSync(routesPath, JSON.stringify({ version: 1, include: ["/api/*"], exclude: ["/api/*session"] }));
  assert.match(checkPagesOutput(root).join("\n"), /must route \/api\/cms\/session/);
  assert.equal(checkOutput(root).status, 1);
  writeFileSync(routesPath, "{");
  assert.match(checkPagesOutput(root).join("\n"), /valid JSON/);

  mkdirSync(join(root, "nth-cms-server"));
  writeFileSync(join(root, ".dev.vars.preview"), "FIXTURE=private");
  writeFileSync(join(root, "_worker.js"), "export default {}");
  const issues = checkPagesOutput(root).join("\n");
  assert.match(issues, /Remove nth-cms-server/);
  assert.match(issues, /Remove \.dev\.vars\.preview/);
  assert.match(issues, /Remove _worker\.js/);
});

function fixture(backend = "supabase") {
  let state = null;
  let down = false;
  let limited = false;
  const fetch = async (url, options) => {
    const target = new URL(url);
    assert.equal(target.origin, "https://database.example.test");
    assert.equal(options.headers.apikey, backend === "supabase" ? ENV.NTH_CMS_ACCOUNTS_TOKEN : undefined);
    assert.equal(options.headers.authorization, backend === "postgrest" ? `Bearer ${ENV.NTH_CMS_ACCOUNTS_TOKEN}` : undefined);
    if (down) return new Response(null, { status: 503 });
    if (target.pathname.endsWith("/rpc/nth_cms_allow_login")) return Response.json(!limited);
    if (options.method === "GET") return Response.json(state ? [state] : []);
    const payload = JSON.parse(options.body);
    if (options.method === "POST") {
      assert.equal(options.headers.prefer, "resolution=ignore-duplicates,return=representation");
      state ||= payload;
    }
    if (options.method === "PATCH") {
      if (target.searchParams.get("revision") !== `eq.${state?.revision}`) return Response.json([]);
      state = { ...state, ...payload };
    }
    return Response.json([state]);
  };
  const policy = policyFrom({ ...DEFINITION, account_backend: backend });
  const call = (path, body, jar = {}, headers = {}, env = ENV) => handle(new Request(`https://cms.example.test/api/cms${path}`, {
    method: "POST", body: JSON.stringify(body), headers: {
      cookie: Object.entries(jar).map(([name, value]) => `${name}=${value}`).join("; "),
      "x-nth-csrf": jar["__Host-nth_cms_csrf"] || "", ...headers,
    },
  }), env, { fetch, policy, now: NOW });
  const login = (email, password = PASSWORD, env) => call("/session", { email, password }, {}, {}, env);
  const manage = (jar, operation, params = {}, headers) => call("", { action: "accounts", params: { operation, ...params } }, jar, headers);
  return { login, manage, call, down: () => { down = true; }, limit: () => { limited = true; } };
}

test("managed accounts migrate existing records and revoke access across sessions", async () => {
  const { login, manage, call } = fixture();
  assert.equal((await login(EDITOR)).status, 503);
  const initial = await login(OWNER);
  assert.equal(initial.status, 200);
  assert.equal(initial.headers.get("cache-control"), "no-store");
  const owner = jarFrom(initial.headers);
  const editor = jarFrom((await login(EDITOR, PASSWORD, { ...ENV, NTH_CMS_ACCOUNTS: undefined })).headers);
  assert.equal((await manage(editor, "list")).status, 403);
  assert.equal((await manage(owner, "list", {}, { "x-nth-csrf": "missing" })).status, 403);
  assert.equal((await manage(owner, "list", {}, { origin: "https://other.example.test" })).status, 403);
  const listing = await (await manage(owner, "list")).json();
  assert.deepEqual(Object.keys(listing.accounts[0]).sort(), ["active", "email", "roles"]);
  assert.equal(listing.accounts.length, 2);
  assert.equal((await manage(owner, "disable", { email: OWNER })).status, 409);
  assert.equal((await manage(owner, "roles", { email: OWNER, roles: ["editor"] })).status, 409);

  const reviewer = "reviewer@example.test";
  assert.equal((await manage(owner, "create", { email: reviewer, roles: ["bogus"], password: PASSWORD })).status, 422);
  assert.equal((await manage(owner, "create", { email: reviewer, roles: ["manager"], password: PASSWORD })).status, 200);
  const reviewerCookie = jarFrom((await login(reviewer)).headers);
  const reset = await manage(owner, "reset", { email: reviewer, password: NEW_PASSWORD });
  assert.equal(reset.status, 200);
  const audit = await reset.text();
  assert.match(audit, /"operation":"reset"/);
  assert.ok(!audit.includes(NEW_PASSWORD) && !audit.includes("scrypt$"));
  assert.equal((await call("", { action: "getDeployPreview" }, reviewerCookie)).status, 401);
  assert.equal((await login(reviewer)).status, 401);
  const updatedCookie = jarFrom((await login(reviewer, NEW_PASSWORD)).headers);
  assert.equal((await manage(owner, "roles", { email: reviewer, roles: ["admin"] })).status, 200);
  assert.equal((await call("", { action: "getDeployPreview" }, updatedCookie)).status, 401);
  const adminOnly = jarFrom((await login(reviewer, NEW_PASSWORD)).headers);
  assert.equal((await manage(adminOnly, "list")).status, 200);
  assert.equal((await call("", { action: "getDeployPreview" }, adminOnly)).status, 403);
  assert.equal((await manage(owner, "disable", { email: reviewer })).status, 200);
  assert.equal((await login(reviewer, NEW_PASSWORD)).status, 401);
  assert.equal((await manage(owner, "enable", { email: reviewer })).status, 200);
  assert.equal((await manage(adminOnly, "list")).status, 401);
  const reenabled = jarFrom((await login(reviewer, NEW_PASSWORD)).headers);
  assert.equal((await manage(owner, "revoke", { email: reviewer })).status, 200);
  assert.equal((await manage(reenabled, "list")).status, 401);
  assert.equal((await manage(owner, "remove", { email: reviewer })).status, 200);
  assert.equal((await login(reviewer, NEW_PASSWORD)).status, 401);
});

test("managed requests fail closed and simultaneous updates cannot overwrite each other", async () => {
  const { login, manage, down, limit, call } = fixture();
  const owner = jarFrom((await login(OWNER)).headers);
  const oldClaims = { sub: OWNER, email: OWNER, roles: ["admin"], csrf: "c", iat: NOW, exp: NOW + 60_000 };
  const stale = { "__Host-nth_cms": signSession(oldClaims, SECRET), "__Host-nth_cms_csrf": "c" };
  assert.equal((await manage(stale, "list")).status, 401);
  const results = await Promise.all([
    manage(owner, "roles", { email: EDITOR, roles: ["manager"] }),
    manage(owner, "disable", { email: EDITOR }),
  ]);
  assert.deepEqual(results.map(response => response.status).sort(), [200, 409]);
  limit();
  assert.equal((await login(OWNER)).status, 429);
  down();
  assert.equal((await manage(owner, "list")).status, 503);
  assert.equal((await login(OWNER)).status, 503);
  assert.equal((await call("/other", {})).status, 404);
});

test("PostgREST works with bearer authentication and no Supabase API key", async () => {
  const { login, manage } = fixture("postgrest");
  const session = await login(OWNER);
  assert.equal(session.status, 200);
  const directory = await manage(jarFrom(session.headers), "list");
  assert.equal(directory.status, 200);
  assert.equal((await directory.json()).accounts.length, 2);
});

test("SQLite preserves registry state, rejects stale revisions and throttles per namespace", async t => {
  const sqlite = await import("node:sqlite").catch(() => null);
  if (!sqlite) { t.skip("node:sqlite is unavailable in this Node.js version"); return; }
  const db = new sqlite.DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(readFileSync(new URL("../null-to-hero/tools/cms/accounts-sqlite.sql", import.meta.url), "utf8"));
  const store = accountStore({ ...ENV, NTH_CMS_ACCOUNTS_DB: db }, null, "sqlite");
  const other = accountStore({ ...ENV, NTH_CMS_ACCOUNTS_DB: db, NTH_CMS_ACCOUNTS_SITE: "other-site" }, null, "sqlite");
  assert.equal(await store.read(), null);
  await store.init(JSON.parse(ENV.NTH_CMS_ACCOUNTS));
  const original = await store.read();
  await store.init(JSON.parse(ENV.NTH_CMS_ACCOUNTS));
  assert.equal((await store.read()).revision, original.revision);
  await store.save(original, original.accounts, [{ operation: "test" }]);
  await assert.rejects(store.save(original, original.accounts, []), { status: 409 });
  assert.deepEqual((await store.read()).audit, [{ operation: "test" }]);
  assert.equal(await other.read(), null);
  for (let i = 0; i < 12; i++) await store.allowLogin(OWNER);
  await assert.rejects(store.allowLogin(OWNER), { status: 429 });
  await other.allowLogin(OWNER);
  assert.throws(() => accountStore(ENV, null, "d1"), { status: 503 });
});

test("scaffold selects the correct account schema, runtime wiring and handover", () => {
  for (const [host, account_backend, path, setup] of [
    ["netlify", "postgrest", "accounts-postgrest.sql", "nth_cms_runtime"],
    ["cloudflare-pages", "d1", "accounts-sqlite.sql", "NTH_CMS_ACCOUNTS_DB"],
    ["node", "sqlite", "accounts-sqlite.sql", "NTH_CMS_ACCOUNTS_FILE"],
  ]) {
    const config = { ...DEFINITION, host, account_backend };
    const files = plan(tmpdir(), config);
    const schema = files.find(file => file.path === `nth-cms-server/${path}`);
    assert.ok(schema);
    if (account_backend === "postgrest") assert.match(schema.body, /do \$\$ begin[\s\S]+end \$\$;/);
    assert.ok(!files.some(file => file.path === "nth-cms-server/accounts-schema.sql"));
    assert.equal(policyFrom(config).accountBackend, account_backend);
    assert.ok(files.find(file => file.path === "CMS.md").body.includes(setup));
  }
  assert.throws(() => deploymentFor({ ...DEFINITION, host: "vercel", account_backend: "sqlite" }), /requires host: node/);
  assert.throws(() => deploymentFor({ ...DEFINITION, host: "node", accounts: "env", account_backend: "sqlite" }), /requires accounts: managed/);
});

test("GitHub stores authenticated ciphertext and protects the registry revision", async () => {
  const env = { ...ENV, NTH_CMS_ACCOUNTS_GITHUB_REPO: "fixture/secret-registry",
    NTH_CMS_ACCOUNTS_GITHUB_TOKEN: "fixture-only", NTH_CMS_ACCOUNTS_GITHUB_KEY: Buffer.alloc(32, 99).toString("base64url") };
  let content;
  let sha;
  let hidden = true;
  let conflict = false;
  const fetch = async (target, options) => {
    const url = new URL(target);
    if (url.hostname === "database.example.test") return Response.json(true);
    assert.equal(url.hostname, "api.github.com");
    if (url.pathname === "/repos/fixture/secret-registry") return Response.json({ private: hidden, visibility: hidden ? "private" : "public" });
    if (options.method === "GET") return content ? Response.json({ type: "file", encoding: "base64", content, sha }) : new Response(null, { status: 404 });
    if (conflict) return new Response(null, { status: 409 });
    const body = JSON.parse(options.body);
    assert.equal(body.sha, sha);
    assert.equal(body.branch, "main");
    content = body.content;
    sha = (sha ? "b" : "a").repeat(40);
    return Response.json({}, { status: 201 });
  };
  const store = accountStore(env, fetch, "github", "postgrest");
  assert.equal(await store.read(), null);
  await store.allowLogin(OWNER);
  await store.init(JSON.parse(ENV.NTH_CMS_ACCOUNTS));
  const envelope = Buffer.from(content, "base64").toString("utf8");
  assert.match(envelope, /"v":1/);
  assert.ok(!envelope.includes(OWNER) && !envelope.includes(HASH));
  const state = await store.read();
  assert.equal(state.accounts[0].email, OWNER);
  conflict = true;
  await assert.rejects(store.save(state, state.accounts, []), { status: 409 });
  conflict = false;
  await store.save(state, state.accounts, [{ operation: "test" }]);
  await assert.rejects(store.save(state, state.accounts, []), { status: 409 });
  const wrongNamespace = accountStore({ ...env, NTH_CMS_ACCOUNTS_SITE: "other-site" }, fetch, "github", "postgrest");
  await assert.rejects(wrongNamespace.read(), { status: 503 });
  hidden = false;
  await assert.rejects(store.read(), { status: 503 });
  await assert.rejects(store.save(state, state.accounts, []), { status: 503 });
});

test("agency sessions manage only listed registries and cannot be reused on a client site", async t => {
  const sqlite = await import("node:sqlite").catch(() => null);
  if (!sqlite) { t.skip("node:sqlite is unavailable in this Node.js version"); return; }
  const db = new sqlite.DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(readFileSync(new URL("../null-to-hero/tools/cms/accounts-sqlite.sql", import.meta.url), "utf8"));
  const env = { ...ENV, NTH_CMS_ACCOUNTS_DB: db, NTH_CMS_ACCOUNTS_SITE: "central-agency" };
  const declaration = { host: "node", accounts: "managed", account_backend: "sqlite", agency: true,
    agency_sites: [{ site: "client-a", label: "Client A", roles: ["editor"] }, { site: "client-b", label: "Client B", roles: ["manager"] }] };
  const agency = policyFrom(declaration);
  const client = policyFrom({ ...DEFINITION, host: "node", account_backend: "sqlite" });
  for (const site of ["client-a", "client-b", "private-site"]) {
    await accountStore({ ...env, NTH_CMS_ACCOUNTS_SITE: site }, null, "sqlite").init(JSON.parse(ENV.NTH_CMS_ACCOUNTS));
  }
  const call = (path, body, jar = {}, target = {}) => handle(new Request(`https://cms.example.test/api/cms${path}`, {
    method: "POST", body: JSON.stringify(body), headers: {
      cookie: Object.entries(jar).map(([name, value]) => `${name}=${value}`).join("; "),
      "x-nth-csrf": jar["__Host-nth_cms_csrf"] || "",
    },
  }), { ...env, ...target.env }, { policy: target.policy || agency });
  const atClient = { env: { NTH_CMS_ACCOUNTS_SITE: "client-a" }, policy: client };
  assert.equal((await call("/session", { email: OWNER, password: PASSWORD }, {}, { env: atClient.env })).status, 500);
  const admin = jarFrom((await call("/session", { email: OWNER, password: PASSWORD })).headers);
  const editor = jarFrom((await call("/session", { email: EDITOR, password: PASSWORD }, {}, atClient)).headers);
  const manage = (site, operation = "list", params = {}, jar = admin) => call("", { action: "accounts", params: { site, operation, ...params } }, jar);
  assert.deepEqual((await (await manage("client-b")).json()).roles, ["admin", "manager"]);
  assert.equal((await manage("private-site")).status, 403);
  assert.equal((await manage("client-a", "list", {}, editor)).status, 401);
  assert.equal((await call("", { action: "getDeployPreview" }, admin, atClient)).status, 401);
  assert.equal((await call("", { action: "getDeployPreview" }, admin)).status, 403);
  assert.equal((await manage("client-a", "disable", { email: EDITOR })).status, 200);
  assert.equal((await call("", { action: "getDeployPreview" }, editor, atClient)).status, 401);
  const other = await (await manage("client-b")).json();
  assert.equal(other.accounts.find(account => account.email === EDITOR).active, true);
  assert.equal(other.audit.length, 0);
  const files = artefacts(declaration);
  assert.ok(files.some(file => file.path === "nth-cms-server/serve.mjs"));
  assert.ok(!files.some(file => file.path === ".github/workflows/publish-content.yml"));
});

test("scaffold compiles the matching API, policy and headers for each host", async t => {
  for (const host of ["netlify", "vercel", "cloudflare-pages", "node"]) {
    await t.test(host, async t => {
      const root = mkdtempSync(join(tmpdir(), "nth-cms-portable-"));
      t.after(() => rmSync(root, { recursive: true, force: true }));
      const declared = { ...DEFINITION, host, deploy_hook: host === "vercel" };
      // Use the real YAML serializer so the project lint follows the same entry point.
      const { stringify } = await import("../null-to-hero/tools/cms/yaml-lite.mjs");
      writeFileSync(join(root, "CONTENT.md"), `# Content\n\n\`\`\`yaml\n${stringify(declared)}\n\`\`\`\n`);
      if (host === "vercel") writeFileSync(join(root, "vercel.json"), JSON.stringify({ outputDirectory: "out", buildCommand: "node nth-content.mjs" }));
      const files = plan(root, declared);
      apply(root, files, true);
      assert.ok(plan(root, declared).every(file => file.state === "same"));
      const project = readProject(root);
      assert.equal(project.policyPath, deploymentFor(declared).policyPath);
      assert.equal(project.policy.accounts, "managed");
      assert.match(project.headers, /Content-Security-Policy/);
      assert.ok(project.workflow.includes(`--policy prod/${project.policyPath}`));
      assert.match(readFileSync(join(root, "admin/accounts/index.html"), "utf8"), /lang="fr"/);
      const probe = new Request("https://cms.example.test/api/cms", { method: "POST", body: "{}" });
      const module = path => import(pathToFileURL(join(root, path)));
      if (host === "cloudflare-pages") {
        const index = await module("functions/api/cms.js");
        const session = await module("functions/api/cms/session.js");
        assert.equal((await index.onRequest({ request: probe, env: ENV })).status, 401);
        assert.equal((await session.onRequest({ request: new Request(`${probe.url}/session`, { method: "POST", body: "{}" }), env: ENV })).status, 400);
        for (const [handler, url] of [[index, probe.url], [session, `${probe.url}/session`]]) {
          const response = await handler.onRequest({ request: new Request(url), env: ENV });
          assert.equal(response.status, 405);
          assert.equal(response.headers.get("allow"), "POST");
          assert.equal(response.headers.get("cache-control"), "no-store");
        }
      }
      if (host === "netlify") {
        const bridge = await module("netlify/functions/cms.mjs");
        assert.deepEqual(bridge.config.path, ["/api/cms", "/api/cms/session"]);
        assert.equal((await bridge.handle(probe, ENV)).status, 401);
      }
      if (host === "vercel") {
        const config = JSON.parse(readFileSync(join(root, "vercel.json"), "utf8"));
        assert.equal(config.outputDirectory, "out");
        assert.match(project.workflow, /secrets\.NTH_CMS_DEPLOY_HOOK/);
        const checks = [
          ["api/cms.mjs", "/api/cms", 401],
          ["api/cms/session.mjs", "/api/cms/session", 400],
        ];
        const runner = `
          import assert from "node:assert/strict";
          for (const [file, pathname, status] of JSON.parse(process.argv[1])) {
            const { default: handler } = await import(file);
            const request = new Request("https://cms.example.test" + pathname, { method: "POST", body: "{}" });
            assert.equal((await handler.fetch(request)).status, status);
          }
        `;
        const paths = checks.map(([file, pathname, status]) => [pathToFileURL(join(root, file)).href, pathname, status]);
        const check = spawnSync(process.execPath, ["--input-type=module", "--eval", runner, JSON.stringify(paths)],
          { encoding: "utf8", env: { NTH_CMS_SESSION_SECRET: SECRET } });
        assert.equal(check.status, 0, check.stderr || check.error?.message);
      }
      if (host === "node") assert.equal(typeof (await module("nth-cms-server/bridge.mjs")).handle, "function");
      if (host === "cloudflare-pages") {
        rmSync(join(root, "functions/api/cms/session.js"));
        const scaffold = new URL("../null-to-hero/tools/cms/cms-scaffold.mjs", import.meta.url);
        const check = spawnSync(process.execPath, [fileURLToPath(scaffold), "--check", root], { encoding: "utf8" });
        assert.equal(check.status, 1);
        assert.match(check.stdout, /MISSING functions\/api\/cms\/session\.js/);
      }
    });
  }
});
