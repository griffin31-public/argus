import { expect, test, describe, afterEach, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EmailMessage, EmailTransport, SendProof } from "../src/services/dispatch/email";

// Sends are recorded in mail_sends: keep that in a throwaway DB.
const dir = mkdtempSync(join(tmpdir(), "argus-email-"));
const prev = { key: process.env.ARGUS_MASTER_KEY, db: process.env.ARGUS_DB_PATH };
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "c".repeat(64);

const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const { liveEmailTransport } = await import("../src/services/dispatch/email");
const { mailSendsDao } = await import("../src/db/dao/mail-sends");
const { __setGraphClientForTests, resetGraphClient } = await import("../src/services/graph/client");
const { DispatchError } = await import("../src/lib/errors");

beforeAll(() => runMigrations());
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
  for (const [k, v] of [["ARGUS_MASTER_KEY", prev.key], ["ARGUS_DB_PATH", prev.db]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});
afterEach(() => resetGraphClient());

/** Fake Graph request builder: records headers, returns a RAW-like 202 response. */
function fakeGraph(onPost: (body: unknown, headers: Record<string, string>) => unknown = () => undefined) {
  return {
    api: () => {
      const headers: Record<string, string> = {};
      const req = {
        header(k: string, v: string) {
          headers[k] = v;
          return req;
        },
        responseType() {
          return req;
        },
        post: async (body: unknown) =>
          onPost(body, headers) ?? new Response(null, { status: 202, headers: { "request-id": "graph-req-1" } }),
      };
      return req;
    },
  };
}

const msg = (over: Partial<EmailMessage>): EmailMessage => ({
  from: "shared@x.com",
  to: ["a@x.com"],
  subject: "S",
  html: "<p>hi</p>",
  ...over,
});

describe("liveEmailTransport", () => {
  test("rejects an empty recipient list before any network call (DispatchError)", async () => {
    await expect(liveEmailTransport.send(msg({ to: [] }))).rejects.toBeInstanceOf(DispatchError);
  });

  test("rejects an empty sender address before any network call (DispatchError)", async () => {
    await expect(liveEmailTransport.send(msg({ from: "   " }))).rejects.toBeInstanceOf(DispatchError);
  });

  test("sends only x- internet message headers (Graph rejects any other with 400)", async () => {
    let body: { message: { internetMessageHeaders?: { name: string }[] } } | undefined;
    __setGraphClientForTests(fakeGraph((b) => { body = b as typeof body; }));
    await liveEmailTransport.send(msg({}));
    const names = body!.message.internetMessageHeaders!.map((h) => h.name);
    expect(names).toEqual(["X-Auto-Response-Suppress", "x-argus-id"]);
    expect(names.every((n) => /^x-/iu.test(n))).toBe(true);
  });

  test("does not retry permanent 403 errors", async () => {
    let calls = 0;
    __setGraphClientForTests(fakeGraph(() => {
      calls++;
      throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
    }));
    await expect(liveEmailTransport.send(msg({}), { sleep: async () => {} })).rejects.toBeInstanceOf(DispatchError);
    expect(calls).toBe(1);
  });

  test("retries transient 503 errors via shared Graph client", async () => {
    let calls = 0;
    __setGraphClientForTests(fakeGraph(() => {
      calls++;
      if (calls < 3) throw Object.assign(new Error("Unavailable"), { statusCode: 503 });
      return undefined;
    }));
    await liveEmailTransport.send(msg({}), { sleep: async () => {} });
    expect(calls).toBe(3);
  });
});

describe("delivery proof", () => {
  test("tags each send with x-argus-id and client-request-id and records the proof", async () => {
    let sent: { headers: Record<string, string>; body: { message: { internetMessageHeaders: { name: string; value: string }[] } } } | undefined;
    __setGraphClientForTests(fakeGraph((body, headers) => { sent = { headers, body: body as never }; }));
    const [proof] = (await liveEmailTransport.send(msg({ to: ["r@x.com"], subject: "Report", context: { kind: "test" } }))) as SendProof[];
    const argusHeader = sent!.body.message.internetMessageHeaders.find((h) => h.name === "x-argus-id");
    expect(argusHeader?.value).toBe(proof.argusId);
    expect(sent!.headers["client-request-id"]).toBe(proof.clientRequestId);
    expect(proof).toMatchObject({ graphStatus: 202, graphRequestId: "graph-req-1", sender: "shared@x.com" });
    const row = mailSendsDao.findById(proof.argusId)!;
    expect(row).toMatchObject({ kind: "test", sender: "shared@x.com", recipients: ["r@x.com"], subject: "Report", status: "accepted", graphRequestId: "graph-req-1" });
  });

  test("marks a send bounced once, keeping the first bounce", () => {
    const id = mailSendsDao.record({ sender: "s@x.com", recipients: ["a@x.com"], subject: "S", kind: "report", graphStatus: 202 }).id;
    mailSendsDao.markBounced(id, { recipient: "a@x.com", code: "5.7.708", diagnostic: "550 5.7.708 Access denied" });
    mailSendsDao.markBounced(id, { recipient: "a@x.com", code: "5.0.0", diagnostic: "later" });
    expect(mailSendsDao.findById(id)).toMatchObject({ status: "bounced", bounceCode: "5.7.708", bounceRecipient: "a@x.com" });
  });
});

describe("EmailTransport contract", () => {
  test("a fake transport receives the exact message (injection seam)", async () => {
    const captured: EmailMessage[] = [];
    const fake: EmailTransport = {
      async send(m) {
        captured.push(m);
      },
    };
    const m = msg({ to: ["x@y.com"], replyTo: "noreply@x.com" });
    await fake.send(m);
    expect(captured[0]).toEqual(m);
  });
});
