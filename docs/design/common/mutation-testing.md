# Mutation testing (Stryker)

Canonical for how Orbit runs mutation testing on JS/TS unit surfaces, and what is out of scope.

## Commands

| ID              | Recipe               | Role                                                                                                       |
| --------------- | -------------------- | ---------------------------------------------------------------------------------------------------------- |
| `test-mutation` | `just test-mutation` | Incremental: mutate Vitest-covered files changed vs `STRYKER_BASE` (default `origin/main`). Required gate. |

No baseline/full recipes. For a one-off full-surface run, invoke Stryker directly against `stryker.config.mjs` mutate globs — not a product command.

Run `just test-mutation` locally for the complete incremental comparison. A diff with no
mutable files succeeds without starting Stryker.

## Parallel checks in GitHub Actions

The Deploy workflow starts the mutation plan after Secret Scan. It runs in parallel with
the build and coverage job. For pull requests, the planner pins the base commit from the
event and compares it with the checked-out merge commit. Each worker uses that same
base and recomputes the plan. Up to 12 workers run concurrently. A failing worker leaves
the others running so that one pass can identify gaps across the entire change.

The required **Quality Gates** check combines the build, plan and matrix results.
Every shard must pass individually. A skipped job or a missing plan blocks release.
The no-change case still has one worker to verify that the incremental scope is empty.

For a failed check, open its **Mutation shard** job and look for the file and line numbers
of surviving mutations. GitHub retains the compact `shard.json` report for 14 days as
`mutation-shard-<run_id>-<run_attempt>-<index>`. It contains no source text.
Use a full checkout of the same revision and base to reproduce a shard locally.

```sh
# Replace origin/main with the pinned base SHA when reproducing a past run.
export STRYKER_BASE="$(git rev-parse origin/main)"
plan="$(mktemp)"
node scripts/just/mutation-shards.cjs --plan "$plan"
total="$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8").slice(7)).include.length' "$plan")"
# Run the first shard. Indices start at zero.
CI=true TZ=Asia/Krasnoyarsk node scripts/just/mutation-shards.cjs --run 0 "$total"
```

## Surfaces

**In scope (Stryker + Vitest):** `src/**`, `browserExtension/**`, `scripts/**`, `native/**` with co-located `*.test.ts(x)`.

**Out of scope for Stryker today:**

| Surface                 | Runner           | Why                                                                                                   |
| ----------------------- | ---------------- | ----------------------------------------------------------------------------------------------------- |
| `supabase/functions/**` | Deno.test        | No maintained Stryker Deno test runner; strengthen with Deno unit tests (operators, locked LLM path). |
| `supabase/tests/**`     | pgTAP            | SQL, not JS/TS; cover RPCs/filters with pgTAP (e.g. rule-filter parity, `mark_dose_taken` allowlist). |
| `mobile/**`             | Jest / jest-expo | Separate package; mutate lane deferred.                                                               |
| Playwright `e2e/`       | Playwright       | Flow tests, not unit mutation targets.                                                                |

## Reports / schema

Stryker writes:

- `reports/mutation/mutation.html` — human report
- `reports/mutation/mutation.json` — raw Stryker JSON
- `reports/mutation/mutation-summary.json` — Orbit summary (`schemaVersion: 1`, `mode`, scores, counts, `files`)

Scores match Stryker Mutation Testing Elements (v8/v9):

- `mutationScore` = `(killed + timeout) / (killed + survived + noCoverage + timeout)`
- `mutationScoreCovered` = `(killed + timeout) / (killed + survived + timeout)`

`Ignored` and invalid (`RuntimeError` / `CompileError`) stay diagnostic-only (out of both denominators).

`reports/mutation/` is gitignored.

## Thresholds / gate

Stryker `thresholds.break` is **null**. Stryker’s own break uses overall `mutationScore`, which counts `NoCoverage` against the score — that would force every line to be covered by a test just to pass mutation, overlapping the line-coverage floor (80% lines/branches on `src/**`).

The local runner and CI shards apply `evaluateCoveredMutationGate` from `scripts/just/mutation-summary.cjs` after Stryker writes its JSON report.

- **Pass** when `mutationScoreCovered === 100` (equivalently: `survived === 0` on covered mutants).
- **Pass** on incremental skip (no mutable Vitest files in the diff).
- **NoCoverage** mutants do not fail the mutation gate (line-coverage floors own that: 80% lines/branches on `src/**`).

`stryker.config.mjs` sets `thresholds.break: null` and excludes `StringLiteral` mutants (log/CLI message text only). Use `// Stryker disable next-line` only for proven equivalent or unreachable behavioral mutants, with a short reason.

## Timezone

Mutation and unit lanes default `TZ=Asia/Krasnoyarsk` (owner locale; no DST) so date formatting tests match CI. Unit recipes go through `scripts/just/run-vitest.cjs`, which sets `TZ` and spawns Node against the local Vitest CLI (no shell/`cmd.exe`) so the default works under just's Windows PowerShell shell as well as POSIX.
