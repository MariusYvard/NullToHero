import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const { revision, guides } = JSON.parse(readFileSync(new URL("./catalog.json", import.meta.url), "utf8"));
const base = "GoogleChrome/modern-web-guidance";
const pathFor = g => `skills/modern-web-guidance/guides/${g.category}/${g.id}.md`;
const byId = new Map(guides.map(g => [g.id, g]));

// NullToHero review prompts remain useful without network access. Each one
// describes a scenario to exercise, never a result inferred from the source.
const review = {
  accessibility: "Walk the journey with the keyboard. Check visible focus, the announced name and the next focus target after a change.",
  "built-in-ai": "Try a device with no model, a cancelled download and an unsupported language. Keep the manual task available.",
  css: "Test a narrow parent on a wide screen and long labels at increased text size. Verify the base layout without the enhancement.",
  forms: "Submit an incomplete form, correct one field and retry. Preserve entered values and announce errors without relying on color.",
  html: "Inspect the parsed DOM and accessibility tree. Test links, headings and controls before client scripts initialize.",
  js: "Repeat the interaction after navigating away and back. Check for duplicate handlers and stale asynchronous updates.",
  performance: "Record the same interaction before and after the change on a slower device. Separate local timings from field data.",
  privacy: "Repeat with optional permissions denied. Check what leaves the browser and whether the essential task still works.",
  pwa: "Test first visit, offline revisit and a version update. Verify that unsaved work survives the transition.",
  security: "Trace untrusted data to its destination. Check the boundary with harmless text containing markup and verify the intended rendering.",
  "ui-atoms": "Check the control in its smallest slot with touch, keyboard and long text. Keep a visible accessible action.",
  "ui-behaviors": "Interrupt the action midway, then repeat with reduced motion. Verify the final state and focus in both paths.",
  "ui-components": "Try a native element first. Exercise opening, keyboard navigation, dismissal and focus recovery where applicable.",
  "user-experience": "Complete the main task on a compact touch screen and with a keyboard. Record any step requiring hover or precision.",
  "visual-design": "Compare light, dark and forced colors with fallback fonts. Check contrast and clipping at increased text size.",
  wasm: "Measure startup and memory on the lowest target device. Exercise a failed module load and the recovery path.",
  webmcp: "Keep an equivalent manual path. Check input validation, user confirmation for consequential actions and cancellation.",
};

// Keep these choices separate from detection. A hint can explain a finding,
// never change its verdict or count as evidence that a browser supports an API.
export const routes = {
  accessibility: ["rule-2", "rule-4", "rule-5", "rule-6", "rule-10", "rule-44", "rule-75", "heading-order", "invalid-aria-attribute"],
  icons: ["rule-3"],
  color: ["contrast-ratio", "rule-1"],
  forms: ["rule-7", "rule-26"],
  "accessible-error-announcement": ["rule-23"],
  "natural-interactions": ["tap-target-size", "tap-target-spacing", "rule-8", "rule-9"],
  "responsive-design": ["horizontal-overflow-375", "viewport-meta", "rule-14", "rule-15", "rule-72"],
  "respect-os-text-scale": ["body-font-size", "rule-16"],
  typography: ["line-measure", "rule-17"],
  "visually-stable-font-fallbacks": ["rule-32"],
  performance: ["img-dimensions", "rule-12", "media-weight"],
  "optimize-image-priority": ["rule-13"],
  "optimize-script-priority": ["rule-31"],
  "lazy-load-video-and-audio": ["rule-66"],
  motion: ["motion-reduced-guard", "ui-motion-duration", "decorative-loop-budget", "rule-20", "rule-21", "rule-22", "rule-47", "rule-63", "rule-82", "rule-83", "rule-84"],
  "dark-mode": ["rule-45"],
  html: ["invalid-dom-nesting", "html-lang", "rule-36"],
  "secure-external-subresources": ["subresource-integrity"],
  "sanitize-untrusted-html": ["rule-29"],
  "large-scene-rendering": ["rule-79", "rule-80"],
  privacy: ["consent-required-tracker"],
};

const checkGuides = new Map(Object.entries(routes).flatMap(([id, checks]) => checks.map(check => [check, id])));

export function guide(id) {
  const g = byId.get(id);
  if (!g) throw new Error(`Unknown web guide: ${id}`);
  return { id, title: g.title, category: g.category, verify: review[g.category],
    url: `https://github.com/${base}/blob/${revision}/${pathFor(g)}` };
}

export function guidanceFor({ id, verdict }) {
  if (!["FAIL", "WARN", "ADVISORY"].includes(verdict) || !checkGuides.has(id)) return null;
  return guide(checkGuides.get(id));
}

const aliases = {
  dialog: "modal modale dialogue confirmation showModal",
  "declarative-dialog-popover-control": "popover popovertarget invoker",
  "navigation-drawer": "tiroir hamburger mobile",
  "size-aware-styling": "container queries conteneur",
  "responsive-table": "tableau responsive",
  "validate-input-after-interaction": "user-invalid validation saisie",
  "accessible-error-announcement": "erreur formulaire annonce",
  "optimize-image-priority": "lcp fetchpriority image hero",
  "identify-inp-causes": "inp interaction latency",
  "visually-stable-font-fallbacks": "cls police font fallback",
  motion: "reduced motion animation mouvement reduit",
  "parallax-scroll-effects": "parallaxe defilement",
  "dark-mode": "theme sombre",
  accessibility: "accessibilite clavier focus",
  "sanitize-untrusted-html": "xss sanitization",
};

function words(text) {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").match(/[a-z0-9]+/g) || [];
}

export function search(query) {
  const terms = [...new Set(words(query))];
  if (!terms.length) throw new Error("Provide a web capability to search for");
  if (byId.has(query)) return [guide(query)];
  return guides.map(g => {
    const primary = new Set(words([g.id, g.title, aliases[g.id]].join(" ")));
    const secondary = new Set(words(g.features.join(" ")));
    // Break ties in favor of a dedicated guide over a narrower variant.
    const boost = terms.includes(g.id) ? 1 : 0;
    const score = terms.reduce((n, t) => n + (primary.has(t) ? 4 : secondary.has(t) ? 2 : g.category === t ? 1 : 0), boost);
    return { id: g.id, score };
  }).filter(hit => hit.score > 0).sort((a, b) => b.score - a.score)
    .slice(0, 5).map(hit => guide(hit.id));
}

// Only an explicit read requests a file. No project data or search terms
// travel to GitHub. Verify the pinned Git object before displaying any text.
export async function readGuide(id, checkout) {
  const g = byId.get(id);
  if (!g) throw new Error(`Unknown web guide: ${id}`);
  const path = pathFor(g);
  let text;
  if (checkout) {
    text = readFileSync(`${checkout}/${path}`, "utf8").replace(/\r\n/g, "\n");
  } else {
    const response = await fetch(`https://raw.githubusercontent.com/${base}/${revision}/${path}`, {
      redirect: "error", signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`Guide unavailable (HTTP ${response.status})`);
    text = await response.text();
  }
  const hash = createHash("sha1").update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest("hex");
  if (hash !== g.blob) throw new Error(`Guide differs from the indexed revision: ${id}`);
  return text;
}
