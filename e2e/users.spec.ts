import { test, expect, type Browser, type Page } from "@playwright/test";

/** Sign in from a clean browser context (no suite-wide bearer key), so this is a real sign-in. */
async function signIn(browser: Browser, baseURL: string | undefined, username: string, password: string): Promise<Page> {
  const ctx = await browser.newContext({ baseURL, extraHTTPHeaders: {} });
  const page = await ctx.newPage();
  await page.goto("/login");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  return page;
}

/** First sign-in with a one-time password: choose your own, then land on the dashboard. */
async function chooseOwnPassword(page: Page, own: string) {
  await expect(page).toHaveURL(/\/change-password\?next=%2Fdashboard$/);
  // Signing in already proved the one-time password, so it isn't asked again.
  await expect(page.getByLabel("Current password")).toHaveCount(0);
  await page.getByLabel("New password", { exact: true }).fill(own);
  await page.getByLabel("Confirm password").fill(own);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

// Runs after auth.spec (workers: 1, alphabetical), so the admin has signed in once.
test.describe("Users", () => {
  test("admin adds a Viewer with a one-time password shown once; the Viewer signs in read-only", async ({ page, browser, baseURL }) => {
    await page.goto("/users");
    await expect(page.getByTestId("users-admin")).toBeVisible();

    await page.getByTestId("user-add-toggle").click();
    await expect(page.getByTestId("user-add-panel")).toBeVisible();
    // Two roles only.
    await expect(page.locator("#new-role option")).toHaveText(["Admin", "Viewer"]);
    await page.getByLabel("Username").fill("e2e-viewer");
    await page.getByLabel("Email").fill("e2e-viewer@example.com");
    await page.locator("#new-role").selectOption("viewer");
    await page.getByTestId("user-add-submit").click();

    // The one-time password is shown on screen once; nothing is emailed.
    const otp = (await page.getByTestId("one-time-password-value").textContent())?.trim() ?? "";
    expect(otp).toMatch(/^[A-Za-z0-9]{14}$/u);
    await page.getByTestId("user-add-done").click();
    await expect(page.getByTestId("user-add-panel")).toHaveCount(0);
    await expect(page.getByTestId("user-row-e2e-viewer")).toContainText("Viewer");
    await expect(page.getByTestId("user-status-e2e-viewer")).toContainText("New password pending");

    const viewer = await signIn(browser, baseURL, "e2e-viewer", otp);
    // One-time password → must choose their own before anything else.
    await expect(viewer).toHaveURL(/\/change-password\?next=%2Fdashboard$/);
    expect((await viewer.request.get("/api/jobs")).status()).toBe(403);
    await chooseOwnPassword(viewer, "viewer own password");
    await expect(viewer.getByTestId("view-only-badge")).toBeVisible();
    await expect(viewer.locator("[data-testid=account-role-label]:visible")).toHaveText("Viewer");
    await expect(viewer.locator("aside").first().getByTestId("nav-users")).toHaveCount(0);

    expect((await viewer.request.get("/api/jobs")).status()).toBe(200);
    const write = await viewer.request.post("/api/jobs", { data: {} });
    expect(write.status()).toBe(403);
    expect((await write.json()).error.message).toContain("Viewer");
    expect((await viewer.request.get("/api/users")).status()).toBe(403);

    await viewer.goto("/users");
    await expect(viewer.getByTestId("users-not-admin")).toBeVisible();

    // Admin disables the viewer → their next request is signed out.
    await page.getByTestId("user-open-e2e-viewer").click();
    await expect(page.getByTestId("user-role-e2e-viewer")).toHaveValue("viewer");
    await page.getByTestId("user-toggle-e2e-viewer").click();
    await expect(page.getByTestId("users-notice")).toContainText("disabled");
    expect((await viewer.request.get("/api/jobs")).status()).toBe(401);
    await viewer.context().close();
  });

  test("admin resets a forgotten password: new one-time password on screen, old sessions end", async ({ page, browser, baseURL }) => {
    const res = await page.request.post("/api/users", { data: { username: "e2e-reset", role: "viewer" } });
    expect(res.ok()).toBe(true);
    const first = (await res.json()).data.password as string;
    const user = await signIn(browser, baseURL, "e2e-reset", first);
    await chooseOwnPassword(user, "a password they forgot");

    await page.goto("/users");
    await page.getByTestId("user-open-e2e-reset").click();
    await expect(page.getByTestId("user-panel")).toBeVisible();
    await page.getByTestId("user-reset-e2e-reset").click();
    await page.getByTestId("user-reset-confirm-e2e-reset").click();
    const otp = (await page.getByTestId("one-time-password-value").textContent())?.trim() ?? "";
    expect(otp).toMatch(/^[A-Za-z0-9]{14}$/u);
    expect(otp).not.toBe(first);

    // Their open session ended, and the forgotten password no longer works.
    expect((await user.request.get("/api/jobs")).status()).toBe(401);
    await user.context().close();
    const again = await signIn(browser, baseURL, "e2e-reset", otp);
    await chooseOwnPassword(again, "a freshly reset password");
    await again.context().close();
  });
});

test("a Viewer's pages load without a refused request and show the right status", async ({ page, browser, baseURL }) => {
  const created = await page.request.post("/api/users", { data: { username: "e2e-reader", role: "viewer" } });
  expect(created.ok()).toBe(true);
  const viewer = await signIn(browser, baseURL, "e2e-reader", (await created.json()).data.password as string);
  await chooseOwnPassword(viewer, "reader own password");

  const refused: string[] = [];
  viewer.on("response", (r) => {
    if (r.status() >= 400 && new URL(r.url()).pathname.startsWith("/api/")) refused.push(`${r.status()} ${r.url()}`);
  });

  // Microsoft 365 isn't connected here: say so, without a button only an admin can use.
  for (const path of ["/catalog", "/automations/catalog"]) {
    await viewer.goto(path);
    const banner = viewer.getByTestId("catalog-perms-banner");
    await expect(banner).toContainText("Microsoft 365 not connected");
    await expect(banner).toContainText("until an admin connects it");
    await expect(banner.getByRole("link")).toHaveCount(0);
    await viewer.waitForLoadState("networkidle");
  }

  await viewer.goto("/jobs/new?report=risky-users");
  await expect(viewer.getByTestId("report-panel")).toBeVisible();
  await viewer.waitForLoadState("networkidle");

  await viewer.goto("/settings/integrations");
  await expect(viewer.getByTestId("reporting-integration-overview")).toContainText("Not set up");
  await expect(viewer.getByTestId("integrations-panel").getByRole("link")).toHaveCount(0);
  await expect(viewer.getByTestId("integrations-panel").getByRole("alert")).toHaveCount(0);
  await viewer.goto("/settings/integrations?open=reporting");
  await expect(viewer.getByTestId("integration-not-admin")).toContainText("Viewer");
  await viewer.waitForLoadState("networkidle");

  await viewer.goto("/settings");
  await expect(viewer.getByTestId("row-org")).toBeVisible();
  await expect(viewer.getByTestId("app-version")).not.toContainText("—");
  await expect(viewer.getByTestId("row-protected")).toHaveCount(0);
  await viewer.waitForLoadState("networkidle");

  expect(refused).toEqual([]);

  // The admin still gets the button, the links and the protected accounts.
  await page.goto("/catalog");
  await expect(page.getByTestId("catalog-perms-banner").getByRole("link")).toBeVisible();
  await page.goto("/settings/integrations");
  await expect(page.getByRole("link", { name: "Set up Microsoft 365 Reporting" })).toBeVisible();
  await page.goto("/settings");
  await page.getByTestId("row-protected").click();
  await expect(page.getByTestId("protected-panel")).toBeVisible();
  await viewer.context().close();
});

test("old Settings URLs redirect to the new Users and My account pages", async ({ page }) => {
  await page.goto("/settings/users");
  await expect(page).toHaveURL(/\/users$/);
  await page.goto("/settings/account");
  await expect(page).toHaveURL(/\/account$/);
});

test("Users: a failed load offers Retry and shows no count until the list is there", async ({ page }) => {
  let fail = true;
  await page.route("**/api/users", (route) => fail
    ? route.fulfill({ status: 500, json: { success: false, error: { code: "INTERNAL_ERROR", message: "Internal error" } } })
    : route.continue());
  await page.goto("/settings/users");
  const error = page.getByTestId("users-load-error");
  await expect(error).toContainText("Internal error");
  await expect(page.getByTestId("users-count")).toHaveCount(0);
  await expect(page.getByText(/^\d+ users?$/)).toHaveCount(0);

  // Still failing: the error stays.
  await error.getByRole("button", { name: "Retry" }).click();
  await expect(error).toBeVisible();

  fail = false;
  await error.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByTestId("users-count")).toHaveText(/^[1-9]\d* users?$/);
  await expect(error).toHaveCount(0);
});
