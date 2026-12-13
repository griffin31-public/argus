import { test, expect } from "@playwright/test";

// Plan H1: anonymous traffic reaches only the sign-in flow and a minimal health probe.
// People sign in with a username + password; the first admin comes from the host's
// environment (ARGUS_ADMIN_USERNAME / ARGUS_ADMIN_PASSWORD in playwright.config.ts).
test.describe("Operator sign-in", () => {
  // Drop the suite-wide bearer header so these run as an anonymous visitor.
  test.use({ extraHTTPHeaders: {} });

  test("anonymous API calls are rejected and health is minimal", async ({ request }) => {
    const jobs = await request.get("/api/jobs");
    expect(jobs.status()).toBe(401);
    expect((await jobs.json()).error.code).toBe("UnauthorizedError");

    const vault = await request.put("/api/vault", { data: {} });
    expect(vault.status()).toBe(401);

    const health = await request.get("/api/health");
    expect(health.ok()).toBe(true);
    const body = await health.json();
    expect(Object.keys(body.data).sort()).toEqual(["status", "timestamp"]);
  });

  test("first run: the admin from the environment signs in, chooses their own password; then sign out, wrong password, and sign back in", async ({ page }) => {
    await page.goto("/settings");
    await expect(page).toHaveURL(/\/login\?next=%2Fsettings$/);

    // Fresh E2E database: nobody has signed in yet → the page says where the admin password is.
    await page.getByTestId("first-run-hint").click();
    // Run with Bun, not in a container: the hint gives the host command that works there.
    await expect(page.getByTestId("admin-password-hint")).toContainText("bun run auth:reset-password e2e-admin");
    // Only the admin exists, so its username is already filled in.
    await expect(page.getByLabel("Username")).toHaveValue("e2e-admin");
    await page.getByLabel("Password", { exact: true }).fill("e2e password 123");
    await page.getByRole("button", { name: "Sign in" }).click();

    // Owner decision (docs/DESIGN.md → Sign-in and passwords): a password from the host works
    // once. Choosing your own asks only for the new one and its confirmation.
    await expect(page).toHaveURL(/\/change-password/);
    await expect(page.getByRole("heading", { name: "Choose a password" })).toBeVisible();
    await expect(page.locator("#current-password")).toHaveCount(0);
    expect((await page.request.get("/api/jobs")).status()).toBe(403);
    await page.locator("#new-password").fill("my own e2e password");
    await page.locator("#confirm-password").fill("my own e2e password");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.locator("[data-testid=account-button]:visible")).toContainText("e2e-admin");
    await expect(page.locator("[data-testid=account-role-label]:visible")).toHaveText("Admin");
    expect((await page.request.get("/api/jobs")).status()).toBe(200);

    await page.locator("[data-testid=account-button]:visible").click();
    await page.locator("[data-testid=sign-out]:visible").click();
    await expect(page).toHaveURL(/\/login/);
    expect((await page.request.get("/api/jobs")).status()).toBe(401);

    await expect(page.getByRole("heading", { name: "Welcome back", exact: true })).toBeVisible();
    await expect(page.getByTestId("first-run-hint")).toHaveCount(0);
    await page.getByLabel("Username").fill("e2e-admin");
    await page.getByLabel("Password", { exact: true }).fill("not the password");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.locator("#login-error")).toContainText("incorrect");

    // The host's password no longer works; your own does, with no second password change.
    await page.getByLabel("Password", { exact: true }).fill("e2e password 123");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.locator("#login-error")).toContainText("incorrect");
    await page.getByLabel("Password", { exact: true }).fill("my own e2e password");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
  });
});
