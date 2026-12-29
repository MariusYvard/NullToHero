#!/usr/bin/env node

import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { remediationMap } from "./lib/site-audit.mjs";

const LIMIT = 3;
const actionable = check => check.verdict === "FAIL" || check.verdict === "WARN";
const measured = check => check.source !== "agent" && ["static", "computed", "probe"].includes(check.method);
const rank = check => check.verdict === "FAIL" ? (check.critical === true ? 0 : 1) : 2;

function evidenceFor(check, index) {
  const perPage = Array.isArray(check.value?.perPage) ? check.value.perPage : [];
  const affectedPages = [...new Set(perPage
    .filter(page => page?.verdict === check.verdict && typeof page.url === "string" && page.url)
    .map(page => page.url))];
  return {
    pointer: `/checks/${index}`,
    id: check.id,
    verdict: check.verdict,
    critical: check.critical === true,
    method: check.method,
    detail: check.detail,
    affectedPages,
  };
}

export function summarizeAudit(report) {
  if (report?.schemaVersion !== "1.0" || report.tool !== "NullToHero /audit" ||
      !report.target || typeof report.target !== "object" || Array.isArray(report.target) ||
      !Array.isArray(report.checks) || report.checks.some(check => !check || typeof check !== "object" ||
        typeof check.id !== "string" || !check.id.trim() || typeof check.verdict !== "string" ||
        typeof check.method !== "string")) {
    throw new Error("Expected a NullToHero SITE-AUDIT.json report with schema version 1.0.");
  }
  const routes = remediationMap();
  const observed = report.checks.flatMap((check, index) => {
    if (!measured(check) || !actionable(check) || typeof check.detail !== "string" || !check.detail.trim()) return [];
    return [{
      index,
      rank: rank(check),
      label: typeof check.label === "string" && check.label.trim() ? check.label : check.id,
      evidence: evidenceFor(check, index),
      remediation: routes[check.id] ?? null,
    }];
  });
  observed.sort((a, b) => a.rank - b.rank || b.evidence.affectedPages.length - a.evidence.affectedPages.length);

  const crawlBlock = observed.find(({ evidence, index }) => {
    const disallows = report.checks[index].value?.disallows;
    return evidence.id === "robots-disallow" && evidence.verdict === "FAIL" &&
      Array.isArray(disallows) && disallows.includes("/");
  });
  const seenChecks = new Set();
  const byCommand = new Map();
  for (const finding of observed) {
    if (seenChecks.has(finding.evidence.id)) continue;
    seenChecks.add(finding.evidence.id);
    // A site-wide robots.txt block can also fail the AI crawler check.
    const sameRobotsBlock = crawlBlock && finding.evidence.id === "ai-crawler-robots" &&
      report.checks[finding.index].value?.blanketBlock === true;
    const route = sameRobotsBlock ? crawlBlock : finding;
    const key = route.remediation?.command || `unmapped:${route.evidence.id}`;
    const existing = byCommand.get(key);
    if (existing) {
      existing.findings.push(finding);
    } else {
      byCommand.set(key, { lead: route, findings: [finding] });
    }
  }

  const priorities = [...byCommand.values()].slice(0, LIMIT).map(({ lead, findings }) => ({
    title: lead.label,
    level: ["critical", "high", "medium"][lead.rank],
    reason: ["Critical failure recorded in the audit.", "Failure recorded in the audit.", "Warning recorded in the audit."][lead.rank],
    action: lead.remediation ? {
      command: lead.remediation.command,
      reference: lead.remediation.reference,
    } : null,
    verify: "Rerun the same checks on the affected scope and compare their verdicts.",
    findings: findings.map(({ label, evidence }) => ({ label, ...evidence })),
  }));
  const { target } = report;
  return {
    target: target.url || target.file || null,
    mode: report.mode ?? null,
    coverage: {
      pagesFetched: target.pagesFetched ?? null,
      previewHost: target.previewHost === true,
      notMeasured: report.checks.filter(check => check.verdict === "NOT_MEASURED").length,
      agentFindings: report.checks.filter(check => actionable(check) && (check.source === "agent" || check.method === "agent")).length,
      notes: Array.isArray(report.partialCoverage) ? report.partialCoverage.filter(note => typeof note === "string") : [],
    },
    availablePriorities: byCommand.size,
    ...(report.agentDiscovery && { agentDiscovery: report.agentDiscovery }),
    priorities,
  };
}

function safeLine(value) {
  return String(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").trim();
}

function toText(summary) {
  const { coverage, priorities } = summary;
  const lines = [
    `Audit priorities for ${safeLine(summary.target ?? "unknown target")}`,
    `Coverage: ${safeLine(coverage.pagesFetched ?? "unknown")} page(s) fetched, ${coverage.notMeasured} checks not measured.`,
  ];
  if (coverage.previewHost) lines.push("The report covers a preview host.");
  if (coverage.agentFindings) lines.push(`Agent findings outside this summary: ${coverage.agentFindings}.`);
  for (const note of coverage.notes) lines.push(safeLine(note));
  if (!priorities.length) lines.push("No measured failure or warning with evidence.");
  for (const [index, priority] of priorities.entries()) {
    lines.push("", `${index + 1}. [${priority.level}] ${safeLine(priority.title)}`, `   ${priority.reason}`);
    for (const finding of priority.findings) {
      lines.push(`   ${finding.pointer} · ${safeLine(finding.id)} · ${finding.verdict} · ${safeLine(finding.detail)}`);
    }
    if (priority.action) lines.push(`   Suggested route: ${priority.action.command} (${priority.action.reference})`);
    lines.push(`   Verify: ${priority.verify}`);
  }
  if (summary.agentDiscovery) {
    const discovery = summary.agentDiscovery;
    lines.push("", "Agent discovery (unscored)");
    lines.push(`Declared relations: ${safeLine(discovery.relations.join(", ") || "none")}.`);
    for (const [key, title] of [["markdown", "Markdown"], ["catalog", "API catalog"], ["card", "A2A card"]]) {
      const item = discovery[key];
      const status = item.status ? ` (HTTP ${item.status})` : "";
      const counts = ["entries", "skills", "interfaces"].filter(k => item[k] != null)
        .map(k => `${k}: ${item[k]}`).join(", ");
      lines.push(safeLine(`${title}: ${item.state}${status}. ${counts ? counts + ". " : ""}${item.hint || ""}`));
    }
  }
  return lines.join("\n");
}

function main(args) {
  const usage = "Usage: node tools/audit/summarize.mjs <SITE-AUDIT.json> [--text]";
  const { values, positionals } = parseArgs({
    args, allowPositionals: true, options: { text: { type: "boolean" }, help: { type: "boolean" } },
  });
  if (values.help) return console.log(usage);
  if (positionals.length !== 1) throw new Error(usage);
  const report = JSON.parse(readFileSync(positionals[0], "utf8").replace(/^\uFEFF/, ""));
  const summary = summarizeAudit(report);
  process.stdout.write((values.text ? toText(summary) : JSON.stringify(summary, null, 2)) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)); }
  catch (error) {
    console.error(`[audit summary] ${safeLine(error.message)}`);
    process.exitCode = 2;
  }
}
