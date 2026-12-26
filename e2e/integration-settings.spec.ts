import { expect, test } from "@playwright/test";

test("integration rows separate configuration from health and open in the side panel", async ({ page }) => {
  const response = (data: unknown) => ({ json: { success: true, data } });
  await page.route("**/api/vault", (route) => route.fulfill(response({
    masterKeyPresent: true, configured: true, authMode: "secret", entries: [],
    apps: {
      "microsoft365-automation": { configured: false, authMode: "none" },
      "microsoft365-agents": { configured: true, authMode: "certificate" },
      "microsoft365-drift": { configured: false, authMode: "none" },
    },
  })));
  await page.route("**/api/integrations", (route) => route.fulfill(response([
    { provider: "microsoft365", configured: true, status: "error", errorMessage: "Saved credentials have expired." },
    { provider: "microsoft365-automation", configured: false, status: "disconnected" },
    { provider: "microsoft365-agents", configured: true, status: "disconnected" },
    { provider: "microsoft365-drift", configured: false, status: "disconnected" },
  ])));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings/integrations");
  await expect(page.getByTestId("reporting-integration-overview")).toContainText("Needs attention");
  await expect(page.getByTestId("automation-integration-overview")).toContainText("Not set up");
  await expect(page.getByTestId("ai-agents-integration-overview")).toHaveCount(0);
  await expect(page.getByTestId("drift-integration-overview")).toContainText("Not set up");
  await expect(page.getByText("Saved credentials have expired.")).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Microsoft 365 AI Agents/ })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  // The status and the action never touch, on any row.
  for (const id of ["reporting", "automation", "drift"]) {
    const row = page.getByTestId(`${id}-integration-overview`);
    const status = (await row.getByText(/^(Not set up|Needs attention)$/).boundingBox())!;
    const action = (await row.getByText(/^(Set up|Manage)$/).boundingBox())!;
    const apart = status.x + status.width <= action.x || status.y >= action.y + action.height || action.y >= status.y + status.height;
    expect(apart, `${id}: the status covers the action`).toBe(true);
  }

  await page.getByRole("link", { name: "Manage Microsoft 365 Reporting" }).click();
  await expect(page).toHaveURL(/\/settings\/integrations\?open=reporting$/);
  await expect(page.getByTestId("reporting-integration-detail")).toBeVisible();
  await expect(page.getByText("Saved credentials have expired.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Test connection" })).toBeVisible();
  await expect(page.getByTestId("deploy-azure-btn")).toHaveCount(0);
  await expect(page.getByTestId("sender-mailbox-panel")).toHaveCount(0);
  await page.getByTestId("reporting-sender").click();
  await expect(page.getByTestId("sender-mailbox-panel")).toBeVisible();
  // Details open in a panel on top; close it to use the first one again.
  await page.getByTestId("reporting-sender-panel-close").click();
  await expect(page.getByTestId("sender-mailbox-panel")).toHaveCount(0);
  await page.getByTestId("reporting-integration-detail-close").click();
  await expect(page).toHaveURL(/\/settings\/integrations$/);
  await page.getByRole("link", { name: "Set up Microsoft 365 Automation" }).click();
  await expect(page).toHaveURL(/\/settings\/integrations\?open=automation$/);
  await expect(page.getByTestId("deploy-automation-azure-btn")).toBeVisible();
  await expect(page.getByTestId("automation-scope-all")).toBeChecked();
});

test("old settings links still route to the right integration", async ({ page }) => {
  await page.goto("/settings/integrations#integrations-section-agents");
  await expect(page.getByRole("heading", { name: "Microsoft 365 AI Agents" })).toBeVisible();
  await expect(page).toHaveURL(/\/settings\/integrations\?open=ai-agents$/);

  await page.goto("/settings/integrations?authorized=err&reason=Consent+declined");
  await expect(page).toHaveURL(/\/settings\/integrations\?open=reporting/);
  await expect(page.getByTestId("consent-banner")).toContainText("Consent declined");

  await page.goto("/settings/integrations?admin_consent=True&state=microsoft365-automation");
  await expect(page).toHaveURL(/\/settings\/integrations\?open=automation/);
  await expect(page.getByTestId("dedicated-consent-result")).toContainText("Test the connection");

  await page.goto("/settings/integrations?admin_consent=True&state=microsoft365-drift");
  await expect(page).toHaveURL(/\/settings\/integrations\?open=drift/);
  await expect(page.getByTestId("dedicated-consent-result")).toContainText("Test the connection");
});

test("coming back from a successful sign-in shows the banner, tests once and cleans the address", async ({ page }) => {
  let tests = 0;
  await page.route("**/api/vault/test", (route) => {
    tests += 1;
    return route.fulfill({ json: { success: true, data: { ok: true, steps: { auth: { ok: true }, permissions: { readable: true, granted: ["Mail.Send"], missing: [] } } } } });
  });
  await page.goto("/settings/integrations?open=reporting&authorized=ok");
  await expect(page.getByTestId("consent-banner")).toContainText("Authorized");
  await expect(page.getByTestId("consent-result")).toContainText("All required permissions granted");
  await expect(page).toHaveURL(/\/settings\/integrations\?open=reporting$/);
  expect(tests).toBe(1);
});

test("the Permissions panel lists each granted and missing Graph permission", async ({ page }) => {
  const response = (data: unknown) => ({ json: { success: true, data } });
  await page.route("**/api/vault", (route) => route.fulfill(response({
    masterKeyPresent: true, configured: true, authMode: "certificate", entries: [],
    apps: { "microsoft365-automation": { configured: true, authMode: "certificate" } },
  })));
  await page.route("**/api/integrations", (route) => route.fulfill(response([
    { provider: "microsoft365", configured: true, status: "connected" },
    {
      provider: "microsoft365-automation",
      status: "connected",
      config: { grantedScopes: ["User.ReadWrite.All", "RoleManagement.ReadWrite.Directory"], missingScopes: ["Policy.ReadWrite.ConditionalAccess"] },
    },
  ])));
  await page.goto("/settings/integrations/automation");
  await page.getByTestId("automation-permissions").click();
  const panel = page.getByTestId("automation-permissions-panel");
  const table = panel.getByTestId("automation-permissions-table");
  await expect(table).toContainText("2 of 3 granted");
  const row = (name: string) => table.locator(`li[data-permission="${name}"]`);
  // Like the Entra portal: name, its description, status.
  await expect(row("User.ReadWrite.All")).toContainText("Read and write all users' full profiles");
  await expect(row("User.ReadWrite.All")).toContainText("Granted");
  await expect(row("RoleManagement.ReadWrite.Directory")).toContainText("High risk");
  await expect(row("Policy.ReadWrite.ConditionalAccess")).toContainText("Not granted");
  // Missing permissions come first.
  await expect(table.locator("li[data-permission]").first()).toHaveAttribute("data-permission", "Policy.ReadWrite.ConditionalAccess");
});

test("Drift integration has no app-choice dropdown and hides when provisioned with Reporting", async ({ page }) => {
  const response = (data: unknown) => ({ json: { success: true, data } });

  // Standalone case: Drift was skipped in the initial wizard -> shows optional Drift row with no dropdown.
  await page.route("**/api/vault", (route) => route.fulfill(response({
    masterKeyPresent: true, configured: true, authMode: "certificate", entries: [],
    apps: { "microsoft365-drift": { configured: false, authMode: "none" } },
  })));
  await page.route("**/api/integrations", (route) => route.fulfill(response([
    { provider: "microsoft365", configured: true, status: "connected" },
    { provider: "microsoft365-drift", configured: false, status: "disconnected", config: {} },
  ])));

  await page.goto("/settings/integrations?open=drift");
  await expect(page.getByTestId("drift-app-choice")).toHaveCount(0);
  await expect(page.getByTestId("drift-seg-advanced")).toBeVisible();
  await expect(page.getByTestId("deploy-drift-azure-btn")).toBeVisible();

  // Shared case: Drift was opted in on Reporting -> separate Drift row is hidden.
  await page.route("**/api/integrations", (route) => route.fulfill(response([
    { provider: "microsoft365", configured: true, status: "connected" },
    { provider: "microsoft365-drift", configured: true, status: "connected", config: { app: "reporting", provisionedWithReporting: true } },
  ])));

  await page.goto("/settings/integrations");
  await expect(page.getByTestId("reporting-integration-need")).toContainText("Includes security drift watch");
  await expect(page.getByTestId("drift-integration-overview")).toHaveCount(0);

  // The Reporting panel says so, with the way to Drift and the role that was given.
  await page.route("**/api/integrations/microsoft365-drift/app", (route) => route.fulfill(response({
    app: "reporting", extraRoles: [{ name: "Compliance Administrator", grantedAt: "2026-12-20T10:00:00.000Z" }],
  })));
  await page.goto("/settings/integrations?open=reporting");
  await expect(page.getByTestId("reporting-drift").getByRole("link", { name: "Open Drift" })).toHaveAttribute("href", "/drift");
  await expect(page.getByTestId("integration-extra-role")).toContainText("Compliance Administrator");
});

test("Mail access keeps checking the sign-in after a failed request", async ({ page }) => {
  const response = (data: unknown) => ({ json: { success: true, data } });
  await page.route("**/api/vault", (route) => route.fulfill(response({
    masterKeyPresent: true, configured: true, authMode: "certificate", entries: [], apps: {},
  })));
  await page.route("**/api/integrations", (route) => route.fulfill(response([{ provider: "microsoft365", status: "connected" }])));
  let state = "pending";
  await page.route("**/api/integrations/microsoft365/mail-scope", (route) => route.fulfill(response({
    scope: { state, senders: [{ address: "argus@contoso.example", readable: state === "scoped" }], probe: null, sendTenantWide: false },
    recent: [],
  })));

  // The sign-in succeeds, but the first two answers never reach the page: one dropped, one server error.
  const session = {
    id: "mail-scope-poll-test", mode: "scope", authFlow: "device-code", phase: "awaiting_login", steps: [],
    deviceCode: { userCode: "MAIL-SCOPE", verificationUri: "https://example.com/device", expiresAt: new Date(Date.now() + 600_000).toISOString(), intervalSec: 3 },
  };
  let polls = 0;
  await page.route("**/api/integrations/microsoft365/deploy/start", (route) => route.fulfill(response(session)));
  await page.route(`**/api/integrations/microsoft365/deploy/${session.id}`, (route) => {
    polls += 1;
    if (polls === 1) return route.abort();
    if (polls === 2) return route.fulfill({ status: 500, json: { success: false, error: { code: "INTERNAL_ERROR", message: "Internal error" } } });
    state = "scoped";
    return route.fulfill(response({ ...session, deviceCode: undefined, phase: "succeeded" }));
  });

  await page.goto("/settings/integrations?open=reporting");
  await page.getByTestId("reporting-mail-access").click();
  const panel = page.getByTestId("mail-scope-panel");
  await expect(panel.getByTestId("mail-scope-state")).toHaveAttribute("data-state", "pending");
  await panel.getByTestId("mail-scope-apply").click();
  await expect(panel.getByTestId("mail-scope-device-code")).toContainText("MAIL-SCOPE");

  await expect(panel.getByTestId("mail-scope-state")).toHaveAttribute("data-state", "scoped", { timeout: 15_000 });
  await expect(panel.getByTestId("mail-scope-device-code")).toHaveCount(0);
  await expect(panel.getByTestId("mail-scope-apply")).toBeEnabled();
  expect(polls).toBe(3);
  // The row that opened the panel follows.
  await expect(page.getByTestId("reporting-mail-access")).toContainText("Only the sender mailbox");
});

test("Mail access offers a new sign-in when Argus no longer knows the old one", async ({ page }) => {
  const response = (data: unknown) => ({ json: { success: true, data } });
  const session = { id: "mail-scope-gone-test", mode: "scope", authFlow: "auth-code", phase: "awaiting_login", steps: [] };
  await page.route("**/api/vault", (route) => route.fulfill(response({
    masterKeyPresent: true, configured: true, authMode: "certificate", entries: [], apps: {},
  })));
  await page.route("**/api/integrations/microsoft365/mail-scope", (route) => route.fulfill(response({ scope: null, recent: [] })));
  await page.route("**/api/integrations/microsoft365/deploy/start", (route) => route.fulfill(response(session)));
  // Not mocked further: this server never started that sign-in, as after a restart.
  await page.goto("/settings/integrations?open=reporting");
  await page.getByTestId("reporting-mail-access").click();
  const panel = page.getByTestId("mail-scope-panel");
  await panel.getByTestId("mail-scope-apply").click();
  await expect(panel.getByTestId("mail-scope-apply")).toBeDisabled();
  await expect(panel.getByRole("alert")).toContainText("Start it again");
  await expect(panel.getByTestId("mail-scope-apply")).toBeEnabled();
});

const PANELS = [
  { open: "reporting", provider: "microsoft365", status: "m365-status", update: "reporting", setUp: "deploy-azure-btn", workspace: "reporting-open-workspace", href: "/catalog" },
  { open: "automation", provider: "microsoft365-automation", status: "m365-automation-status", update: "automation", setUp: "deploy-automation-azure-btn", workspace: "automation-open-workspace", href: "/dashboard" },
  { open: "drift", provider: "microsoft365-drift", status: "m365-drift-status", update: "drift", setUp: "deploy-drift-azure-btn", workspace: "drift-open-workspace", href: "/drift" },
];

for (const viewport of [{ width: 1280, height: 860 }, { width: 390, height: 844 }]) {
  for (const p of PANELS) {
    test(`${p.open} panel: not set up, connected and failed at ${viewport.width}px`, async ({ page }) => {
      const response = (data: unknown) => ({ json: { success: true, data } });
      let state: "none" | "connected" | "failed" = "none";
      await page.route("**/api/vault", (route) => {
        const app = { configured: state !== "none", authMode: state === "none" ? "none" : "certificate" };
        return route.fulfill(response({ masterKeyPresent: true, configured: true, authMode: "certificate", entries: [], ...(p.open === "reporting" ? app : {}), apps: { [p.provider]: app } }));
      });
      await page.route("**/api/integrations", (route) => route.fulfill(response([{
        provider: p.provider, configured: state !== "none", status: state === "failed" ? "error" : state === "connected" ? "connected" : "disconnected",
        errorMessage: state === "failed" ? "Missing scopes: Directory.Read.All" : null,
        config: state === "none" ? {} : {
          appDisplayName: "Argus test app", tenantDisplayName: "Contoso",
          grantedScopes: ["AuditLog.Read.All"], missingScopes: state === "failed" ? ["Directory.Read.All"] : [],
        },
      }])));
      await page.route(`**/api/integrations/${p.provider}/cert`, (route) => route.fulfill(response(
        state === "none" ? { present: false } : { present: true, thumbprint: "AB12", expiresAt: "2099-12-22T00:00:00Z", certPem: null, scripts: null },
      )));
      let started: unknown = null;
      await page.route(`**/api/integrations/${p.provider}/deploy/start`, (route) => {
        started = route.request().postDataJSON();
        return route.fulfill({ status: 400, json: { success: false, error: { code: "VALIDATION_ERROR", message: "Stopped by the test." } } });
      });
      await page.setViewportSize(viewport);
      const url = `/settings/integrations?open=${p.open}`;
      const panel = page.getByTestId(`${p.open}-integration-detail`);
      const fits = async () => expect(await panel.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);

      await page.goto(url);
      await expect(panel.getByTestId(p.status)).toContainText("Not set up");
      await expect(panel).toContainText("It can’t");
      await expect(panel.getByTestId(p.setUp)).toBeVisible();
      await expect(panel.getByTestId(p.workspace)).toHaveCount(0);
      await fits();

      state = "connected";
      await page.goto(url);
      await expect(panel.getByTestId(p.status)).toContainText("Connected");
      await expect(panel).toContainText("Argus test app");
      await expect(panel).toContainText("22 Dec 2099");
      await expect(panel).toContainText("1, all granted");
      await expect(panel.getByTestId(p.workspace)).toHaveAttribute("href", p.href);
      await expect(panel.getByTestId(p.setUp)).toHaveCount(0);
      await fits();
      // Updating the app explains itself before it starts.
      await panel.getByTestId(`${p.update}-redeploy-btn`).click();
      expect(started).toBeNull();
      await page.getByTestId(`${p.update}-update-start`).click();
      await expect.poll(() => started).toMatchObject({ mode: "upgrade" });
      await expect(panel).toContainText("Stopped by the test.");

      state = "failed";
      started = null;
      await page.goto(url);
      await expect(panel.getByTestId(p.status)).toContainText("Needs attention");
      await expect(panel).toContainText("1 permission is missing");
      await fits();
      await panel.getByTestId(`${p.update}-fix-btn`).click();
      await expect.poll(() => started).toMatchObject({ mode: "upgrade" });
    });
  }
}

test("Reporting panel: an expired certificate says what stopped and how to renew it", async ({ page }) => {
  const response = (data: unknown) => ({ json: { success: true, data } });
  await page.route("**/api/vault", (route) => route.fulfill(response({ masterKeyPresent: true, configured: true, authMode: "certificate", entries: [], apps: {} })));
  await page.route("**/api/integrations", (route) => route.fulfill(response([{ provider: "microsoft365", configured: true, status: "connected", config: { grantedScopes: ["Mail.Send"], missingScopes: [] } }])));
  await page.route("**/api/integrations/microsoft365/cert", (route) => route.fulfill(response({ present: true, thumbprint: "AB12", expiresAt: "2020-12-20T00:00:00Z", certPem: null, scripts: null })));
  await page.goto("/settings/integrations?open=reporting");
  await expect(page.getByTestId("m365-status")).toContainText("Needs attention");
  await expect(page.getByTestId("reporting-integration-card")).toContainText("The certificate expired on 20 Dec 2020");
  await expect(page.getByTestId("reporting-fix-btn")).toHaveText("Sign in and renew it");
});

test("the menu says Reporting needs attention when its connection fails", async ({ page }) => {
  let integrationStatus = "error";
  await page.route("**/api/health", (route) => route.fulfill({ json: { success: true, data: {
    status: "healthy", env: "production", version: "0.0.0", auth: { mode: "on" }, ai: { enabled: false },
    vault: { masterKeyPresent: true, configured: true }, integrationStatus,
  } } }));
  await page.goto("/settings/integrations");
  await expect(page.getByText("M365 needs attention")).toBeVisible();
  integrationStatus = "connected";
  await page.goto("/settings/integrations");
  await expect(page.getByText("M365 connected")).toBeVisible();
});
