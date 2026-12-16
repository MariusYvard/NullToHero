#!/usr/bin/env node
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { launchChromium } from "../launch-chromium.mjs";

const viewports = [
  { id: "desktop", width: 1280, height: 800 },
  { id: "narrow", width: 390, height: 844 },
];
const motionModes = ["no-preference", "reduce"];
const defaults = { stops: "0,25,50,75,100", settle: "300" };

function parseStops(input) {
  const values = input.split(",").map(value => value.trim());
  const stops = values.map(Number);
  if (stops.length < 2 || stops[0] !== 0 || stops.at(-1) !== 100 ||
      values.some((value, i) => !/^\d{1,3}$/.test(value) || (i > 0 && stops[i] <= stops[i - 1]))) {
    throw new Error("--stops must be increasing whole percentages from 0 to 100");
  }
  return stops;
}

async function captureProfile(browser, target, out, viewport, motion, options) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    reducedMotion: motion,
  });
  const errors = [];
  try {
    const page = await context.newPage();
    page.on("pageerror", error => errors.push(error.message));
    const response = await page.goto(target, { waitUntil: "load", timeout: 30_000 });
    if (response && !response.ok() && response.status() !== 0) {
      throw new Error("Navigation returned HTTP " + response.status());
    }
    const environment = await page.evaluate(() => ({
      scrollable: document.scrollingElement.scrollHeight > document.scrollingElement.clientHeight + 1,
      visible: document.visibilityState === "visible",
      reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
    }));
    if (!environment.visible || environment.reduced !== (motion === "reduce")) {
      throw new Error("Capture could not confirm page visibility and the requested motion preference");
    }

    const checkpoints = [];
    let previousHash;
    for (const percent of environment.scrollable ? options.stops : [0]) {
      const requestedY = await page.evaluate(progress => {
        const root = document.scrollingElement;
        const y = Math.round((root.scrollHeight - root.clientHeight) * progress / 100);
        window.scrollTo({ top: y, behavior: "instant" });
        return y;
      }, percent);
      await page.waitForTimeout(options.settle);
      const measured = await page.evaluate(selector => {
        const root = document.scrollingElement;
        const stage = selector ? document.querySelector(selector) : null;
        return {
          actualY: root.scrollTop,
          scrollRange: Math.max(0, root.scrollHeight - root.clientHeight),
          horizontalOverflow: Math.max(0, root.scrollWidth - root.clientWidth),
          stage: stage ? { state: stage.getAttribute("data-scroll-state") } : null,
        };
      }, options.stage);
      const name = [viewport.id, motion, String(percent).padStart(3, "0")].join("-") + ".png";
      const image = await page.screenshot({ path: join(out, name), timeout: 15_000 });
      const hash = createHash("sha256").update(image).digest("hex");
      checkpoints.push({
        percent, requestedY, ...measured, screenshot: name,
        sameImageAsPrevious: hash === previousHash,
      });
      previousHash = hash;
    }
    return { viewport, motion, url: page.url(), scrollable: environment.scrollable, errors, checkpoints };
  } finally {
    await context.close();
  }
}

async function main(args) {
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      help: { type: "boolean" },
      out: { type: "string", default: "scroll-checkpoints" },
      stops: { type: "string", default: defaults.stops },
      settle: { type: "string", default: defaults.settle },
      stage: { type: "string" },
    },
  });
  if (values.help) {
    console.log("Usage: node scroll-checkpoints.mjs <url|file> [--out dir] [--stops 0,25,50,75,100] [--settle 300] [--stage selector]");
    return;
  }
  if (positionals.length !== 1) throw new Error("Provide one page URL or HTML file. See --help.");
  const stops = parseStops(values.stops);
  const settle = Number(values.settle);
  if (!/^\d+$/.test(values.settle) || settle > 10_000) {
    throw new Error("--settle must be a whole number of milliseconds from 0 to 10000");
  }
  const input = positionals[0];
  const target = /^(https?|file):\/\//i.test(input) ? input : pathToFileURL(resolve(input)).href;
  const output = resolve(values.out);
  await mkdir(output, { recursive: true });

  const { chromium } = await import("playwright").catch(error => {
    if (error.code !== "ERR_MODULE_NOT_FOUND") throw error;
    const requireFromProject = createRequire(resolve("package.json"));
    try {
      return requireFromProject("playwright");
    } catch (projectError) {
      if (projectError.code !== "MODULE_NOT_FOUND") throw projectError;
      throw new Error("Install Playwright in the page project's folder or the NullToHero checkout.", { cause: projectError });
    }
  });
  const browser = await launchChromium(chromium);
  try {
    const out = await mkdtemp(join(output, "scroll-"));
    const profiles = [];
    for (const viewport of viewports) {
      for (const motion of motionModes) {
        profiles.push(await captureProfile(browser, target, out, viewport, motion, { stops, settle, stage: values.stage }));
      }
    }
    const report = { schemaVersion: 1, runtime: "desktop-chromium", requestedStops: stops, settleMs: settle,
      stageSelector: values.stage ?? null, profiles };
    const reportPath = join(out, "report.json");
    await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n");
    console.log(reportPath);
  } finally {
    await browser.close();
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
