import { expect, test } from "bun:test";
import { resolveTarget } from "../scripts/updater/resolve";
import { fetchLatestUpdate, published } from "../src/services/update/release-source";

const from = "a".repeat(40);
const target = "b".repeat(40);
const row = {
  published_at: "2026-12-12T11:00:00Z",
  body: "**Upgrading:** Review settings",
  draft: false,
  prerelease: false,
};
const read = async (p: string) => {
  if (p === "releases?per_page=20")
    return Response.json([
      { ...row, tag_name: "v0.9.9" },
      { ...row, tag_name: "v1.0.0", draft: true },
      { ...row, tag_name: "v0.10.0" },
      { ...row, tag_name: "v2.0.0", prerelease: true },
    ]);
  if (p === "commits/v0.10.0") return Response.json({ sha: target });
  if (p === `compare/${from}...${target}`)
    return Response.json({ status: "ahead", ahead_by: 1, commits: [{ sha: target }], files: [] });
  throw new Error(`Unexpected URL: ${p}`);
};
test("installer and portal use the same target and notice digest", async () => {
  const result = await fetchLatestUpdate(read, { commit: from, version: "v0.9.9" }, "now");
  expect(result.latestCommit).toBe(target);
  expect(await resolveTarget(read, "v0.9.9", from)).toMatchObject({
    tag: "v0.10.0",
    sha: target,
    notesHash: result.notesHash,
  });
  expect(await resolveTarget(read)).toMatchObject({ tag: "v0.10.0", sha: target });
  await expect(
    resolveTarget(
      async (p: string) =>
        p.startsWith("compare/")
          ? Response.json({ status: "ahead", ahead_by: 251, commits: [{ sha: target }], files: [] })
          : read(p),
      "v0.9.9",
      from,
    ),
  ).rejects.toThrow();
});

test("never follows an external next link or returns a partially read feed", async () => {
  const calls: string[] = [];
  await expect(
    published(async (path) => {
      calls.push(path);
      if (calls.length === 1) return Response.json([], { headers: { link: '<https://example.invalid/>; rel="next"' } });
      return new Response(null, { status: 429 });
    }),
  ).rejects.toThrow("rate limit");
  expect(calls).toEqual(["releases?per_page=20", "releases?per_page=20&page=2"]);
});
