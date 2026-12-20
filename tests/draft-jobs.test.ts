import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// A job that runs a report draft straight from its file (`draft:<id>`).
const dir = mkdtempSync(join(tmpdir(), "argus-draft-jobs-"));
const drafts = join(dir, "community-drafts");
mkdirSync(drafts);
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "0".repeat(64);
process.env.ARGUS_COMMUNITY_DRAFTS_DIR = drafts;

const { getReport, listReports } = await import("../src/services/reports/registry");
const { runJob } = await import("../src/services/executor");
const { jobsDao } = await import("../src/db/dao/jobs");
const { alertsDao } = await import("../src/db/dao/alerts");
const { vaultService } = await import("../src/services/vault/vault");
const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const jobsRoute = await import("../src/app/api/jobs/route");
const { missingReportMessage } = await import("../src/lib/removed-catalog");
const { draftIdOf, draftReportType, submitPromptText } = await import("../src/lib/catalog-drafts");
import type { GraphTransport } from "../src/services/graph/client";
import type { EmailMessage, EmailTransport } from "../src/services/dispatch/email";

const ID = "managerless-draft";
const source = readFileSync(join(process.cwd(), "community-reports", "users-without-manager.yaml"), "utf8").replace(
  "id: users-without-manager",
  `id: ${ID}`,
);
const doc = readFileSync(join(process.cwd(), "community-reports", "users-without-manager.md"), "utf8");

function writeDraft(yaml: string) {
  writeFileSync(join(drafts, `${ID}.yaml`), yaml);
  writeFileSync(join(drafts, `${ID}.md`), doc);
}

const rows = [
  { id: "u1", displayName: "Avery Analyst", userPrincipalName: "avery@contoso.example", department: "Finance", jobTitle: "Analyst" },
  { id: "u2", displayName: "Sam Engineer", userPrincipalName: "sam@contoso.example", manager: { id: "m1", displayName: "Morgan" } },
  { id: "u3", displayName: "Riley Sales", userPrincipalName: "riley@contoso.example", department: "Sales" },
];
const transport: GraphTransport = { get: async () => ({ value: rows as never[], latencyMs: 5 }) };

function capturingEmail(): { transport: EmailTransport; sent: EmailMessage[] } {
  const sent: EmailMessage[] = [];
  return { transport: { send: async (m) => void sent.push(m) }, sent };
}

function draftJob() {
  const job = jobsDao.create({
    name: "Managerless (draft)",
    reportType: draftReportType(ID),
    scheduleType: "preset",
    schedulePreset: "daily",
    conditionalRules: { mode: "always" },
  });
  alertsDao.create({
    name: `alert ${job.id}`,
    covers: { all: false, kinds: [], ids: { report: [job.id], automation: [], investigation: [] } },
    userIds: [],
    emails: ["admin@contoso.example"],
    when: "every_run",
  });
  return job;
}

beforeAll(() => {
  runMigrations();
  vaultService.set("mailbox", "alerts@contoso.example");
  writeDraft(source);
});
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

describe("draft report ids", () => {
  test("draft:<id> round-trips; other ids are not drafts", () => {
    expect(draftReportType("abc")).toBe("draft:abc");
    expect(draftIdOf("draft:abc")).toBe("abc");
    expect(draftIdOf("draft:")).toBeNull();
    expect(draftIdOf("users-without-manager")).toBeNull();
  });

  test("getReport reads the draft from its file, and it never joins the catalog", () => {
    const report = getReport(draftReportType(ID));
    expect(report?.id).toBe(`draft:${ID}`);
    expect(report?.name).toBe("Draft: Users without a manager");
    expect(listReports().some((r) => r.id.includes(ID))).toBe(false);
    expect(getReport(draftReportType("nope"))).toBeUndefined();
    expect(missingReportMessage(draftReportType("nope"))).toContain('The draft "nope"');
  });
});

describe("POST /api/jobs with a draft", () => {
  const post = (reportType: string) =>
    jobsRoute.POST(
      new Request("http://t/api/jobs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Draft job", reportType, scheduleType: "preset", schedulePreset: "weekly" }),
      }),
    );

  test("accepts a draft that passes its checks", async () => {
    const res = await post(draftReportType(ID));
    expect(res.status).toBe(200);
    expect((await res.json()).data.reportType).toBe(`draft:${ID}`);
  });

  test("refuses a draft that is not in the folder", async () => {
    const res = await post(draftReportType("nope"));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain("drafts folder");
  });
});

describe("running a draft job", () => {
  test("sends the community email, marked as a draft and without the website link", async () => {
    const email = capturingEmail();
    const exec = await runJob(draftJob(), { transport, email: email.transport, canSendEmail: true });
    expect(exec.status).toBe("success");
    expect(exec.recordsProcessed).toBe(2);
    expect(email.sent).toHaveLength(1);
    expect(email.sent[0].subject).toContain("Draft: Users without a manager");
    const html = email.sent[0].html;
    expect(html).toContain("2 enabled accounts have no manager");
    expect(html).toContain("Draft report: not in the Argus catalog yet.");
    expect(html).not.toContain("argus.griffin31.com");
  });

  test("an edit to the draft file changes the next run", async () => {
    writeDraft(source.replace('headline: "{{count}} enabled accounts have no manager"', 'headline: "{{count}} people need a manager"'));
    const email = capturingEmail();
    await runJob(draftJob(), { transport, email: email.transport, canSendEmail: true });
    expect(email.sent[0].html).toContain("2 people need a manager");
    writeDraft(source);
  });

  test("a deleted draft fails the run and says why", async () => {
    const job = draftJob();
    rmSync(join(drafts, `${ID}.yaml`));
    const exec = await runJob(job, { transport, email: capturingEmail().transport, canSendEmail: true });
    expect(exec.status).toBe("failed");
    expect(exec.errorMessage ?? "").toContain(`The draft "${ID}"`);
    writeDraft(source);
  });
});

describe("submit prompt", () => {
  test("names the files, the skill and the dev branch", () => {
    const text = submitPromptText({ id: ID, fileName: `${ID}.yaml` }, "data/community-drafts");
    expect(text).toContain(`data/community-drafts/${ID}.yaml and data/community-drafts/${ID}.md`);
    expect(text).toContain(".claude/skills/argus-community-report/SKILL.md");
    expect(text).toContain(`bun run report:test ${ID}`);
    expect(text).toContain("pull request to dev");
    expect(text).toContain("Submit from my fork");
    expect(text).toContain("copy (don't move)");
    expect(text).toContain(`data/community-drafts/${ID}.pr`);
    expect(text).toContain("show me the pull request text before you open it");
  });
});
