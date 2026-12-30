import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { planShards, runCli } from "./mutation-shards.cjs";

describe("planShards", () => {
  it("plans a single empty shard for an empty diff", () => {
    expect(planShards([])).toEqual([{ index: 0, total: 1, lines: 0, files: [] }]);
  });

  it("keeps up to 2,500 lines in a single deterministic shard", () => {
    expect(
      planShards([
        { path: "src/z.ts", lines: 1200 },
        { path: "src/a.ts", lines: 1300 },
      ]),
    ).toEqual([{ index: 0, total: 1, lines: 2500, files: ["src/a.ts", "src/z.ts"] }]);
  });

  it("assigns each file exactly once and balances a large PR regardless of input order", () => {
    const files = Array.from({ length: 124 }, (_, i) => ({
      path: `src/${i}.ts`,
      lines: 124 + (i % 5) * 62,
    }));
    const shards = planShards(files);
    expect(shards).toHaveLength(31);
    expect(planShards(files.toReversed())).toEqual(shards);
    expect(shards.flatMap((shard) => shard.files).sort()).toEqual(
      files.map((file) => file.path).sort(),
    );
    const weights = shards.map((shard) => shard.lines);
    expect(Math.max(...weights) - Math.min(...weights)).toBeLessThanOrEqual(124);
  });

  it("keeps shards nonempty and caps the matrix for very large diffs", () => {
    expect(planShards([{ path: "src/huge.ts", lines: 10_000 }])).toEqual([
      { index: 0, total: 1, lines: 10_000, files: ["src/huge.ts"] },
    ]);
    const files = Array.from({ length: 100 }, (_, i) => ({ path: `src/${i}.ts`, lines: 1000 }));
    expect(planShards(files)).toHaveLength(36);
  });
});

describe("mutation shard CLI", () => {
  const target = "src/[project]/route.ts";
  const secondTarget = "scripts/work?.cjs";
  const rawSource = "source text that must stay out of artifacts and diagnostics";
  let cwd: string;
  let reportDir: string;
  let rawReport: string;
  let artifactPath: string;
  let stepSummary: string;

  beforeEach(() => {
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), "mutation-shards-"));
    reportDir = path.join(cwd, "reports", "mutation");
    rawReport = path.join(reportDir, "mutation.json");
    artifactPath = path.join(reportDir, "shard.json");
    stepSummary = path.join(cwd, "step-summary");
  });

  afterEach(() => fs.rmSync(cwd, { force: true, recursive: true }));

  function runOptions({
    files = [target, secondTarget],
    selected = files,
    report = { schemaVersion: "1.0", files: {} } as unknown,
    result = { status: 0 } as { status: number | null; error?: Error },
  } = {}) {
    for (const file of files) {
      const absolute = path.join(cwd, file);
      fs.mkdirSync(path.dirname(absolute), { recursive: true });
      fs.writeFileSync(absolute, "export const test = true;\n");
    }
    const log = vi.fn<(text: string) => void>();
    const env = {
      STRYKER_BASE: "custom-base",
      TZ: "UTC",
      GITHUB_ACTIONS: "true",
      GITHUB_STEP_SUMMARY: stepSummary,
    };
    const spawn = vi.fn((command: string) => {
      if (command === "git") {
        return {
          status: 0,
          stdout: [...files, "mobile/outside.ts", "src/route.test.ts", ""].join("\0"),
        };
      }
      if (report !== null) {
        fs.writeFileSync(rawReport, typeof report === "string" ? report : JSON.stringify(report));
      }
      return {
        ...result,
        stdout: [
          rawSource,
          `12:34:56 (9000) INFO ProjectReader Found ${selected.length} of 500 file(s) to be mutated.`,
          "12:34:56 (9000) INFO example",
        ].join("\n"),
      };
    });
    return { cwd, log, env, spawn };
  }

  function artifact() {
    return JSON.parse(fs.readFileSync(artifactPath, "utf8"));
  }

  function survivor(id = "7", line = 23) {
    return {
      id,
      status: "Survived",
      mutatorName: "BooleanLiteral",
      location: { start: { line, column: 8 } },
      replacement: rawSource,
    };
  }

  it("writes the GitHub output matrix using the same base as execution", () => {
    const output = path.join(cwd, "output");
    const options = runOptions();
    expect(runCli(["--plan", output], options)).toBe(0);
    expect(fs.readFileSync(output, "utf8")).toBe('matrix={"include":[{"index":0,"total":1}]}\n');
    expect(options.spawn).toHaveBeenCalledExactlyOnceWith(
      "git",
      ["diff", "--name-only", "--diff-filter=ACMR", "custom-base...HEAD", "-z"],
      { cwd, encoding: "utf8" },
    );
  });

  it("returns an error when planning cannot resolve the base", () => {
    const output = path.join(cwd, "output");
    const options = runOptions();
    options.spawn.mockReturnValueOnce({ status: 128, stdout: rawSource });
    expect(runCli(["--plan", output], options)).toBe(1);
    expect(fs.existsSync(output)).toBe(false);
    expect(options.log.mock.calls.flat().join("\n")).not.toContain(rawSource);
  });

  it("skips an empty mutable diff with a passing report", () => {
    const options = runOptions({ files: [] });
    expect(runCli(["--run", "0", "1"], options)).toBe(0);
    expect(options.spawn).toHaveBeenCalledTimes(1);
    expect(artifact()).toEqual(
      expect.objectContaining({
        manifest: { base: "custom-base", index: 0, total: 1, lines: 0, files: [] },
        summary: expect.objectContaining({ mode: "incremental-skip", mutationScoreCovered: 100 }),
        survivors: [],
        failure: null,
      }),
    );
  });

  it.each([
    [],
    ["0"],
    ["0", "1", "extra"],
    ["1", "1"],
    ["0", "2"],
    ["-1", "1"],
    ["1e0", "1"],
    ["00", "1"],
    ["0", "1.0"],
    ["", "1"],
  ])("rejects invalid shard coordinates and still writes diagnostics for %j", (...args) => {
    const options = runOptions();
    expect(runCli(["--run", ...args], options)).toBe(1);
    expect(options.spawn).toHaveBeenCalledTimes(1);
    expect(artifact().failure).toBe("Invalid mutation shard index or total.");
  });

  it("selects just the assigned targets on an actual multishard manifest", () => {
    const files = ["src/a.ts", "src/b.ts", "src/c.ts"];
    const options = runOptions({ files, selected: [files[1]] });
    for (const file of files)
      fs.writeFileSync(path.join(cwd, file), "const b = true;\n".repeat(900));
    expect(runCli(["--run", "1", "3"], options)).toBe(0);
    expect(artifact().manifest).toEqual({
      base: "custom-base",
      index: 1,
      total: 3,
      lines: 900,
      files: ["src/b.ts"],
    });
  });

  it("escapes literal glob characters and permits covered kills, timeouts, and uncovered mutations", () => {
    const options = runOptions({
      report: {
        schemaVersion: "1.0",
        files: {
          [target]: {
            mutants: [{ status: "Killed" }, { status: "NoCoverage" }, { status: "Timeout" }],
          },
        },
      },
    });
    expect(runCli(["--run", "0", "1"], options)).toBe(0);
    expect(options.spawn).toHaveBeenLastCalledWith(
      "npx",
      [
        "--no-install",
        "stryker",
        "run",
        "--mutate",
        "scripts/work[?].cjs,src/[[]project[]]/route.ts",
        "--reporters",
        "json",
        "--logLevel",
        "info",
        "--allowConsoleColors",
        "false",
      ],
      expect.objectContaining({ env: expect.objectContaining({ TZ: "UTC" }), cwd }),
    );
    expect(artifact().summary).toEqual(
      expect.objectContaining({
        files: [target],
        killed: 1,
        noCoverage: 1,
        timeout: 1,
        mutationScoreCovered: 100,
      }),
    );
  });

  it("rejects a path whose comma cannot be represented in the Stryker CLI list", () => {
    const options = runOptions({ files: ["src/a,b.ts"] });
    expect(runCli(["--run", "0", "1"], options)).toBe(1);
    expect(options.spawn).toHaveBeenCalledTimes(1);
    expect(artifact().failure).toBe("Could not prepare literal Stryker target patterns.");
  });

  it.each([[target], [target, secondTarget, "src/unexpected.ts"]])(
    "requires the exact file selection even on runner success",
    (...selected) => {
      expect(runCli(["--run", "0", "1"], runOptions({ selected }))).toBe(1);
      expect(artifact().failure).toBe("Stryker's file selection did not match the shard manifest.");
    },
  );

  it("rejects a missing report and removes any stale report before the runner starts", () => {
    fs.mkdirSync(reportDir, { recursive: true });
    fs.writeFileSync(rawReport, JSON.stringify({ schemaVersion: "1.0", files: {} }));
    expect(runCli(["--run", "0", "1"], runOptions({ report: null }))).toBe(1);
    expect(fs.existsSync(rawReport)).toBe(false);
    expect(artifact().failure).toBe("Missing or invalid Stryker JSON report.");
  });

  it.each([
    ["broken JSON", "{"],
    ["missing file map", { schemaVersion: "1.0" }],
    ["invalid file map", { schemaVersion: "1.0", files: [] }],
    ["invalid schema", { schemaVersion: "2.0", files: {} }],
    ["unassigned file", { schemaVersion: "1.0", files: { "src/other.ts": { mutants: [] } } }],
    ["invalid mutant array", { schemaVersion: "1.0", files: { [target]: { mutants: {} } } }],
    [
      "pending mutant",
      { schemaVersion: "1.0", files: { [target]: { mutants: [{ status: "Pending" }] } } },
    ],
    [
      "missing location",
      { schemaVersion: "1.0", files: { [target]: { mutants: [{ status: "Survived" }] } } },
    ],
  ])("rejects malformed reports with %s", (_, report) => {
    expect(runCli(["--run", "0", "1"], runOptions({ report }))).toBe(1);
    expect(artifact().failure).toBe("Missing or invalid Stryker JSON report.");
  });

  it.each([{ status: 2 }, { status: null }, { status: null, error: new Error(rawSource) }])(
    "fails closed if the runner result is unsuccessful (%j)",
    (result) => {
      const options = runOptions({ result });
      expect(runCli(["--run", "0", "1"], options)).toBe(1);
      expect(artifact().failure).toBe("Stryker did not complete successfully.");
      expect(artifact().summary).toBeNull();
      expect(options.log.mock.calls.flat().join("\n")).not.toContain(rawSource);
    },
  );

  it("fails the covered gate and publishes only safe survivor metadata", () => {
    const file = "src/a%0A:foo.ts";
    const options = runOptions({
      files: [file],
      report: {
        schemaVersion: "1.0",
        config: { secret: rawSource },
        files: { [file]: { source: rawSource, mutants: [survivor()] } },
      },
    });
    expect(runCli(["--run", "0", "1"], options)).toBe(1);
    expect(artifact().summary.survived).toBe(1);
    expect(artifact().survivors).toEqual([
      { path: file, id: "7", mutator: "BooleanLiteral", line: 23, column: 8 },
    ]);
    const annotations = options.log.mock.calls.flat().filter((line) => line.startsWith("::error"));
    expect(annotations).toEqual([
      "::error file=src/a%250A%3Afoo.ts,line=23,col=8::src/a%250A:foo.ts%0A23:8 BooleanLiteral (#7)",
    ]);
    const summary = fs.readFileSync(stepSummary, "utf8");
    expect(summary).toContain(`${file}:23:8 BooleanLiteral (#7)`);
    expect(summary + annotations.join("\n") + fs.readFileSync(artifactPath, "utf8")).not.toContain(
      rawSource,
    );
  });

  it("caps annotations at ten while retaining complete survivor data in the artifact", () => {
    const files = Array.from({ length: 12 }, (_, i) => `src/${i}.ts`);
    const report = {
      schemaVersion: "1.0",
      files: Object.fromEntries(
        files.map((file) => [
          file,
          { mutants: Array.from({ length: 200 }, (_, i) => survivor(String(i), i + 1)) },
        ]),
      ),
    };
    const options = runOptions({ files, report });
    expect(runCli(["--run", "0", "1"], options)).toBe(1);
    const annotations = options.log.mock.calls.flat().filter((line) => line.startsWith("::error"));
    expect(annotations).toHaveLength(10);
    expect(annotations.every((line) => line.includes("more in shard.json."))).toBe(true);
    expect(artifact().survivors).toHaveLength(2400);
    expect(fs.readFileSync(stepSummary, "utf8")).toContain("2300 more in shard.json.");
  });
});
