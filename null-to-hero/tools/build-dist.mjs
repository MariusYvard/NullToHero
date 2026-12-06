#!/usr/bin/env node
/**
 * Build the portable packages of NullToHero.
 *
 *   node null-to-hero/tools/build-dist.mjs           writes dist/
 *   node null-to-hero/tools/build-dist.mjs --check   builds to a temp dir and
 *                                                    fails if dist/ differs
 *
 * NON-REGRESSION CONTRACT. The source tree null-to-hero/ is what Claude Code
 * loads, and this build never writes into it. The prose keeps naming Claude
 * Code's tools, because that is the text Claude reads; the build substitutes
 * those names for each other host. A commit that neutralises the source instead
 * would silently degrade Claude Code, so tests/portability.mjs asserts that the
 * Claude tool names are still there.
 *
 * Targets, and why each is shaped the way it is:
 *
 *   codex  developers.openai.com/codex/skills and /codex/subagents
 *          Skills live in ~/.agents/skills. Sub-agents are one TOML file each in
 *          ~/.codex/agents. That TOML is parsed with deny_unknown_fields, so it
 *          carries exactly five keys and no decoration. Codex documents no tool
 *          names for skills, so the prose gets capability phrases.
 *
 *   kimi   moonshotai.github.io/kimi-code
 *          The target is Kimi Code (@moonshot-ai/kimi-code), not the Python
 *          kimi-cli, which its own README says is being wound down. Skills live
 *          in ~/.kimi-code/skills, sub-agents are Markdown with frontmatter in
 *          ~/.kimi-code/agents, discovered without any launch flag. Its tool
 *          names are almost Claude's: only WebFetch and Task differ.
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { nthRoot } from "./nth-root.mjs";

const ROOT = nthRoot();
const REPO = path.dirname(ROOT);
const SKILLS = ["seo", "siteasy", "audit", "cms"];
const PREFIX = "nth-";
const CHECK = process.argv.includes("--check");

// ─── data ────────────────────────────────────────────────────────────────────

function readCsv(file) {
  const text = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n").trim();
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else field += c;
  }
  row.push(field); rows.push(row);
  const head = rows.shift();
  return rows.filter(r => r.length === head.length).map(r =>
    Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

const data = f => readCsv(path.join(ROOT, "tools/data", f));
const HOST_TOOLS = data("host-tools.csv");
const PROSE_TOKENS = data("prose-tokens.csv");
const SHORT_DESC = Object.fromEntries(
  data("skill-short-descriptions.csv").map(r => [r.Skill, r["Short description"]]));
const VERSION = JSON.parse(
  fs.readFileSync(path.join(ROOT, ".claude-plugin/plugin.json"), "utf8")).version;

// ─── hosts ───────────────────────────────────────────────────────────────────

const HOSTS = {
  codex: {
    label: "OpenAI Codex",
    column: "Codex",
    // The startup skill list is bounded (2% of the context window, 8000
    // characters when it is unknown) and descriptions are shortened before
    // skills are dropped, so this list carries the short descriptions and
    // front-loads the trigger words.
    invocation: name => `\`$${name}\`, or pick it from \`/skills\``,
    skillsDir: "~/.agents/skills",
    agentsDir: "~/.codex/agents",
  },
  kimi: {
    label: "Kimi Code",
    column: "Kimi Code",
    // Kimi Code truncates a description to 250 characters in the listing it
    // shows the model but leaves whenToUse whole, so the short description goes
    // in description and the long one in whenToUse.
    invocation: name => `\`/skill:${name}\``,
    // Its own brand directory, not the shared ~/.agents/skills, so the two
    // packages cannot overwrite one another.
    skillsDir: "~/.kimi-code/skills",
    agentsDir: "~/.kimi-code/agents",
  },
  // UNE CIBLE NEUTRE PLUTÔT QU'UN GÉNÉRATEUR PAR HÔTE
  // --------------------------------------------------
  // Une quarantaine de produits lisent aujourd'hui le format Agent Skills, et
  // ils convergent sur le même dossier : `.agents/skills/<nom>/SKILL.md`, en
  // dépôt comme au foyer. Cursor, GitHub Copilot, VS Code, Gemini CLI et
  // opencode le documentent chacun de leur côté, avec la même disposition. Un
  // générateur par produit serait quarante copies d'une seule transformation.
  //
  // Ce paquet-ci ne nomme donc aucun hôte. Il ne porte que les deux champs que
  // le standard exige, et sa prose parle de capacités là où celle de Claude
  // nomme des outils.
  //
  // Il ne porte pas les quinze sous-agents : le standard couvre les
  // compétences et rien d'autre, et il n'existe pas de format commun pour un
  // sous-agent. `agentsDir` à null est ce qui l'exprime, et la note d'hôte le
  // dit au lecteur au lieu de le laisser découvrir un dossier manquant.
  agents: {
    label: "Agent Skills (open standard)",
    column: "Agent Skills",
    invocation: name => `\`${name}\`, or by asking for it by name`,
    skillsDir: "~/.agents/skills",
    agentsDir: null,
  },
  // HERMES AGENT : DÉLÉGATION RÉELLE, PAS DE FICHIER DE SOUS-AGENT
  // ----------------------------------------------------------------
  // Hermes Agent (github.com/NousResearch/hermes-agent) lit le format Agent
  // Skills comme la cible neutre ci-dessus, mais il n'est pas sans délégation
  // pour autant : son outil `delegate_task` fait tourner de vrais sous-agents
  // en parallèle (un appel, un tableau `tasks`, chaque tâche isolée dans son
  // propre contexte), ce qui est la même capacité que le `Task` tool de
  // Claude Code plutôt que son absence.
  //
  // Il n'existe pas pour autant de format de fichier de sous-agent nommé côté
  // Hermes (pas d'équivalent au `.codex/agents/*.toml` ou `.kimi-code/agents/
  // *.md`) : `delegate_task` prend un `goal` en texte libre par tâche, pas un
  // `subagent_type` résolu depuis un répertoire. Les quinze sous-agents sont
  // donc portés à part, en compétences Agent Skills classiques, par
  // `hermes-agent/tools/convert-agents-to-skills.py` (voir `hermes-agent/` à
  // la racine du dépôt) plutôt que générés ici. `agentsDir` reste donc `null`
  // comme pour la cible neutre, mais `delegates` à `true` distingue les deux
  // dans `hostNote()` : la neutre dit "fais-le toi-même", Hermes dit
  // "délègue avec delegate_task".
  hermes: {
    label: "Hermes Agent",
    column: "Hermes",
    invocation: name => `the \`${name}\` skill (say what you want and Hermes picks it, or load it explicitly with \`skill_view\`)`,
    skillsDir: "~/.hermes/skills (or the active profile's skills directory)",
    agentsDir: null,
    delegates: true,
  },
};

// Kimi Code reads these from a sub-agent's frontmatter and enforces them twice:
// the list is filtered before the model sees it and re-checked before a call.
// This is the built-in `plan` profile, which is the real read-only template.
const KIMI_READONLY_TOOLS = ["Read", "ReadMediaFile", "Glob", "Grep", "WebSearch", "FetchURL"];

// ─── frontmatter ─────────────────────────────────────────────────────────────

function splitFrontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!m) return { fm: null, body: text };
  return { fm: parseYaml(m[1]), body: text.slice(m[0].length) };
}

/** Minimal YAML reader: scalars, quoted scalars and "- " lists. Enough here. */
function parseYaml(src) {
  const out = {};
  let key = null;
  for (const line of src.split("\n")) {
    if (/^\s*#/.test(line) || !line.trim()) continue;
    const item = line.match(/^\s+-\s+(.*)$/);
    if (item && key) {
      (out[key] = Array.isArray(out[key]) ? out[key] : []).push(unquote(item[1]));
      continue;
    }
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (kv) { key = kv[1]; out[key] = kv[2] === "" ? [] : unquote(kv[2]); }
  }
  return out;
}

const unquote = s => s.replace(/^["'](.*)["']$/s, "$1").trim();

/** Quote a scalar for YAML output without pulling in a dependency. */
function yamlScalar(value) {
  const s = String(value);
  if (!/[:#\-{}[\]&*!|>'"%@`\n]/.test(s) && s.trim() === s && s !== "") return s;
  return '"' + s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n") + '"';
}

// ─── body rewrites ───────────────────────────────────────────────────────────

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Longest token first, so "Task tool" is consumed before "`Task`" and
// "Claude Code" before any shorter Claude form.
const TOKEN_RULES = [...PROSE_TOKENS]
  .sort((a, b) => b.Token.length - a.Token.length)
  .map(r => ({ re: new RegExp(escapeRe(r.Token), "g"), ...r }));

// A command reference, never a path segment: not preceded by a word character,
// a dot, a hyphen or a slash, and not followed by a slash.
const commandRe = new RegExp(`(?<![\\w/.-])/(${SKILLS.join("|")})\\b(?!/)`, "g");

/** The root token only. Applied to scripts, where a path rewrite is all we want. */
const rewriteRoot = text => text.replace(/\$\{CLAUDE_PLUGIN_ROOT\}/g, "${NTH_ROOT}");

/** Root token, command names and every tool name. Prose only. */
function rewriteBody(host, body) {
  let out = rewriteRoot(body).replace(commandRe, (_, n) => `/${PREFIX}${n}`);
  for (const rule of TOKEN_RULES) {
    const replacement = rule[HOSTS[host].column];
    if (replacement) out = out.replace(rule.re, replacement);
  }
  return out;
}

function hostNote(host, skillName, sourceSkill) {
  const h = HOSTS[host];
  const named = HOST_TOOLS.filter(r => r[h.column]).map(r => `${r.Capability} (\`${r[h.column]}\`)`);
  return [
    `<!-- Generated for ${h.label} from null-to-hero/skills/${sourceSkill}/.`,
    `     Do not edit here. Edit the source and run tools/build-dist.mjs. -->`,
    "",
    "## Host notes",
    "",
    `Invoke this skill with ${h.invocation(skillName)}. Its commands are written \`/${skillName} <command>\` below.`,
    "",
    "`${NTH_ROOT}` is the absolute path of the NullToHero checkout, substituted at install time. If a command still shows the literal token, the install did not run; export `NTH_ROOT` and run it again.",
    "",
    named.length
      ? `Tools named below are this host's: ${named.join(", ")}.`
      : `This host does not publish tool names to a skill. Where the text names a tool, read it as the capability: ${HOST_TOOLS.map(r => r.Capability).join(", ")}.`,
    "",
    ...(h.agentsDir ? [] : h.delegates ? [
      "This package carries skills and no separate sub-agent files: there is no Hermes equivalent of a named sub-agent directory. Where the text below asks for delegation, use the delegate_task tool: one call, one task per sub-agent in the same tasks array, so they run as real parallel sub-agents in isolated contexts — the same capability the text describes, reached a different way. The 15 audit sub-agents this skill can delegate to are themselves installed as Agent Skills (see hermes-agent/ in the repository) rather than resolved by name from a directory; delegate_task takes a free-text goal per task, not a named agent type, so describe each sub-agent's job in the goal instead of naming it.",
      "",
    ] : [
      "This package carries skills and no sub-agents: the Agent Skills standard covers skills alone, and there is no common format for a sub-agent. Where the text below asks for delegation, run that dimension yourself in this session. The judgement is the same; what is lost is the parallelism and the isolated context each dimension would otherwise get.",
      "",
    ]),
  ].join("\n");
}

function skillFrontmatter(host, sourceSkill, fm) {
  const short = rewriteBody(host, SHORT_DESC[sourceSkill]);
  const long = rewriteBody(host, fm.description);
  const lines = [
    "---",
    `name: ${PREFIX + sourceSkill}`,
    `description: ${yamlScalar(short)}`,
  ];
  // Kimi Code reads whenToUse and does not truncate it; Codex ignores it.
  if (host === "kimi") lines.push(`whenToUse: ${yamlScalar(long)}`);
  lines.push(
    "license: Apache-2.0",
    `compatibility: ${yamlScalar(
      "Requires Node.js 20+ and Python 3 for the deterministic tools, plus network access for page fetches. NTH_ROOT must point at the NullToHero checkout."
    )}`,
    "metadata:",
    `  version: "${fm.version || VERSION}"`,
    `  host: ${host}`,
    `  source-skill: ${sourceSkill}`,
    // Codex reads metadata.short-description; the others ignore it.
    `  short-description: ${yamlScalar(short)}`,
  );
  if (fm["argument-hint"]) lines.push(`  argument-hint: ${yamlScalar(fm["argument-hint"])}`);
  lines.push("---", "");
  return lines.join("\n");
}

// ─── sub-agents ──────────────────────────────────────────────────────────────

function agentSources(host) {
  const dir = path.join(ROOT, "agents");
  return fs.readdirSync(dir).filter(f => f.endsWith(".md")).sort().map(file => {
    const { fm, body } = splitFrontmatter(fs.readFileSync(path.join(dir, file), "utf8"));
    return {
      file,
      name: fm.name,
      description: rewriteBody(host, fm.description),
      body: rewriteBody(host, body).trim(),
    };
  });
}

/**
 * Codex parses an agent file with deny_unknown_fields over a flattened config,
 * so an extra key makes the whole file be ignored at startup. Five keys, and a
 * comment, which TOML allows.
 */
function codexAgent(agent) {
  if (agent.body.includes("'''")) {
    throw new Error(`agents/${agent.file}: body contains ''' and cannot be a TOML literal string`);
  }
  return [
    `# Generated from null-to-hero/agents/${agent.file}. Do not edit here.`,
    `name = ${JSON.stringify(agent.name)}`,
    `description = ${JSON.stringify(agent.description)}`,
    `sandbox_mode = "read-only"`,
    `model_reasoning_effort = "medium"`,
    `developer_instructions = '''`,
    agent.body,
    `'''`,
    "",
  ].join("\n");
}

/**
 * Kimi Code reads Markdown with frontmatter and discovers the directory on its
 * own, so there is no launch flag and no separate system-prompt file. It has no
 * model field: a sub-agent inherits the caller's model.
 */
function kimiAgent(agent) {
  return [
    "---",
    `name: ${agent.name}`,
    `description: ${yamlScalar(agent.description)}`,
    "tools:",
    ...KIMI_READONLY_TOOLS.map(t => `  - ${t}`),
    "subagents: []",
    "---",
    "",
    `<!-- Generated from null-to-hero/agents/${agent.file}. Do not edit here. -->`,
    "",
    agent.body,
    "",
  ].join("\n");
}

// ─── writing ─────────────────────────────────────────────────────────────────

function copyTree(from, to, transform) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    // Python tests import the design-system tools before the dist check.
    if (entry.name === "__pycache__" || /\.py[co]$/.test(entry.name)) continue;
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (entry.isDirectory()) copyTree(src, dst, transform);
    else if (entry.name.endsWith(".md")) fs.writeFileSync(dst, transform(fs.readFileSync(src, "utf8"), src));
    else if (/\.(mjs|js|py|json|csv|txt)$/.test(entry.name)) {
      fs.writeFileSync(dst, rewriteRoot(fs.readFileSync(src, "utf8")));
    } else fs.copyFileSync(src, dst);
  }
}

function buildHost(host, out) {
  // Un hôte sans dossier de sous-agents n'en lit aucun : les transposer quand
  // même produirait un dossier que rien n'installe, et la trousse mentirait
  // sur ce qu'elle livre.
  const agents = HOSTS[host].agentsDir ? agentSources(host) : [];

  for (const skill of SKILLS) {
    copyTree(path.join(ROOT, "skills", skill), path.join(out, "skills", PREFIX + skill),
      (text, src) => {
        const { fm, body } = splitFrontmatter(text);
        if (!fm) return rewriteBody(host, text);
        if (path.basename(src) !== "SKILL.md") return rewriteBody(host, text);
        return skillFrontmatter(host, skill, fm) + hostNote(host, PREFIX + skill, skill) + rewriteBody(host, body);
      });
  }

  if (agents.length) {
    const agentsOut = path.join(out, "agents");
    fs.mkdirSync(agentsOut, { recursive: true });
    for (const a of agents) {
      const [name, render] = host === "codex" ? [`${a.name}.toml`, codexAgent] : [`${a.name}.md`, kimiAgent];
      fs.writeFileSync(path.join(agentsOut, name), render(a));
    }
  }

  fs.writeFileSync(path.join(out, "README.md"), hostReadme(host, agents.length));
  return { host, skills: SKILLS.length, agents: agents.length, skillsDir: HOSTS[host].skillsDir };
}

function hostReadme(host, agentCount) {
  const h = HOSTS[host];
  return `# NullToHero for ${h.label}

Generated package, version ${VERSION}. Do not edit these files. Edit
\`null-to-hero/\` and run \`node null-to-hero/tools/build-dist.mjs\`.

## Install

\`\`\`
bash install.sh --target ${host}
\`\`\`

The installer copies \`skills/\` into \`${h.skillsDir}\`, ${h.agentsDir
  ? `copies \`agents/\` into\n\`${h.agentsDir}\`, and substitutes`
  : `and substitutes`} \`\${NTH_ROOT}\` with the absolute path of this
checkout. The deterministic tools under \`null-to-hero/tools/\` and the asset
library are read from the checkout, not copied, so keep it where it is.

## What is here

${SKILLS.length} skills (\`${SKILLS.map(s => PREFIX + s).join("`, `")}\`)${h.agentsDir
  ? ` and ${agentCount} read-only sub-agents.`
  : h.delegates
    ? ` and no bundled sub-agent files: the 15 audit sub-agents install separately as their own Agent Skills, dispatched with delegate_task. See the "Delegation" section below.`
    : ` and no sub-agents: the standard covers skills alone.`}

The \`nth-\` prefix exists because a skills directory is shared with every other
skill pack on the machine, and \`audit\` and \`inspect\` are names a third party
will claim sooner or later.
${{
  codex: `
## Concurrency

\`/${PREFIX}audit full\` dispatches fifteen sub-agents. Codex bounds how many run at
once with \`agents.max_concurrent_threads_per_session\` in \`~/.codex/config.toml\`.
The default is not documented; raise it if the audit feels serialised.
`,
  kimi: `
## Tool names

Kimi Code's tool names are almost Claude Code's. Two differ, and the generated
text already uses Kimi's: \`FetchURL\` where Claude says \`WebFetch\`, and \`Agent\`
where Claude says \`Task\`.
`,
  agents: `
## Which hosts read this

Every product that implements the Agent Skills format. They differ only in the
directory, and most read more than one. \`~/.agents/skills\` is the one they share,
which is why the installer writes there.

| Host | Reads from | Source |
|---|---|---|
| Cursor | \`.cursor/skills\`, \`.agents/skills\`, also \`.claude/skills\` | cursor.com/docs/skills |
| GitHub Copilot, VS Code | \`.github/skills\`, \`.claude/skills\`, \`.agents/skills\`; \`~/.copilot/skills\` or \`~/.agents/skills\` | docs.github.com/en/copilot/concepts/agents/about-agent-skills |
| Gemini CLI | \`.gemini/skills\` or \`.agents/skills\`; \`~/.gemini/skills\` or \`~/.agents/skills\` | geminicli.com/docs/cli/skills |
| opencode | \`.opencode/skills\`, \`.claude/skills\`, \`.agents/skills\`, and the same three under \`~\` | opencode.ai/docs/skills |

Others on the standard's own client list (Amp, Goose, Roo Code, Factory Droid,
Kiro, Junie, Letta, Trae, OpenHands and more) read the same file. Check your
host's own page for the directory it prefers, then copy \`skills/\` there.

## What this package cannot do

It carries no sub-agents. \`/${PREFIX}audit full\` names fifteen dimensions and, on
Claude Code, runs each in its own context in parallel. Here it names them and you
run them in one session. The checklists are identical; the isolation is not.
`,
  hermes: `
## Delegation

\`${PREFIX}audit full\` (and the other agent-run scopes) name fifteen sub-agents by
\`subagent_type\` in Claude's own text. On Hermes, dispatch them with
\`delegate_task\`: one call, one task per sub-agent in the same \`tasks\` array, so
they run in parallel in isolated contexts — real sub-agents, not a simulated
loop. \`delegate_task\` takes a free-text \`goal\` per task rather than a named
\`subagent_type\`, so describe the sub-agent's job in the goal (its SKILL.md, from
\`hermes-agent/\` in the source repository, is the description to paraphrase into
that goal). This is not a fallback: it is the same parallel-and-isolated
capability the source text asks for, reached through Hermes's own delegation
tool instead of a subagent_type lookup.

This package (\`dist/agents/skills\`) does not itself carry the fifteen sub-agent
prompts; they are generated separately as their own Agent Skills by
\`hermes-agent/tools/convert-agents-to-skills.py\` and installed alongside these
four. See \`hermes-agent/README.md\` in the source repository.
`,
}[host]}`;
}

function verifyDoc(results) {
  return `# What was observed, and what is not covered

Nothing here rests on reading a specification alone. Each package was installed
and read by a running host; \`tests/verify-hosts.sh\` reproduces the first two.

## Observed on a running host, 2026-08-19

Codex \`codex-cli 0.148.0\`, Kimi Code \`0.37.2\`, neither logged in. A local server
stands in for the model API and captures the request, so the evidence is the
payload the host would have sent, not a log line about it.

| What | How it was shown |
|---|---|
| Codex discovers the four skills in \`~/.agents/skills\` | all four appear in the \`/v1/responses\` request, and in \`codex debug prompt-input\` |
| The fifteen Codex agent files load | a deliberately broken file raises \`unknown field\`, ours raise nothing |
| Codex offers the fifteen as spawnable roles | the \`spawn_agent\` schema enumerates all fifteen with their descriptions |
| Kimi Code registers the fifteen sub-agents | asking for an unknown profile makes it list every profile it knows |
| Kimi Code discovers the four skills in \`~/.kimi-code/skills\` | all four appear in the \`/v1/chat/completions\` request, with description, whenToUse and path |
| A Kimi Code sub-agent is read-only | its tool list in the request is \`FetchURL, Glob, Grep, Read\`; no write and no delegation tool |
| The tool names are substituted | the sub-agent prompt carries \`FetchURL\`, and no \`WebFetch\` survives |

The negative control matters more than the passes. Without it, silence from the
Codex loader would be indistinguishable from a loader that never ran.

## Two things the run also settled

Codex's skills block came to 4286 characters with these four installed alongside
its five system skills, against a budget of 2% of the context window and 8000
characters when that window is unknown. There is room.

Kimi Code's read-only allowlist is intersected with what the session actually
offers: \`ReadMediaFile\` and \`WebSearch\` are declared in the frontmatter and did
not appear in the request. The read-only contract holds either way.

## Observed on two running hosts, 2026-08-23 and 2026-08-24: the neutral package

opencode \`1.18.21\` and Gemini CLI \`0.56.0\`, neither logged in. Both publish a
command that prints what their loader actually holds, which is the same class of
evidence as above: the loader's own answer, not a claim about it.

| What | How it was shown |
|---|---|
| opencode discovers \`dist/agents\` from \`~/.agents/skills\` | \`nth-cms\` appears in \`opencode debug skill\` with \`location: ~/.agents/skills/nth-cms/SKILL.md\` |
| Gemini CLI discovers the same directory | \`gemini skills list\` prints \`nth-cms [Enabled]\` with the same location and the full description |
| The Claude-compatible path is real too | the opencode run also lists eight skills from \`~/.claude/skills\`, which is how Cursor, Copilot and opencode all document reading \`.claude/skills\` |

The negative control did not do what a negative control should, on either host,
and that is the finding worth writing down. Two deliberately invalid skills were
installed beside the good one: a folder \`nth-mismatch\` whose frontmatter says
\`name: nth-other\`, and a folder whose description runs to 1200 characters.

**Both hosts loaded both.** The mismatched one was registered under the name its
frontmatter claims rather than its folder's, and the over-long description came
through with its 1200 characters intact, although opencode's own documentation
states 1 to 64 for the name, matching the directory, and 1 to 1024 for the
description. Two independent implementations, the same permissiveness: this is
the state of the ecosystem rather than one loader's quirk.

So a host accepting this package proves the package is *discovered*. It proves
nothing about conformance, because these loaders do not check. Conformance is
held by \`tests/portability.mjs\` section 2, which fails on exactly the two files
both hosts accepted.

## Which hosts the neutral package was NOT run against

Cursor, GitHub Copilot, VS Code, Amp, Goose, Roo Code, Factory Droid, Kiro and
the rest of the standard's client list. Their directories are taken from their
own documentation, cited in \`dist/agents/README.md\`, and the format they read is
the one opencode and Gemini CLI read. Neither of those is the same as having
watched them do it.

## Kimi Work, since 2026-09-01

Kimi Work (the desktop app) is covered by \`dist/kimi-work/\`, a self-contained
plugin: the four skills, the fifteen sub-agents and the deterministic runtime
in one registrable directory. On 2026-09-01 the package passed the Kimi plugin
validator with zero errors and was registered into a real Kimi Work personal
plugin market; the registrar reported the entry healthy and recognised all
fifteen sub-agents. What that run does not establish is how a conversation
behaves after the install — the same gap as the model-quality paragraph below.

## Not covered

The Python \`kimi-cli\`. Its own README says it is being wound down in favour of
Kimi Code, and its agent format is unrelated to what is generated here.

Whether a real model then uses the skills well. That is what the evaluation
corpus is for, and it needs an account.

Generated ${results.map(r => r.host + " (" + r.skills + " skills, " + r.agents + " sub-agents)").join(", ")}.
`;
}

// ─── Kimi Work plugin package ────────────────────────────────────────────────

// UNE QUATRIÈME CIBLE : LE BUREAU, PAS LE TERMINAL
// ------------------------------------------------
// Les trois paquets au-dessus visent des hôtes en ligne de commande. Kimi Work
// (le bureau) n'installe ni skills ni agents dans des dossiers : il enregistre
// un répertoire de plugin dans un marché personnel, via son CLI. Ce paquet est
// ce répertoire — manifest, skills, sous-agents, runtime, icône — et setup.sh
// y substitue ${NTH_ROOT} par le chemin du runtime embarqué, ce qui le rend
// autonome : le checkout peut ensuite être déplacé ou supprimé.

function kimiPluginManifest() {
  const claude = JSON.parse(
    fs.readFileSync(path.join(ROOT, ".claude-plugin/plugin.json"), "utf8"));
  return JSON.stringify({
    $schema: "https://catalog.msh.team/misc/kimi.plugin.schema.json",
    name: "null-to-hero",
    version: VERSION,
    description: "From zero knowledge to hero website: design, SEO, whole-site audit and handover skills — 4 skills, 68 commands, 15 audit sub-agents.",
    keywords: claude.keywords,
    author: claude.author.name,
    homepage: claude.homepage,
    license: "Apache-2.0",
    skillInstructions: [
      "NullToHero turns Kimi into a senior web team: a designer, an SEO specialist, a whole-site reviewer and a handover expert. Four skills — nth-siteasy (design and build), nth-seo (search visibility), nth-audit (the whole site in one pass), nth-cms (hand the site to its owner) — with 68 commands and 15 audit sub-agents.",
      "",
      "Ask in plain language and Kimi picks the right skill: \u201cbuild a landing page for a coffee shop\u201d (nth-siteasy express), \u201cmake this page feel more premium\u201d (nth-siteasy improve), \u201cwhy is my site not on Google\u201d (nth-seo audit), \u201cis this ready to ship\u201d (nth-audit full), \u201clet the client edit their own text\u201d (nth-cms entrust).",
      "",
      "The deterministic runtime (Node.js tools, asset library, skill scripts) is bundled under null-to-hero/ and its paths were substituted at setup time, so the package is self-contained. Requires Node.js 20+; /nth-siteasy preview and the /nth-cms chain also need Playwright and Python 3.",
      "",
      "Audit and fix commands read and modify project files: confirm with the user before deleting, overwriting or deploying.",
    ].join("\n"),
    interface: {
      displayName: "NullToHero",
      shortDescription: "Design, SEO, audit and handover skills for building websites you're proud of",
      longDescription: claude.description
        + " The whole loop in one plugin: build, defects, SEO, a scored whole-site audit, and the handover to a non-technical owner — every finding routed to the command that fixes it.",
      developerName: claude.author.name,
      websiteURL: claude.homepage,
      iconUrl: "",
      category: "DEVELOPER",
    },
    skills: "./skills/",
    agents: ["./agents/"],
  }, null, 2) + "\n";
}

function kimiPluginReadme(agentCount) {
  return `# NullToHero for Kimi Work

Generated package, version ${VERSION}. Do not edit these files. Edit
\`null-to-hero/\` and run \`node null-to-hero/tools/build-dist.mjs\`.

This is a plugin for the Kimi Work desktop app, registered into its personal
plugin market. It is self-contained: the four skills, the ${agentCount} sub-agents
and the deterministic runtime ship in this one directory.

## Install

\`\`\`
bash setup.sh
kimi-daimon kimi-plugin register-personal . --json
\`\`\`

\`setup.sh\` substitutes \`\${NTH_ROOT}\` with the absolute path of the bundled
runtime (\`null-to-hero/\`), so the package keeps working if the checkout moves
or is deleted. It is idempotent; re-run it if you move this directory.

Then open Kimi Work, the Plugins page, the Personal (「个人」) tab, and click ＋
on NullToHero. The daemon hot-reloads active sessions: no restart.

## What is here

${SKILLS.length} skills (\`${SKILLS.map(s => PREFIX + s).join("`, `")}\`) and ${agentCount} read-only
sub-agents, plus the deterministic tools, the asset library and the skill
scripts under \`null-to-hero/\`.

Requires Node.js 20+. \`/nth-siteasy preview\` and the \`/nth-cms\` chain also use
Playwright and Python 3, installed on first use.

## Updating

Edit the source, run \`node null-to-hero/tools/build-dist.mjs\`, re-run
\`setup.sh\` and register again. Kimi Work offers the update in the Personal tab
when the version string changes.
`;
}

function buildKimiPlugin(target) {
  const out = path.join(target, "kimi-work");
  fs.mkdirSync(out, { recursive: true });

  // Skills and sub-agents are the Kimi Code host's own output, reused whole:
  // same frontmatter, same tool-name substitution, same nth- prefix.
  const tmp = path.join(target, ".kimi-plugin-tmp");
  const kimi = buildHost("kimi", tmp);
  for (const dir of ["skills", "agents"]) {
    fs.cpSync(path.join(tmp, dir), path.join(out, dir), { recursive: true });
  }
  fs.rmSync(tmp, { recursive: true, force: true });

  // The runtime the skills drive: deterministic tools, the asset library and
  // the skill scripts. The source skills' prose stays out — nothing reads it
  // at runtime, and dist forbids the Claude tool names it carries. The
  // Markdown that does ship (tools and assets READMEs) is rewritten for Kimi.
  const runtime = path.join(out, "null-to-hero");
  const kimiText = text => rewriteBody("kimi", text);
  copyTree(path.join(ROOT, "tools"), path.join(runtime, "tools"), kimiText);
  // Build-time tooling stays out: the plugin never rebuilds dist, and the
  // escaped token literal in build-dist.mjs is dist-illegal (portability §4).
  for (const f of ["build-dist.mjs", "nth-root.mjs"]) {
    fs.rmSync(path.join(runtime, "tools", f), { force: true });
  }
  fs.rmSync(path.join(runtime, "tools", "kimi-plugin"), { recursive: true, force: true });
  copyTree(path.join(ROOT, "assets"), path.join(runtime, "assets"), kimiText);
  for (const skill of SKILLS) {
    const scripts = path.join(ROOT, "skills", skill, "scripts");
    if (fs.existsSync(scripts)) {
      copyTree(scripts, path.join(runtime, "skills", skill, "scripts"), kimiText);
    }
  }

  for (const f of ["icon.svg", "setup.sh"]) {
    fs.copyFileSync(path.join(ROOT, "tools", "kimi-plugin", f), path.join(out, f));
  }

  fs.writeFileSync(path.join(out, "kimi.plugin.json"), kimiPluginManifest());
  fs.writeFileSync(path.join(out, "README.md"), kimiPluginReadme(kimi.agents));
  return { id: "null-to-hero", dir: "kimi-work", skills: SKILLS.length, agents: kimi.agents, runtime: true };
}

// ─── entry point ─────────────────────────────────────────────────────────────

function hashTree(dir) {
  const h = crypto.createHash("sha256");
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else { h.update(path.relative(dir, p).replace(/\\/g, "/")); h.update(fs.readFileSync(p)); }
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return h.digest("hex");
}

const target = CHECK
  ? fs.mkdtempSync(path.join(os.tmpdir(), "nth-dist-"))
  : path.join(REPO, "dist");

if (!CHECK) fs.rmSync(target, { recursive: true, force: true });

const results = Object.keys(HOSTS).map(host => buildHost(host, path.join(target, host)));
const plugin = buildKimiPlugin(target);
fs.writeFileSync(path.join(target, "VERIFY.md"), verifyDoc(results));
fs.writeFileSync(path.join(target, "MANIFEST.json"), JSON.stringify({
  version: VERSION,
  generator: "null-to-hero/tools/build-dist.mjs",
  hosts: results,
  plugin,
}, null, 2) + "\n");

if (CHECK) {
  const expected = hashTree(path.join(REPO, "dist"));
  const actual = hashTree(target);
  fs.rmSync(target, { recursive: true, force: true });
  if (expected !== actual) {
    console.error("dist/ is out of date. Run: node null-to-hero/tools/build-dist.mjs");
    process.exit(1);
  }
  console.log("dist/ matches the source.");
} else {
  for (const r of results) console.log(`${r.host}: ${r.skills} skills, ${r.agents} sub-agents`);
  console.log(`kimi-work: ${plugin.skills} skills, ${plugin.agents} sub-agents, runtime bundled`);
  console.log(`written to ${target}`);
}
