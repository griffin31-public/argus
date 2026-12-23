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
type Job = {
  if?: string;
  needs?: string | string[];
  environment?: string;
  outputs?: Record<string, string>;
  permissions?: Record<string, string>;
  steps: { run?: string; uses?: string; name?: string }[];
};
const yaml = await Bun.file(".github/workflows/release.yml").text();
const { jobs } = Bun.YAML.parse(yaml) as { jobs: Record<string, Job> };

test("publication is on, and only the approved job can create a release", () => {
  const creators = Object.values(jobs).filter((j) => j.steps.some((s) => s.run?.includes("gh release create")));
  expect(creators).toEqual([jobs.publish]);
  expect(jobs.validate.outputs?.publication_enabled).toBe("true");
  for (const job of [jobs.build, jobs.publish])
    expect(job.if).toBe("${{ needs.validate.outputs.publication_enabled == 'true' }}");
  expect(jobs.publish.needs).toEqual(["validate", "build"]);
  expect(jobs.publish.environment).toBe("release");
  expect(yaml).toContain("--verify-tag");
  expect(yaml).toContain("scripts/verify-release.sh");
  expect(yaml).not.toMatch(/git tag /);
});

test("only the approved job can sign, and every action is pinned to a commit", () => {
  const signers = Object.entries(jobs).filter(([, job]) => job.permissions?.["id-token"]);
  expect(signers.map(([name]) => name)).toEqual(["publish"]);
  expect(jobs.build.permissions).toEqual({ contents: "read", packages: "write" });
  const actions = Object.values(jobs).flatMap((job) => job.steps.flatMap((s) => s.uses ?? []));
  for (const action of actions) expect(action).toMatch(/@[a-f0-9]{40}$/);
  expect(yaml).not.toMatch(/cache-from|cache-to|type=gha/);
});

const texts = (job: Job) => job.steps.map((s) => s.uses?.split("@")[0] ?? s.run ?? "");
const inOrder = (steps: string[], wanted: string[]) => {
  const order = wanted.map((text) => steps.findIndex((s) => s.includes(text)));
  expect(order).not.toContain(-1);
  expect(order).toEqual([...order].sort((a, b) => a - b));
};

test("a release is signed and checked before anyone can see it, and isn't offered yet", () => {
  const steps = texts(jobs.publish);
  inOrder(steps, ["release-file.ts", ":$TAG", "actions/attest", "image.ts check", "gh release create"]);
  expect(steps.at(-1)).toContain("--latest=false");
  expect(steps.at(-1)).toContain('"$RUNNER_TEMP/update.json"');
  expect(steps.join("\n")).not.toContain(":latest");
  // The file can fail to build, so it is tried before anything is published.
  expect(texts(jobs.validate).join("\n")).toContain("release-file.ts");
});

test("installs are offered a release only after a second approval", () => {
  expect(jobs.offer.needs).toEqual(["validate", "publish"]);
  expect(jobs.offer.environment).toBe("release");
  expect(jobs.offer.permissions).toEqual({ contents: "write", packages: "write" });
  const markers = Object.entries(jobs).filter(([, job]) => /--latest(?!=false)|:latest/.test(texts(job).join("\n")));
  expect(markers.map(([name]) => name)).toEqual(["offer"]);
  inOrder(texts(jobs.offer), ["gh release edit", ":latest"]);
});
