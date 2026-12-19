import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CATALOG_DOC, checkContribution, reportAuthor } from "../scripts/check-contribution";

const YAML = "community-reports/stale-guests.yaml";
const MD = "community-reports/stale-guests.md";
const GOOD_YAML = [
  "id: stale-guests",
  "fixture:",
  "  value:",
  "    - id: 5a1c2e3f-0000-4000-8000-000000000001",
  "      mail: dana@contoso.example",
].join("\n");
const GOOD_MD = "# Stale guests\n\n## How to fix\n\nSee https://learn.microsoft.com/entra/ for details.\n";

const files = (map: Record<string, string>) => (p: string) => map[p] ?? null;
const good = files({ [YAML]: GOOD_YAML, [MD]: GOOD_MD });

describe("contribution guard", () => {
  test("a PR with no report files is not a report PR", () => {
    const r = checkContribution(["src/app/page.tsx", "community-reports/README.md"], good);
    expect(r.reportPr).toBe(false);
    expect(r.problems).toEqual([]);
  });

  test("a report PR with its two files and the catalog doc passes and lists links", () => {
    const r = checkContribution([YAML, MD, CATALOG_DOC], good);
    expect(r.reportPr).toBe(true);
    expect(r.problems).toEqual([]);
    expect(r.links).toEqual([{ file: MD, line: 5, url: "https://learn.microsoft.com/entra/" }]);
  });

  test("a report PR that also changes other files fails", () => {
    const r = checkContribution([YAML, MD, "src/plugins/community.ts", ".github/workflows/ci.yml"], good);
    expect(r.problems).toHaveLength(2);
    expect(r.problems[0]).toContain("src/plugins/community.ts");
  });

  test("two reports in one PR, or a stray file in the folder, fail", () => {
    const r = checkContribution([YAML, "community-reports/other-report.md", "community-reports/notes.txt"], good);
    expect(r.problems.some((p) => p.includes("one report per pull request"))).toBe(true);
    expect(r.problems.some((p) => p.startsWith("community-reports/notes.txt"))).toBe(true);
  });

  test("real-looking emails and IDs in the YAML fail; contoso.example and made-up IDs pass", () => {
    const yaml = `${GOOD_YAML}\n      upn: jane@realcorp.com\n      tenantId: 72f988bf-86f1-41af-91ab-2d7cd011db47\n`;
    const r = checkContribution([YAML], files({ [YAML]: yaml }));
    expect(r.problems).toHaveLength(2);
    expect(r.problems[0]).toContain("jane@realcorp.com");
    expect(r.problems[1]).toContain("72f988bf");
  });

  test("hidden or direction-changing characters and HTML fail", () => {
    const md = "# X\n\nSafe‮text\n\n<img src=x onerror=alert(1)>\n\nzero​width\n";
    const r = checkContribution([MD], files({ [MD]: md }));
    expect(r.problems).toEqual([
      `${MD}:3: hidden or direction-changing character`,
      `${MD}:5: HTML is not allowed, use plain Markdown`,
      `${MD}:7: hidden or direction-changing character`,
    ]);
  });

  test("comparisons like < 90 days are not HTML", () => {
    const r = checkContribution([MD], files({ [MD]: "# X\n\nSign-in < 90 days and > 30 days, a<b.\n" }));
    expect(r.problems).toEqual([]);
  });

  test("a deleted report file is allowed and not read", () => {
    const r = checkContribution([YAML, MD], files({}));
    expect(r.reportPr).toBe(true);
    expect(r.problems).toEqual([]);
  });

  test("the shipped community reports pass", () => {
    const shipped = ["users-without-manager", "guests-invited-last-7-days"].flatMap((id) => [
      `community-reports/${id}.yaml`,
      `community-reports/${id}.md`,
    ]);
    for (const f of shipped) {
      const r = checkContribution([f], (p) => readFileSync(join(process.cwd(), p), "utf8"));
      expect(r.problems).toEqual([]);
    }
  });
});

describe("contribution templates", () => {
  const QUESTIONS = [
    "What real problem does this solve?",
    "Who should receive it?",
    "What should that person do when they get it?",
    "When should Argus stay silent?",
    "Why isn't an existing report enough?",
  ];
  const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

  test("the PR template asks the five questions, the test counts and the review standard", () => {
    const t = read(".github/PULL_REQUEST_TEMPLATE.md");
    for (const q of QUESTIONS) expect(t).toContain(q);
    for (const h of ["### The five questions", "### Test counts", "### Review standard"]) expect(t).toContain(h);
    for (const c of ["Rows matched", "Rows excluded", "Rows uncertain", "fictional fixture / live tenant"]) expect(t).toContain(c);
    expect(t.match(/^- \[ \] /gm)?.length).toBeGreaterThanOrEqual(7 + 5);
  });

  test("the report idea form asks the five questions", () => {
    const t = read(".github/ISSUE_TEMPLATE/report-idea.yml");
    for (const q of QUESTIONS) expect(t).toContain(q);
  });

  describe("report author", () => {
    const withAuthor = (author: string) => `id: stale-guests\nauthor: "${author}"\nversion: 1.0.0\n`;
    const outsider = { login: "dana-dev", association: "CONTRIBUTOR" };
    const check = (author: string, opener = outsider, base: string | null = null) =>
      checkContribution([YAML], files({ [YAML]: withAuthor(author) }), {
        opener,
        readBase: () => base,
      }).problems;

    test("reads the author line with or without quotes and comments", () => {
      expect(reportAuthor('id: x\nauthor: "@dana"\n')).toBe("@dana");
      expect(reportAuthor("id: x\nauthor: @dana   # you\n")).toBe("@dana");
      expect(reportAuthor("id: x\n  author: @nested\n")).toBeNull();
    });

    test("an outside contributor may credit themselves, in any letter case", () => {
      expect(check("@dana-dev")).toEqual([]);
      expect(check("@Dana-Dev")).toEqual([]);
    });

    test("an outside contributor can't use @argus-maintainers", () => {
      const problems = check("@argus-maintainers");
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain("@argus-maintainers is for reports by the Argus maintainers");
      expect(check("@Argus-Maintainers")).toHaveLength(1);
    });

    test("an outside contributor can't credit someone else", () => {
      const problems = check("@RohiRIK");
      expect(problems).toEqual([`${YAML}: author @RohiRIK must be your own GitHub handle, the one that opened this pull request: @dana-dev`]);
    });

    test("maintainers may set @argus-maintainers or credit someone else", () => {
      for (const association of ["OWNER", "MEMBER", "COLLABORATOR"]) {
        const maintainer = { login: "RohiRIK", association };
        expect(check("@argus-maintainers", maintainer)).toEqual([]);
        expect(check("@dana-dev", maintainer)).toEqual([]);
      }
    });

    test("an unchanged author passes, so anyone may fix someone else's report", () => {
      expect(check("@argus-maintainers", outsider, withAuthor("@argus-maintainers"))).toEqual([]);
    });

    test("changing an existing author to someone else fails", () => {
      expect(check("@argus-maintainers", outsider, withAuthor("@dana-dev"))).toHaveLength(1);
    });

    test("a local run without the opener skips the author check", () => {
      const r = checkContribution([YAML], files({ [YAML]: withAuthor("@argus-maintainers") }));
      expect(r.problems).toEqual([]);
    });
  });
});
