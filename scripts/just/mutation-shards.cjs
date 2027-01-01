#!/usr/bin/env node
"use strict";

const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { resolveBase, resolveMutate, resolveTz } = require("./run-mutation.cjs");
const { summarizeMutantStatuses, evaluateCoveredMutationGate } = require("./mutation-summary.cjs");

const root = path.resolve(__dirname, "../..");
const statuses = new Set([
  "Killed",
  "Survived",
  "NoCoverage",
  "Timeout",
  "RuntimeError",
  "CompileError",
  "Ignored",
]);

function planShards(files) {
  const lines = files.reduce((total, file) => total + file.lines, 0);
  const total = lines <= 2500 ? 1 : Math.min(Math.ceil(lines / 1000), files.length, 36);
  const shards = Array.from({ length: total }, () => ({ lines: 0, files: [] }));
  const ordered = files.toSorted(
    (a, b) => b.lines - a.lines || Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)),
  );
  for (const file of ordered) {
    const lightest = shards.reduce((a, b) => (a.lines <= b.lines ? a : b));
    lightest.lines += file.lines;
    lightest.files.push(file.path);
  }
  return shards.map((shard, index) => ({ index, total, ...shard, files: shard.files.sort() }));
}

function readPlan({ cwd, env, spawn }) {
  const base = resolveBase({}, env);
  const targets = resolveMutate(base, (command, args, options) => {
    const result = spawn(command, [...args, "-z"], { ...options, cwd });
    const entries = result.stdout.split("\0");
    if (entries.some((entry) => entry.trim() !== entry || /[\r\n]/.test(entry))) {
      throw new Error("Cannot represent a changed path with ambiguous whitespace.");
    }
    return { ...result, stdout: entries.join("\n") };
  });
  const sizes = targets.map((file) => {
    const contents = fs.readFileSync(path.join(cwd, file), "utf8");
    const lines = Math.max(1, contents.split("\n").length - Number(contents.endsWith("\n")));
    return { path: file, lines };
  });
  return { base, shards: planShards(sizes) };
}

function mutatePattern(file) {
  // Stryker normalizes backslashes to path separators and splits CLI patterns on commas.
  if (/[,\\]/.test(file)) throw new Error("Cannot represent a mutation path in Stryker's CLI.");
  return file.replace(/[?*\[\](){}]/g, (character) => `[${character}]`);
}

function validateSelection(stdout, plannedCount) {
  // The CLI receives literal patterns. Verify all of them matched because the
  // JSON report can omit input files that produce zero mutants.
  const counts = Array.from(
    stdout.matchAll(
      /^\d{2}:\d{2}:\d{2} \(\d+\) INFO ProjectReader Found (\d+) of \d+ file\(s\) to be mutated/gm,
    ),
    ([, count]) => Number(count),
  );
  if (counts.length !== 1 || counts[0] !== plannedCount) {
    throw new Error("Stryker's file selection did not match the shard manifest.");
  }
}

function readReport(reportPath, plannedFiles) {
  const { schemaVersion, files: reportFiles } = JSON.parse(fs.readFileSync(reportPath, "utf8"));
  if (
    schemaVersion !== "1.0" ||
    !reportFiles ||
    Array.isArray(reportFiles) ||
    typeof reportFiles !== "object"
  ) {
    throw new Error("Invalid Stryker report.");
  }
  const survivors = [];
  const files = Object.keys(reportFiles).sort();
  const expected = new Set(plannedFiles);
  for (const file of files) {
    const { mutants } = reportFiles[file];
    if (!expected.has(file) || !Array.isArray(mutants)) throw new Error("Invalid Stryker file.");
    for (const mutant of mutants) {
      if (!statuses.has(mutant.status)) throw new Error("Invalid Stryker mutant status.");
      if (mutant.status !== "Survived") continue;
      const {
        id,
        mutatorName: mutator,
        location: {
          start: { line, column },
        },
      } = mutant;
      if (
        !Number.isSafeInteger(line) ||
        line < 1 ||
        !Number.isSafeInteger(column) ||
        column < 1 ||
        typeof mutator !== "string" ||
        !/^[A-Za-z][A-Za-z0-9]{0,63}$/.test(mutator) ||
        typeof id !== "string" ||
        !/^\d{1,20}$/.test(id)
      ) {
        throw new Error("Invalid Stryker survivor metadata.");
      }
      survivors.push({ path: file, line, column, mutator, id });
    }
  }
  return {
    summary: { mode: "incremental", ...summarizeMutantStatuses(reportFiles), files },
    survivors,
  };
}

function escapeCommand(value) {
  return value.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
}

function survivorText(survivor) {
  return `${survivor.line}:${survivor.column} ${survivor.mutator} (#${survivor.id})`;
}

function publishDiagnostics(artifact, env, log) {
  if (env.GITHUB_STEP_SUMMARY) {
    const manifest = artifact.manifest;
    const heading = manifest
      ? `Mutation shard ${manifest.index + 1}/${manifest.total}`
      : "Mutation shard";
    const details = artifact.survivors
      .slice(0, 100)
      .map((survivor) => `    ${survivor.path}:${survivorText(survivor)}`);
    const omitted = artifact.survivors.length - details.length;
    const result = artifact.failure ?? `${artifact.survivors.length} surviving mutant(s)`;
    fs.appendFileSync(
      env.GITHUB_STEP_SUMMARY,
      [
        `### ${heading}`,
        "",
        result,
        "",
        ...details,
        omitted ? `\n${omitted} more in shard.json.` : "",
        "",
      ].join("\n"),
    );
  }
  if (env.GITHUB_ACTIONS !== "true") return;
  // GitHub accepts ten error annotations per step. Leave room for the omission
  // notice and parameters by limiting each annotation's details to 3800 bytes.
  const groups = Array.from(Map.groupBy(artifact.survivors, (survivor) => survivor.path).values());
  // Show smaller files first so a single crowded file cannot hide their locations.
  const survivors = groups.sort((a, b) => a.length - b.length).flat();
  const annotations = [];
  let published = 0;
  for (let index = 0; annotations.length < 10; ) {
    const first = survivors[index];
    if (!first) break;
    const lines = [];
    let remaining = 3800;
    let previousPath;
    for (; index < survivors.length; index += 1) {
      const survivor = survivors[index];
      const location = survivorText(survivor);
      const line = escapeCommand(
        previousPath === survivor.path ? location : `${survivor.path}\n${location}`,
      );
      remaining -= Buffer.byteLength(line) + 3;
      if (remaining < 0) break;
      lines.push(line);
      previousPath = survivor.path;
    }
    if (lines.length === 0) {
      // Even a single location can exceed the limit if the path is very long.
      index += 1;
      continue;
    }
    published += lines.length;
    annotations.push({ first, lines });
  }
  const omitted = survivors.length - published;
  if (omitted) {
    const notice = `${omitted} more in shard.json.`;
    const last = annotations.at(-1);
    if (last) last.lines.push(notice);
    else log(`::error::${notice}`);
  }
  for (const { first, lines } of annotations) {
    const file = escapeCommand(first.path).replaceAll(",", "%2C").replaceAll(":", "%3A");
    log(`::error file=${file},line=${first.line},col=${first.column}::${lines.join("%0A")}`);
  }
}

function executeShard(args, options) {
  const { cwd, env, log, spawn } = options;
  const dir = path.join(cwd, "reports", "mutation");
  const raw = path.join(dir, "mutation.json");
  const artifact = {
    schemaVersion: 1,
    manifest: null,
    summary: null,
    survivors: [],
    failure: null,
  };
  let stage = "Could not clear previous mutation reports.";
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.rmSync(path.join(dir, "shard.json"), { force: true });
    fs.rmSync(raw, { force: true });
    stage = "Could not resolve mutation targets against the base.";
    const { base, shards } = readPlan(options);
    stage = "Invalid mutation shard index or total.";
    const [index, total] = args.map(Number);
    if (
      args.length !== 2 ||
      !args.every((value) => /^(0|[1-9]\d*)$/.test(value)) ||
      total !== shards.length ||
      !shards[index]
    ) {
      throw new Error(stage);
    }
    artifact.manifest = { base, ...shards[index] };
    const { files } = artifact.manifest;
    if (files.length === 0) {
      artifact.summary = {
        mode: "incremental-skip",
        ...summarizeMutantStatuses({}),
        mutationScoreCovered: 100,
        files: [],
      };
      return 0;
    }
    stage = "Could not prepare literal Stryker target patterns.";
    const patterns = files.map(mutatePattern).join(",");
    stage = "Stryker did not complete successfully.";
    log(`Running mutation shard ${index + 1}/${total} (${files.length} files).`);
    const result = spawn(
      "npx",
      [
        "--no-install",
        "stryker",
        "run",
        "--mutate",
        patterns,
        "--reporters",
        "json",
        "--logLevel",
        "info",
        "--allowConsoleColors",
        "false",
      ],
      { cwd, encoding: "utf8", env: { ...env, TZ: resolveTz(env) } },
    );
    if (result.error || result.status !== 0) {
      // Only emit fixed labels. Runner output can include credentials or rendered user data.
      const output = `${result.stdout}\n${result.stderr}`;
      if (output.includes("One or more tests failed in the initial test run:")) {
        stage = output.includes("Test timed out in ")
          ? "A test timed out during the initial Stryker run."
          : "A test failed during the initial Stryker run.";
      }
      if (env.GITHUB_ACTIONS === "true") log(`::error::${stage}`);
      throw new Error(stage);
    }
    stage = "Stryker's file selection did not match the shard manifest.";
    validateSelection(result.stdout, files.length);
    stage = "Missing or invalid Stryker JSON report.";
    Object.assign(artifact, readReport(raw, files));
    const gate = evaluateCoveredMutationGate(artifact.summary);
    if (gate.ok) return 0;
    stage = gate.reason;
    throw new Error(stage);
  } catch {
    // Runner errors and raw reports can contain source or environment details.
    artifact.failure = stage;
    log(stage);
    return 1;
  } finally {
    fs.writeFileSync(path.join(dir, "shard.json"), `${JSON.stringify(artifact)}\n`);
    publishDiagnostics(artifact, env, log);
  }
}

/**
 * @callback SpawnCommand
 * @param {string} command
 * @param {string[]} args
 * @param {import("node:child_process").SpawnSyncOptionsWithStringEncoding} options
 * @returns {{status: number | null, stdout: string, stderr?: string, error?: Error}}
 */

/**
 * @param {string[]} args
 * @param {{cwd?: string, env?: Record<string, string | undefined>, spawn?: SpawnCommand, log?: (message: string) => void}} [options]
 */
function runCli(
  args,
  { cwd = root, env = process.env, spawn = spawnSync, log = console.log } = {},
) {
  const [command, ...rest] = args;
  const options = { cwd, env, spawn, log };
  if (command === "--run") return executeShard(rest, options);
  if (command === "--plan" && rest.length === 1) {
    try {
      const { shards } = readPlan(options);
      const include = shards.map(({ index, total }) => ({ index, total }));
      fs.appendFileSync(rest[0], `matrix=${JSON.stringify({ include })}\n`);
      return 0;
    } catch {
      log("Could not write the mutation shard matrix.");
      return 1;
    }
  }
  log("Usage: mutation-shards.cjs --plan GITHUB_OUTPUT | --run INDEX TOTAL");
  return 1;
}

module.exports = { planShards, runCli };

// Stryker disable next-line ConditionalExpression,EqualityOperator,MethodExpression: The CLI entry is unreachable in imported tests.
if (require.main === module) process.exitCode = runCli(process.argv.slice(2));
