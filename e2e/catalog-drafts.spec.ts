import { test, expect } from "@playwright/test";
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Report drafts (`data/community-drafts/`): "My drafts" appears only when the
 * folder has drafts, a broken draft lists what to fix, a ready one offers the
 * live check. The e2e server runs from this folder, so files written here are
 * the server's drafts.
 */
const DIR = join(process.cwd(), "data", "community-drafts");
const SRC = join(process.cwd(), "community-reports");
const CREATED = ["guests-invited-last-7-days.yaml", "guests-invited-last-7-days.md", "half-done.yaml", "delete-me.yaml"];

test.describe("Catalog — report drafts", () => {
  test.skip(!!process.env.E2E_BASE_URL, "needs the local e2e server's data folder");
  test.use({ permissions: ["clipboard-read", "clipboard-write"] });

  test.beforeAll(() => {
    mkdirSync(DIR, { recursive: true });
    copyFileSync(join(SRC, "guests-invited-last-7-days.yaml"), join(DIR, "guests-invited-last-7-days.yaml"));
    copyFileSync(join(SRC, "guests-invited-last-7-days.md"), join(DIR, "guests-invited-last-7-days.md"));
    writeFileSync(join(DIR, "half-done.yaml"), "id: half-done\ntitle: Half done\n");
  });
  // Remove only what this spec wrote: someone may keep their own drafts in the folder.
  test.afterAll(() => {
    for (const name of CREATED) rmSync(join(DIR, name), { force: true });
  });

  test("My drafts opens the drafts, with what to fix and the live check", async ({ page }) => {
    await page.goto("/catalog");
    const myDrafts = page.getByTestId("catalog-type-draft");
    // At least the two drafts above; someone may keep their own drafts in the folder too.
    await expect(myDrafts).toHaveText(/My drafts \d+/);
    await myDrafts.click();
    await expect(page).toHaveURL(/type=draft/);
    await expect(page.getByTestId("catalog-search")).toHaveCount(0);
    await expect(page.getByTestId("catalog-drafts-count")).toHaveText(/^\d+ drafts$/);

    await page.getByTestId("catalog-draft-card-half-done").click();
    const panel = page.getByTestId("catalog-draft-panel");
    const fixList = panel.getByTestId("catalog-draft-problems");
    await expect(fixList).toContainText("Fix half-done.yaml in");
    await panel.getByTestId("catalog-draft-problems-copy").click();
    await expect(panel.getByTestId("catalog-draft-problems-copy")).toHaveText("Copied");
    await expect(panel.getByTestId("catalog-draft-check")).toHaveCount(0);
    await panel.getByRole("button", { name: "Close" }).last().click();

    await page.getByTestId("catalog-draft-card-guests-invited-last-7-days").click();
    await expect(panel).toContainText("Changes a report in the catalog");
    // No tenant in e2e: the check explains what is missing instead of running.
    await panel.getByTestId("catalog-draft-check").click();
    await expect(panel.getByTestId("catalog-draft-error")).toContainText("Connect Microsoft 365");
  });

  test("the live check shows the three counts and why each row is in or out", async ({ page }) => {
    await page.route("**/api/catalog/drafts/guests-invited-last-7-days/check", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          success: true,
          data: {
            reportId: "guests-invited-last-7-days",
            request: "/users?$filter=userType eq 'Guest'",
            checkedAt: new Date().toISOString(),
            columns: ["Guest", "mail"],
            counts: { total: 3, included: 1, excluded: 1, uncertain: 1 },
            reportCount: 1,
            truncated: false,
            rowsShown: 3,
            email: {
              subject: "[Argus · Identity] Guests invited in the last 7 days — Contoso",
              html: "<h1>1 guest accounts created in the last 7 days</h1><p>Preview only: nothing was sent.</p>",
            },
            uncertainAdvice: "Graph returned no value for createdDateTime on these rows. If that should count, test another field; if not, leaving them out is right.",
            rule: { when: "new_items", send: true, text: "Sends when there are new rows. On a first run every row is new. 1 row: the email would go out." },
            rows: [
              { status: "uncertain", reason: "createdDateTime is missing", missing: ["createdDateTime"], cells: { Guest: "Kim", mail: "—" } },
              { status: "included", reason: "createdDateTime was 1 day ago (within 7)", missing: [], cells: { Guest: "Dana", mail: "—" } },
              { status: "excluded", reason: "createdDateTime was 40 days ago (more than 7)", missing: [], cells: { Guest: "Lee", mail: "—" } },
            ],
          },
        }),
      }),
    );
    await page.goto("/catalog?type=drafts");
    await page.getByTestId("catalog-draft-card-guests-invited-last-7-days").click();
    const panel = page.getByTestId("catalog-draft-panel");
    await panel.getByTestId("catalog-draft-check").click();
    await expect(panel.getByTestId("catalog-draft-included")).toContainText("1");
    await expect(panel.getByTestId("catalog-draft-uncertain")).toContainText("1");
    const rows = panel.getByTestId("catalog-draft-rows");
    await expect(rows).toContainText("Can't tell");
    await expect(rows).toContainText("createdDateTime is missing");
    await expect(panel.getByTestId("catalog-draft-email-subject")).toContainText("Guests invited in the last 7 days");
    await expect(panel.getByTestId("catalog-draft-rule")).toContainText("Would send.");
    await expect(panel.getByTestId("catalog-draft-email")).toHaveAttribute("sandbox", "");
    await page.route("**/api/catalog/drafts/guests-invited-last-7-days/send", (route) =>
      route.fulfill({ contentType: "application/json", body: JSON.stringify({ success: true, data: { sent: true, to: "dana@contoso.example" } }) }),
    );
    await panel.getByLabel("Send it to").fill("dana@contoso.example");
    await expect(panel.getByTestId("catalog-draft-send-button")).toHaveText("Recheck and send test email");
    await panel.getByTestId("catalog-draft-send-button").click();
    await expect(panel.getByTestId("catalog-draft-send-note")).toContainText("Sent to dana@contoso.example");
    await expect(panel.getByTestId("catalog-draft-check")).toHaveText("Check again");
  });

  test("Delete draft asks first, then removes the draft from the folder", async ({ page }) => {
    writeFileSync(join(DIR, "delete-me.yaml"), "id: delete-me\ntitle: Delete me\n");
    await page.goto("/catalog?type=draft");
    await page.getByTestId("catalog-draft-card-delete-me").click();
    const panel = page.getByTestId("catalog-draft-panel");
    await panel.getByTestId("catalog-draft-delete").click();
    await expect(panel.getByTestId("catalog-draft-only-copy")).toBeVisible();
    await panel.getByTestId("catalog-draft-delete-confirm").click();
    await expect(panel).toHaveCount(0);
    await expect(page.getByTestId("catalog-draft-card-delete-me")).toHaveCount(0);
    await expect(page.getByTestId("catalog-draft-card-half-done")).toBeVisible();
  });

  test("a ready draft can run as a job and hands the agent a submit prompt", async ({ page }) => {
    await page.goto("/catalog?type=draft");
    await page.getByTestId("catalog-draft-card-guests-invited-last-7-days").click();
    const panel = page.getByTestId("catalog-draft-panel");

    const prompt = panel.getByTestId("catalog-draft-submit");
    await expect(prompt).toContainText('Submit my Argus report draft "guests-invited-last-7-days"');
    await expect(prompt).toContainText("argus-community-report");
    await panel.getByTestId("catalog-draft-submit-copy").click();
    await expect(panel.getByTestId("catalog-draft-submit-copy")).toHaveText("Copied");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("pull request to dev");

    await panel.getByTestId("catalog-draft-schedule").click();
    await expect(panel).toHaveCount(0);
    const jobPanel = page.getByTestId("report-panel");
    await expect(jobPanel).toContainText("Draft: ");
    await jobPanel.getByTestId("submit-job").click();
    await expect(jobPanel).toHaveCount(0);

    const jobs = (await (await page.request.get("/api/jobs")).json()).data as Array<{ id: string; reportType: string }>;
    const created = jobs.filter((j) => j.reportType === "draft:guests-invited-last-7-days");
    expect(created.length).toBeGreaterThan(0);
    try {
      await page.getByTestId("catalog-draft-card-guests-invited-last-7-days").click();
      await expect(panel.getByTestId("catalog-draft-jobs")).toContainText("already runs this draft");
      await expect(panel.getByTestId("catalog-draft-schedule")).toHaveText("Schedule another job");
      await panel.getByTestId("catalog-draft-delete").click();
      await expect(panel.getByTestId("catalog-draft-delete-jobs")).toContainText("runs fail until");
    } finally {
      for (const j of created) await page.request.delete(`/api/jobs/${j.id}`);
    }
  });
});
