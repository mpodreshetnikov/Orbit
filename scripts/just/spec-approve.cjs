#!/usr/bin/env node

// D7 checks the task-file Spec and participant assignment in both CI and pre-push.
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { findParticipantByLogin, participantOwnerProblem } = require("./participants.cjs");

const { parseOwnerSpecWaive } = require("./spec-owner-waive.cjs");

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const COMPLEX_TAGS = new Set(["needs-spec", "complex"]);

function git(root, args) {
  return spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
}

function splitTask(text) {
  const match = /^---\n([\s\S]*?)\n---(?=\n|$)/.exec(text);
  if (!match) return { fields: {}, body: text };
  const data = {};
  for (const line of match[1].split(/\n/)) {
    const m = /^([A-Za-z0-9_]+):(.*)/.exec(line);
    if (!m) continue;
    const key = m[1];
    let value = m[2].trim();
    if (value.startsWith("[") && value.endsWith("]")) {
      value = value
        .slice(1, -1)
        .split(",")
        .map((s) => s.trim().replace(/^["']|["']$/g, ""))
        .filter(Boolean);
    } else {
      value = value.replace(/^["']|["']$/g, "");
    }
    data[key] = value;
  }
  return { fields: data, body: text.slice(match[0].length) };
}

function parseFrontMatter(text) {
  return splitTask(text).fields;
}

function* visibleLines(body) {
  // The registry uses top-level ATX headings. Examples and comments are not a Spec.
  let fence = "";
  for (const line of String(body)
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .split("\n")) {
    if (fence) {
      const end = line.trim();
      if (end.length >= fence.length && !end.replaceAll(fence[0], "")) fence = "";
      continue;
    }
    const opening = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (opening) {
      fence = opening[1];
      continue;
    }
    yield line;
  }
}

function hasSpecSection(body) {
  let inSpec = false;
  for (const line of visibleLines(body)) {
    if (/^#{1,2}(?:\s|$)/.test(line)) {
      inSpec = /^##[ \t]+(?:Spec|Спека)$/.test(line.trimEnd());
      continue;
    }
    // A malformed or foreign declaration is not a substitute for Spec content.
    if (/^(?:- decision: )?spec\s+waiv/i.test(line.trim())) continue;
    if (inSpec && line.trim()) {
      return true;
    }
  }
  return false;
}

function isComplexTask(frontMatter, body = "") {
  if (!frontMatter) return false;
  if (String(frontMatter.depth || "").toLowerCase() === "execplan") return true;
  const tags = frontMatter.tags;
  if (Array.isArray(tags) && tags.some((t) => COMPLEX_TAGS.has(String(t).toLowerCase())))
    return true;
  if (/^##\s+Complexity\b/m.test(body) && /\bcomplex\b/i.test(body)) return true;
  return false;
}

/**
 * @param {{
 *   taskText: string,
 *   ownerEmail?: string,
 *   actorEmail?: string|null,
 *   isAgentExecutor?: boolean,
 * }} input
 */
function evaluateCodeGate(input) {
  const text = String(input.taskText || "");
  const { fields: fm, body } = splitTask(text);
  const ownerEmail = fm.owner;
  if (input.ownerEmail && input.ownerEmail !== ownerEmail) {
    return {
      ok: false,
      code: "foreign-task",
      message: "spec-approve: REFUSED. Assignment does not match the task owner.",
    };
  }

  if (input.isAgentExecutor) {
    return {
      ok: false,
      code: "agent-executor",
      message:
        "spec-approve: REFUSED. Agent cannot be the executor/owner; owner must be a participant.",
    };
  }

  const ownerProblem = participantOwnerProblem(typeof ownerEmail === "string" ? ownerEmail : null);
  if (ownerProblem) {
    return { ok: false, code: "agent-executor", message: `spec-approve: REFUSED. ${ownerProblem}` };
  }

  if (input.actorEmail) {
    const actorProblem = participantOwnerProblem(input.actorEmail);
    if (actorProblem) {
      return { ok: false, code: "not-self", message: `spec-approve: REFUSED. ${actorProblem}` };
    }
    if (String(input.actorEmail).trim().toLowerCase() !== ownerEmail.toLowerCase()) {
      return {
        ok: false,
        code: "foreign-task",
        message:
          "spec-approve: REFUSED. Working a task owned by another participant (foreign task).",
      };
    }
  }

  const complex = isComplexTask(fm, body);
  if (!complex) {
    return {
      ok: true,
      code: "simple",
      message: "spec-approve: simple task",
    };
  }

  if (!hasSpecSection(body)) {
    // A standalone legacy declaration is valid before sections or in Spec.
    // Examples in Context, Progress and other sections cannot waive anything.
    let eligible = true;
    for (const line of visibleLines(body)) {
      if (line.startsWith("##")) {
        eligible = ["## Spec", "## Спека", "## Decision Log"].includes(line.trimEnd());
      }
      if (!eligible) continue;
      const waiver = parseOwnerSpecWaive(line, ownerEmail);
      if (waiver)
        return {
          ok: true,
          code: "waived",
          message: `spec-approve: Spec waived by owner ${waiver.login}`,
        };
    }
    return {
      ok: false,
      code: "no-spec",
      message:
        "spec-approve: REFUSED. Complex task has no substantive ## Spec section in the task file (D7).",
    };
  }

  return { ok: true, code: "spec-present", message: "spec-approve: complex task has a Spec" };
}

function locateRegistry(repoRoot = REPO_ROOT, env = process.env) {
  if (env.ORBIT_TASKS_ROOT) return path.resolve(env.ORBIT_TASKS_ROOT);
  if (env.ORBIT_TASKS_REGISTRY) return path.resolve(env.ORBIT_TASKS_REGISTRY);
  const sibling = path.resolve(repoRoot, "..", "orbit-tasks");
  if (fs.existsSync(path.join(sibling, "docs", "tasks"))) return sibling;
  try {
    const linked = fs.realpathSync(path.join(repoRoot, "docs", "tasks"));
    const root = path.resolve(linked, "..", "..");
    if (fs.existsSync(path.join(root, "docs", "tasks", "README.md"))) return root;
  } catch {
    /* absent */
  }
  return null;
}

function readMarker(repoRoot = REPO_ROOT) {
  const result = git(repoRoot, ["rev-parse", "--git-path", "current-task"]);
  const markerPath =
    result.status === 0
      ? path.resolve(repoRoot, result.stdout.trim())
      : path.join(repoRoot, ".git", "current-task");
  try {
    const id = fs.readFileSync(markerPath, "utf8").trim();
    return id || null;
  } catch {
    return null;
  }
}

function loadTaskFile(taskId, registryRoot) {
  if (!taskId || !registryRoot) return null;
  const dir = path.join(registryRoot, "docs", "tasks");
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return null;
  }
  const file = names.find((n) => n.startsWith(`${taskId}-`) && n.endsWith(".md"));
  if (!file) return null;
  const full = path.join(dir, file);
  return { path: full, text: fs.readFileSync(full, "utf8") };
}

function isAgentExecutorEnv(env = process.env) {
  return (
    env.CURSOR_AGENT === "1" ||
    env.CURSOR_CODE_REMOTE === "true" ||
    env.CLAUDE_CODE_REMOTE === "true" ||
    env.CLAUDECODE === "1" ||
    (typeof env.AI_AGENT === "string" && env.AI_AGENT.startsWith("claude-code_")) ||
    Boolean(env.CODEX_THREAD_ID || env.CODEX_SESSION_ID || env.CODEX_CI === "1") ||
    (typeof env.CODEX_SANDBOX === "string" && env.CODEX_SANDBOX.length > 0)
  );
}

/**
 * Enforce task-file Spec for the claimed task (pre-push / local).
 * Simple tasks pass. Missing registry+marker: skip with ok (claim-hook owns that).
 */
function checkClaimedTask({ repoRoot = REPO_ROOT, env = process.env } = {}) {
  const taskId = readMarker(repoRoot);
  if (taskId === null) {
    return {
      ok: true,
      code: "no-marker",
      message: "spec-approve: no .git/current-task — claim gate covers that separately",
    };
  }
  const registry = locateRegistry(repoRoot, env);
  if (!registry) {
    return {
      ok: false,
      code: "no-registry",
      message:
        "spec-approve: REFUSED. Claimed task present but registry not reachable " +
        "(link docs/tasks or set ORBIT_TASKS_ROOT).",
    };
  }
  const loaded = loadTaskFile(taskId, registry);
  if (!loaded) {
    return {
      ok: false,
      code: "unknown-task",
      message: `spec-approve: REFUSED. Task ${taskId} not found under ${registry}/docs/tasks.`,
    };
  }
  return evaluateCodeGate({ taskText: loaded.text });
}

function checkTaskFile(filePath) {
  return evaluateCodeGate({ taskText: fs.readFileSync(filePath, "utf8") });
}

function main(argv = process.argv.slice(2)) {
  if (argv[0] === "--check-claimed") {
    const result = checkClaimedTask();
    (result.ok ? process.stdout : process.stderr).write(`${result.message}\n`);
    process.exit(result.ok ? 0 : 1);
  }
  if (argv[0] === "--check-task-file") {
    const file = argv[1];
    if (!file) {
      process.stderr.write("Usage: spec-approve.cjs --check-task-file <path>\n");
      process.exit(2);
    }
    const result = checkTaskFile(file);
    (result.ok ? process.stdout : process.stderr).write(`${result.message}\n`);
    process.exit(result.ok ? 0 : 1);
  }
  if (argv[0] === "--self-test") {
    process.stdout.write("spec-approve: ok (use process-control.test.ts)\n");
    process.exit(0);
  }
  process.stderr.write(
    "Usage: spec-approve.cjs --check-claimed | --check-task-file <path> | --self-test\n",
  );
  process.exit(2);
}

if (require.main === module) {
  main();
}

module.exports = {
  COMPLEX_TAGS,
  checkClaimedTask,
  checkTaskFile,
  evaluateCodeGate,
  findParticipantByLogin,
  hasSpecSection,
  isAgentExecutorEnv,
  isComplexTask,
  loadTaskFile,
  locateRegistry,
  main,
  parseFrontMatter,
  readMarker,
};
