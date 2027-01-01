# Quality

## Quality Model Overview

This document defines how quality is evaluated for every change set in this repository: what to run, how to validate outcomes, and how to score quality on a strict 0-100 scale.

Quality intent in this project spans:

- product behavior correctness,
- security and data integrity,
- reliability across lifecycle workflows,
- maintainability and architectural hygiene,
- delivery governance and release safety.

Command source of truth remains `AGENTS.md` and `just --list --unsorted`.

## Primary commands

Use the full command list in **AGENTS.md** and `just --list --unsorted`. For day-to-day quality checks, use these entry points:

- **`dev`**: local developer runtime check. Run `just dev` after code changes to verify the dev build boots cleanly. Keep it running for HMR/watch workflows; use `just dev stop` only when teardown is needed.
- **`ci-fast`**: quick local gate (format, lint, types, unit tests, web + extension builds). Use for fast feedback during work. No Supabase, no coverage.
- **`ci`**: full local gate (adds `build-local-all`, unit coverage, `coverage-check`, `test-e2e`). Use before push or PR.
- **`test-e2e`**: Playwright end-to-end validation lane for user-facing product flows (including extraction) against local Supabase. Extraction-related suites run in deterministic `HEALTH_STRUCTURE_PARSER_MODE=e2e_stub` mode (no external LLM calls). Runner enforces this mode by restarting local Supabase when needed.
- CI runs `test-e2e` when change impact includes web, DB, or Supabase Edge Functions surfaces.
- **Playwright failure artifacts (CI):** On a failed e2e step in the build job, GitHub Actions uploads
  `test-results/` (traces, screenshots, and videos retained on failure by `e2e/playwright.config.ts`)
  as workflow artifact `playwright-e2e-failure-<run_id>-<run_attempt>` (14-day retention). Passing
  runs skip the upload. Find it on the failed run’s Artifacts list — same place as Maestro
  `recordings`.
- **`quality`**: static checks only (format, lint, typecheck). No builds or tests.
- **`test-extraction`**: scored extraction quality against the fixture corpus in `test/fixtures/extraction/`. See "Extraction quality" below. **Not a gate** — it is not part of `ci`, `ci-fast`, `check` or `coverage-check`, and it never runs on a pull request.
- **`test-money-categorization`**: scored money LLM categorization against `test/fixtures/money-categorization/`. See "Money categorization quality" below. **Not a gate** — same ungated posture as `test-extraction`.
- **`test-mutation`**: Stryker incremental mutation on Vitest-covered JS/TS changed vs the PR base. **Required** by the PR Quality Gates check. The threshold is `mutationScoreCovered === 100` (no survivors); `NoCoverage` is allowed (line-coverage floors own that). No-op exit 0 when nothing mutable changed. See `docs/design/common/mutation-testing.md`.

## Extraction quality

`test-extraction` measures how well `health-structure` turns document text into entities. It is a
report, not a pass/fail gate.

It is the deliberate opposite of `test-e2e`. That lane pins `HEALTH_STRUCTURE_PARSER_MODE=e2e_stub`
so extraction flows never reach a model — it proves the plumbing works and says nothing about
answer quality. `test-extraction` exercises the real prompts and the real deterministic
post-processing, which is the only way to see quality at all.

- **Default is replay.** Recorded provider responses live in `test/fixtures/extraction/cassettes/`,
  so a normal run is free, offline and deterministic. Cassettes are keyed on the full request body:
  change a prompt, a catalogue entry or a fixture and the recording correctly stops matching.
- **`--live` calls OpenRouter** and costs money. **`--record`** implies `--live` and refreshes the
  recordings. Both need `OPENROUTER_API_KEY`.
- **It covers both halves of the pipeline** — the model stages via `runStagedParse`, and the
  deterministic half via the row builders exported from `health-structure/service.ts` (code
  resolution, `is_applied`, unit canonicalisation). Scoring only the stage output would miss every
  defect that lives after it.
- **Wrongful condition resolutions lead the report.** A missed resolution leaves a stale row a
  person can correct; a wrongful one silently closes a live condition in a patient's record. That
  asymmetry is never averaged into a single score.
- **Scores are never gated on** unless `--fail-under` is passed explicitly. A non-zero exit means a
  case failed to _run_, not that quality dropped.

CI never runs this on pull requests, deliberately: a scored run costs money per commit. The
`Extraction Eval` workflow is `workflow_dispatch` only — trigger it by hand from the Actions tab
when you want a report. It needs an `OPENROUTER_API_KEY` repository secret for `live` mode;
`cassette` mode needs no secret.

## Money categorization quality

`test-money-categorization` measures how well the OpenRouter money categorizer maps merchant/line
titles to Orbit categories. It is a report, not a pass/fail gate — the same shape as
`test-extraction`.

- **Default is replay.** Recorded provider responses live in
  `test/fixtures/money-categorization/cassettes/`. Committed synthetic cassettes make a fresh clone
  free/offline; `--live` / `--record` call OpenRouter (`OPENROUTER_API_KEY`) to measure or refresh
  real answers.
- **Corpus is synthetic.** Cases under `test/fixtures/money-categorization/cases/` use fixture
  merchants and the pinned canonical category ids — never production payloads.
- **Scores are never gated on** unless `--fail-under` is passed explicitly. A non-zero exit means a
  case failed to _run_, not that quality dropped.
- CI never runs this on pull requests. The `Money Categorization Eval` workflow is
  `workflow_dispatch` only.

`ci-fast` is never a substitute for final pre-push validation on non-doc changes; final validation must include coverage gates.

## Stage-Based Execution Cadence

This section is the canonical source for when checks run during a task.

When a task changes files, apply checks by stage, not after every single edit.

- During each task stage that changes files:
  - select checks from **Change-Type Check Matrix** for files touched in that stage;
  - run scoped checks needed for quick confidence;
  - for non-doc stages, run `ci-fast` before moving to the next stage.
- Final stage before handoff for tasks with non-doc file changes:
  - run `dev` and verify clean boot;
  - run `ci` and require success.
- Coverage and flow enforcement (non-doc changes): `ci` is mandatory and includes `test-unit-coverage`, `coverage-check`, and `test-e2e`; do not duplicate those commands unless debugging a failing lane.
- Docs-only tasks:
  - use docs checks from the matrix and skip `ci` unless full validation is explicitly requested.

Automation and agent skills must reference this section and the matrix instead of duplicating their content.

## Canonical Command Policy

Use command IDs from **AGENTS.md**; do not invent ad-hoc alternatives when an equivalent ID exists. IDs referenced in this document: `dev`, `ci`, `ci-fast`, `test-e2e`, `quality`, `secrets-preflight`, `db-lint`, `db-test`, `db-run`, `db-reset`, `pr-size`, `review-delta`, `hooks-install`. Full list: **AGENTS.md** and `just --list --unsorted`.

## Local stack reuse (agents and parallel runs)

When running **`ci`**, **`ci-verify-local`**, or any recipe that runs **`build-local-all`** in an environment where the Supabase stack may already be running (e.g. another agent, a long-lived **`dev`** session, or a previously started stack), set **`SUPABASE_ALREADY_RUNNING=1`** so the script does not start or stop the stack. This avoids:

- Parallel agents interfering (one stopping the stack the other is using),
- Wasted time on redundant start/stop when a full redeploy is not needed.

**Use the flag when:**

- The stack is already up and no DB schema or deploy SQL changes are required for the current task, or
- DB changes will be applied separately (see below).

**When the task requires applying DB changes** (migrations or `supabase/db` deploy SQL), apply them explicitly instead of relying only on a full stack restart:

- Ensure the stack is running (**`supabase-local-start`** or **`dev`**), then run **`db-run`** (non-destructive: migrations + deploy SQL) or **`db-reset`** (destructive: reset then migrations + deploy SQL) as needed. Then run **`ci`** or **`ci-verify-local`** with **`SUPABASE_ALREADY_RUNNING=1`** so the run reuses the stack and does not stop it.
- Alternatively, run **`ci`** / **`ci-verify-local`** without the flag so the stack is started, **`supabase-local-reset-and-deploy`** runs inside **`build-local-all`**, and the stack is stopped after the run (single-runner or when no other process needs the stack).

Command IDs: **`db-run`**, **`db-reset`** (see **AGENTS.md**).

## Test Impact Policy

Every behavior change must update tests in the same change set.

- If app/extension/script/edge behavior changes, add or update unit tests in the corresponding runtime lane (`test-unit-web`, `test-unit-ext`, `test-unit-node`, `test-unit-functions`).
- If a user-facing flow changes (especially record processing/extraction), add or update Playwright coverage and run `test-e2e` in the same change set.
- If SQL function/policy behavior changes under `supabase/migrations/` or `supabase/db/`, add or update pgTAP tests under `supabase/tests/`.
- Keep `supabase/tests/coverage-map.json` current when DB object naming does not map cleanly to pgTAP test file names.
- If no automated test change is required, include an explicit rationale in PR evidence (`why-no-test-change` note).

## Extension Release Policy

`browserExtension/manifest.json` `version` is the canonical Chrome extension release version.

- When packaged extension surfaces change, the same change set must bump `browserExtension/manifest.json` `version`.
- Packaged extension surfaces are:
  - `browserExtension/**`
  - `scripts/extension/**`
  - `vite.config.extension.ts`
- CI enforces the rule with `extension-release-check-version`.
- When the manifest version changes, build the release bundle with `extension-release-build`.
- Production publication uses `extension-release-publish` and updates the public `extension-releases` bucket metadata consumed by the web app.

## Main protection (required checks)

Canonical list of what must be green before a pull request can merge into `main`. Observed
2026-11-15 from the active repository ruleset `main protection` (id `21096041`) and from the check
list on merged PR #276.

### Required status checks (strict up-to-date)

| Check context   | Where it comes from                                                                                                                                                                                     | In-repo workflow path             |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `Quality Gates` | GitHub Actions job `quality-gates-result` in the Deploy workflow                                                                                                                                        | `.github/workflows/main.yml`      |
| `Secret Scan`   | GitHub Actions job `secrets-scan` in the Deploy workflow                                                                                                                                                | `.github/workflows/main.yml`      |
| `CodeQL`        | GitHub code scanning default setup (not a checked-in workflow). Companion jobs `Analyze (javascript-typescript)` and `Analyze (actions)` also appear on PRs; the **required** context name is `CodeQL`. | _none under `.github/workflows/`_ |

`strict_required_status_checks_policy` is on: the branch must be up to date with `main` before
merge. That is what makes a PR verdict bind after another merge lands (same rule the Migration Order
Policy relies on). A merge queue is not available on this user-owned repository.

The required `Quality Gates` check combines three results. The build job (`quality-gates`)
runs `just quality`, including [test-smell-lint](./design/common/testing-quality.md), mobile
checks when affected, `test-e2e` when affected, unit tests and `coverage-check`. In parallel,
`mutation-plan` computes the incremental scope and `mutation-shards` runs the
[mutation checks](./design/common/mutation-testing.md). The final job
(`quality-gates-result`) requires all three results to be successful. A failed, cancelled or skipped
dependency blocks publishing and deployment.

**Mobile recordings vs iOS required checks:** `Mobile recordings` stays an acceptance artifact
workflow (screenshots/MP4 for UI review), not a required `main protection` check and not a Deploy
dependency. Automatic iOS workflow triggers and making the iOS build required are deferred to the
close of registry task `T-0024` (Apple enrolment); do not restore them earlier.

Deleting `/opt/hostedtoolcache/CodeQL` in the build job reclaims runner disk space. CodeQL
analysis runs separately.

### Other `main protection` rules (not separate named status checks)

The same ruleset also enables GitHub-native rules that are not additional contexts in the table
above: pull-request required (0 approving reviews for ordinary agent PRs; review threads must be
resolved; extra approval for unattributed changes), CodeQL code-scanning alert thresholds, code
quality at `errors`, and a GitHub code-coverage floor of 75%. Orbit's own Vitest `src/**` coverage
floor inside Quality Gates is stricter (80% as of T-261113-tww) and is what agents must satisfy
locally via `coverage-check`.

Architecture maturity implications of these gates live in `docs/ARCHITECTURE.md` (gap `ARCH-G03`
retired 2026-11-15; delivery/operations scorecard refreshed the same day).

## Migration Order Policy

A new migration's timestamp must sort **after** every migration already on the branch it will merge into. Reusing an existing timestamp is the same violation: it does not sort after, and duplicate versions collide in the remote migration history.

- Production applies migrations with `supabase db push --include-all`, so a file added below the latest already-deployed one runs against a schema the newer migrations have already changed.
- `db-reset` cannot detect that: it always replays from scratch in filename order, so the order it proves is not the order production uses. The two agree only for migrations that sort after everything already deployed.
- If your branch was opened before another migration merged, rename yours to a later timestamp. The contents do not change, only the ordering.
- CI enforces the rule with `quality-migration-order`, which runs inside `quality` and compares against the pull request's actual base branch.
- The check answers for the **whole tree**, not only for what the branch adds. It reads the order migrations landed out of first-parent history, and every file still in `supabase/migrations` answers for its own position. An added-only check goes quiet on a misordered file after one push -- which is how `20260901150000` reached production on 2026-09-02 -- so a file that landed out of order keeps failing until it is renamed or recorded.
- A pull-request verdict expires. "My version sorts after everything on the base" stops being true when somebody else merges, with nothing on the branch moving, and no `pull_request` event fires for that. What makes the verdict binding is the `main protection` ruleset — required checks and up-to-date policy are listed under **Main protection (required checks)** above. A merge to `main` therefore puts every open pull request behind, and each has to take the new tip and pass CI again on it — the base the gate judged is the base the branch lands on.
- `supabase/migrations/.out-of-order-allowlist` is the reviewed exception for ordering only. Each entry is `<migration filename> <sha256 prefix> # <why it is safe against the newer schema>`, and it applies only while both still describe the file in the tree; the rationale is required and an entry without one fails the check. Read a digest with `shasum -a 256 supabase/migrations/<file>` and record its first 16 characters.
- **An exemption is pinned to the SQL it was written about.** Keyed by version alone it would be inherited by a replacement — a different file under the same timestamp — and keyed by filename alone it would survive an edit in place. Both are worse than a plain ordering fault: an allowlisted migration is one production has already applied, so changing its SQL changes nothing there. `db push --include-all` skips the version and the new SQL runs nowhere but a local `db reset`. Put the change in a new migration; if an edit really is cosmetic, update the digest and say so in the rationale.
- **A rename is only available while the version is unapplied.** Once `supabase_migrations.schema_migrations` records it the version is permanent, and renaming presents the same change as unapplied, so production runs it again under the new key. `supabase migration list --linked` says which case a version is in. A version already applied is recorded in the allowlist rather than renamed.
- A duplicate timestamp is never allowlistable. The remote migration history is keyed by version, so a second file carrying one another migration already uses cannot be recorded as its own migration and its SQL silently never runs. Give it a timestamp nothing else uses.

## Automated Review Policy

Codex reviews a pull request **once, when it is opened**, and does not look again unless asked with an `@codex review` comment. Pushing afterwards reviews nothing: a branch can change completely between the opening review and the merge, and the reviewer will never see it.

So the failure mode is not spending rounds — it is merging code no reviewer read. On PR #20, under the previous `New commits` trigger, twenty-one rounds went by and two thirds of the findings were one defect class re-found in a new field. Under this trigger the same branch would have had **one** review, of its first commit, and the twenty rounds' worth of real findings — including four `P1`s — would have merged unseen.

A requested review still costs from the allowance the security review draws on, so it is bought deliberately rather than asked for by reflex. These rules say when it is worth buying.

### The reviewed commit is a watermark

The review reads one commit and names it: `Reviewed commit` in the review body, and the `Commit` column of its review summary comment. Everything pushed after that commit is unreviewed.

The question at handoff is therefore never "has this been reviewed" but "has **this head** been reviewed", and the gap between the two is what the rules below measure. Record which commit the review read, so the gap can be measured later by someone who was not there.

### Request another review when any of these holds

Measure the change since the watermark with `review-delta`, which reports the first two:

1. **New surface** — more than **200 reviewable added lines** since the reviewed commit. Below that the sample here has yielded nothing: #19's entire 194-line change drew no findings, while #21's 651 drew eight.
2. **A sensitive surface, at any size** — migrations, `supabase/db`, edge functions, the OAuth and auth routes, the workflows that deploy and hold secrets, the connector that scrapes and scrubs upstream data, and recorded fixtures. Each is on the list because a reviewer caught something there, or because the failure is unrecoverable once merged. Recorded fixtures are on it precisely because they are excluded from the line count: nobody reads them in sequence, which is how #18 put thirteen phone numbers, fourteen counterparty names and ten personal messages into one that the repository's own leak scan had cleared.
3. **A shape changed** — the fixes since the last review moved the column a value is read from, the order rows are selected in, the key a lookup uses, or a signature other code depends on. No script sees this; it is the class that produced nine of #20's findings and four of its six `P1`s, each one the previous fix leaking into a reader it had not updated.

### Do not request one when

- The change is only the last review's findings, fixed locally and in place.
- It is only documentation, comments, formatting, or test names.
- It is only a merge of the base branch with no conflict resolved.
- Nothing has been pushed since the watermark, or a review is already running or already requested for this head.

A review that reads a change it has already seen returns findings you have already answered, and spends the lane that reads the next branch for leaked data.

### The request budget

**At most three requested reviews beyond the one the pull request opened with.** Requesting one is the session's own call and needs no permission first — the budget is the limit, not a gate. After the third, hand the pull request to its owner with what is unreviewed, why another pass looked worthwhile, and what it would cost.

The budget is per pull request. Rebasing does not reset it, reopening does not reset it, and a requested review that returned no finding still counts — it was still a review.

### The merge decision

A finished pull request has three outcomes, and the session picks one rather than handing every branch to a person. Waiting is not among them.

**D10 — delegated merge.** Apply the policy from the protected base. Only Orbit Lead may
execute a delegated merge into mpodreshetnikov/Orbit main. Workers hand off the PR and evidence.
Use an authorized GitHub identity, record the acting Lead and decision, and respect branch protection.

**Classify the full diff** including both paths of renames. Check two questions independently.

- Will existing users and integrations retain their guarantees throughout rollout and rollback?
  Document consumers, data, permissions and deployment order. Verify mixed versions with targeted checks.
- Does the change expand Lead's authority, directly or indirectly? This includes weakening approvals,
  identity verification, required checks, review or branch protection, wherever implemented.
  Judge the effect under protected main's rules. A PR cannot authorize itself.

If either answer is unknown, investigate, test or stage a compatible transition first.
Missing evidence blocks execution.

**Autonomous merge.** Lead merges backward-compatible product changes in any domain, including UI,
when they do not expand Lead's authority and the other four conditions hold. Domain, size and Spec
requirements alone do not trigger merge approval. All applicable gates still apply, including
human authorship, assignment, the [D7 readiness check](process-control.md#d7--task-readiness) and UI evidence.

**Maxim's approval.** Breaking changes and any expansion of Lead's authority require the same
approval, even if the expansion is backward compatible. Verify conditions 1, 2, 3 and 5 first.
Serialize requests per PR. Persist one pending request per head and base pair and reuse it across
retries. Send it once in Maxim Podreshetnikov's private Telegram chat with Orbit Lead. Include repository, PR link,
full head and base SHAs, risks (including any new powers), verification and rollback.
Verify both the chat and sender against trusted identifiers for Maxim. Only his explicit affirmative
reply to that request counts. Task ownership grants no approval authority. Bind consent to the PR,
both SHAs and Telegram message IDs. Reject forwards, agent messages, generic consent and revoked or
reused decisions. A rejection stops the attempt. Resume a pending request only on Maxim's reply.
A changed head or base invalidates the request and consent.
Reclassify before requesting fresh approval. No separate approval PR. The task-file Spec check remains independent.

**Execution.** Serialize per PR. Immediately before merging, re-read open, ready state, protected
base and head, checks, unresolved threads and review. Revalidate all five conditions, including any
required consent. Use squash with expected head SHA and normal protection, never admin bypass.
After timeout read merged state before retrying. Verify merged SHA on main and record evidence.

**Five conditions**

1. **CI is green** on the current head, up to date with protected main. Require every check in [Main protection](#main-protection-required-checks) and verify applicable Spec, authorship and UI requirements independently of CI.
2. **The automated review has run on this branch and been answered** — every finding fixed and pushed or answered on its thread, with the threads resolved — **and the gap between the reviewed commit and this head does not itself earn another pass**, by the two lists above. Answering the last review in place is named in **Do not request one when** as a gap that does not, so the push that answers a review does not lock the branch out of merging; a gap that does earn a pass is the next outcome, not a reason to wait. What this condition refuses is merging past a review that never ran: a review that has not posted yet is not a review that found nothing — #36 was merged on green CI one minute before its review posted a `P1`, and production stood broken for an hour.
3. **No merge conflict** against the base.
4. **D10 permits this merge.** Either the autonomous merge criteria above are met or Maxim's verified approval covers every breaking change and authority expansion for this exact PR, head and base.
5. **The session can state what would break and how it would see it** — a check, a query, a log, a dashboard, a screen. If the answer is "I would not see it", that is the not-sure branch, not a risk to accept quietly.

After merge, run the registry's `task-registry` acceptance review. Verify production, then hand the
task owner a guide for what the machine could not exercise. Set `review` at handoff. A failed or
partially failed acceptance returns the task to `in-progress` for fixes and another review.
A merge is not a close.

**Buy another review, when unsure.** Unsure is a state to spend the budget on, not to escalate. Request a review when any trigger in **Request another review when any of these holds** applies to the gap since the watermark, then re-decide on what comes back.

Condition 5 is the one doubt a review does not answer, and it never justifies re-reading a commit the reviewer has already read — the unchanged-head prohibition above still stands. A missing "how would I see it" is missing evidence, so produce it: add the check, the test, the log line or the query that would show the failure, push that, and decide again on the head it makes. When the evidence cannot be produced inside this pull request, that is the owner's question and not a round to spend — hand it over saying what could not be observed.

Once the budget is spent and the doubt remains, it becomes the owner's question too: hand it over saying what the doubt is.

**A merge that is refused is not a hand-over.** The three outcomes are decisions; being unable to carry one out is a fourth thing and must never be dressed as the third. When the five conditions hold and the merge itself is refused — the API denies it, the session is acting as an identity without the right, the branch cannot be updated — say so in the same message, in those words: what was attempted, what answered, and which identity it was attempted as (`get_me` names it). #82, #83, #86 and #106 sat five to nine days looking like ordinary hand-overs; one session reported the merge endpoint denying it, and the conclusion drawn — that the App could not merge — was wrong, since all three later merged under that same App by their own sessions. A named obstacle is checkable and gets corrected the same day; an unnamed one reads as "waiting for you" and costs a week, whichever diagnosis is right. Name it once, then hand over as below — this is not a licence to retry.

**Compatibility examples**

- An optional nullable column with old-client tests, key rotation with overlap and an unchanged
  financial calculation after refactoring can qualify for autonomous merge.
- Removing an in-use column, invalidating existing sessions, changing currency units, weakening
  access controls or requiring existing clients to upgrade breaks an existing guarantee.
- Check mixed versions during rollout and rollback. A flag only isolates a change if existing
  users keep the compatible behavior. Reassess activation separately.
- Prefer an additive migration and verified backfill. Evaluate eventual removal against active
  consumers and supported versions again. Describe the affected users and required migration
  in the approval request. Approval cannot waive mandatory checks or authorize unrelated actions.

### Answer a review by class, not by finding

A finding is one instance of a rule. Fix the rule, everywhere in the change it reaches, before pushing.

- `Bound notes rendered into MCP text responses` is not a defect about notes. It is "every unbounded value rendered into a text response", and it also covers the ingredients, the schedule slots, the units and the intervals. Applying it to notes alone is what turned one rule into seven rounds on #20; date validation took five more the same way.
- The reviewer names one occurrence because it read one file. After fixing, re-read the whole diff for other occurrences of the same class, and fix those in the same push.
- Push the whole answer at once, and request any further review only on a finished state. A review asked for mid-fix reads a half-answered branch and spends a round saying so.

Not every finding needs a push, and these cost no round at all — answer them on the thread instead: a finding that is real but not this branch's (record it as a task and say where), a finding whose premise does not hold (say which part, with the evidence), and a finding deliberately not taken (say why). Resolve the threads you addressed either way.

## Reviewable Change Size

A pull request gets one review pass on open, so its size decides how much of it that single pass has to carry. Under the previous `New commits` trigger the same relationship showed up as rounds, which grew superlinearly with the diff — the measurement that set this limit:

| PR  | Files | Added lines | Rounds |
| --- | ----- | ----------- | ------ |
| #17 | 3     | 46          | 0      |
| #19 | 5     | 194         | 0      |
| #21 | 9     | 651         | 5      |
| #20 | 11    | 3011        | 21     |

A pull request may add at most **1500 reviewable lines** against its base branch. Reviewable excludes recorded fixtures, lockfiles, generated artifacts and the generated skill mirror — content no reviewer reads line by line, and which would otherwise let a cassette recording fail a check aimed at hand-written code.

- CI enforces the rule with `quality-pr-size`, which runs inside `quality` and compares against the pull request's actual base branch.
- The same check runs long before CI, so the limit is met while the cut can still be changed rather than after the work is finished: advisory on every agent file edit through the `PostToolUse` hook in `.claude/settings.json`, advisory again on `pre-commit`, and as the real gate on `pre-push`. Advisory runs never block; they print the remaining budget once the branch passes three quarters of the limit. Install the hooks with `hooks-install`.
- `.large-change-allowlist` is the reviewed exception. An entry is `path <glob> # <why this content is not reviewable>` or `branch <name> # <why this change cannot be split>`; the rationale is required and an entry without one fails the check.
- The limit is a backstop, not a guarantee. No number here makes one pass sufficient: 651 lines still took five passes to converge, so a change of any real size outgrows its opening review. What the limit marks is the point above which the unreviewed remainder is too large to compensate for at all. Below it, the compensation is **Automated Review Policy** above — measure the gap, request a second pass when it earns one.
- It sits well above the change that converged in a handful of passes and well below the one that took twenty-one, rather than just above the former: a limit set close to ordinary well-tested work is a gate somebody turns off.
- The rounds column is history rather than a forecast — reviews no longer arrive per push. It is kept because it is the evidence the limit rests on.

### The unit of a pull request is a milestone, not a line count

**One pull request is one milestone** — one item of the task's `## Progress` that ships and reviews on its own. The size limit is a consequence of choosing that unit well, never the thing that chooses it.

The test, before opening anything: **if this pull request merged and the rest of the task never did, would `main` still stand up?** A milestone answers yes — the tree runs, the change is usable or invisible, and a reviewer can judge it without reading a branch that does not exist yet. A slice answers no: an interface with no caller, a migration with no code, half a rename. A slice is not a small pull request; it is a large one with its reviewer removed, because the seam between the halves is where nobody looks and where the expensive class of defect lives. Nine of #20's findings and four of its six `P1`s were one fix leaking into a reader it had not updated — a class that is invisible by construction when the fix and the reader are in different pull requests.

So the size gate firing is a signal that the **cut** is wrong, not that the branch needs dividing by line count. Splitting is no longer automatically cheaper either: under the previous `New commits` trigger a smaller branch meant fewer rounds, but now every pull request costs one opening review out of the same Codex allowance the security review draws on, so splitting one change into two spends two.

### When a branch is over the limit

In this order. The first that applies is the answer, and cutting the branch anywhere other than a milestone boundary is not on the list.

1. **Re-cut on a milestone boundary** — the branch carries two things that ship independently, so land them as two pull requests, each named for what it delivers.
2. **Stack** — the halves are ordered rather than independent, so open the second with the first as its base. Each diff is small against its own base, review order matches merge order, and nothing merges out of sequence. `T-0006` did this for its OCR chain (Orbit #33 → #34 → #35). Tell the local checks where the branch actually points — `git config branch.<name>.prBase <base branch>` — or they measure it against `main` and count the branch below it as well; CI already knows, because it passes the pull request's real base.
3. **Allowlist the branch** — one change that genuinely does not divide (a mechanical rename, a generated surface, one indivisible migration). Add `branch <name> # <why this change cannot be split>` to `.large-change-allowlist` and say so in the pull request. This is a normal outcome, not a defeat: one connected change reviewed in one pass beats three fragments reviewed in isolation.

If none of the three fits, the limit has fired on ordinary work and the number is the thing to argue with — say so in the task's Decision Log rather than reaching for the scissors.

### Many pull requests on one task is not itself a problem

The count is not the metric. `T-0006` merged as seven (#28, #30, #33, #34, #35, #38, #39) and each is named for something that ships. What makes a set of pull requests healthy is that every one of them passes the test above on its own, and that the set is traceable:

- The **task id leads the pull request title** — `T-0006: take OCR off the request path` — so every pull request says which task it belongs to.
- The task's `## Progress` line for that milestone **carries the pull request link**, so the task is the one place the whole set is visible. The registry is where a task's pull requests are grouped; GitHub has nowhere to put that.

## User-Interface Changes Ship On Every Platform

Orbit has two user interfaces: the web app (`src/`) and the native client under `mobile/`. Today the
native client **ships iOS only** (`mobile/app.config.ts` has an `ios` block and no `android` block).
Set by the owner on 2026-10-21, with the mobile coverage posture clarified under `T-261114-x7e`
(2026-11-21):

1. **A user-interface feature is built for every shipped platform at once**, unless the person asking
   names one. A plan for such a feature has a milestone per platform; a platform left out is a
   recorded decision with that person's reason, never an omission.
2. **Mobile unit coverage by shipped platform** (recipe: `mobile-check`):
   - **iOS (shipped):** `mobile/src` is covered at **90% of lines and of branches**. The threshold is
     `jest.coverageThreshold` in `mobile/package.json`. `mobile-check` runs lint, typecheck and
     `test-unit-mobile` (`jest --coverage` under `jest-expo`). Quality Gates
     (`.github/workflows/main.yml`) runs `mobile-install` + `mobile-check` whenever
     `mobileImpact` is true (any path under `mobile/`, or `supabase/db/database.types.ts`).
     `main protection` requires Quality Gates, so a pull request that lowers mobile coverage below
     the floor fails merge when `mobile/` is in scope. Local `check` / `ci` deliberately omit
     `mobile-check` (it needs `mobile/node_modules`); after editing `mobile/`, run `mobile-check`.
     Screens are tested rendered, through Expo Router, against the in-memory Supabase in
     `mobile/test/`. Do not add tests solely to pad coverage without asserting behaviour.
   - **Android (not shipped):** there is no `android` block in `mobile/app.config.ts`, so there is
     no Android native client to gate. The coverage gate for Android applies when Android is first
     shipped under `mobile/` — follow-up `T-261121-zwz` in the task registry. When that ships, the
     same `mobile-check` / 90% path and this matrix apply to Android.
3. **The agent proves the change itself, with pictures, before merge.** Web: the
   `change-review-screenshots` skill. iOS: the `Mobile recordings` workflow
   (`.github/workflows/mobile-recordings.yml`) runs on every pull request that touches `mobile/`,
   drives the client on an iPhone simulator against a throwaway local Supabase, and leaves a PNG per
   `takeScreenshot` and an MP4 per Maestro flow (`mobile/e2e/*.yaml`) in its `recordings`
   artifact. A change to a flow updates or adds its flow file; the agent downloads the artifact,
   looks at every picture, and hands them to the owner with the pull request. A red recordings run
   is a red check. How to run and read it: `mobile/AGENTS.md`.

## Change-Type Check Matrix

For most code changes, **`ci`** satisfies static/build and test requirements; add the extra checks below when applicable.

| Change Type                            | Mandatory Checks                                                                                     | Additional Checks                                                                                                 | Evidence Required                              |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Docs only                              | `lint` (if touched TS/JS snippets only), docs links check                                            | none                                                                                                              | list of changed docs and cross-links validated |
| UI/routes/components                   | `dev` + `ci`                                                                                         | run `test-e2e` when route participates in user processing flows; manual happy-path walkthrough on affected routes | command outcomes + screenshots/recording       |
| Native mobile client (`mobile/`)       | `mobile-check` (90% lines+branches; iOS shipped; Android not shipped — `T-261121-zwz` on first ship) | `Mobile recordings` workflow green on the head; a Maestro flow for each changed iOS flow                          | simulator screenshots + MP4 per flow           |
| Hooks/client orchestration             | `dev` + `ci`                                                                                         | run `test-e2e` when hook affects end-to-end user flows; walkthrough for stale cache/mutation behavior             | command outcomes + brief behavior notes        |
| Edge/API workflow                      | `dev` + `ci`                                                                                         | verify auth behavior and error path handling; run `test-e2e` for user-triggered workflows                         | command outcomes + endpoint behavior notes     |
| DB schema/policy/function/trigger/cron | `dev` + `ci` + `db-lint`, `db-test`, `db-run` or `db-reset` as needed                                | verify migration + `supabase/db` parity                                                                           | command outcomes + SQL diff rationale          |
| Extension/service worker/import flow   | `dev` + `ci`                                                                                         | extension bridge/manual import scenario                                                                           | command outcomes + scenario transcript         |
| Scripts/tooling                        | `dev` + `ci`                                                                                         | verify CLI behavior and error handling                                                                            | command outcomes + command transcript          |
| CI/deploy/security config              | `dev` + `ci`, `secrets-preflight`                                                                    | check workflow/job behavior and required env contracts                                                            | command outcomes + config review notes         |

## How To Check Quality (Execution + Validation)

### 1. Static and build gates

Run **`ci`** from the repository root for full verification (or **`ci-fast`** for quick iteration without Supabase/coverage). `ci` runs `quality`, then `build-local-all`, `test-unit-coverage`, `coverage-check`, and `test-e2e`.

Pass criteria: all steps exit successfully; coverage thresholds and ratchets are enforced (zero format drift, zero lint/type issues, unit and coverage checks pass, smoke build succeeds).

#### Reference: per-step pass criteria

- Format: zero drift. Lint: zero warnings/errors (web, extension, scripts, Supabase functions). Types: no TS/Deno diagnostics.
- Unit tests: all runtime-split suites pass. Coverage: artifacts under `coverage/` and `.coverage/deno/`; `src/**` at `>=80%` lines/branches (Vitest); per-function aggregates at `>=75%` lines/branches; coverage ratchet and DB object mapping enforced. High-signal oracles, blocking smell lint, and mutation (`mutationScoreCovered` = 100% on covered lines): canonical in [`docs/design/common/testing-quality.md`](./design/common/testing-quality.md).
- E2E product flows: Playwright suites pass against local Supabase. For extraction-related suites, `HEALTH_STRUCTURE_PARSER_MODE=e2e_stub` must be active, validating happy and failure paths without external LLM calls.
- Smoke: production build and static generation succeed.

### 2. Secret safety gate

Run:

- `secrets-preflight` before push.
- `secrets-preflight-range <from> <to>` for explicit ranges (CI-equivalent checks).

Prerequisite:

- Docker daemon available locally (current preflight runner executes gitleaks through Docker).

Pass criteria:

- no secret findings from gitleaks preflight.

### 3. DB integrity and lifecycle checks

When DB behavior changes:

- ensure migration exists in `supabase/migrations/`.
- ensure relevant SQL objects updated in `supabase/db/`.
- run `db-lint` to validate local DB SQL quality (`supabase db lint --local --schema public --fail-on warning`).
- run `db-test` to validate DB behavior contracts (`supabase test db --local supabase/tests`).
- run `db-run` for non-destructive validation.
- run `db-reset` when drift/refactor demands deterministic rebuild.
- regenerate DB artifacts via `db-artifacts-refresh`.

Generated DB artifacts policy:

- `supabase/db/schema.snapshot.sql` and `supabase/db/database.types.ts` are generated artifacts.
- Never edit these files by hand.
- Regenerate only via `db-artifacts-refresh`.
- `supabase/db/schema.snapshot.sql` is table-focused by design (tables/sequences/defaults + constraints/indexes only).
- `supabase/db/schema.snapshot.sql` intentionally excludes functions/triggers/policies/RLS/grants; those remain sourced from `supabase/db/` SQL files.
- CI enforces zero drift in clean environment via `db-artifacts-verify`.

Pass criteria:

- migrations apply cleanly,
- deploy SQL applies cleanly,
- DB lint passes (public schema) with zero warnings/errors,
- pgTAP suite passes for changed DB functions/policies,
- generated DB artifacts are current and unchanged after regeneration,
- runtime behavior reflects updated RLS/functions/triggers/cron.

### 4. Runtime behavior verification

For changed flows, verify:

- expected happy path,
- at least one failure path,
- auth/access behavior,
- data persistence and user-visible outcomes.

Use route and flow-specific evidence (screenshots, logs, notes).

Visual evidence is mandatory at handoff: every change set that touches a user-visible surface must deliver screenshots of the delivered result with the final response, and change sets with no visible surface must say so explicitly with a reason. Capture, naming, and delivery rules live in the `change-review-screenshots` skill (`.agents/skills/change-review-screenshots`).

### 5. Delivery governance checks

Validate that:

- CI workflow behavior is compatible with the change,
- CI `quality-gates-result` job is green before deployment jobs run,
- required docs were updated,
- security and operational implications were captured in relevant docs.

## Hybrid Quality Scoring Algorithm (0-100)

### Scoring rule

For each check item, assign:

- Full pass = `1.0`
- Partial pass = `0.5`
- Fail/not done = `0.0`

`item_points = item_weight * multiplier`

`category_points = sum(item_points)`

`total_score = sum(all_category_points)`

### Quality scorecard schema

Use this schema for each scored snapshot:

- `date` (ISO date)
- `category` (string)
- `weight` (points)
- `evidence` (commands/files/notes)
- `points_awarded` (0..weight)
- `cap_applied` (null or cap rule ID)
- `notes` (rationale)

### Category weights

| Category                             |  Weight |
| ------------------------------------ | ------: |
| Build and static gates               |      30 |
| Data/security integrity              |      20 |
| Reliability/lifecycle validation     |      20 |
| Maintainability/architecture hygiene |      20 |
| Delivery governance/evidence quality |      10 |
| **Total**                            | **100** |

### Category check items

#### A. Build and static gates (30)

- `A1` `test` pass: 10
- `A2` `lint` pass: 10
- `A3` `types` pass: 10

#### B. Data/security integrity (20)

- `B1` correct auth and access behavior for changed surfaces: 6
- `B2` DB migration + `supabase/db` parity when DB behavior changes: 6
- `B3` RLS/policy review quality for affected tables: 4
- `B4` secrets hygiene (`secrets-preflight` or range equivalent): 4

#### C. Reliability/lifecycle validation (20)

- `C1` happy-path scenario validation: 6
- `C2` failure-path validation and error handling: 6
- `C3` async/background/cron interactions validated when relevant: 4
- `C4` rollback/retry/operational recovery clarity: 4

#### D. Maintainability/architecture hygiene (20)

- `D1` change respects layering boundaries and avoids logic duplication: 6
- `D2` complexity impact managed (no unnecessary monolith growth): 6
- `D3` dead code/drift reduced or explicitly documented: 4
- `D4` docs updated in canonical locations: 4

#### E. Delivery governance and evidence quality (10)

- `E1` PR evidence completeness (commands + behavior notes): 4
- `E2` CI/deploy implications explicitly reviewed: 3
- `E3` clear follow-up debt items for residual risk: 3

## Mandatory Cap Rules And Fail-Fast Rules

| Rule ID  | Condition                                                         | Max Score |
| -------- | ----------------------------------------------------------------- | --------: |
| `CAP-01` | `lint` OR `types` OR `test` fails                                 |        49 |
| `CAP-02` | `secrets-preflight` fails                                         |         0 |
| `CAP-03` | DB changes skip migration and/or required `supabase/db` updates   |        39 |
| `CAP-04` | Security-sensitive changes lack explicit auth/RLS review evidence |        69 |

Cap application rule:

`final_score = min(raw_score, all_applicable_caps)`

## Baseline Quality Score (`2026-02-20`, strict)

### Baseline category breakdown

| Category                             |       Points |
| ------------------------------------ | -----------: |
| Build/static gates                   |      30 / 30 |
| Data/security integrity              |      11 / 20 |
| Reliability/lifecycle                |       6 / 20 |
| Maintainability/architecture hygiene |       7 / 20 |
| Delivery governance/evidence quality |       5 / 10 |
| **Total**                            | **59 / 100** |

### Baseline evidence snapshot

- static gates pass:
  - `just quality-lint`
  - `just quality-typecheck`
  - `just quality-smoke-build`
- CI currently enforces secret scan before deploy, but not lint/types/test in workflow jobs:
  - `.github/workflows/main.yml`
- automated test depth remains smoke-first with no dedicated unit/integration suite:
  - `justfile` (`quality-smoke-build` as test command)
- architecture maintainability debt remains significant in known hotspots:
  - `src/components/records/record-detail.tsx`
  - `src/components/records/structure-review-step.tsx`
  - `supabase/functions/health-structure/index.ts`

## PR Acceptance Thresholds

| Final Score | Quality Decision | Merge Expectation                                              |
| ----------- | ---------------- | -------------------------------------------------------------- |
| `0-49`      | Fail             | Do not merge                                                   |
| `50-69`     | Risky            | Merge blocked unless explicit maintainer exception + debt plan |
| `70-84`     | Acceptable       | Merge allowed when required evidence is complete               |
| `85-100`    | Strong           | Preferred target for high-impact changes                       |

Additional merge blockers regardless of score:

- unresolved secret findings,
- missing DB safety artifacts for DB behavior changes,
- unresolved critical auth/RLS defects.

## Reassessment Cadence

- Recompute quality baseline monthly.
- Recompute immediately after major CI/process changes.
- Recompute after major architecture migrations (domain, DB, notification/import pipelines).
- Keep a dated log entry for each reassessment in this document.

### Reassessment Log

| Date         | Score | Notes                   |
| ------------ | ----: | ----------------------- |
| `2026-02-20` |    59 | Initial strict baseline |
