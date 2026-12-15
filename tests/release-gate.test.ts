import { expect, test } from "bun:test";
const sha = "a".repeat(40);
const ok = {
  head_sha: sha,
  head_branch: "main",
  event: "push",
  status: "completed",
  conclusion: "success",
  run_number: 10,
};
function gate(runs: object[], releases: object[] = [], tip = sha, tag = "v1.0.0") {
  return Bun.spawnSync(["bash", "scripts/verify-release.sh", tag, sha, tip], {
    stdin: Buffer.from(JSON.stringify({ runs, releases })),
  }).exitCode;
}
test("release gate requires an exact green tip", () => {
  expect(gate([ok])).toBe(0);
  expect(gate([])).not.toBe(0);
  expect(gate([ok], [], "b".repeat(40))).not.toBe(0);
  expect(gate([ok], [{ tag_name: "v1.0.0", draft: true }])).not.toBe(0);
  expect(gate([ok, { ...ok, run_number: 11, conclusion: "failure" }])).not.toBe(0);
  expect(gate([ok], [{ tag_name: "v1.2.0", draft: false, prerelease: false }])).not.toBe(0);
});
test("release gate rejects wrong workflow, malformed metadata and a newer pending run", () => {
  for (const r of [
    { ...ok, head_sha: "b".repeat(40) },
    { ...ok, event: "pull_request" },
    { ...ok, head_branch: "dev" },
    { ...ok, status: "pending" },
  ])
    expect(gate([r])).not.toBe(0);
  expect(gate([ok, { ...ok, run_number: 11, status: "queued" }])).not.toBe(0);
  expect(gate([ok], [], sha, "v1.0.0-alpha")).not.toBe(0);
});
test("release workflow gates publication separately and never builds a registry image", async () => {
  const yaml = await Bun.file(".github/workflows/release.yml").text();
  const flow = Bun.YAML.parse(yaml) as {
    jobs: Record<string, { if?: string; needs?: string; outputs?: Record<string, string>; steps: { run?: string }[] }>;
  };
  const creators = Object.values(flow.jobs).filter((j) => j.steps.some((s) => s.run?.includes("gh release create")));
  expect(creators).toHaveLength(1);
  expect(flow.jobs.validate.outputs?.publication_enabled).toBe("false");
  expect(creators[0].needs).toBe("validate");
  expect(creators[0].if).toBe("${{ needs.validate.outputs.publication_enabled == 'true' }}");
  expect(yaml).toContain("--verify-tag");
  expect(yaml).toContain("scripts/verify-release.sh");
  expect(yaml).not.toMatch(/git tag |push: true/);
});
