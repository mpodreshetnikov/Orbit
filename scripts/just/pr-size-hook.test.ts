import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as hook from "./pr-size-hook.cjs";

const { shouldReport, REPORT_STEP } = hook;

const KEY = "feature/x\torigin/main";

describe("how often the editor hook repeats itself", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "pr-size-hook-state-"));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function statePath() {
    return path.join(dir, "pr-size-hook-state");
  }

  it("reports the first time it has anything to say", () => {
    expect(shouldReport(1200, KEY, statePath())).toBe(true);
  });

  it("stays quiet until the branch has grown another step, so the warning keeps being read", () => {
    const state = statePath();

    expect(shouldReport(1200, KEY, state)).toBe(true);
    expect(shouldReport(1201, KEY, state)).toBe(false);
    expect(shouldReport(1299, KEY, state)).toBe(false);
    expect(shouldReport(1200 + REPORT_STEP, KEY, state)).toBe(true);
  });

  it("does not report again when the branch shrinks back", () => {
    const state = statePath();

    expect(shouldReport(1400, KEY, state)).toBe(true);
    expect(shouldReport(1100, KEY, state)).toBe(false);
  });

  // Without this, one large branch would silence the warning for every branch checked out after it,
  // which is the case the warning exists for.
  it("starts again on a different branch", () => {
    const state = statePath();

    expect(shouldReport(1400, KEY, state)).toBe(true);
    expect(shouldReport(1200, "feature/y\torigin/main", state)).toBe(true);
  });

  it("starts again when the same branch is measured against a different base", () => {
    const state = statePath();

    expect(shouldReport(1400, KEY, state)).toBe(true);
    expect(shouldReport(1200, "feature/x\torigin/release", state)).toBe(true);
  });

  it("reports when the state file cannot be read", () => {
    expect(shouldReport(1200, KEY, path.join(dir, "missing", "state"))).toBe(true);
  });
});

describe("the hook itself", () => {
  it("emits one warning for an edit above the warning mark and stays quiet on rerun", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "pr-size-hook-repo-"));
    try {
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        GIT_CONFIG_GLOBAL: path.join(root, ".git", "fixture-global-config"),
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_ALLOW_PROTOCOL: "file",
      };
      for (const key of [
        "GIT_DIR",
        "GIT_COMMON_DIR",
        "GIT_WORK_TREE",
        "GIT_INDEX_FILE",
        "PR_SIZE_REPO_ROOT",
        "PR_SIZE_BRANCH",
      ]) {
        delete env[key];
      }
      const options = { cwd: root, env, encoding: "utf8" } as const;
      const git = (...args: string[]) => {
        const result = spawnSync(
          "git",
          ["-c", "user.email=t@example.com", "-c", "user.name=Test", ...args],
          options,
        );
        expect(result.status, result.stderr).toBe(0);
      };
      const scripts = path.join(root, "scripts", "just");
      fs.mkdirSync(scripts, { recursive: true });
      for (const name of ["pr-size-hook.cjs", "check-pr-size.cjs"]) {
        fs.copyFileSync(path.join(__dirname, name), path.join(scripts, name));
      }

      git("init", "-q", "-b", "feature/hook-warning");
      git("add", "scripts");
      git("commit", "-q", "-m", "origin main");
      git("update-ref", "refs/remotes/origin/main", "HEAD");
      fs.writeFileSync(path.join(root, "feature.ts"), "// new work\n".repeat(1200));

      const runHook = () =>
        spawnSync(process.execPath, [path.join(scripts, "pr-size-hook.cjs")], options);
      const first = runHook();
      expect(first.status, first.stderr).toBe(0);
      expect(first.stderr).toBe("");
      expect(JSON.parse(first.stdout)).toEqual({
        hookSpecificOutput: {
          hookEventName: "PostToolUse",
          additionalContext: expect.stringContaining(
            "[pr-size] This branch adds 1200 reviewable lines against origin/main, past the 1125-line warning mark and 300 short of the limit of 1500.",
          ),
        },
      });

      const repeated = runHook();
      expect(repeated.status, repeated.stderr).toBe(0);
      expect(repeated.stderr).toBe("");
      expect(repeated.stdout).toBe("");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
