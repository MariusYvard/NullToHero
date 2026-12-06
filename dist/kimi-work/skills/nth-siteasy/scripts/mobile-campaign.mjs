#!/usr/bin/env node
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const LAYERS = new Map([
  ["desktop-chromium-mobile-emulation", "desktop-proxy"],
  ["desktop-webkit-mobile-emulation", "desktop-proxy"],
  ["android-emulator", "android-emulator"],
  ["ios-simulator", "ios-simulator"],
  ["physical-android", "physical-android"],
  ["physical-ios", "physical-ios"],
]);
const RESULTS = ["pass", "fail", "blocked", "not-tested"];
const JOB_FIELDS = ["id", "persona", "runtime", "device", "osVersion", "settings", "goal", "expected"];
const ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const SCREENSHOT = /^[a-z0-9][a-z0-9_-]{0,62}\.(png|jpe?g|webp)$/i;
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;
// Allow every valid combination of text fields, including six-byte JSON escapes.
const MAX_RECEIPT_BYTES = 2 * 1024 * 1024;
const USAGE = `Usage:
  node mobile-campaign.mjs plan <campaign.json>
  node mobile-campaign.mjs report <campaign.json> <evidence-directory>
  node mobile-campaign.mjs run <campaign.json> <new-evidence-directory> <trusted-adapter.mjs> [--timeout <ms>]

Writes JSON to stdout. Only run executes a user-supplied adapter.
Report exits: 0 pass, 1 fail, 2 invalid input, 3 incomplete.`;

function requireValue(condition, message) {
  if (!condition) throw new Error(message);
}

function text(value) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 2048;
}

function textList(value) {
  return Array.isArray(value) && value.length <= 50 && value.every(text);
}

function assertObject(value, label) {
  requireValue(value && typeof value === "object" && !Array.isArray(value), `${label}: expected an object`);
  requireValue(value.schemaVersion === 1, `${label}: expected schemaVersion 1`);
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
  catch (error) { throw new Error(`${path.basename(file)}: ${error.message}`); }
}

function readCampaign(file) {
  const campaign = readJson(file);
  assertObject(campaign, "Campaign");
  requireValue(typeof campaign.id === "string" && ID.test(campaign.id), "Campaign id: expected a lowercase identifier");
  requireValue(text(campaign.build), "Campaign build: expected an immutable build identifier");
  requireValue(Number.isInteger(campaign.maxParallel) && campaign.maxParallel >= 1 && campaign.maxParallel <= 8,
    "Campaign maxParallel: expected an integer from 1 to 8");
  requireValue(Array.isArray(campaign.jobs) && campaign.jobs.length >= 1 && campaign.jobs.length <= 48,
    "Campaign jobs: expected 1 to 48 jobs");
  const ids = new Set();
  const jobs = campaign.jobs.map((job, index) => {
    const label = `Job ${index + 1}`;
    requireValue(job && typeof job.id === "string" && ID.test(job.id) && !WINDOWS_RESERVED.test(job.id),
      `${label} id: expected a portable lowercase identifier`);
    requireValue(!ids.has(job.id), `Duplicate job id: ${job.id}`);
    ids.add(job.id);
    requireValue(LAYERS.has(job.runtime), `${label} runtime: expected one of ${[...LAYERS.keys()].join(", ")}`);
    for (const field of ["persona", "device", "osVersion", "goal", "expected"]) {
      requireValue(text(job[field]), `${label} ${field}: expected non-empty text (up to 2048 characters)`);
    }
    requireValue(textList(job.settings), `${label} settings: expected a list of strings (up to 50)`);
    return Object.fromEntries(JOB_FIELDS.map((field) => [field, job[field]]));
  });
  return { schemaVersion: 1, id: campaign.id, build: campaign.build, maxParallel: campaign.maxParallel, jobs };
}

function planCampaign(campaign) {
  const { jobs, ...identity } = campaign;
  const batches = [];
  for (let i = 0; i < jobs.length; i += campaign.maxParallel) {
    batches.push(jobs.slice(i, i + campaign.maxParallel));
  }
  return { ...identity, batches };
}

function entryStat(file) {
  return fs.lstatSync(file, { throwIfNoEntry: false });
}

function localFile(stat) {
  return stat?.isFile() && stat.size > 0;
}

function identityFor(campaign, job) {
  const { id, ...context } = job;
  return { schemaVersion: 1, campaignId: campaign.id, build: campaign.build, jobId: id, ...context };
}

function readReceipt(root, directoryEntries, campaign, job) {
  const absent = { result: "not-tested", observed: "Missing receipt", steps: [], artifacts: [] };
  if (!directoryEntries.has(job.id)) return absent;
  const dir = path.join(root, job.id);
  const dirStat = entryStat(dir);
  requireValue(dirStat?.isDirectory(), `${job.id}: expected a local directory, not a link`);
  const filenames = new Set(fs.readdirSync(dir));
  if (!filenames.has("receipt.json")) return absent;
  const file = path.join(dir, "receipt.json");
  const stat = entryStat(file);
  requireValue(localFile(stat), `${job.id}/receipt.json: expected a non-empty local file`);
  requireValue(stat.size <= MAX_RECEIPT_BYTES, `${job.id}/receipt.json: exceeds 2 MiB`);
  return validateReceipt(readJson(file), dir, filenames, campaign, job);
}

function validateReceipt(record, dir, filenames, campaign, job) {
  assertObject(record, job.id);
  for (const [field, value] of Object.entries(identityFor(campaign, job))) {
    requireValue(JSON.stringify(record[field]) === JSON.stringify(value), `${job.id}: ${field} does not match the campaign`);
  }
  requireValue(RESULTS.includes(record.result), `${job.id}: invalid result`);
  requireValue(text(record.observed), `${job.id}: observed must explain the outcome`);
  const completed = record.result === "pass" || record.result === "fail";
  requireValue(textList(record.steps) && (!completed || record.steps.length > 0), `${job.id}: steps must describe what was tried`);
  requireValue(Array.isArray(record.artifacts) && record.artifacts.length <= 50 && (!completed || record.artifacts.length > 0),
    `${job.id}: artifacts must list screenshots for completed tests`);
  const names = new Set();
  const artifacts = record.artifacts.map((name) => {
    requireValue(typeof name === "string" && SCREENSHOT.test(name) && !WINDOWS_RESERVED.test(name),
      `${job.id}: expected a portable screenshot filename, not a path`);
    requireValue(!names.has(name.toLowerCase()), `${job.id}: duplicate artifact ${name}`);
    names.add(name.toLowerCase());
    requireValue(filenames.has(name) && localFile(entryStat(path.join(dir, name))),
      `${job.id}/${name}: missing or not a non-empty local file (match filename case)`);
    return `${job.id}/${name}`;
  });
  return { result: record.result, observed: record.observed, steps: record.steps, artifacts };
}

function reportCampaign(campaign, directory) {
  const root = path.resolve(directory);
  requireValue(entryStat(root)?.isDirectory(), "Evidence directory must exist and must not be a link");
  const directoryEntries = new Set(fs.readdirSync(root));
  const counts = Object.fromEntries(RESULTS.map((result) => [result, 0]));
  const jobs = campaign.jobs.map((job) => {
    const receipt = readReceipt(root, directoryEntries, campaign, job);
    counts[receipt.result]++;
    return { ...job, layer: LAYERS.get(job.runtime), ...receipt };
  });
  const status = counts.fail ? "fail" : counts.blocked || counts["not-tested"] ? "incomplete" : "pass";
  return { schemaVersion: 1, campaignId: campaign.id, build: campaign.build, status, counts, jobs };
}

function callAdapter(adapter, dir, identity, timeout) {
  return new Promise((resolve) => {
    let timedOut = false;
    const child = execFile(process.execPath, [adapter], {
      cwd: dir, killSignal: "SIGKILL", maxBuffer: MAX_RECEIPT_BYTES, windowsHide: true,
    }, (error, stdout) => {
      clearTimeout(deadline);
      resolve({ error, stdout, timedOut });
    });
    const deadline = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
      // Descendants can still hold the pipes even after the adapter exits.
      child.stdout.destroy();
      child.stderr.destroy();
    }, timeout);
    child.stdin.on("error", () => {}); // The process may exit before reading the work order.
    child.stdin.end(JSON.stringify(identity));
  });
}

async function runCampaign(campaign, directory, entry, timeout) {
  const adapter = path.resolve(entry);
  requireValue(path.extname(adapter) === ".mjs" && localFile(entryStat(adapter)), "Expected a local .mjs adapter file");
  const root = path.resolve(directory);
  try { fs.mkdirSync(root); }
  catch (error) { throw new Error(`Use a new evidence directory whose parent exists (${error.code})`); }
  for (const batch of planCampaign(campaign).batches) {
    await Promise.all(batch.map(async (job) => {
      const dir = path.join(root, job.id);
      fs.mkdirSync(dir);
      const identity = identityFor(campaign, job);
      const { error, stdout, timedOut } = await callAdapter(adapter, dir, identity, timeout);
      let result;
      let reason;
      if (timedOut) reason = `Adapter timed out (${timeout} ms)`;
      else if (error) {
        if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") reason = "Adapter output limit exceeded";
        else reason = `Adapter failed (exit ${Number.isInteger(error.code) ? error.code : "unknown"})`;
      } else {
        try {
          const record = JSON.parse(stdout);
          const valid = validateReceipt(record, dir, new Set(fs.readdirSync(dir)), campaign, job);
          result = { ...valid, artifacts: record.artifacts };
        } catch { reason = "Adapter produced an invalid receipt"; }
      }
      result ??= { result: "blocked", observed: reason, steps: [], artifacts: [] };
      fs.writeFileSync(path.join(dir, "receipt.json"), `${JSON.stringify({ ...identity, ...result }, null, 2)}\n`, { flag: "wx" });
    }));
  }
  return reportCampaign(campaign, root);
}

async function main(args) {
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
    console.log(USAGE);
    return 0;
  }
  const [command, file, directory, adapter, flag, value] = args;
  const plan = command === "plan" && args.length === 2;
  const report = command === "report" && args.length === 3;
  const run = command === "run" && (args.length === 4 || (args.length === 6 && flag === "--timeout"));
  requireValue(plan || report || run, USAGE);
  const campaign = readCampaign(file);
  const timeout = value === undefined ? 120_000 : Number(value);
  requireValue(Number.isInteger(timeout) && timeout >= 100 && timeout <= 900_000,
    "--timeout must be an integer from 100 to 900000 ms");
  const output = run ? await runCampaign(campaign, directory, adapter, timeout)
    : report ? reportCampaign(campaign, directory) : planCampaign(campaign);
  console.log(JSON.stringify(output, null, 2));
  return output.status === "fail" ? 1 : output.status === "incomplete" ? 3 : 0;
}

try { process.exitCode = await main(process.argv.slice(2)); }
catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
