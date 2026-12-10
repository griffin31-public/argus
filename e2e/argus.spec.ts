import { test, expect } from "@playwright/test";

const E2E_GROUP = "E2E Recipients";

/** Reports are sent to groups: make sure one exists before a form loads its list. */
async function ensureGroup(request: import("@playwright/test").APIRequestContext) {
  const list = await (await request.get("/api/recipient-groups")).json();
  if ((list.data as Array<{ name: string }>).some((g) => g.name === E2E_GROUP)) return;
  await request.post("/api/recipient-groups", {
    data: { action: "create", mode: "local", name: E2E_GROUP, staticMembers: ["e2e@contoso.com"] },
  });
}

/** Send to: type the group name in the lookup and take the first suggestion. */
async function pickGroup(page: import("@playwright/test").Page, name: string) {
  await page.getByTestId("job-group-lookup").fill(name);
  await page.getByTestId("job-group-lookup").press("Enter");
  await expect(page.getByTestId("job-recipient-groups")).toContainText(name);
}

test.describe("Argus — navigation & workflows", () => {
  test.beforeEach(async ({ request }) => ensureGroup(request));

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

  test("templates: deep-link previews the shared template as that report (UX-T)", async ({ page }) => {
    await page.goto("/templates?report=risky-users");
    // The page opens on Write; Preview shows the one shared template with the deep-linked report data.
    await expect(page.getByTestId("template-picker")).toContainText("Shared report template");
    await expect(page.getByTestId("tab-write")).toHaveAttribute("aria-selected", "true");
    await page.getByTestId("tab-preview").click();
    await expect(page.getByTestId("preview-report")).toHaveValue("risky-users");
    const frame = page.frameLocator('iframe[title="preview"]');
    await expect(frame.locator("body")).toContainText("Risky Users Report", { timeout: 10_000 });
  });

  test("template editor: Templates in the sidebar, Write in Markdown, insert a field, HTML tab", async ({ page }) => {
    // An organization template variable shows up under Insert field.
    const put = await page.request.put("/api/settings", { data: { templateVariables: { contact_email: "it@contoso.com" } } });
    expect(put.ok()).toBeTruthy();
    try {
      await page.goto("/dashboard");
      await page.getByTestId("nav-templates").click();
      await expect(page).toHaveURL(/\/templates$/);

      const frame = page.frameLocator('iframe[title="preview"]');
      await page.getByTestId("tab-preview").click();
      await expect(frame.locator("h1").first()).toHaveAttribute("style", /font-size: 20px/, { timeout: 10_000 });

      await page.getByTestId("tab-write").click();
      const editor = page.getByTestId("editor-markdown");
      await expect(editor).toBeVisible();
      // Fields show as labeled pills, not {{code}}.
      await expect(editor.locator(".cm-field-pill", { hasText: "Report name" }).first()).toBeVisible();

      await editor.locator(".cm-content").click();
      await page.keyboard.press("ControlOrMeta+End");
      await page.getByTestId("insert-field").click();
      await page.getByTestId("insert-contact_email").click();
      await expect(editor.locator(".cm-field-pill", { hasText: "Contact email" })).toBeVisible();

      await page.getByTestId("tab-preview").click();
      await expect(frame.locator("body")).toContainText("it@contoso.com", { timeout: 10_000 });

      // HTML is a tab: first the HTML made from the Markdown, then by hand if asked.
      await page.getByTestId("tab-html").click();
      await expect(page.getByTestId("html-generated")).toContainText("{{reportName}}");
      await page.getByTestId("to-html").click();
      await expect(page.getByTestId("editor-html")).toBeVisible();
      await page.getByTestId("tab-write").click();
      await expect(page.getByTestId("to-markdown")).toBeVisible();
    } finally {
      await page.request.put("/api/settings", { data: { templateVariables: {} } });
    }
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
    await expect(page.getByTestId("one-click-deploy")).toHaveCount(0);
    await page.getByTestId("reporting-integration-overview").getByRole("link").click();
    await expect(page).toHaveURL(/\/settings\/integrations\/reporting$/);
    await expect(page.getByTestId("m365-status")).toBeVisible();

    // The detail page hides manual credentials and consent tools until expanded.
    await expect(page.getByTestId("one-click-deploy")).toBeVisible();
    await expect(page.getByTestId("manual-creds-panel")).toBeHidden();

    await page.getByTestId("seg-advanced").click();
    await expect(page.getByTestId("permissions-panel")).toBeVisible();
    await expect(page.getByTestId("revalidate-permissions")).toBeVisible();
  });

  test("catalog card opens the dedicated creation page (UX-C2)", async ({ page }) => {
    await page.goto("/catalog");
    await page.getByTestId("catalog-create-risky-users").click();
    await expect(page).toHaveURL(/\?new=report:risky-users/);
    await expect(page.getByTestId("report-panel")).toBeVisible(); // opens in the side panel
    await pickGroup(page, E2E_GROUP);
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
    await pickGroup(page, E2E_GROUP);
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
        recipients: ["e2e@contoso.com"],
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
      data: { name: "E2E Edit Job", reportType: "sign-in-anomalies", scheduleType: "preset", schedulePreset: "daily", recipients: ["e2e@contoso.com"] },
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
      data: { name: "E2E Clone Src", reportType: "sign-in-anomalies", scheduleType: "preset", schedulePreset: "daily", recipients: ["e2e@contoso.com"] },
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
      data: { name: "E2E Tagged Job", reportType: "sign-in-anomalies", scheduleType: "preset", schedulePreset: "daily", recipients: ["e2e@contoso.com"], tags: ["e2etag"] },
    });
    await page.goto("/jobs");
    await expect(page.getByTestId("data-row").filter({ hasText: "E2E Tagged Job" })).toBeVisible();
    await page.getByTestId("tag-e2etag").click();
    await expect(page.getByTestId("data-row").filter({ hasText: "E2E Tagged Job" })).toBeVisible();
  });

  test("Jobs filters: status and last run narrow the list, Clear filters brings it back", async ({ page }) => {
    await page.request.post("/api/jobs", {
      data: { name: "E2E Filter Job", reportType: "sign-in-anomalies", scheduleType: "preset", schedulePreset: "daily", recipients: ["e2e@contoso.com"] },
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

  test("settings Test Connection reports a result", async ({ page }) => {
    await page.goto("/settings/integrations/reporting");
    await page.getByRole("button", { name: "Test Connection" }).click();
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
    await pickGroup(page, E2E_GROUP);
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
    await pickGroup(page, E2E_GROUP);
    await page.getByTestId("job-preset").selectOption("weekly");
    await page.getByTestId("job-condition").selectOption("found");
    await page.getByTestId("job-name").fill("E2E Short Form");
    await page.getByTestId("submit-job").click();
    await expect(page).toHaveURL(/\/jobs$/);
    await page.getByTestId("data-row").filter({ hasText: "E2E Short Form" }).click();
    await expect(page.getByTestId("job-preset")).toHaveValue("weekly");
    await expect(page.getByTestId("job-condition")).toHaveValue("found");
  });

  test("H4: a job with no recipients is saved paused with a reason, not silently active", async ({ page }) => {
    await page.goto("/jobs/new?report=secure-score");
    await page.getByTestId("job-name").fill("E2E No Recipients");
    await page.getByTestId("submit-job").click();
    await expect(page).toHaveURL(/\/jobs\?edit=job(:|%3A).+&paused=no_recipients$/);
    await expect(page.getByTestId("report-panel")).toBeVisible();
    await expect(page.getByTestId("job-error")).toContainText("Saved as paused");
  });

  test("templates: clone, dirty indicator, and delete custom template", async ({ page }) => {
    await page.goto("/templates?report=risky-users");
    await expect(page.getByTestId("editor-markdown")).toBeVisible();

    await page.getByTestId("clone-template").click();
    await expect(page.getByTestId("template-name")).toHaveValue(/\(copy\)$/);
    await expect(page.getByTestId("delete-template")).toBeVisible();

    await expect(page.getByTestId("save-template")).toBeDisabled();
    await page.getByTestId("template-subject").fill("[Custom] {{reportName}}");
    await expect(page.getByTestId("tab-write")).toHaveText("Write •");
    await page.getByTestId("save-template").click();
    await expect(page.getByTestId("template-save-msg")).toContainText("Saved.");

    await page.getByTestId("delete-template").click();
    await expect(page.getByTestId("delete-template")).toHaveCount(0);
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

  test("integrations: one-click deploy UI and onboarding checklist at 1440px and 1280px", async ({ page }) => {
    for (const width of [1440, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/dashboard");
      await expect(page.getByTestId("setup-pill")).toBeVisible();
      const overflowDash = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(overflowDash).toBe(false);

      await page.goto("/settings/integrations/reporting");
      await expect(page.getByTestId("one-click-deploy")).toBeVisible();
      await expect(page.getByTestId("mail-scope-panel")).toContainText("Mail access and bounces");
      await expect(page.getByTestId("mail-scope-apply")).toBeVisible();
      await expect(page.getByTestId("deploy-azure-btn")).toBeVisible();
      await page.getByTestId("seg-advanced").click();
      await expect(page.getByTestId("sender-mailbox-panel")).toBeVisible();
      const overflowInt = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(overflowInt).toBe(false);
    }
  });

  test("recipients: create group, attach to job, and toggle sender mailbox strategy", async ({ page }) => {
    await page.goto("/settings/recipients");
    await expect(page.getByTestId("recipients-panel")).toBeVisible();

    await page.getByTestId("toggle-create-group").click();
    const groupPanel = page.getByTestId("group-panel");
    await expect(groupPanel).toBeVisible(); // New group opens in the side panel
    await groupPanel.getByTestId("new-group-name").fill("SecOps E2E Group");
    await groupPanel.getByTestId("group-people-lookup").fill("soc-e2e@contoso.com");
    await groupPanel.getByTestId("group-people-lookup").press("Enter");
    await expect(groupPanel.getByTestId("group-people")).toContainText("soc-e2e@contoso.com");
    await groupPanel.getByTestId("submit-create-group").click();
    await expect(groupPanel).toHaveCount(0);
    const groupRow = page.getByTestId("groups-table").getByRole("row", { name: /SecOps E2E Group/ });
    await expect(groupRow).toContainText("1");

    // Open it again: the type can be changed later, people are listed.
    await groupRow.click();
    await expect(page.getByTestId("group-panel").getByTestId("new-group-kind")).toHaveValue("local");
    await expect(page.getByTestId("group-panel").getByTestId("group-people")).toContainText("soc-e2e@contoso.com");
    await page.getByTestId("group-panel-close").click();

    await page.goto("/jobs/new?report=risky-users");
    await page.getByTestId("job-name").fill("Group Attached Job");
    await pickGroup(page, "SecOps E2E Group");
    await page.getByTestId("submit-job").click();
    await expect(page).toHaveURL(/\/jobs$/);

    const row = page.getByTestId("data-row").filter({ hasText: "Group Attached Job" });
    await row.click();
    await expect(page.getByTestId("report-panel")).toBeVisible();
    await expect(page.getByTestId("job-recipient-groups")).toContainText("SecOps E2E Group");

    await page.goto("/settings/integrations/reporting");
    await page.getByTestId("seg-advanced").click();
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

  test("recipients: Entra groups are read when the panel opens, not only when the page loads", async ({ page }) => {
    // Microsoft 365 gets connected after Groups is opened (the setup card works on every page).
    let connected = false;
    await page.route("**/api/directory?kind=groups*", (r) =>
      r.fulfill({
        json: { success: true, data: connected ? { connected: true, items: [{ id: "g1", displayName: "Helpdesk" }] } : { connected: false, items: [] } },
      }),
    );
    await page.goto("/settings/recipients");
    await expect(page.getByTestId("recipients-panel")).toBeVisible();
    connected = true;
    await page.getByTestId("toggle-create-group").click();
    await page.getByTestId("group-panel").getByTestId("new-group-kind").selectOption("link_entra");
    const select = page.getByTestId("link-entra-select");
    await expect(select).toContainText("Helpdesk");
    await expect(select).not.toContainText("Connect Microsoft 365 first");
  });
});
