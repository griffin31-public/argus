import { test, expect, type Page } from "@playwright/test";

/** The page sees a Reporting app that is set up; the server behind it still has none. */
async function mockReporting(page: Page) {
  await page.route("**/api/vault", (route) =>
    route.fulfill({ json: { success: true, data: { masterKeyPresent: true, configured: true, authMode: "certificate", entries: [], apps: {} } } }),
  );
}

test.describe("Argus — navigation & workflows", () => {
  test("sidebar navigation routes between sections (real clicks)", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/dashboard$/);

    await page.getByTestId("nav-jobs").click();
    await expect(page).toHaveURL(/\/jobs$/);

    await page.getByTestId("nav-catalog").click();
    await expect(page).toHaveURL(/\/catalog$/);

    await page.getByTestId("nav-activity").click();
    await expect(page).toHaveURL(/\/activity$/);

    await page.getByTestId("nav-settings").click();
    await expect(page).toHaveURL(/\/settings$/);
  });

  test("AC-OP15: mobile drawer opens, navigates, and closes on route change", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/dashboard");

    // Desktop sidebar link is hidden at this width; the toggle is the only way in.
    const toggle = page.getByTestId("nav-toggle");
    await expect(toggle).toBeVisible();
    await toggle.click();

    // Scope to the open drawer (the desktop aside also carries these testids but is
    // display:none at this width). Clicking a link routes and auto-closes the drawer.
    const drawer = page.getByRole("dialog");
    await expect(drawer).toBeVisible();
    await drawer.getByTestId("nav-catalog").click();
    await expect(page).toHaveURL(/\/catalog$/);
    await expect(drawer).toBeHidden();
  });

  test("AC-UX6: command palette opens (⌘K), filters, and navigates", async ({ page }) => {
    await page.goto("/dashboard");
    await page.waitForLoadState("networkidle");
    await page.keyboard.press("ControlOrMeta+k");
    const input = page.getByTestId("command-input");
    await expect(input).toBeVisible();
    await input.fill("catalog");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/catalog$/);
  });

  test("command palette starts clean each time it opens, and the first match is the active one", async ({ page }) => {
    await page.goto("/jobs");
    await page.waitForLoadState("networkidle");
    await page.keyboard.press("ControlOrMeta+k");
    const input = page.getByTestId("command-input");
    await expect(input).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await input.fill("alerts");
    await page.keyboard.press("Escape");
    await expect(input).toBeHidden();

    await page.keyboard.press("ControlOrMeta+k");
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("");
    await page.keyboard.press("ArrowDown");
    await input.fill("activity");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/activity$/);
  });

  test("theme button follows a theme change made in the command palette", async ({ page }) => {
    await page.goto("/dashboard");
    await page.waitForLoadState("networkidle");
    const isDark = () => page.evaluate(() => document.documentElement.classList.contains("dark"));
    const before = await isDark();
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByTestId("cmd-act-theme").click();
    expect(await isDark()).toBe(!before);
    // One click must undo it; a stale button would need two.
    await page.getByRole("button", { name: "Toggle theme" }).click();
    expect(await isDark()).toBe(before);
  });

  test("settings that fail to load can't be saved over; Retry brings them back", async ({ page }) => {
    const before = (await (await page.request.get("/api/settings")).json()).data;
    const saved = { protectedPrincipals: [{ kind: "user", value: "bg01@example.com", breakGlass: true }], protectedMode: "skip" };
    expect((await page.request.put("/api/settings", { data: saved })).ok()).toBe(true);
    let broken = true;
    const puts: string[] = [];
    await page.route("**/api/settings", (route) => {
      if (route.request().method() === "PUT") puts.push(route.request().postData() ?? "");
      if (route.request().method() !== "GET" || !broken) return route.continue();
      return route.fulfill({ status: 500, json: { success: false, error: { code: "INTERNAL_ERROR", message: "Something went wrong" } } });
    });
    try {
      await page.goto("/settings");
      const error = page.getByTestId("settings-load-error");
      await expect(error).toContainText("Could not load settings: Something went wrong");
      await expect(page.getByTestId("row-org")).toHaveCount(0);
      broken = false;
      await error.getByRole("button", { name: "Retry" }).click();
      await expect(error).toHaveCount(0);
      await expect(page.getByTestId("row-org")).toBeVisible();

      // The protected accounts panel loads its own copy.
      broken = true;
      await page.getByTestId("row-protected").click();
      const panel = page.getByTestId("protected-panel");
      const panelError = panel.getByTestId("protected-load-error");
      await expect(panelError).toContainText("Something went wrong");
      await expect(panel).not.toContainText("0 protected");
      for (const id of ["protected-save", "protected-add", "protected-mode"]) await expect(panel.getByTestId(id)).toBeDisabled();
      broken = false;
      await panelError.getByRole("button", { name: "Retry" }).click();
      await expect(panel.getByTestId("protected-row-0").getByLabel("Account")).toHaveValue("bg01@example.com");
      await expect(panel.getByTestId("protected-save")).toBeEnabled();
      expect(puts).toEqual([]);
    } finally {
      await page.request.put("/api/settings", {
        data: { protectedPrincipals: before.protectedPrincipals ?? [], protectedMode: before.protectedMode ?? "report" },
      });
    }
  });

  test("settings: Organization logo uploads, previews next to Argus, persists and removes", async ({ page }) => {
    const pngBytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    await page.goto("/settings");
    await expect(page.getByTestId("nav-templates")).toHaveCount(0);
    await expect(page.getByTestId("row-vars")).toHaveCount(0);

    await page.getByTestId("row-org").click();
    await expect(page.getByTestId("org-panel")).toBeVisible();
    await page.getByTestId("org-logo-upload").setInputFiles({
      name: "acme-logo.png",
      mimeType: "image/png",
      buffer: pngBytes,
    });
    const preview = page.getByTestId("org-logo-preview");
    await expect(preview).toBeVisible();
    await expect(preview.getByAltText("Argus")).toBeVisible();
    await expect(preview.getByAltText("Organization logo")).toBeVisible();

    await page.getByTestId("save-general").click();
    await expect(page.getByTestId("org-panel")).toHaveCount(0);
    await expect(page.getByTestId("row-org")).toContainText("Logo set");

    await page.reload();
    await expect(page.getByTestId("row-org")).toContainText("Logo set");

    await page.getByTestId("row-org").click();
    await page.getByTestId("org-logo-remove").click();
    await page.getByTestId("save-general").click();
    await expect(page.getByTestId("row-org")).not.toContainText("Logo set");
  });

  test("settings: General default, Integrations in the sidebar, permissions folded into M365 (UX-S)", async ({ page }) => {
    await page.goto("/dashboard");
    await page.getByTestId("nav-settings").click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByTestId("general-panel")).toBeVisible();
    await expect(page.getByTestId("settings-tab-integrations")).toHaveCount(0); // moved to the sidebar

    await page.getByTestId("nav-integrations").click();
    await expect(page).toHaveURL(/\/settings\/integrations$/);
    await expect(page.getByTestId("integrations-panel")).toBeVisible();
    await page.getByTestId("reporting-integration-overview").getByRole("link").click();
    await expect(page).toHaveURL(/\/settings\/integrations\?open=reporting$/);
    await expect(page.getByTestId("m365-status")).toBeVisible();

    // The panel keeps manual credentials and consent tools in panels of their own.
    await expect(page.getByTestId("deploy-azure-btn")).toBeVisible();
    await expect(page.getByTestId("manual-creds-panel")).toHaveCount(0);
    await page.getByTestId("seg-advanced").click();
    await expect(page.getByTestId("manual-creds-panel")).toBeVisible();
    await page.getByTestId("seg-advanced-panel-close").click();

    await page.getByTestId("reporting-permissions").click();
    await expect(page.getByTestId("permissions-panel")).toBeVisible();
    await expect(page.getByTestId("revalidate-permissions")).toBeVisible();
  });

  test("catalog card opens the dedicated creation page (UX-C2)", async ({ page }) => {
    await page.goto("/catalog");
    await page.getByTestId("catalog-create-risky-users").click();
    await expect(page).toHaveURL(/\?new=report:risky-users/);
    await expect(page.getByTestId("report-panel")).toBeVisible(); // opens in the side panel
    await page.getByTestId("submit-job").click();
    await expect(page.getByTestId("report-panel")).toHaveCount(0);
    await page.goto("/jobs");
    await expect(page.getByTestId("data-table").getByText("Risky Users Report")).toBeVisible();
  });

  test("the old new-job address opens the side panel, then the job lands on Jobs and shows on Dashboard pulse (UX-P2)", async ({ page }) => {
    await page.goto("/jobs/new?report=sign-in-anomalies");
    await expect(page).toHaveURL(/\/jobs\?new=report(:|%3A)sign-in-anomalies$/);
    await expect(page.getByTestId("report-panel")).toBeVisible();
    await page.getByTestId("job-name").fill("E2E Sign-in Job");
    await page.getByTestId("submit-job").click();
    await expect(page).toHaveURL(/\/jobs$/);
    await expect(page.getByTestId("data-table").getByText("E2E Sign-in Job")).toBeVisible();

    // Dashboard shows the pulse (Needs a look, Tenant trend, Coming up next) and links straight to Jobs.
    await page.goto("/dashboard");
    await expect(page.getByTestId("dashboard-pulse")).toBeVisible();
    await expect(page.getByTestId("needs-a-look")).toBeVisible();
    await expect(page.getByTestId("trend-panel")).toBeVisible();
    await page.getByTestId("manage-jobs-link").click();
    await expect(page).toHaveURL(/\/jobs$/);
  });

  test("run a job and open its execution console", async ({ page }) => {
    const res = await page.request.post("/api/jobs", {
      data: {
        name: "E2E Run Job",
        reportType: "sign-in-anomalies",
        scheduleType: "preset",
        schedulePreset: "daily",
      },
    });
    expect(res.ok()).toBeTruthy();

    await page.goto("/jobs");
    const card = page.getByTestId("data-row").filter({ hasText: "E2E Run Job" });
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: /^Run$/ }).click();
    const logsLink = card.getByRole("link", { name: "Logs" });
    await expect(logsLink).toBeVisible({ timeout: 20_000 });
    await logsLink.click();
    await expect(page).toHaveURL(/\/runs\//);
    await expect(page.getByTestId("run-result")).toBeVisible();
    await expect(page.getByTestId("run-console")).toBeVisible();
  });

  test("edit a job from Jobs by clicking the row and save changes (UX-E)", async ({ page }) => {
    await page.request.post("/api/jobs", {
      data: { name: "E2E Edit Job", reportType: "sign-in-anomalies", scheduleType: "preset", schedulePreset: "daily" },
    });
    await page.goto("/jobs");
    const card = page.getByTestId("data-row").filter({ hasText: "E2E Edit Job" });
    await card.click();
    await expect(page.getByTestId("report-panel")).toBeVisible();
    const name = page.getByTestId("job-name");
    await expect(name).toHaveValue("E2E Edit Job");
    await name.fill("E2E Edited Job");
    await page.getByTestId("submit-job").click();
    await expect(page).toHaveURL(/\/jobs$/);
    await expect(page.getByTestId("data-table").getByText("E2E Edited Job")).toBeVisible();
  });

  test("duplicate a job pre-fills the creation form with a copy (UX-CL)", async ({ page }) => {
    await page.request.post("/api/jobs", {
      data: { name: "E2E Clone Src", reportType: "sign-in-anomalies", scheduleType: "preset", schedulePreset: "daily" },
    });
    await page.goto("/jobs");
    const card = page.getByTestId("data-row").filter({ hasText: "E2E Clone Src" });
    await card.click();
    await page.getByTestId("duplicate-job").click();
    await expect(page).toHaveURL(/\?new=clone(:|%3A)/);
    await expect(page.getByTestId("report-panel")).toBeVisible();
    await expect(page.getByTestId("job-name")).toHaveValue("E2E Clone Src (copy)");
    await page.getByTestId("submit-job").click();
    await expect(page).toHaveURL(/\/jobs$/);
    await expect(page.getByTestId("data-table").getByText("E2E Clone Src (copy)")).toBeVisible();
  });

  test("tags: create a tagged job and filter Jobs by tag (UX-TG)", async ({ page }) => {
    await page.request.post("/api/jobs", {
      data: { name: "E2E Tagged Job", reportType: "sign-in-anomalies", scheduleType: "preset", schedulePreset: "daily", tags: ["e2etag"] },
    });
    await page.goto("/jobs");
    await expect(page.getByTestId("data-row").filter({ hasText: "E2E Tagged Job" })).toBeVisible();
    await page.getByTestId("tag-e2etag").click();
    await expect(page.getByTestId("data-row").filter({ hasText: "E2E Tagged Job" })).toBeVisible();
  });

  test("Jobs filters: status and last run narrow the list, Clear filters brings it back", async ({ page }) => {
    await page.request.post("/api/jobs", {
      data: { name: "E2E Filter Job", reportType: "sign-in-anomalies", scheduleType: "preset", schedulePreset: "daily" },
    });
    await page.goto("/jobs");
    const row = page.getByTestId("data-row").filter({ hasText: "E2E Filter Job" });
    await expect(row.getByTestId("job-lifecycle")).toHaveText("Active");
    await page.getByTestId("job-last-run-filter").selectOption("never");
    await expect(row).toBeVisible();
    await page.getByTestId("job-status-filter").selectOption("paused");
    await expect(row).toHaveCount(0);
    await page.getByTestId("clear-filters").click();
    await expect(row).toBeVisible();
  });

  test("settings: Test connection reports a result", async ({ page }) => {
    await mockReporting(page);
    await page.goto("/settings/integrations/reporting");
    await page.getByRole("button", { name: "Test connection" }).click();
    await expect(page.getByTestId("connection-result")).toBeVisible({ timeout: 10_000 });
  });

  test("settings: create, toggle, and delete a maintenance window", async ({ page }) => {
    await page.goto("/settings");
    await page.getByTestId("row-quiet").click();
    const panel = page.getByTestId("quiet-panel");
    await expect(panel).toBeVisible();

    await page.getByTestId("mw-name").fill("E2E Patch Window");
    await page.getByTestId("mw-add").click();

    const row = panel.locator('[data-testid^="mw-row-"]').filter({ hasText: "E2E Patch Window" });
    await expect(row).toBeVisible();

    await row.getByRole("button", { name: "Pause" }).click();
    await expect(row.getByRole("button", { name: "Resume" })).toBeVisible();

    await row.getByRole("button", { name: "Remove" }).click();
    await expect(row).toHaveCount(0);
  });

  test("metric_delta condition persists across create and edit", async ({ page }) => {
    await page.goto("/jobs/new?report=secure-score");
    await page.getByTestId("job-name").fill("E2E Metric Delta");
    await page.getByTestId("job-condition").selectOption("metric_delta");
    await page.getByTestId("job-metric").fill("currentScore");
    await page.getByTestId("job-direction").selectOption("drop");
    await page.getByTestId("job-delta").fill("3");
    await page.getByTestId("submit-job").click();

    await expect(page).toHaveURL(/\/jobs$/);
    const card = page.getByTestId("data-row").filter({ hasText: "E2E Metric Delta" });
    await expect(card).toBeVisible();

    await card.click();
    await expect(page.getByTestId("report-panel")).toBeVisible();
    await expect(page.getByTestId("job-condition")).toHaveValue("metric_delta");
    await expect(page.getByTestId("job-metric")).toHaveValue("currentScore");
    await expect(page.getByTestId("job-direction")).toHaveValue("drop");
    await expect(page.getByTestId("job-delta")).toHaveValue("3");
  });

  test("short form: the three questions save and come back", async ({ page }) => {
    await page.goto("/jobs/new?report=risky-users");
    await page.getByTestId("job-preset").selectOption("weekly");
    await page.getByTestId("job-condition").selectOption("found");
    await page.getByTestId("job-name").fill("E2E Short Form");
    await page.getByTestId("submit-job").click();
    await expect(page).toHaveURL(/\/jobs$/);
    await page.getByTestId("data-row").filter({ hasText: "E2E Short Form" }).click();
    await expect(page.getByTestId("job-preset")).toHaveValue("weekly");
    await expect(page.getByTestId("job-condition")).toHaveValue("found");
  });

  test("report permissions panel: Mail.Send is orange only when the check lists it as missing", async ({ page }) => {
    const answer = (missing: string[]) =>
      page.route("**/api/settings/permissions", (r) =>
        r.fulfill({ json: { success: true, data: { status: missing.length ? "missing" : "ok", lastCheck: null, missing } } }),
      );

    await answer(["IdentityRiskyUser.Read.All"]);
    await page.goto("/jobs/new?report=risky-users");
    await expect(page.getByTestId("perm-chip-IdentityRiskyUser.Read.All")).toHaveAttribute("data-missing", "true");
    await expect(page.getByTestId("perm-chip-Mail.Send")).not.toHaveAttribute("data-missing", "true");

    await page.unroute("**/api/settings/permissions");
    await answer(["Mail.Send"]);
    await page.reload();
    await expect(page.getByTestId("perm-chip-Mail.Send")).toHaveAttribute("data-missing", "true");
    await expect(page.getByTestId("perm-chip-IdentityRiskyUser.Read.All")).not.toHaveAttribute("data-missing", "true");

    await page.unroute("**/api/settings/permissions");
    await answer([]);
    await page.reload();
    await expect(page.getByTestId("permissions-ok-line")).toBeVisible();
    await expect(page.getByTestId("required-permissions")).toHaveCount(0);
  });

  test("a job saves active with no recipient fields: alerts decide who gets email", async ({ page }) => {
    await page.goto("/jobs/new?report=secure-score");
    await page.getByTestId("job-name").fill("E2E No Recipients");
    await page.getByTestId("submit-job").click();
    await expect(page).toHaveURL(/\/jobs$/);
    const row = page.getByTestId("data-row").filter({ hasText: "E2E No Recipients" });
    await expect(row.getByTestId("job-lifecycle")).toHaveText("Active");
  });

  test("setup card: opens from the corner button, walks the steps, and shrinks back on Later / Esc", async ({ page }) => {
    await page.goto("/dashboard");
    await page.getByTestId("setup-pill").click();
    const card = page.getByTestId("setup-card");
    await expect(card).toBeVisible();
    await expect(card.getByRole("heading", { name: "Welcome to Argus" })).toBeVisible();
    await page.getByTestId("setup-get-started").click();
    await expect(card.getByRole("heading", { name: "Connect Microsoft 365" })).toBeVisible();
    // Not connected in e2e: Continue stays off; the deploy runs inside the card (not clicked: it calls Microsoft).
    await expect(page.getByTestId("setup-next")).toBeDisabled();
    await expect(page.getByTestId("setup-deploy")).toHaveText("Deploy to Microsoft 365");
    await expect(card.getByRole("link", { name: "Set it up by hand" })).toHaveAttribute("href", "/settings/integrations/reporting");
    await page.getByTestId("setup-later").click();
    await expect(card).toHaveCount(0);
    await expect(page.getByTestId("setup-pill")).toContainText("Next: Connect Microsoft 365");
    await page.reload();
    await expect(page.getByTestId("setup-pill")).toBeVisible();
    await page.getByTestId("setup-pill").click();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("setup-card")).toHaveCount(0);
  });

  test("integrations: Reporting panel and onboarding checklist at 1440px and 1280px", async ({ page }) => {
    for (const width of [1440, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/dashboard");
      await expect(page.getByTestId("setup-pill")).toBeVisible();
      const overflowDash = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(overflowDash).toBe(false);

      await page.goto("/settings/integrations/reporting");
      await expect(page.getByTestId("deploy-azure-btn")).toBeVisible();
      await page.getByTestId("seg-advanced").click();
      await expect(page.getByTestId("manual-creds-panel")).toBeVisible();
      const overflowInt = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(overflowInt).toBe(false);
    }
  });

  test("integrations: toggle the sender mailbox strategy", async ({ page }) => {
    await mockReporting(page);
    await page.goto("/settings/integrations/reporting");
    await page.getByTestId("reporting-sender").click();
    const panel = page.getByTestId("sender-mailbox-panel");
    await panel.getByTestId("m365-mailbox-mode").selectOption("create");
    await expect(page.getByTestId("dedicated-mailbox-address")).toBeVisible();
    await panel.getByTestId("m365-mailbox-mode").selectOption("existing");
    await expect(page.getByTestId("existing-mailbox-input")).toBeVisible();
  });

  test("integrations: the setup script opens in a side panel with a PowerShell / Azure CLI dropdown", async ({ page }) => {
    await page.route("**/api/integrations/microsoft365/cert", (r) =>
      r.fulfill({
        json: {
          success: true,
          data: { present: true, thumbprint: "AB12", expiresAt: "2027-12-08T00:00:00Z", certPem: null, scripts: { powerShell: "Connect-MgGraph # ps", azCli: "az login # cli" } },
        },
      }),
    );
    await page.goto("/settings/integrations/reporting");
    await page.getByTestId("seg-advanced").click();
    await expect(page.getByTestId("m365-auth-mode")).toHaveValue("certificate");
    await page.getByTestId("m365-script").click();
    const panel = page.getByTestId("m365-script-panel");
    await expect(panel.getByTestId("m365-script-code")).toContainText("Connect-MgGraph");
    await panel.getByTestId("m365-script-shell").selectOption("az");
    await expect(panel.getByTestId("m365-script-code")).toContainText("az login");
    await panel.getByTestId("m365-script-panel-close").click();
    await expect(panel).toHaveCount(0);
  });
});
