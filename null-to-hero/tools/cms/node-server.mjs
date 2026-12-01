import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { handle } from "./bridge.mjs";
import POLICY from "./cms-policy.json" with { type: "json" };

let env = process.env;
if (POLICY.accountBackend === "sqlite" || POLICY.accountRateBackend === "sqlite") {
  const { openAccountsDb } = await import("./accounts-node-sqlite.mjs");
  env = { ...env, NTH_CMS_ACCOUNTS_DB: openAccountsDb(env.NTH_CMS_ACCOUNTS_FILE) };
}

const origin = new URL(process.env.NTH_CMS_ORIGIN);
if (origin.protocol !== "https:" || origin.href !== `${origin.origin}/`) {
  throw new Error("NTH_CMS_ORIGIN must be the site's HTTPS origin");
}

const agencyAssets = new Map([
  ["/admin/accounts/", ["../admin/accounts/index.html", "text/html"]],
  ["/admin/accounts/accounts.js", ["../admin/accounts/accounts.js", "text/javascript"]],
  ["/admin/accounts/accounts.css", ["../admin/accounts/accounts.css", "text/css"]],
  ["/admin/theme.css", ["../admin/theme.css", "text/css"]],
]);

const server = createServer(async (incoming, outgoing) => {
  try {
    const url = new URL(incoming.url, origin);
    if (url.origin !== origin.origin || !incoming.url.startsWith("/")) {
      outgoing.writeHead(400).end();
      return;
    }
    if (POLICY.agencySites && ["GET", "HEAD"].includes(incoming.method)) {
      if (["/", "/admin", "/admin/", "/admin/accounts"].includes(url.pathname)) {
        outgoing.writeHead(308, { location: "/admin/accounts/" }).end();
        return;
      }
      const asset = agencyAssets.get(url.pathname);
      if (!asset) { outgoing.writeHead(404).end(); return; }
      outgoing.writeHead(200, {
        "content-type": `${asset[1]}; charset=utf-8`, "cache-control": "no-store", "x-content-type-options": "nosniff",
        "x-robots-tag": "noindex, nofollow",
        "content-security-policy": "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      });
      if (incoming.method === "HEAD") outgoing.end();
      else await pipeline(createReadStream(new URL(asset[0], import.meta.url)), outgoing);
      return;
    }
    const request = new Request(url, {
      method: incoming.method, headers: incoming.headers,
      ...(incoming.method === "POST" ? { body: Readable.toWeb(incoming), duplex: "half" } : {}),
    });
    const response = await handle(request, env);
    for (const [name, value] of response.headers) {
      if (name !== "set-cookie") outgoing.setHeader(name, value);
    }
    const cookies = response.headers.getSetCookie();
    if (cookies.length) outgoing.setHeader("set-cookie", cookies);
    outgoing.writeHead(response.status);
    if (response.body) await pipeline(Readable.fromWeb(response.body), outgoing);
    else outgoing.end();
  } catch {
    if (outgoing.headersSent) outgoing.destroy();
    else outgoing.writeHead(500, { "cache-control": "no-store" }).end();
  }
});

server.listen(Number(process.env.PORT || 8787), process.env.HOST || "127.0.0.1");
