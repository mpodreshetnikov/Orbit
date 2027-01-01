import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { planShards, runCli } from "./mutation-shards.cjs";

type SpawnCommand = NonNullable<NonNullable<Parameters<typeof runCli>[1]>["spawn"]>;
type FixtureOptions = {
  files?: string[];
  selected?: string[];
  selectionPrefix?: string;
  selectionCopies?: number;
  report?: unknown;
  result?: Pick<ReturnType<SpawnCommand>, "status" | "error" | "stderr">;
};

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

  it("uses lexical file ordering and the first shard on ties", () => {
    const files = [
      { path: "src/z.ts", lines: 900 },
      { path: "src/b.ts", lines: 900 },
      { path: "src/c.ts", lines: 200 },
      { path: "src/a.ts", lines: 900 },
    ];
    expect(planShards(files).map((shard) => shard.files)).toEqual([
      ["src/a.ts", "src/c.ts"],
      ["src/b.ts"],
      ["src/z.ts"],
    ]);
    expect(
      planShards([
        { path: "z.ts", lines: 9 },
        { path: "a.ts", lines: 2 },
      ])[0].files,
    ).toEqual(["a.ts", "z.ts"]);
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
    selectionPrefix = "",
    selectionCopies = 1,
    report = { schemaVersion: "1.0", files: {} },
    result = { status: 0 },
  }: FixtureOptions = {}) {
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
    const spawn = vi.fn<SpawnCommand>((command) => {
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
          ...Array.from(
            { length: selectionCopies },
            () =>
              `${selectionPrefix}12:34:56 (9000) INFO ProjectReader Found ${selected.length} of 500 file(s) to be mutated.`,
          ),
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
    expect(options.log).toHaveBeenCalledExactlyOnceWith(
      "Could not write the mutation shard matrix.",
    );
  });

  it.each([["--plan"], ["--plan", "value", "extra"], ["--unknown", "value"]])(
    "reports usage for invalid plan commands",
    (...args) => {
      const options = runOptions();
      expect(runCli(args, options)).toBe(1);
      expect(options.spawn).not.toHaveBeenCalled();
      expect(options.log).toHaveBeenCalledWith(
        "Usage: mutation-shards.cjs --plan GITHUB_OUTPUT | --run INDEX TOTAL",
      );
    },
  );

  it.each(["src/leading.ts ", "src/file\npart.ts", "src/file\rpart.ts"])(
    "fails planning on an ambiguous Git path",
    (file) => {
      const output = path.join(cwd, "output");
      const options = runOptions({ files: [file.trim().replace(/[\r\n]/g, "")] });
      options.spawn.mockReturnValueOnce({ status: 0, stdout: `${file}\0` });
      expect(runCli(["--plan", output], options)).toBe(1);
      expect(fs.existsSync(output)).toBe(false);
    },
  );

  it("skips an empty mutable diff with a passing report", () => {
    const options = runOptions({ files: [] });
    expect(runCli(["--run", "0", "1"], options)).toBe(0);
    expect(options.spawn).toHaveBeenCalledTimes(1);
    expect(artifact()).toEqual(
      expect.objectContaining({
        manifest: { base: "custom-base", index: 0, total: 1, lines: 0, files: [] },
        summary: expect.objectContaining({
          mode: "incremental-skip",
          mutationScoreCovered: 100,
          files: [],
        }),
        survivors: [],
        failure: null,
      }),
    );
  });

  it.each([
    [],
    ["0"],
    ["0", "1", "extra"],
    ["0", "1", "2"],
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

  it("accepts a multi-digit shard index and total", () => {
    const files = Array.from({ length: 12 }, (_, i) => `src/${String(i).padStart(2, "0")}.ts`);
    const options = runOptions({ files, selected: [files[11]] });
    for (const file of files)
      fs.writeFileSync(path.join(cwd, file), "const b = true;\n".repeat(1000));
    expect(runCli(["--run", "11", "12"], options)).toBe(0);
    expect(artifact().manifest.files).toEqual(["src/11.ts"]);
    expect(options.log).toHaveBeenCalledWith("Running mutation shard 12/12 (1 files).");
    expect(fs.readFileSync(stepSummary, "utf8")).toContain(
      "### Mutation shard 12/12\n\n0 surviving mutant(s)",
    );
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

  it("does not accept an unrelated log line with a matching selection count", () => {
    const options = runOptions({ selectionPrefix: "Unrelated output: " });
    expect(runCli(["--run", "0", "1"], options)).toBe(1);
    expect(artifact().failure).toBe("Stryker's file selection did not match the shard manifest.");
  });

  it("fails closed when the runner reports more than one file selection", () => {
    const options = runOptions({ selectionCopies: 2 });
    expect(runCli(["--run", "0", "1"], options)).toBe(1);
    expect(artifact().failure).toBe("Stryker's file selection did not match the shard manifest.");
  });

  it("sorts report paths before emitting survivor diagnostics", () => {
    const options = runOptions({
      report: {
        schemaVersion: "1.0",
        files: {
          [target]: { mutants: [survivor()] },
          [secondTarget]: { mutants: [survivor("8")] },
        },
      },
    });
    expect(runCli(["--run", "0", "1"], options)).toBe(1);
    expect(artifact().summary.files).toEqual([secondTarget, target]);
    expect(artifact().survivors.map(({ path }: { path: string }) => path)).toEqual([
      secondTarget,
      target,
    ]);
  });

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
    ["numeric file map", { schemaVersion: "1.0", files: 1 }],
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

  it.each([
    [{ id: 7 }],
    [{ id: "x7" }],
    [{ id: "7x" }],
    [{ mutatorName: ["BooleanLiteral"] }],
    [{ mutatorName: "!BooleanLiteral" }],
    [{ mutatorName: "BooleanLiteral!" }],
    [{ location: { start: { line: 1.1, column: 8 } } }],
    [{ location: { start: { line: 0, column: 8 } } }],
    [{ location: { start: { line: 23, column: 1.1 } } }],
    [{ location: { start: { line: 23, column: 0 } } }],
  ])("rejects malformed survivor metadata %j", (overrides) => {
    const options = runOptions({
      report: {
        schemaVersion: "1.0",
        files: {
          [target]: { mutants: [{ ...survivor(), ...overrides }] },
        },
      },
    });
    expect(runCli(["--run", "0", "1"], options)).toBe(1);
    expect(artifact()).toEqual(
      expect.objectContaining({
        failure: "Missing or invalid Stryker JSON report.",
        survivors: [],
      }),
    );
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

  it.each([
    ["Test timed out in 10000ms.", "A test timed out during the initial Stryker run."],
    ["AssertionError", "A test failed during the initial Stryker run."],
  ])("labels initial test failures without exposing runner output (%s)", (reason, summary) => {
    const options = runOptions({
      result: {
        status: 1,
        stderr: `One or more tests failed in the initial test run:\n\t${rawSource}\n\t\t${reason}`,
      },
    });
    expect(runCli(["--run", "0", "1"], options)).toBe(1);
    expect(artifact().failure).toBe(summary);
    expect(options.log).toHaveBeenCalledWith(`::error::${summary}`);
    expect(options.log.mock.calls.flat().join("\n")).not.toContain(rawSource);
    expect(fs.readFileSync(stepSummary, "utf8")).not.toContain(rawSource);
  });

  it("records an initial failure from stdout locally without a GitHub command", () => {
    const options = runOptions({
      result: { status: 1 },
      selectionPrefix: "One or more tests failed in the initial test run:\n",
    });
    options.env.GITHUB_ACTIONS = "false";
    expect(runCli(["--run", "0", "1"], options)).toBe(1);
    expect(artifact().failure).toBe("A test failed during the initial Stryker run.");
    expect(options.log.mock.calls.flat().join("\n")).not.toContain("::error");
  });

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

  it("writes the shard artifact without GitHub-specific files or log commands off CI", () => {
    const options = runOptions({
      report: {
        schemaVersion: "1.0",
        files: {
          [target]: { mutants: [{ ...survivor(), location: { start: { line: 1, column: 1 } } }] },
        },
      },
    });
    const env = { STRYKER_BASE: options.env.STRYKER_BASE, TZ: options.env.TZ };
    expect(runCli(["--run", "0", "1"], { ...options, env })).toBe(1);
    expect(artifact().survivors).toEqual([
      { path: target, line: 1, column: 1, mutator: "BooleanLiteral", id: "7" },
    ]);
    expect(fs.existsSync(stepSummary)).toBe(false);
    expect(options.log.mock.calls.flat().join("\n")).not.toContain("::error");
  });

  it("groups lines under one path per annotation", () => {
    const options = runOptions({
      report: {
        schemaVersion: "1.0",
        files: {
          [target]: { mutants: [survivor("7", 23), survivor("8", 24)] },
        },
      },
    });
    expect(runCli(["--run", "0", "1"], options)).toBe(1);
    expect(options.log).toHaveBeenCalledWith(
      `::error file=${target},line=23,col=8::${target}%0A23:8 BooleanLiteral (#7)%0A24:8 BooleanLiteral (#8)`,
    );
  });

  it("uses a second annotation for the same file when another location exceeds the byte limit", () => {
    const file = "src/a.ts";
    const mutants = Array.from({ length: 136 }, (_, i) => ({
      ...survivor(String(i + 100), 1),
      mutatorName: i === 134 ? "BooleanLiteralExtendedX" : "BooleanLiteral",
    }));
    const options = runOptions({
      files: [file],
      report: { schemaVersion: "1.0", files: { [file]: { mutants } } },
    });
    expect(runCli(["--run", "0", "1"], options)).toBe(1);
    const annotations = options.log.mock.calls.flat().filter((line) => line.startsWith("::error"));
    expect(annotations).toHaveLength(2);
    expect(annotations[0]).toMatch(/BooleanLiteralExtendedX \(#234\)$/);
    expect(annotations[1]).toBe(
      "::error file=src/a.ts,line=1,col=8::src/a.ts%0A1:8 BooleanLiteral (#235)",
    );
    expect(artifact().survivors).toHaveLength(136);
  });

  it("fills all ten annotations before reporting overflow and gives smaller files space first", () => {
    const files = Array.from({ length: 12 }, (_, i) => `src/${i}.ts`);
    const small = "src/z-small.ts";
    const report = {
      schemaVersion: "1.0",
      files: {
        ...Object.fromEntries(
          files.map((file) => [
            file,
            { mutants: Array.from({ length: 200 }, (_, i) => survivor(String(i), i + 1)) },
          ]),
        ),
        [small]: { mutants: [survivor("9999")] },
      },
    };
    const options = runOptions({ files: [...files, small], report });
    expect(runCli(["--run", "0", "1"], options)).toBe(1);
    const annotations = options.log.mock.calls.flat().filter((line) => line.startsWith("::error"));
    expect(annotations).toHaveLength(10);
    expect(annotations[0]).toContain("src/z-small.ts%0A23:8 BooleanLiteral (#9999)");
    expect(annotations[0]).toContain("src/0.ts%0A1:8 BooleanLiteral (#0)");
    const published = annotations.join("\n").match(/\(#\d+\)/g)?.length ?? 0;
    expect(published).toBeGreaterThan(1000);
    const omitted = `${2401 - published} more in shard.json.`;
    expect(annotations.slice(0, -1).every((line) => !line.includes("more in shard.json."))).toBe(
      true,
    );
    expect(annotations.at(-1)).toContain(`%0A${omitted}`);
    expect(artifact().survivors).toHaveLength(2401);
    expect(fs.readFileSync(stepSummary, "utf8")).toContain("2301 more in shard.json.");
  });

  it("keeps the following file visible when an oversized location is skipped", () => {
    const long = `src/${Array.from({ length: 16 }, () => "a".repeat(240)).join("/")}/entry.ts`;
    const short = "src/z.ts";
    const options = runOptions({
      files: [long, short],
      report: {
        schemaVersion: "1.0",
        files: { [long]: { mutants: [survivor()] }, [short]: { mutants: [survivor("8", 24)] } },
      },
    });
    expect(runCli(["--run", "0", "1"], options)).toBe(1);
    expect(options.log.mock.calls.flat().filter((line) => line.startsWith("::error"))).toEqual([
      "::error file=src/z.ts,line=24,col=8::src/z.ts%0A24:8 BooleanLiteral (#8)%0A1 more in shard.json.",
    ]);
    expect(artifact().survivors.map(({ path }: { path: string }) => path)).toEqual([long, short]);
  });

  it("reports an omitted location if even a single path cannot fit in an annotation", () => {
    const file = `src/${Array.from({ length: 16 }, () => "a".repeat(240)).join("/")}/entry.ts`;
    const options = runOptions({
      files: [file],
      report: { schemaVersion: "1.0", files: { [file]: { mutants: [survivor()] } } },
    });
    expect(runCli(["--run", "0", "1"], options)).toBe(1);
    const annotations = options.log.mock.calls.flat().filter((line) => line.startsWith("::error"));
    expect(annotations).toEqual(["::error::1 more in shard.json."]);
    expect(artifact().survivors).toEqual([
      { path: file, id: "7", mutator: "BooleanLiteral", line: 23, column: 8 },
    ]);
  });
});
