import { afterAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadCommunityDrafts } from "@/plugins/community";

const SRC = join(process.cwd(), "community-reports");
const dir = mkdtempSync(join(tmpdir(), "argus-drafts-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const READ_LIST = new Set(["User.Read.All", "Directory.Read.All"]);

describe("loadCommunityDrafts", () => {
  test("no folder means no drafts", () => {
    expect(loadCommunityDrafts(READ_LIST, join(dir, "missing"))).toEqual([]);
  });

  test("lists valid and broken drafts, with what to fix", () => {
    const d = join(dir, "mixed");
    mkdirSync(d);
    copyFileSync(join(SRC, "users-without-manager.yaml"), join(d, "users-without-manager.yaml"));
    copyFileSync(join(SRC, "users-without-manager.md"), join(d, "users-without-manager.md"));
    // No .md, and a permission outside the read list.
    writeFileSync(
      join(d, "broken.yaml"),
      ["id: broken", "title: Broken", "summary: A draft that is not done yet at all.", 'author: "@someone"', "product: Entra ID",
        "category: identity", "severity: low", "license: Free", "permissions: [Group.Read.All]",
        "graph:", "  path: /groups", "columns: [id]", "fixture:", "  value:", "    - id: x"].join("\n"),
    );
    writeFileSync(join(d, "notes.txt"), "ignored");

    const drafts = loadCommunityDrafts(READ_LIST, d);
    expect(drafts.map((x) => x.id)).toEqual(["broken", "users-without-manager"]);

    const [broken, good] = drafts;
    expect(broken.spec).toBeUndefined();
    expect(broken.problems.some((p) => p.includes("Group.Read.All") && p.startsWith("Line 9"))).toBe(true);
    expect(broken.problems.some((p) => p.includes("missing broken.md"))).toBe(true);

    expect(good.problems).toEqual([]);
    expect(good.spec?.id).toBe("users-without-manager");
    expect(good.fileName).toBe("users-without-manager.yaml");
    expect(Date.parse(good.updatedAt)).toBeGreaterThan(0);
  });

  test("a select field Graph doesn't have is a problem to fix, with its line", () => {
    const d = join(dir, "typo");
    mkdirSync(d);
    const yaml = readFileSync(join(SRC, "users-without-manager.yaml"), "utf8").replace("displayName,", "displayNamz,");
    writeFileSync(join(d, "users-without-manager.yaml"), yaml);
    copyFileSync(join(SRC, "users-without-manager.md"), join(d, "users-without-manager.md"));
    const [draft] = loadCommunityDrafts(READ_LIST, d);
    expect(draft.problems).toEqual(['Line 19, graph.select.1: "displayNamz" is not a field of User (v1.0)']);
  });

  test("a YAML that does not parse is listed, not thrown", () => {
    const d = join(dir, "bad-yaml");
    mkdirSync(d);
    writeFileSync(join(d, "oops.yaml"), "id: [unclosed");
    const [draft] = loadCommunityDrafts(READ_LIST, d);
    expect(draft.id).toBe("oops");
    expect(draft.spec).toBeUndefined();
    expect(draft.problems[0]).toContain("not valid YAML");
  });

  test("reads the folder again on every call", () => {
    const d = join(dir, "fresh");
    mkdirSync(d);
    expect(loadCommunityDrafts(READ_LIST, d)).toHaveLength(0);
    writeFileSync(join(d, "new-one.yaml"), "id: new-one");
    expect(loadCommunityDrafts(READ_LIST, d)).toHaveLength(1);
  });
});
