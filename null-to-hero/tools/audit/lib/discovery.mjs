// Discovery documents are untrusted data. Keep only observations, never use a
// declared URL as a fetch target or echo descriptions and tool instructions.
import { parse, queryAll } from "./html.mjs";
import { parseLinkHeader } from "./ai-access.mjs";

export const discoveryPaths = {
  catalog: "/.well-known/api-catalog",
  card: "/.well-known/agent-card.json",
};

// Bound the decoded stream, including when a server omits Content-Length.
export async function readSample(response, limit = 256 * 1024) {
  if (!response.body) return { body: "", truncated: false };
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let body = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return { body: body + decoder.decode(), truncated: false };
      if (value.length > limit) {
        body += decoder.decode(value.subarray(0, limit));
        return { body, truncated: true };
      }
      body += decoder.decode(value, { stream: true });
      limit -= value.length;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

const nonempty = s => typeof s === "string" && !!s.trim();
const list = a => Array.isArray(a) && a.length > 0;
const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
function endpoint(value) {
  if (!nonempty(value)) return false;
  try {
    const url = new URL(value);
    return ["https:", "http:", "wss:"].includes(url.protocol) && !url.username && !url.password;
  } catch { return false; }
}

// Check enough structure to distinguish a useful discovery response from
// unrelated JSON. This deliberately does not claim protocol conformance.
function inspectCard(data) {
  if (!nonempty(data?.name) || !nonempty(data.description) || !nonempty(data.version))
    return { state: "incomplete", hint: "Check the card name, description and version." };
  if (!list(data.skills) || !data.skills.every(s => nonempty(s?.id) && nonempty(s.name)))
    return { state: "incomplete", hint: "Provide skills with an id and name." };
  const modern = data.supportedInterfaces;
  if (modern === undefined && endpoint(data.url))
    return { state: "legacy", skills: data.skills.length, hint: "Check client compatibility with the earlier single-URL card format." };
  if (!list(modern) || !modern.every(i => endpoint(i?.url) && nonempty(i.protocolBinding) && nonempty(i.protocolVersion)))
    return { state: "incomplete", hint: "Check each supported interface URL, protocol binding and protocol version." };
  return { state: "observed", skills: data.skills.length, interfaces: modern.length };
}

function inspectCatalog(data) {
  const entries = data?.linkset;
  if (!list(entries) || !entries.every(entry => object(entry) &&
      Object.entries(entry).some(([rel, links]) => rel !== "anchor" && list(links) &&
        links.every(link => nonempty(link?.href)))))
    return { state: "incomplete", hint: "Check the linkset array and supply link targets with href in each entry." };
  return { state: "observed", entries: entries.length };
}

export function inspectResponse(kind, probe) {
  if (!probe) return { state: "not-measured" };
  if (probe.error) return { state: "unavailable", hint: "Retry the request before drawing conclusions." };
  const { status, body, truncated } = probe;
  const mediaType = (probe.contentType || "").split(";")[0].trim().toLowerCase();
  const evidence = { status, mediaType };
  if (status === 404 || status === 410) return { ...evidence, state: "absent" };
  if (status === 401 || status === 403) return { ...evidence, state: "restricted", hint: "Confirm the intended access policy." };
  if (status >= 300 && status < 400) return { ...evidence, state: "redirect", hint: "Review the redirect destination separately." };
  if (status === 206 || truncated) return { ...evidence, state: "partial", hint: "Inspect the complete response before validating it." };
  if (status !== 200 && status !== 204) return { ...evidence, state: "unavailable", hint: "Check the HTTP response and retry." };
  if (!nonempty(body)) return { ...evidence, state: "empty", hint: "Check the response body." };
  if (mediaType === "text/html" || mediaType === "application/xhtml+xml" || /^\s*<(?:!doctype\s+html|html|head|body)\b/i.test(body))
    return { ...evidence, state: "html", hint: kind === "markdown" ? "Only HTML was observed for this request." : "Check whether the site fallback handles this path." };
  if (kind === "text") return { ...evidence, state: mediaType.startsWith("text/") ? "observed" : "other" };
  if (kind === "markdown") {
    if (mediaType !== "text/markdown") return { ...evidence, state: "other", hint: "Check the negotiated media type." };
    const varies = (probe.vary || "").toLowerCase().split(",").some(s => ["accept", "*"].includes(s.trim()));
    return { ...evidence, state: "observed", varies, ...(varies ? {} : { hint: "If HTML and Markdown share a cache, review Vary: Accept." }) };
  }
  let data;
  try { data = JSON.parse(body); }
  catch { return { ...evidence, state: "invalid-json", hint: "Serve a complete JSON document." }; }
  if (kind === "json") return { ...evidence, state: object(data) ? "observed" : "invalid-json" };
  const result = kind === "catalog" ? inspectCatalog(data) : inspectCard(data);
  const expected = kind === "catalog" ? "application/linkset+json" : "application/json";
  if (mediaType !== expected && !result.hint) result.hint = `Review Content-Type. Expected ${expected}.`;
  return { ...evidence, ...result };
}

export function discoveryReport({ rawHtml, headers, url, probes }) {
  const doc = parse(rawHtml || "");
  const links = [...parseLinkHeader(headers?.link), ...queryAll(doc, "link").map(node => ({ ...node.attrs, html: true }))];
  const relations = new Set();
  let catalogDeclared = false;
  const base = queryAll(doc, "base").find(node => node.attrs.href)?.attrs.href;
  for (const { rel, href, html } of links) {
    if (!nonempty(href)) continue;
    for (const token of (rel || "").toLowerCase().split(/\s+/)) {
      if (["api-catalog", "service-doc", "service-desc", "mcp-server-card", "search", "describedby"].includes(token))
        relations.add(token);
      if (token === "api-catalog" && url) {
        try {
          const target = new URL(href, html && base ? new URL(base, url) : url);
          target.hash = "";
          if (target.href === new URL(discoveryPaths.catalog, url).href) catalogDeclared = true;
        } catch { /* malformed declarations are not probe targets */ }
      }
    }
  }
  const catalog = probes?.catalog ?? { state: "not-measured" };
  return {
    relations: [...relations].sort(),
    markdown: probes?.markdown ?? { state: "not-measured" },
    catalog: catalogDeclared && catalog.state !== "observed"
      ? { ...catalog, hint: `The page advertises this catalog. ${catalog.hint || "Verify the link and response."}` } : catalog,
    card: probes?.card ?? { state: "not-measured" },
  };
}
