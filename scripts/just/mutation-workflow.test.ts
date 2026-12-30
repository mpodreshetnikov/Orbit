import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const workflow = readFileSync(
  join(__dirname, "..", "..", ".github", "workflows", "main.yml"),
  "utf8",
);

function jobBlock(id: string): string {
  const block = new RegExp(`^  ${id}:\\n(?:(?! {2}\\S).*\\n)*`, "m").exec(workflow)?.[0];
  expect(block, `missing job ${id}`).toBeDefined();
  return block!;
}

describe("CI mutation shards", () => {
  it("plans independently of the build and runs each shard against the resolved base", () => {
    const build = jobBlock("quality-gates");
    const plan = jobBlock("mutation-plan");
    const shards = jobBlock("mutation-shards");

    expect(build).toContain('E2E_SEED_TIME_OWNER: "1"');
    expect(build).toContain("run: just test-unit-coverage && just coverage-check");
    expect(plan).toMatch(/^ {4}needs: \[secrets-scan\]$/m);
    expect(plan).toContain("matrix: ${{ steps.plan.outputs.matrix }}");
    expect(plan).toContain("base: ${{ steps.plan.outputs.base }}");
    expect(plan).toContain(
      "STRYKER_BASE: ${{ github.event_name == 'pull_request' && github.event.pull_request.base.sha || 'origin/main' }}",
    );
    expect(plan).toContain('git rev-parse --verify "${STRYKER_BASE}^{commit}"');
    expect(plan).toContain('echo "base=$STRYKER_BASE" >> "$GITHUB_OUTPUT"');
    expect(plan).toContain('node scripts/just/mutation-shards.cjs --plan "$GITHUB_OUTPUT"');
    expect(shards).toContain("needs: [mutation-plan]");
    expect(shards).toContain(
      "if: needs.mutation-plan.outputs.matrix != '' && needs.mutation-plan.outputs.base != ''",
    );
    expect(shards).toContain("matrix: ${{ fromJSON(needs.mutation-plan.outputs.matrix) }}");
    expect(shards).toContain("fail-fast: false");
    expect(shards).toContain("max-parallel: 12");
    expect(shards).toContain(
      'run: node scripts/just/mutation-shards.cjs --run "$SHARD_INDEX" "$SHARD_TOTAL"',
    );
    expect(shards).toContain("SHARD_INDEX: ${{ matrix.index }}");
    expect(shards).toContain("SHARD_TOTAL: ${{ matrix.total }}");
    expect(shards).toContain("STRYKER_BASE: ${{ needs.mutation-plan.outputs.base }}");
    expect(shards).toContain('CI: "true"');
    expect(shards).toContain("TZ: Asia/Krasnoyarsk");
  });

  it("uploads the compact diagnostic from each shard after success or failure", () => {
    const shards = jobBlock("mutation-shards");
    const upload = shards.slice(shards.indexOf("- name: Upload mutation shard diagnostics"));

    expect(shards).toContain("persist-credentials: false");
    expect(shards).not.toContain("secrets.");
    expect(upload).toContain("if: always()");
    expect(upload).toContain("uses: actions/upload-artifact@v4");
    expect(upload).toContain(
      "name: mutation-shard-${{ github.run_id }}-${{ github.run_attempt }}-${{ matrix.index }}",
    );
    expect(upload).toMatch(/^ {10}path: reports\/mutation\/shard\.json$/m);
    expect(upload).toContain("if-no-files-found: error");
  });

  it("requires the build, plan and shards to succeed before the required check passes", () => {
    const gate = jobBlock("quality-gates-result");

    expect(workflow.match(/^ {4}name: Quality Gates$/gm)).toHaveLength(1);
    expect(gate).toMatch(/^ {4}name: Quality Gates$/m);
    expect(gate).toMatch(/^ {4}needs: \[quality-gates, mutation-plan, mutation-shards\]$/m);
    expect(gate).toMatch(/^ {4}if: always\(\)$/m);
    expect(gate).toContain("BUILD_TEST_RESULT: ${{ needs.quality-gates.result }}");
    expect(gate).toContain("PLAN_RESULT: ${{ needs.mutation-plan.result }}");
    expect(gate).toContain("MUTATION_RESULT: ${{ needs.mutation-shards.result }}");
    expect(gate).toContain(
      '[[ "$BUILD_TEST_RESULT" == "success" && "$PLAN_RESULT" == "success" && "$MUTATION_RESULT" == "success" ]]',
    );
  });

  it.each([
    "extension-release-bundle",
    "publish-extension-release",
    "deploy-vercel-production",
    "deploy-supabase",
    "publish-self-hosted-images",
  ])("holds %s until the required check passes", (id) => {
    const consumer = jobBlock(id);

    expect(consumer).toMatch(/^ {4}needs: \[secrets-scan, quality-gates-result(?:,|\])/m);
    expect(consumer).not.toMatch(/^ {4}if:.*(?:always|cancelled|failure)\(/m);
    expect(consumer).not.toContain("needs.quality-gates.outputs.");
  });

  it("preserves extension release output bindings and self-hosted deploy dependencies", () => {
    const gate = jobBlock("quality-gates-result");

    expect(gate).toContain(
      "extension_version_changed: ${{ needs.quality-gates.outputs.extension_version_changed }}",
    );
    expect(gate).toContain(
      "extension_next_version: ${{ needs.quality-gates.outputs.extension_next_version }}",
    );
    for (const key of ["extension_version_changed", "extension_next_version"]) {
      expect(jobBlock("extension-release-bundle")).toContain(
        `needs.quality-gates-result.outputs.${key}`,
      );
    }
    expect(jobBlock("publish-extension-release")).toContain(
      "needs.quality-gates-result.outputs.extension_next_version",
    );
    expect(jobBlock("deploy-self-hosted")).toContain("needs: [publish-self-hosted-images]");
    expect(jobBlock("deploy-production-cacos")).toContain("needs: [deploy-self-hosted]");
    expect(jobBlock("deploy-production-kakos")).toContain("needs: [deploy-self-hosted]");
  });
});
