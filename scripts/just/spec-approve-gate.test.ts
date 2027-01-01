import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  evaluateCodeGate,
  hasSpecSection,
  isComplexTask,
  parseFrontMatter,
  locateRegistry,
  loadTaskFile,
  readMarker,
  checkClaimedTask,
  checkTaskFile,
} from "./spec-approve.cjs";

const maxim = "mpodreshetnikov@gmail.com";

const complexHeader = `---
id: T-gate-test
depth: execplan
owner: ${maxim}
---

# Gate test
`;

describe("checkTaskFile", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function writeTask(body: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spec-gate-"));
    dirs.push(dir);
    const file = path.join(dir, "task.md");
    fs.writeFileSync(file, body, "utf8");
    return file;
  }

  it.each([
    "",
    "Spec waived by Kot-kAkos",
    "## Spec\nSpec waived",
    "## Spec\n\n## Spec waiver\nNone.",
    "## Spec\n- Decision: Spec waived by nobody",
    "## Spec\n  Spec waived by nobody",
    "## Spec\nSpec waived: mpodreshetnikov",
    "## Spec\nSpec waivedby mpodreshetnikov",
    "## Context\nExample only:\nSpec waived by mpodreshetnikov\n## Decision Log\n",
    "## Progress\n- Decision: Spec waived by mpodreshetnikov",
    "## Context\n### Example\nSpec waived by mpodreshetnikov",
    "## Spec\nSpec waived by nobody",
    "## Spec\nSpec  waived   by other",
    "<!-- Spec waived by mpodreshetnikov -->",
    "```md\nSpec waived by mpodreshetnikov\n```",
    "## Spec\n  \n## Progress\nStarted",
    "## Specification\nOther",
    "## Context\n```md\n## Spec\nExample\n```",
    "~~~\n## Spec\nExample\n~~~",
    "## Spec\n<!-- TODO -->",
    "## Spec\n# Next\nOther",
  ])("rejects missing or empty Spec (%s)", (body) => {
    expect(checkTaskFile(writeTask(`${complexHeader}\n${body}\n`))).toEqual({
      ok: false,
      code: "no-spec",
      message:
        "spec-approve: REFUSED. Complex task has no substantive ## Spec section in the task file (D7).",
    });
  });

  it.each(["## Spec", "## Спека", "##  Spec  "])(
    "accepts a complex bug with %s and no approval",
    (heading) => {
      const file = writeTask(
        `${complexHeader.replace("depth: execplan", "depth: note\nkind: bug\ntags: [complex]")}\n${heading}\n\nCheck the result.\n`,
      );
      expect(checkTaskFile(file)).toEqual({
        ok: true,
        code: "spec-present",
        message: "spec-approve: complex task has a Spec",
      });
    },
  );

  it.each([`[${maxim}]`, "TBD", "agent@example.com", ""])("refuses invalid owner %s", (owner) => {
    const file = writeTask(`${complexHeader.replace(maxim, owner)}\n## Spec\nVerify output.\n`);
    expect(checkTaskFile(file)).toMatchObject({ ok: false, code: "agent-executor" });
  });

  it("passes a simple task without needing Spec or waive", () => {
    const file = writeTask(`---
id: T-simple
depth: note
owner: ${maxim}
---

# Simple
`);
    const result = checkTaskFile(file);
    expect(result.ok).toBe(true);
    expect(result.code).toBe("simple");
  });
});

describe("checkClaimedTask", () => {
  it("returns no-marker when nothing is claimed", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spec-gate-root-"));
    try {
      const result = checkClaimedTask({
        repoRoot: dir,
        env: { ...process.env },
      });
      expect(result.ok).toBe(true);
      expect(result.code).toBe("no-marker");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("checks a claimed complex task without approval", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "spec-gate-claim-"));
    const registry = fs.mkdtempSync(path.join(os.tmpdir(), "spec-gate-reg-"));
    try {
      fs.mkdirSync(path.join(root, ".git"), { recursive: true });
      fs.writeFileSync(path.join(root, ".git", "current-task"), "T-gate-test\n");
      const tasksDir = path.join(registry, "docs", "tasks");
      fs.mkdirSync(tasksDir, { recursive: true });
      fs.writeFileSync(
        path.join(tasksDir, "T-gate-test-demo.md"),
        `${complexHeader}\n## Spec\nVerify output.\n`,
      );
      const result = checkClaimedTask({
        repoRoot: root,
        env: { ...process.env, ORBIT_TASKS_ROOT: registry },
      });
      expect(result.ok).toBe(true);
      expect(result.code).toBe("spec-present");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
      fs.rmSync(registry, { recursive: true, force: true });
    }
  });

  it("refuses when a claim exists but the registry is unreachable", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "spec-gate-noreg-"));
    try {
      fs.mkdirSync(path.join(root, ".git"), { recursive: true });
      fs.writeFileSync(path.join(root, ".git", "current-task"), "T-missing-reg\n");
      const result = checkClaimedTask({
        repoRoot: root,
        env: {
          ...process.env,
          ORBIT_TASKS_ROOT: "",
          ORBIT_TASKS_REGISTRY: "",
        },
      });
      expect(result.ok).toBe(false);
      expect(result.code).toBe("no-registry");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("refuses when the claimed task file is missing from the registry", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "spec-gate-nofile-"));
    const registry = fs.mkdtempSync(path.join(os.tmpdir(), "spec-gate-emptyreg-"));
    try {
      fs.mkdirSync(path.join(root, ".git"), { recursive: true });
      fs.writeFileSync(path.join(root, ".git", "current-task"), "T-absent\n");
      fs.mkdirSync(path.join(registry, "docs", "tasks"), { recursive: true });
      const result = checkClaimedTask({
        repoRoot: root,
        env: { ...process.env, ORBIT_TASKS_ROOT: registry },
      });
      expect(result.ok).toBe(false);
      expect(result.code).toBe("unknown-task");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
      fs.rmSync(registry, { recursive: true, force: true });
    }
  });
});

describe("D7 registry boundaries", () => {
  it("parses only top-level fields, trims values and excludes empty tags", () => {
    expect(
      parseFrontMatter(
        "---\n# note\n  ignored: wrong\nowner: \"a'b\"  \ntags: [ \"needs-spec\", , 'a\"b', 'complex' ]\n---\n",
      ),
    ).toEqual({
      owner: "a'b",
      tags: ["needs-spec", 'a"b', "complex"],
    });
    expect(parseFrontMatter("header\n" + complexHeader)).toEqual({});
    expect(parseFrontMatter("---\ntitle: [draft\n---")).toEqual({ title: "[draft" });
    expect(parseFrontMatter("no header")).toEqual({});
    expect(parseFrontMatter("---\nowner: X\n---")).toEqual({ owner: "X" });
    expect(parseFrontMatter("---\nowner: X\n---oops")).toEqual({});
  });

  it("recognizes only marked complexity", () => {
    expect(isComplexTask(null)).toBe(false);
    expect(isComplexTask({})).toBe(false);
    expect(isComplexTask({ tags: ["needs-spec"] })).toBe(true);
    expect(isComplexTask({ tags: ["bug", "complex"] })).toBe(true);
    expect(isComplexTask({ tags: [] })).toBe(false);
    expect(isComplexTask({}, "##  Complexity\ncomplex")).toBe(true);
    for (const text of [
      "complex",
      "## Complexity\nsimple",
      "example ## Complexity\ncomplex",
      "##Complexity\ncomplex",
    ]) {
      expect(isComplexTask({}, text)).toBe(false);
    }
    const taskText =
      complexHeader.replace("depth: execplan", "depth: note\n## Spec\nExample") +
      "\n## Complexity\ncomplex";
    expect(evaluateCodeGate({ taskText }).code).toBe("no-spec");
  });

  it("distinguishes inline text, incomplete comments and actual fence endings", () => {
    for (const body of [
      "plain text",
      "## Spec\n<!-- open",
      "## Spec\n#\ntext",
      "junk ## Spec\ntext",
      "## Example ## Spec\ntext",
      "### Spec\ntext",
      "## Spec\n````\n```\nexample\n````",
      "## Spec\n```\n```md\nexample\n```",
    ]) {
      expect(hasSpecSection(body)).toBe(false);
    }
    for (const body of [
      "~",
      "`x`",
      "Reject invalid Spec waivers and report their task IDs.",
      "text ### heading",
      "text ~~~",
      "text ```",
      "~~~\nexample\n  ~~~  \ntext",
    ]) {
      expect(hasSpecSection("## Spec\n" + body)).toBe(true);
    }
  });

  it("rejects a foreign participant even when both mailboxes are allowed", () => {
    const taskText = complexHeader + "\n## Spec\nCheck it";
    expect(evaluateCodeGate({ taskText, actorEmail: "workupnow@yandex.ru" })).toMatchObject({
      ok: false,
      code: "foreign-task",
    });
    expect(evaluateCodeGate({ taskText, actorEmail: "stranger@example.org" })).toMatchObject({
      ok: false,
      code: "not-self",
    });
    expect(evaluateCodeGate({ taskText, actorEmail: " " + maxim + " " }).ok).toBe(true);
    expect(
      evaluateCodeGate({
        taskText: taskText.replace(maxim, maxim.toUpperCase()),
        actorEmail: maxim,
      }).ok,
    ).toBe(true);
  });

  it("finds linked and sibling registries and only loads a matching Markdown task", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "d7-links-"));
    try {
      const repo = path.join(root, "Orbit");
      const registry = path.join(root, "registry");
      const tasks = path.join(registry, "docs/tasks");
      fs.mkdirSync(tasks, { recursive: true });
      fs.mkdirSync(path.join(repo, "docs"), { recursive: true });
      fs.symlinkSync(tasks, path.join(repo, "docs/tasks"), "junction");
      expect(locateRegistry(repo, { NODE_ENV: "test" })).toBeNull();
      fs.writeFileSync(path.join(tasks, "README.md"), "readme");
      expect(locateRegistry(repo, { NODE_ENV: "test" })).toBe(registry);
      const sibling = path.join(root, "orbit-tasks");
      fs.mkdirSync(path.join(sibling, "docs/tasks"), { recursive: true });
      expect(locateRegistry(repo, { NODE_ENV: "test" })).toBe(sibling);
      expect(locateRegistry(repo, { NODE_ENV: "test", ORBIT_TASKS_REGISTRY: registry })).toBe(
        registry,
      );
      fs.writeFileSync(path.join(tasks, "T-1-other.txt"), "wrong suffix");
      fs.writeFileSync(path.join(tasks, "-other.md"), "empty id");
      expect(loadTaskFile("", registry)).toBeNull();
      expect(loadTaskFile("T-1", null)).toBeNull();
      expect(loadTaskFile("T-1", registry)).toBeNull();
      expect(loadTaskFile("T-1", repo + "-missing")).toBeNull();
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("resolves a separate Git directory and treats a blank marker as absent", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "d7-marker-"));
    try {
      const repo = path.join(root, "repo");
      const gitDir = path.join(root, "metadata");
      execFileSync("git", ["init", "-q", "--separate-git-dir", gitDir, repo]);
      expect(readMarker(repo)).toBeNull();
      fs.writeFileSync(path.join(gitDir, "current-task"), " \n");
      expect(readMarker(repo)).toBeNull();
      fs.writeFileSync(path.join(gitDir, "current-task"), "T-1\n");
      expect(readMarker(repo)).toBe("T-1");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
