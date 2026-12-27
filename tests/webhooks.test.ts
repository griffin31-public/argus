import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-wh-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "0".repeat(64);

const { integrationsDao } = await import("../src/db/dao/integrations");
const { webhooksDao } = await import("../src/db/dao/webhooks");
const { jobsDao } = await import("../src/db/dao/jobs");
const { alertsDao } = await import("../src/db/dao/alerts");
const { runJob } = await import("../src/services/executor");
const { dispatchWebhooks } = await import("../src/services/dispatch/webhook");
const { runMigrations } = await import("../src/db/migrate");
const { closeDb, getRawDb } = await import("../src/db/client");
const listRoute = await import("../src/app/api/integrations/[provider]/webhooks/route");
const itemRoute = await import("../src/app/api/integrations/[provider]/webhooks/[id]/route");
const testRoute = await import("../src/app/api/integrations/[provider]/webhooks/[id]/test/route");
const { auditDao } = await import("../src/db/dao/audit");
const { requiredRole } = await import("../src/lib/auth/roles");
const { VaultError } = await import("../src/lib/errors");
import type { GraphTransport } from "../src/services/graph/client";
import type { WebhookPayload, WebhookTarget } from "../src/services/dispatch/webhook";

// Requests are pinned to the checked address only without a proxy; the dev box may have one set.
for (const k of ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"]) delete process.env[k];

beforeAll(() => runMigrations());
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const transport = (rows: unknown[]): GraphTransport => ({
  get: async () => ({ value: rows as never[], latencyMs: 1 }),
});

describe("integrations + webhooks DAOs", () => {
  test("upsert integration and add webhook", () => {
    const intg = integrationsDao.upsert("microsoft365", { name: "Microsoft 365", status: "connected" });
    expect(intg.provider).toBe("microsoft365");
    expect(integrationsDao.upsert("microsoft365", { status: "error" }).status).toBe("error"); // update path

    const wh = webhooksDao.create({ integrationId: intg.id, name: "Slack", url: "https://example.com/hook" });
    expect(wh.enabled).toBe(true);
    expect(webhooksDao.enabledTargets().some((t) => t.id === wh.id)).toBe(true);

    webhooksDao.recordDelivery(wh.id, "success");
    expect(webhooksDao.findById(wh.id)?.lastDeliveryStatus).toBe("success");
  });

  test("secrets are encrypted at rest and decrypted only for sending", () => {
    const intg = integrationsDao.upsert("microsoft365", {});
    const wh = webhooksDao.create({ integrationId: intg.id, name: "Signed", url: "https://example.com/s", secret: "s3cret-value" });
    expect(wh.secret).not.toContain("s3cret-value");
    expect(wh.secret?.startsWith("enc:v1:")).toBe(true);
    expect(webhooksDao.enabledTargets().find((t) => t.id === wh.id)?.secret).toBe("s3cret-value");

    const changed = webhooksDao.update(wh.id, { secret: "next-value" })!;
    expect(changed.secret).not.toContain("next-value");
    expect(webhooksDao.target(changed).secret).toBe("next-value");
    expect(webhooksDao.update(wh.id, { name: "Renamed" })!.secret).toBe(changed.secret);
    expect(webhooksDao.update(wh.id, { secret: null })!.secret).toBeNull();
  });

  test("plain-text secrets from older versions are encrypted on migrate", () => {
    const intg = integrationsDao.upsert("microsoft365", {});
    const wh = webhooksDao.create({ integrationId: intg.id, name: "Old", url: "https://example.com/o" });
    getRawDb().run("UPDATE webhooks SET secret = 'legacy-plain' WHERE id = ?", [wh.id]);
    expect(webhooksDao.target(webhooksDao.findById(wh.id)!).secret).toBe("legacy-plain");
    runMigrations();
    const stored = webhooksDao.findById(wh.id)!.secret;
    expect(stored).not.toContain("legacy-plain");
    expect(webhooksDao.target(webhooksDao.findById(wh.id)!).secret).toBe("legacy-plain");
  });

  test("the API never returns a secret, and only admins can list webhooks", async () => {
    const res = await listRoute.POST(
      new Request("http://x", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Api", url: "https://example.com/api", secret: "do-not-return" }),
      }),
      { params: Promise.resolve({ provider: "microsoft365" }) },
    );
    const created = (await res.json()).data;
    expect(created.hasSecret).toBe(true);
    expect("secret" in created).toBe(false);
    const listed = await (await listRoute.GET(new Request("http://x"), { params: Promise.resolve({ provider: "microsoft365" }) })).text();
    expect(listed).not.toContain("do-not-return");
    expect(listed).not.toContain('"secret"');
    expect(requiredRole("GET", "/api/integrations/microsoft365/webhooks")).toBe("admin");
  });

  test("listing an unknown integration does not create it", async () => {
    const res = await listRoute.GET(new Request("http://x"), { params: Promise.resolve({ provider: "nope" }) });
    expect((await res.json()).data).toEqual([]);
    expect(integrationsDao.findByProvider("nope")).toBeUndefined();
    const add = await listRoute.POST(
      new Request("http://x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "N", url: "https://example.com/n" }) }),
      { params: Promise.resolve({ provider: "nope" }) },
    );
    expect(add.status).toBe(404);
    expect(integrationsDao.findByProvider("nope")).toBeUndefined();
  });

  test("adding, changing and removing a webhook leave audit lines without the URL", async () => {
    const ctx = { params: Promise.resolve({ provider: "microsoft365" }) };
    const req = (method: string, body?: unknown) =>
      new Request("http://x", { method, headers: { "content-type": "application/json", "x-argus-user": "alice" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const created = (await (await listRoute.POST(req("POST", { name: "Audited", url: "https://example.com/hook-token" }), ctx)).json()).data;
    const idCtx = { params: Promise.resolve({ provider: "microsoft365", id: created.id }) };
    await itemRoute.PUT(req("PUT", { enabled: false }), idCtx);
    await itemRoute.DELETE(req("DELETE"), idCtx);
    for (const action of ["webhook.create", "webhook.update", "webhook.delete"]) {
      const row = auditDao.findLatest(action);
      expect(row?.detail).toMatchObject({ actor: "alice", name: "Audited" });
      expect(JSON.stringify(row)).not.toContain("hook-token");
    }
    expect(auditDao.findLatest("webhook.update")?.detail).toMatchObject({ changed: ["enabled"] });
  });
});

describe("dispatchWebhooks", () => {
  test("delivers to enabled targets, reports per-URL result", async () => {
    const calls: string[] = [];
    const targets: WebhookTarget[] = [
      { id: "a", name: "ok", url: "https://x/a", enabled: true, includeFullHtml: true },
      { id: "b", name: "bad", url: "https://x/b", enabled: true, includeFullHtml: false },
    ];
    const payload: WebhookPayload = {
      executionId: "e", jobId: "j", jobName: "n", suppressionReason: "r",
      timestamp: "t", recordsProcessed: 0, baselineSnapshot: null, metadata: {}, fullHtml: "<p>x</p>",
    };
    const results = await dispatchWebhooks(targets, payload, {
      sleep: async () => {},
      lookup: async () => ["52.1.2.3"],
      fetchImpl: async (url) => {
        calls.push(String(url));
        return new Response(null, { status: String(url).endsWith("/b") ? 500 : 200 });
      },
    });
    expect(results.find((r) => r.webhookId === "a")?.status).toBe("success");
    expect(results.find((r) => r.webhookId === "b")?.status).toBe("failed");
    expect(calls.filter((u) => u.endsWith("/b")).length).toBe(3); // 3 retries
  });

  test("does not retry permanent 4xx (400/404), retries 429 and network errors", async () => {
    const hits: Record<string, number> = {};
    const targets: WebhookTarget[] = [
      { id: "c400", name: "bad-req", url: "https://x/400", enabled: true, includeFullHtml: false },
      { id: "c404", name: "missing", url: "https://x/404", enabled: true, includeFullHtml: false },
      { id: "c429", name: "rate", url: "https://x/429", enabled: true, includeFullHtml: false },
      { id: "cnet", name: "net", url: "https://x/net", enabled: true, includeFullHtml: false },
    ];
    const payload: WebhookPayload = {
      executionId: "e", jobId: "j", jobName: "n", suppressionReason: "r",
      timestamp: "t", recordsProcessed: 0, baselineSnapshot: null, metadata: {},
    };
    const results = await dispatchWebhooks(targets, payload, {
      sleep: async () => {},
      lookup: async () => ["52.1.2.3"],
      fetchImpl: async (url) => {
        const u = String(url);
        hits[u] = (hits[u] ?? 0) + 1;
        if (u.endsWith("/400")) return new Response(null, { status: 400 });
        if (u.endsWith("/404")) return new Response(null, { status: 404 });
        if (u.endsWith("/429")) return new Response(null, { status: 429, headers: { "retry-after": "0" } });
        throw new TypeError("network down");
      },
    });
    expect(results.every((r) => r.status === "failed")).toBe(true);
    expect(hits["https://52.1.2.3/400"]).toBe(1);
    expect(hits["https://52.1.2.3/404"]).toBe(1);
    expect(hits["https://52.1.2.3/429"]).toBe(3);
    expect(hits["https://52.1.2.3/net"]).toBe(3);
  });
});

describe("executor → webhook on suppression", () => {
  test("suppressed job dispatches webhooks with full HTML", async () => {
    const intg = integrationsDao.upsert("m365", { status: "connected" });
    webhooksDao.create({ integrationId: intg.id, name: "siem", url: "https://x/siem" });

    const job = jobsDao.create({
      name: "wh job",
      reportType: "sign-in-anomalies",
      scheduleType: "preset",
      schedulePreset: "daily",
      conditionalRules: { mode: "count_gt", threshold: 9999 },
    });

    let captured: WebhookPayload | null = null;
    const exec = await runJob(job, {
      transport: transport([{ id: "1", userPrincipalName: "u@x", status: { errorCode: 1 } }]),
      canSendEmail: true,
      dispatchWebhooks: async (_t, payload) => {
        captured = payload;
        return [{ webhookId: "siem", status: "success" }];
      },
    });

    expect(exec.status).toBe("suppressed");
    expect(exec.webhookDelivered).toBe(true);
    expect(captured).not.toBeNull();
    expect(captured!.fullHtml).toContain("Daily Interactive Sign-in Failures and Legacy Clients");
  });

  test("enabledTargets isolates decrypt failures per webhook while target() still throws", () => {
    const intg = integrationsDao.upsert("m365", { status: "connected" });
    const good = webhooksDao.create({
      integrationId: intg.id,
      name: "healthy-secret",
      url: "https://example.com/good",
      secret: "good-secret",
    });
    const bad = webhooksDao.create({
      integrationId: intg.id,
      name: "corrupt-secret",
      url: "https://example.com/bad",
      secret: "temp-secret",
    });
    try {
      getRawDb().run("UPDATE webhooks SET secret = 'enc:v1:0000:0000:0000' WHERE id = ?", [bad.id]);
      const targets = webhooksDao.enabledTargets();
      const goodTarget = targets.find((t) => t.id === good.id);
      const badTarget = targets.find((t) => t.id === bad.id);
      expect(goodTarget?.secret).toBe("good-secret");
      expect(goodTarget?.secretError).toBeUndefined();
      expect(badTarget?.secret).toBeNull();
      expect(badTarget?.secretError).toContain("Vault decryption failed");
      expect(() => webhooksDao.target(webhooksDao.findById(bad.id)!)).toThrow(VaultError);
    } finally {
      webhooksDao.delete(good.id);
      webhooksDao.delete(bad.id);
    }
  });

  test("dispatchWebhooks skips targets with secretError and delivers healthy ones", async () => {
    const called: string[] = [];
    const results = await dispatchWebhooks(
      [
        {
          id: "bad",
          name: "bad",
          url: "https://x/bad",
          secret: null,
          secretError: "Vault decryption failed — wrong master key or tampered data",
          enabled: true,
          includeFullHtml: false,
        },
        {
          id: "good",
          name: "good",
          url: "https://x/good",
          secret: "ok",
          enabled: true,
          includeFullHtml: false,
        },
      ],
      {
        executionId: "e",
        jobId: "j",
        jobName: "n",
        suppressionReason: "r",
        timestamp: "t",
        recordsProcessed: 0,
        baselineSnapshot: null,
        metadata: {},
      },
      {
        sleep: async () => {},
        lookup: async () => ["52.1.2.3"],
        fetchImpl: async (url) => {
          called.push(String(url));
          return new Response(null, { status: 200 });
        },
      },
    );
    expect(called).toEqual(["https://52.1.2.3/good"]);
    expect(results.find((r) => r.webhookId === "bad")).toEqual({
      webhookId: "bad",
      status: "failed",
      error: "Vault decryption failed — wrong master key or tampered data",
    });
    expect(results.find((r) => r.webhookId === "good")).toEqual({
      webhookId: "good",
      status: "success",
    });
  });

  test("runJob degrades gracefully when a webhook secret cannot be decrypted", async () => {
    const prevEnabled = getRawDb().query("SELECT id FROM webhooks WHERE enabled = 1").all() as Array<{ id: string }>;
    for (const r of prevEnabled) webhooksDao.update(r.id, { enabled: false });

    const intg = integrationsDao.upsert("m365", { status: "connected" });
    const good = webhooksDao.create({
      integrationId: intg.id,
      name: "good-runjob",
      url: "https://x/good",
      secret: "ok",
    });
    const bad = webhooksDao.create({
      integrationId: intg.id,
      name: "bad-runjob",
      url: "https://x/bad",
      secret: "temp",
    });
    try {
      getRawDb().run("UPDATE webhooks SET secret = 'enc:v1:0000:0000:0000' WHERE id = ?", [bad.id]);
      const job = jobsDao.create({
        name: "wh decrypt job",
        reportType: "sign-in-anomalies",
        scheduleType: "preset",
        schedulePreset: "daily",
        conditionalRules: { mode: "count_gt", threshold: 9999 },
      });
      const liveDispatch = (targets: WebhookTarget[], payload: WebhookPayload) =>
        dispatchWebhooks(targets, payload, {
          sleep: async () => {},
          lookup: async () => ["52.1.2.3"],
          fetchImpl: async () => new Response(null, { status: 200 }),
        });

      const mixed = await runJob(job, {
        transport: transport([{ id: "1", userPrincipalName: "u@x", status: { errorCode: 1 } }]),
        canSendEmail: true,
        dispatchWebhooks: liveDispatch,
      });
      expect(mixed.status).toBe("suppressed");
      expect(mixed.webhookDelivered).toBe(true);
      expect(mixed.webhookError).toContain(bad.id);
      expect(mixed.webhookError).toContain("Vault decryption failed");
      expect(webhooksDao.findById(bad.id)?.lastDeliveryStatus).toBe("failed");
      expect(webhooksDao.findById(good.id)?.lastDeliveryStatus).toBe("success");

      webhooksDao.delete(good.id);
      const onlyBad = await runJob(job, {
        transport: transport([{ id: "1", userPrincipalName: "u@x", status: { errorCode: 1 } }]),
        canSendEmail: true,
        dispatchWebhooks: liveDispatch,
      });
      expect(onlyBad.status).toBe("suppressed");
      expect(onlyBad.webhookDelivered).toBe(false);
      expect(onlyBad.webhookError).toContain("Vault decryption failed");
    } finally {
      webhooksDao.delete(good.id);
      webhooksDao.delete(bad.id);
      for (const r of prevEnabled) webhooksDao.update(r.id, { enabled: true });
    }
  });

  test("a run that sends email does not call webhooks", async () => {
    const intg = integrationsDao.upsert("m365", { status: "connected" });
    const wh = webhooksDao.create({ integrationId: intg.id, name: "not-for-email", url: "https://x/email" });
    const job = jobsDao.create({
      name: "wh email job",
      reportType: "sign-in-anomalies",
      scheduleType: "preset",
      schedulePreset: "daily",
      conditionalRules: { mode: "always" },
    });
    alertsDao.create({
      name: "wh email alert",
      covers: { all: false, kinds: [], ids: { report: [job.id], automation: [], investigation: [] } },
      userIds: [],
      emails: ["admin@contoso.com"],
      when: "every_run",
    });
    let dispatched = false;
    const sent: unknown[] = [];
    try {
      const exec = await runJob(job, {
        transport: transport([{ id: "1", userPrincipalName: "u@x", status: { errorCode: 1 } }]),
        email: { send: async (m) => void sent.push(m) },
        canSendEmail: true,
        dispatchWebhooks: async () => {
          dispatched = true;
          return [];
        },
      });
      expect(exec.emailSent).toBe(true);
      expect(sent).toHaveLength(1);
      expect(dispatched).toBe(false);
      expect(exec.webhookDelivered).toBe(false);
    } finally {
      webhooksDao.delete(wh.id);
    }
  });
});

describe("webhook delivery details", () => {
  const payload: WebhookPayload = {
    executionId: "e", jobId: "j", jobName: "n", suppressionReason: "r",
    timestamp: "t", recordsProcessed: 0, baselineSnapshot: null, metadata: {}, fullHtml: "<p>report</p>",
  };
  const ok = () => new Response(null, { status: 200 });

  test("sends the secret header only when a secret is set, and the HTML only when asked", async () => {
    const seen = new Map<string, { headers: Headers; body: Record<string, unknown> }>();
    await dispatchWebhooks(
      [
        { id: "signed", name: "signed", url: "https://x/signed", secret: "s3cret", enabled: true, includeFullHtml: true },
        { id: "plain", name: "plain", url: "https://x/plain", secret: null, enabled: true, includeFullHtml: false },
      ],
      payload,
      {
        sleep: async () => {},
        lookup: async () => ["52.1.2.3"],
        fetchImpl: async (url, init) => {
          seen.set(String(url), { headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
          return ok();
        },
      },
    );
    const signed = seen.get("https://52.1.2.3/signed")!;
    const plain = seen.get("https://52.1.2.3/plain")!;
    expect(signed.headers.get("x-argus-secret")).toBe("s3cret");
    expect(signed.headers.get("content-type")).toBe("application/json");
    expect(signed.body.fullHtml).toBe("<p>report</p>");
    expect(signed.body).toMatchObject({ executionId: "e", jobName: "n", suppressionReason: "r" });
    expect(plain.headers.has("x-argus-secret")).toBe(false);
    expect("fullHtml" in plain.body).toBe(false);
    expect(plain.body).toMatchObject({ executionId: "e", jobName: "n" });
  });

  test("disabled webhooks are not called and not offered for sending", async () => {
    const called: string[] = [];
    const results = await dispatchWebhooks(
      [{ id: "off", name: "off", url: "https://x/off", enabled: false, includeFullHtml: false }],
      payload,
      { sleep: async () => {}, lookup: async () => ["52.1.2.3"], fetchImpl: async (url) => (called.push(String(url)), ok()) },
    );
    expect(results).toEqual([]);
    expect(called).toEqual([]);

    const intg = integrationsDao.upsert("m365", { status: "connected" });
    const wh = webhooksDao.create({ integrationId: intg.id, name: "paused", url: "https://x/paused", enabled: false });
    try {
      expect(webhooksDao.enabledTargets().some((t) => t.id === wh.id)).toBe(false);
    } finally {
      webhooksDao.delete(wh.id);
    }
  });

  test("a webhook that never answers times out on each attempt and fails", async () => {
    let attempts = 0;
    const started = Date.now();
    const [result] = await dispatchWebhooks(
      [{ id: "slow", name: "slow", url: "https://x/slow", enabled: true, includeFullHtml: false }],
      payload,
      {
        timeoutMs: 20,
        sleep: async () => {},
        lookup: async () => ["52.1.2.3"],
        fetchImpl: (_url, init) => {
          attempts++;
          return new Promise<Response>((resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
            // Without the timeout this answers late, so the test fails instead of hanging.
            setTimeout(() => resolve(ok()), 2_000);
          });
        },
      },
    );
    expect(result.status).toBe("failed");
    expect(attempts).toBe(3);
    expect(Date.now() - started).toBeLessThan(1_500);
  });
});

describe("webhook routes", () => {
  const req = (method: string, body?: unknown) =>
    new Request("http://x", { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

  test("adding or changing a webhook to a private address is refused", async () => {
    integrationsDao.upsert("microsoft365", {});
    const ctx = { params: Promise.resolve({ provider: "microsoft365" }) };
    const refused = await listRoute.POST(req("POST", { name: "Inside", url: "http://127.0.0.1:8180/api/vault" }), ctx);
    expect(refused.status).toBe(400);
    const listed = await (await listRoute.GET(new Request("http://x"), ctx)).text();
    expect(listed).not.toContain("127.0.0.1");

    const created = (await (await listRoute.POST(req("POST", { name: "Public", url: "https://93.184.216.34/hook" }), ctx)).json()).data;
    const idCtx = { params: Promise.resolve({ provider: "microsoft365", id: created.id }) };
    const moved = await itemRoute.PUT(req("PUT", { url: "http://169.254.169.254/latest/meta-data/" }), idCtx);
    expect(moved.status).toBe(400);
    expect(webhooksDao.findById(created.id)?.url).toBe("https://93.184.216.34/hook");
    await itemRoute.DELETE(req("DELETE"), idCtx);
  });

  test("changing or removing an unknown webhook is a 404", async () => {
    const idCtx = { params: Promise.resolve({ provider: "microsoft365", id: "missing" }) };
    expect((await itemRoute.PUT(req("PUT", { enabled: false }), idCtx)).status).toBe(404);
    expect((await itemRoute.DELETE(req("DELETE"), idCtx)).status).toBe(404);
  });

  test("a webhook is only reachable through its own integration", async () => {
    const owner = integrationsDao.upsert("microsoft365", {});
    integrationsDao.upsert("microsoft365-automation", {});
    // A private address: the test call would fail to send it, but would record the attempt.
    const wh = webhooksDao.create({ integrationId: owner.id, name: "Mine", url: "http://127.0.0.1:9/hook", enabled: true });
    const audited = () => auditDao.list(500).filter((a) => a.action.startsWith("webhook.")).length;
    const before = audited();
    for (const provider of ["microsoft365-automation", "no-such-integration"]) {
      const ctx = { params: Promise.resolve({ provider, id: wh.id }) };
      expect((await itemRoute.PUT(req("PUT", { enabled: false }), ctx)).status).toBe(404);
      expect((await testRoute.POST(req("POST"), ctx)).status).toBe(404);
      expect((await itemRoute.DELETE(req("DELETE"), ctx)).status).toBe(404);
    }
    expect(webhooksDao.findById(wh.id)).toEqual(wh);
    expect(audited()).toBe(before);

    const own = { params: Promise.resolve({ provider: "microsoft365", id: wh.id }) };
    expect((await itemRoute.PUT(req("PUT", { enabled: false }), own)).status).toBe(200);
    expect((await testRoute.POST(req("POST"), own)).status).toBe(200);
    expect(webhooksDao.findById(wh.id)?.lastDeliveryStatus).toBe("failed");
    expect((await itemRoute.DELETE(req("DELETE"), own)).status).toBe(200);
    expect(webhooksDao.findById(wh.id)).toBeUndefined();
    expect(audited()).toBe(before + 2);
  });

  test("a payloadTemplate from an older client is ignored, not saved or returned", async () => {
    integrationsDao.upsert("microsoft365", {});
    const ctx = { params: Promise.resolve({ provider: "microsoft365" }) };
    const res = await listRoute.POST(req("POST", { name: "Old client", url: "https://93.184.216.34/hook", payloadTemplate: "{{rows}}" }), ctx);
    expect(res.status).toBe(200);
    const created = (await res.json()).data;
    expect(created).toMatchObject({ name: "Old client", hasSecret: false });
    const idCtx = { params: Promise.resolve({ provider: "microsoft365", id: created.id }) };
    const changed = await itemRoute.PUT(req("PUT", { name: "Renamed", payloadTemplate: "{{rows}}" }), idCtx);
    expect(changed.status).toBe(200);
    expect(webhooksDao.findById(created.id)).toMatchObject({ name: "Renamed", payloadTemplate: null });
    expect(await (await listRoute.GET(new Request("http://x"), ctx)).text()).not.toContain("payloadTemplate");
    expect(JSON.stringify([created, await changed.json()])).not.toContain("payloadTemplate");
    await itemRoute.DELETE(req("DELETE"), idCtx);
  });
});
