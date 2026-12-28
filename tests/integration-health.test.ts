import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-integration-health-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "e5".repeat(32);

const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const { ensureIntegrationRows, integrationsDao } = await import("../src/db/dao/integrations");
const { vaultService } = await import("../src/services/vault/vault");
const { GET } = await import("../src/app/api/integrations/route");

const PAST = "2020-12-20T00:00:00Z";
const FUTURE = "2099-12-20T00:00:00Z";

beforeAll(() => {
  runMigrations();
  ensureIntegrationRows();
});
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

function useCertificate(prefix: string, expiresAt: string) {
  vaultService.set(`${prefix}clientPrivateKey`, "key");
  vaultService.set(`${prefix}certThumbprintX5t`, "x5t");
  vaultService.set(`${prefix}certExpiresAt`, expiresAt);
}

async function statusOf(provider: string): Promise<string> {
  const body = (await (await GET()).json()) as { data: Array<{ provider: string; status: string }> };
  return body.data.find((i) => i.provider === provider)!.status;
}

for (const [provider, prefix] of [["microsoft365", ""], ["microsoft365-automation", "auto_"]]) {
  test(`${provider}: an expired certificate is an error although the last test passed`, async () => {
    integrationsDao.upsert(provider, { status: "connected" });
    useCertificate(prefix, FUTURE);
    expect(await statusOf(provider)).toBe("connected");
    useCertificate(prefix, PAST);
    expect(await statusOf(provider)).toBe("error");
    expect(integrationsDao.findByProvider(provider)?.status).toBe("connected");
  });
}

test("the date of an old certificate doesn't matter once the app uses a client secret", async () => {
  integrationsDao.upsert("microsoft365", { status: "connected" });
  useCertificate("", PAST);
  vaultService.remove("clientPrivateKey");
  vaultService.set("clientSecret", "secret");
  expect(await statusOf("microsoft365")).toBe("connected");
});
