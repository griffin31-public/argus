import { describe, expect, test, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-bounce-"));
const prev = { key: process.env.ARGUS_MASTER_KEY, db: process.env.ARGUS_DB_PATH };
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "d".repeat(64);

const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const { mailSendsDao } = await import("../src/db/dao/mail-sends");
const { settingsDao } = await import("../src/db/dao/settings");
const { auditDao } = await import("../src/db/dao/audit");
const { pollBounces } = await import("../src/services/bounce/watcher");

beforeAll(() => runMigrations());
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
  for (const [k, v] of [["ARGUS_MASTER_KEY", prev.key], ["ARGUS_DB_PATH", prev.db]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const ndrMime = readFileSync(join(import.meta.dir, "fixtures", "ndr", "exo-5-7-708.eml"), "utf8");
const ARGUS_ID = "7d1e2f30-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

interface FakeMessage { id: string; receivedDateTime: string; subject: string; from: string; messageClass?: string; mime?: string }

/** Read-only fake Graph: lists an inbox and serves $value. Any write verb fails the test. */
function fakeGraph(inboxes: Record<string, FakeMessage[] | number>) {
  const calls: string[] = [];
  const graph = {
    api(path: string) {
      calls.push(path);
      const req = {
        filter: () => req, select: () => req, expand: () => req, top: () => req, orderby: () => req, responseType: () => req,
        async get() {
          const valueMatch = /\/users\/([^/]+)\/messages\/([^/]+)\/\$value$/.exec(path);
          if (valueMatch) {
            const box = inboxes[decodeURIComponent(valueMatch[1])] as FakeMessage[];
            return box.find((m) => m.id === valueMatch[2])?.mime ?? "";
          }
          const sender = decodeURIComponent(/\/users\/([^/]+)\//.exec(path)![1]);
          const box = inboxes[sender];
          if (typeof box === "number") throw Object.assign(new Error("denied"), { statusCode: box });
          return {
            value: (box ?? []).map((m) => ({
              id: m.id, receivedDateTime: m.receivedDateTime, subject: m.subject,
              from: { emailAddress: { address: m.from } },
              singleValueExtendedProperties: m.messageClass ? [{ id: "String 0x1a", value: m.messageClass }] : [],
            })),
          };
        },
        post: () => { throw new Error("watcher must not write"); },
        patch: () => { throw new Error("watcher must not write"); },
        delete: () => { throw new Error("watcher must not write"); },
      };
      return req;
    },
  };
  return { graph, calls };
}

describe("pollBounces", () => {
  test("matches a bounce to the send by x-argus-id, marks it bounced once, ignores normal mail and moves the cursor", async () => {
    settingsDao.update({ fromAddress: "argus@contoso.com" });
    mailSendsDao.record({ id: ARGUS_ID, sender: "argus@contoso.com", recipients: ["someone@fabrikam.example"], subject: "Argus test email", kind: "test", graphStatus: 202 });
    const inbox: FakeMessage[] = [
      { id: "m1", receivedDateTime: "2026-12-06T11:30:00Z", subject: "Hello", from: "postmaster@contoso.com", messageClass: "IPM.Note" },
      { id: "m2", receivedDateTime: "2026-12-06T11:31:00Z", subject: "Undeliverable: Argus test email", from: "argus-relay@contoso.com", messageClass: "REPORT.IPM.Note.NDR", mime: ndrMime },
    ];
    const { graph } = fakeGraph({ "argus@contoso.com": inbox });

    const first = await pollBounces({ graph, senders: ["argus@contoso.com"] });
    expect(first).toMatchObject({ checked: ["argus@contoso.com"], bounced: 1, unmatched: 0, blocked: [] });
    expect(mailSendsDao.findById(ARGUS_ID)).toMatchObject({ status: "bounced", bounceCode: "5.7.708", bounceRecipient: "someone@fabrikam.example" });
    expect(auditDao.findLatest("mail_bounced")?.detail).toMatchObject({ argusId: ARGUS_ID, code: "5.7.708" });

    // Second poll: same inbox, cursor already past it → nothing new.
    const second = await pollBounces({ graph, senders: ["argus@contoso.com"] });
    expect(second).toMatchObject({ bounced: 0, unmatched: 0 });
  });

  test("a bounced report email turns its run from Success into Needs a look", async () => {
    const { jobsDao } = await import("../src/db/dao/jobs");
    const { executionsDao, logsDao } = await import("../src/db/dao/executions");
    const job = jobsDao.create({ name: "Bounce job", reportType: "sign-in-anomalies", scheduleType: "preset", schedulePreset: "daily" });
    const run = executionsDao.create({ jobId: job.id, status: "success", deliveryStatus: "accepted", emailSent: true, startedAt: new Date().toISOString() });
    const sendId = "0b0b0b0b-1111-4222-8333-444444444444";
    mailSendsDao.record({ id: sendId, executionId: run.id, sender: "argus@contoso.com", recipients: ["someone@fabrikam.example"], subject: "Report", kind: "report", graphStatus: 202 });
    const { graph } = fakeGraph({
      "argus@contoso.com": [
        { id: "m9", receivedDateTime: "2026-12-07T09:00:00Z", subject: "Undeliverable: Report", from: "argus-relay@contoso.com", messageClass: "REPORT.IPM.Note.NDR", mime: ndrMime.replace(ARGUS_ID, sendId) },
      ],
    });

    expect(await pollBounces({ graph, senders: ["argus@contoso.com"] })).toMatchObject({ bounced: 1 });
    expect(executionsDao.findById(run.id)).toMatchObject({ status: "warning", deliveryStatus: "failed" });
    expect(logsDao.forExecution(run.id).some((l) => l.level === "warning" && l.message.includes("5.7.708"))).toBe(true);
  });

  test("a bounce for mail Argus did not send is recorded as unmatched, without touching any send", async () => {
    const other = ndrMime.replace(ARGUS_ID, "99999999-0000-4000-8000-000000000000");
    const { graph } = fakeGraph({
      "reports@contoso.com": [{ id: "n1", receivedDateTime: "2026-12-06T12:00:00Z", subject: "Undeliverable: x", from: "postmaster@contoso.com", mime: other }],
    });
    const res = await pollBounces({ graph, senders: ["reports@contoso.com"] });
    expect(res).toMatchObject({ bounced: 0, unmatched: 1 });
  });

  test("a mailbox Argus may not read (403) is reported, not thrown", async () => {
    const { graph } = fakeGraph({ "locked@contoso.com": 403 });
    const res = await pollBounces({ graph, senders: ["locked@contoso.com"] });
    expect(res).toMatchObject({ checked: [], blocked: ["locked@contoso.com"], bounced: 0 });
  });
});
