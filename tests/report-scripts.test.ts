import { afterAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pkg from "../package.json";

/** `report:new` and `report:test`, run the way a contributor runs them. */
const ROOT = join(import.meta.dir, "..");
const ID = "zz-script-test-report";
const drafts = mkdtempSync(join(tmpdir(), "argus-report-scripts-"));

function run(script: string, args: string[], env: Record<string, string> = {}) {
  const p = Bun.spawnSync(["bun", `scripts/${script}.ts`, ...args], { cwd: ROOT, env: { ...process.env, ...env } });
  return { code: p.exitCode, out: p.stdout.toString() + p.stderr.toString() };
}

afterAll(() => {
  for (const ext of ["yaml", "md"]) rmSync(join(ROOT, "community-reports", `${ID}.${ext}`), { force: true });
  rmSync(join(ROOT, ".report-test", `${ID}.html`), { force: true });
  rmSync(drafts, { recursive: true, force: true });
});

describe("report:new", () => {
  test("writes the report format fields, and the TODOs keep it from passing", () => {
    expect(run("report-new", [ID]).code).toBe(0);
    const yaml = readFileSync(join(ROOT, "community-reports", `${ID}.yaml`), "utf8");
    expect(yaml).toContain(`argus: ">=${pkg.version}"`);
    expect(yaml).toContain("recipient: identity-admins");
    expect(yaml).toContain("nextAction:");
    const test = run("report-test", [ID]);
    expect(test.code).toBe(1);
    expect(test.out).toContain("nextAction still says TODO");
  });
});

describe("report:test", () => {
  test("explains each fixture row and prints the test counts for the pull request", () => {
    const { code, out } = run("report-test", ["guests-invited-last-7-days"]);
    expect(code).toBe(0);
    expect(out).toContain("Left out");
    expect(out).toMatch(/- Rows matched: \d+/);
    expect(out).toContain("- Data: fictional fixture");
    expect(existsSync(join(ROOT, ".report-test", "guests-invited-last-7-days.html"))).toBe(true);
  });

  test("--drafts tests every draft in the drafts folder and fails if one is broken", () => {
    for (const ext of ["yaml", "md"]) {
      copyFileSync(join(ROOT, "community-reports", `users-without-manager.${ext}`), join(drafts, `users-without-manager.${ext}`));
    }
    const env = { ARGUS_COMMUNITY_DRAFTS_DIR: drafts };
    const one = run("report-test", ["--drafts", "users-without-manager"], env);
    expect(one.code).toBe(0);
    expect(one.out).toContain("✓ users-without-manager");

    writeFileSync(join(drafts, "half-done.yaml"), "id: half-done\ntitle: Half done\n");
    const all = run("report-test", ["--drafts"], env);
    expect(all.code).toBe(1);
    expect(all.out).toContain("✗ half-done is not valid yet");
    expect(all.out).toContain("1 of 2 passed");
  });

  test("a Graph field that doesn't exist fails on the draft, not after the pull request", () => {
    const typo = join(drafts, "typo");
    mkdirSync(typo, { recursive: true });
    const yaml = readFileSync(join(ROOT, "community-reports", "users-without-manager.yaml"), "utf8").replace("displayName,", "displayNamz,");
    writeFileSync(join(typo, "users-without-manager.yaml"), yaml);
    copyFileSync(join(ROOT, "community-reports", "users-without-manager.md"), join(typo, "users-without-manager.md"));
    const res = run("report-test", ["--drafts", "users-without-manager"], { ARGUS_COMMUNITY_DRAFTS_DIR: typo });
    expect(res.code).toBe(1);
    expect(res.out).toContain('"displayNamz" is not a field of User');
  });

  test("--drafts without a drafts folder says how to start one instead of crashing", () => {
    const none = run("report-test", ["--drafts"], { ARGUS_COMMUNITY_DRAFTS_DIR: join(drafts, "missing") });
    expect(none.code).toBe(1);
    expect(none.out).toContain("no drafts in");
    expect(none.out).not.toContain("ENOENT");
  });

  test("report:new --drafts writes the draft straight into the drafts folder", () => {
    const env = { ARGUS_COMMUNITY_DRAFTS_DIR: drafts };
    const made = run("report-new", ["--drafts", "zz-draft-scaffold"], env);
    expect(made.code).toBe(0);
    expect(existsSync(join(drafts, "zz-draft-scaffold.yaml"))).toBe(true);
    expect(existsSync(join(drafts, "zz-draft-scaffold.md"))).toBe(true);
    expect(existsSync(join(ROOT, "community-reports", "zz-draft-scaffold.yaml"))).toBe(false);
    expect(made.out).toContain("report:test --drafts zz-draft-scaffold");
    expect(run("report-new", ["--drafts", "zz-draft-scaffold"], env).code).toBe(1);
  });
});
