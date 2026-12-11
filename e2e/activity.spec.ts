import { test, expect } from "@playwright/test";

test.describe("Activity — unified runs, logs and events", () => {
  test("sidebar: Menu (Dashboard, Jobs, Catalog, Templates) then Tenant, Activity last (Investigations only once AI is on)", async ({ page }) => {
    await page.goto("/dashboard");
    const aside = page.locator("aside").first();
    const links = aside.locator("nav a");
    await expect(links).toHaveText([
      "Dashboard",
      "Jobs",
      "Catalog",
      "Templates",
      "Integrations",
      "Users & roles",
      "Groups",
      "Backups",
      "Settings",
      "Activity",
    ]);
    await expect(aside.getByTestId("nav-automations")).toHaveCount(0);
    await expect(aside.getByTestId("nav-activity")).toBeVisible();
    await expect(aside.getByTestId("nav-logs")).toHaveCount(0);
    await expect(aside.getByTestId("nav-automations-runs")).toHaveCount(0);
  });

  test("Activity renders one tabless timeline and filters by area and outcome", async ({ page }) => {
    await page.goto("/activity");
    await expect(page.getByTestId("activity-page")).toBeVisible();
    await expect(page.getByTestId("activity-area-filter")).toHaveValue("all");

    const filtered = page.waitForResponse((r) => r.url().includes("/api/activity") && r.url().includes("area=automation"));
    await page.getByTestId("activity-area-filter").selectOption("automation");
    expect((await filtered).status()).toBe(200);
    await expect(page).toHaveURL(/\/activity\?area=automation$/);
    await expect(page.locator('[data-testid="activity-row"]:not([data-area="automation"])')).toHaveCount(0);

    const byOutcome = page.waitForResponse((r) => r.url().includes("/api/activity") && r.url().includes("outcome=failed"));
    await page.getByTestId("activity-outcome-filter").selectOption("failed");
    expect((await byOutcome).status()).toBe(200);
    await expect(page).toHaveURL(/\/activity\?area=automation&outcome=failed$/);
  });

  test("Events show plain-English rows and open the Event Details side panel on click", async ({ page }) => {
    const login = await page.request.post("/api/auth/login", {
      data: { username: "e2e-activity-probe", password: "wrong-password" },
    });
    expect(login.ok()).toBe(false);

    await page.goto("/activity?area=events");
    await expect(page.getByTestId("activity-area-filter")).toHaveValue("events");

    const row = page
      .locator('[data-testid="activity-row"][data-kind="event"]', { hasText: "Sign-in failed" })
      .filter({ hasText: "e2e-activity-probe" })
      .first();
    await expect(row).toBeVisible();
    await expect(page.locator('[data-testid="activity-row"]:not([data-kind="event"])')).toHaveCount(0);

    await row.click();
    await expect(page.getByTestId("activity-event-panel")).toBeVisible();
    await expect(page.getByTestId("activity-event-panel")).toContainText("e2e-activity-probe");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("activity-event-panel")).toHaveCount(0);
  });

  test("/logs redirects to Activity filtered to events", async ({ page }) => {
    await page.goto("/logs");
    await expect(page).toHaveURL(/\/activity\?area=events$/);
    await expect(page.getByTestId("activity-area-filter")).toHaveValue("events");
  });
});

test("automation policy pages highlight Jobs; run pages highlight Activity", async ({ page }) => {
  await page.goto("/automations");
  await expect(page).toHaveURL(/\/jobs$/);
  const aside = page.locator("aside").first();
  await expect(aside.getByTestId("nav-jobs")).toHaveAttribute("aria-current", "page");
  await page.goto("/automations/runs");
  await expect(page.locator("aside").first().getByTestId("nav-activity")).toHaveAttribute("aria-current", "page");
});

test("an automation edits in the side panel; the old edit page opens it there", async ({ page }) => {
  const res = await page.request.post("/api/automations", {
    data: {
      name: "E2E Edit Automation",
      automationType: "inactive-user-disable",
      mode: "audit",
      scheduleType: "manual",
      params: {},
    },
  });
  expect(res.ok()).toBeTruthy();
  const id = (await res.json()).data.id as string;
  await page.goto(`/automations/${id}/edit`);
  await expect(page).toHaveURL(new RegExp(`/jobs\\?edit=automation(:|%3A)${id}$`));
  const panel = page.getByTestId("automation-panel");
  await expect(panel.getByRole("heading", { name: "E2E Edit Automation" })).toBeVisible();
  await expect(panel.getByTestId("policy-mode-tag")).toHaveAttribute("data-mode", "audit");
  // Audit first: Enforce can't be picked until an audit of these settings ran.
  await expect(page.getByTestId("policy-mode-enforce")).toBeDisabled();
  await expect(panel.getByTestId("policy-enforce-locked")).toBeVisible();
  // Footer: Cancel first, then Save as the one solid button.
  const footer = panel.locator("footer").getByRole("button");
  await expect(footer).toHaveText(["Cancel", "Save"]);
  await page.getByTestId("policy-name").fill("E2E Edited Automation");
  await page.getByTestId("policy-save").click();
  await expect(panel.getByRole("heading", { name: "E2E Edited Automation" })).toBeVisible();
  // Delete asks first.
  await panel.getByTestId("policy-delete").click();
  await expect(panel.getByTestId("policy-delete-confirm")).toBeVisible();
  await panel.getByRole("button", { name: "Cancel" }).first().click();
  await panel.locator("footer").getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByTestId("automation-panel")).toHaveCount(0);
});

test("investigations: new and edit open side panels, the old pages redirect", async ({ page }) => {
  await page.goto("/agents/new");
  await expect(page).toHaveURL(/\/agents\?new=investigation$/);
  const panel = page.getByTestId("agent-panel");
  await expect(panel.getByRole("heading", { name: "New investigation" })).toBeVisible();
  await expect(panel.locator("footer").getByRole("button")).toHaveText(["Cancel", "Create investigation"]);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("agent-panel")).toHaveCount(0);
  await expect(page).toHaveURL(/\/agents$/);

  await page.goto("/agents/proposals");
  await expect(page.getByTestId("agents-tab-proposals")).toHaveAttribute("aria-selected", "true");
  await page.getByTestId("agents-tab-investigations").click();
  await expect(page).toHaveURL(/\/agents$/);
});

test("Settings rows open side panels; AI says Coming soon; Backups lives in the sidebar", async ({ page }) => {
  await page.goto("/settings/ai");
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByTestId("settings-tab-ai")).toHaveCount(0);
  await expect(page.getByTestId("ai-coming-soon")).toBeDisabled();
  await expect(page.getByTestId("ai-coming-soon")).toContainText("Coming soon");

  await page.getByTestId("row-api").click();
  await expect(page.getByTestId("api-panel")).toBeVisible();
  await expect(page.getByTestId("api-tokens-admin")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("api-panel")).toHaveCount(0);

  await page.goto("/settings/api");
  await expect(page).toHaveURL(/\/settings$/);

  await page.goto("/settings/backups");
  await expect(page).toHaveURL(/\/backups$/);
  await expect(page.getByTestId("backups-panel")).toBeVisible();
  await page.getByTestId("row-snapshots").click();
  await expect(page.getByTestId("snapshots-panel")).toBeVisible();
  await expect(page.getByTestId("backup-now")).toBeVisible();
});

test("Groups is its own page in the sidebar: just the list of groups", async ({ page }) => {
  await page.goto("/dashboard");
  await page.getByTestId("nav-groups").click();
  await expect(page).toHaveURL(/\/settings\/recipients$/);
  await expect(page.getByTestId("toggle-create-group")).toBeVisible();
  await expect(page.getByTestId("global-recipients")).toHaveCount(0);
  await expect(page.getByTestId("settings-tab-recipients")).toHaveCount(0);
});
