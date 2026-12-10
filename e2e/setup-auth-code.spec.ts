import { expect, test } from "@playwright/test";

const SESSION_ID = "setup-auth-code-test";
const SESSION_KEY = "argus.setup-card.deploy";
const disconnected = {
  integrationStatus: "disconnected", deployed: false, hasMailSend: false,
  defaultRecipients: [], jobsCount: 0,
};

// Exercise initial device-code setup and later PKCE sign-in without contacting Microsoft or changing a tenant.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.removeItem("argus.setup-card.minimized");
    localStorage.setItem("argus.setup-card.welcomed", "1");
  });
  await page.route("**/api/onboarding/state", (route) => route.fulfill({
    json: { success: true, data: disconnected },
  }));
});

test("first connection displays the device code, opens Microsoft sign-in, and follows automatic deployment", async ({ page, context }) => {
  let phase = "awaiting_login";
  let verificationUri = "";
  const snapshot = () => ({
    id: SESSION_ID, mode: "create", authFlow: "device-code", phase,
    steps: [{ id: "app", label: "Create Entra app", status: "running" }],
    ...(phase === "awaiting_login" ? { deviceCode: {
      userCode: "FIRST-CONNECT", verificationUri,
      expiresAt: new Date(Date.now() + 600_000).toISOString(), intervalSec: 3,
    } } : {}),
  });
  await context.route("**/microsoft-device-sign-in-test", (route) => route.fulfill({
    contentType: "text/html", body: "<p>Mock Microsoft device sign-in</p>",
  }));
  await page.route("**/api/integrations/microsoft365/deploy/start", (route) => route.fulfill({
    json: { success: true, data: snapshot() },
  }));
  await page.route(`**/api/integrations/microsoft365/deploy/${SESSION_ID}`, (route) => route.fulfill({
    json: { success: true, data: snapshot() },
  }));
  await page.goto("/dashboard");
  verificationUri = new URL("/microsoft-device-sign-in-test", page.url()).href;
  await page.getByTestId("setup-deploy").click();
  const device = page.getByTestId("setup-device-code");
  await expect(device).toContainText("FIRST-CONNECT");
  await expect(device).toContainText("Argus creates its app and certificate");
  await page.screenshot({ path: test.info().outputPath("initial-device-code.png"), fullPage: true });
  await expect(page.getByTestId("setup-auth-code")).toHaveCount(0);
  const popupPromise = page.waitForEvent("popup");
  await device.getByRole("link", { name: /Open Microsoft sign-in/ }).click();
  const popup = await popupPromise;
  await expect(popup).toHaveURL(verificationUri);
  await popup.close();

  phase = "running";
  await expect(page.getByTestId("setup-deploying")).toContainText("Create Entra app");
  await expect(page.getByTestId("setup-device-code")).toHaveCount(0);
  await page.route("**/api/onboarding/state", (route) => route.fulfill({
    json: { success: true, data: { ...disconnected, deployed: true, integrationStatus: "connected" } },
  }));
  phase = "succeeded";
  await expect(page.getByTestId("setup-card").getByRole("heading", { name: "Send a test email" })).toBeVisible();
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), SESSION_KEY)).toBeNull();
});

test("setup opens browser sign-in, resumes its link after reload, and follows deployment progress", async ({ page, context }) => {
  let phase = "awaiting_login";
  let authorizeUrl = "";
  const snapshot = () => ({
    id: SESSION_ID, mode: "create", authFlow: "auth-code", phase,
    steps: [{ id: "app", label: "Create Entra app", status: "running" }],
    ...(phase === "awaiting_login" ? { authorizeUrl } : {}),
  });
  await context.route("**/microsoft-sign-in-test", (route) => route.fulfill({
    contentType: "text/html", body: "<p>Mock Microsoft sign-in</p>",
  }));
  await page.route("**/api/integrations/microsoft365/deploy/start", (route) => route.fulfill({
    json: { success: true, data: snapshot() },
  }));
  await page.route(`**/api/integrations/microsoft365/deploy/${SESSION_ID}`, (route) => route.fulfill({
    json: { success: true, data: snapshot() },
  }));
  await page.goto("/dashboard");
  authorizeUrl = new URL("/microsoft-sign-in-test", page.url()).href;
  const popupPromise = page.waitForEvent("popup");
  await page.getByTestId("setup-deploy").click();
  const popup = await popupPromise;
  await expect(popup).toHaveURL(authorizeUrl);
  await popup.close();
  await expect(page.getByTestId("setup-microsoft-sign-in")).toBeVisible();
  await expect(page.getByTestId("setup-device-code")).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), SESSION_KEY)).toBe(SESSION_ID);

  await page.reload();
  await expect(page.getByTestId("setup-microsoft-sign-in")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("later-pkce-sign-in.png"), fullPage: true });
  const reopenedPromise = page.waitForEvent("popup");
  await page.getByTestId("setup-microsoft-sign-in").click();
  const reopened = await reopenedPromise;
  await expect(reopened).toHaveURL(authorizeUrl);
  await reopened.close();

  phase = "running";
  await expect(page.getByTestId("setup-deploying")).toContainText("Create Entra app");
  await expect(page.getByTestId("setup-microsoft-sign-in")).toHaveCount(0);
  await page.route("**/api/onboarding/state", (route) => route.fulfill({
    json: { success: true, data: { ...disconnected, deployed: true, integrationStatus: "connected" } },
  }));
  phase = "succeeded";
  await expect(page.getByTestId("setup-card").getByRole("heading", { name: "Send a test email" })).toBeVisible();
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), SESSION_KEY)).toBeNull();
});

test("a resumed auth-code session without a link offers a new sign-in instead of a device code", async ({ page }) => {
  await page.addInitScript(({ key, id }) => localStorage.setItem(key, id), { key: SESSION_KEY, id: SESSION_ID });
  await page.route(`**/api/integrations/microsoft365/deploy/${SESSION_ID}`, (route) => route.fulfill({
    json: { success: true, data: {
      id: SESSION_ID, mode: "create", authFlow: "auth-code", phase: "awaiting_login", steps: [],
      // Even a malformed mixed-flow response must never expose device code under auth-code.
      deviceCode: { userCode: "NOT-FOR-THIS-FLOW", verificationUri: "https://example.com", intervalSec: 3 },
    } },
  }));
  await page.goto("/dashboard");
  await expect(page.getByTestId("setup-restart-sign-in")).toBeVisible();
  await expect(page.getByTestId("setup-device-code")).toHaveCount(0);
  await expect(page.getByTestId("setup-card")).not.toContainText("NOT-FOR-THIS-FLOW");
});

test("a forgotten deployment clears the saved id and lets the admin start again", async ({ page }) => {
  await page.addInitScript(({ key, id }) => localStorage.setItem(key, id), { key: SESSION_KEY, id: SESSION_ID });
  await page.route(`**/api/integrations/microsoft365/deploy/${SESSION_ID}`, (route) => route.fulfill({
    status: 404, json: { success: false, error: { message: "Deployment expired" } },
  }));
  await page.goto("/dashboard");
  await expect(page.getByTestId("setup-deploy")).toBeVisible();
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), SESSION_KEY)).toBeNull();
});
